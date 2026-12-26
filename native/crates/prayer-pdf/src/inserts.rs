//! Where the layout's inserts lie on the pages, to show and pick them: an
//! image in the text, a page of its own, and the line where a page break is.

use prayer_typeset::Rect;

use crate::book::{Book, Item};

/// What an insert looks like where it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shape {
    /// The line where a page ends: no height.
    Break,
    /// In the text.
    Block,
    /// A page of its own.
    Page,
}

#[derive(Debug, Clone, PartialEq)]
pub struct InsertBox {
    pub id: String,
    pub shape: Shape,
    /// In the page's coordinates, pt.
    pub rect: Rect,
}

impl Book {
    /// The inserts on page `index` of the book.
    pub fn inserts(&mut self, index: usize) -> Vec<InsertBox> {
        let Some(at) = index
            .checked_sub(self.front())
            .filter(|at| *at < self.body_mut().page_count())
        else {
            return Vec::new();
        };
        let sheet = self.sheet();
        let mut out = Vec::new();
        let boxes = self.body_mut().page(at).map(|p| p.boxes);
        for placed in boxes.into_iter().flatten() {
            let Some(row) = self
                .input()
                .rows
                .iter()
                .position(|r| r.row.id == placed.row)
            else {
                continue;
            };
            let print = &self.input().rows[row];
            let (shape, rect) = if print.bare {
                let whole = Rect {
                    x: 0.0,
                    y: 0.0,
                    width: sheet.width,
                    height: sheet.height,
                };
                (Shape::Page, whole)
            } else {
                let Some(picture) = &print.image else {
                    continue;
                };
                let Item::Image { rect, .. } = self.image_item(row, picture, at, placed.rect)
                else {
                    continue;
                };
                (Shape::Block, rect)
            };
            out.push(InsertBox {
                id: placed.row,
                shape,
                rect,
            });
        }
        let breaks = self.input().breaks.clone();
        for mark in breaks {
            let Some(bottom) = self.end_on(at, &mark.after) else {
                continue;
            };
            out.push(InsertBox {
                id: mark.id,
                shape: Shape::Break,
                rect: Rect {
                    x: self.text_left(index),
                    y: bottom,
                    width: self.text_width(),
                    height: 0.0,
                },
            });
        }
        out
    }

    /// The page an insert is on and where it stands there.
    pub fn insert_place(&mut self, id: &str) -> Option<(usize, Rect)> {
        let after = (self.input().breaks.iter())
            .find(|mark| mark.id == id)
            .map(|mark| mark.after.clone());
        // A break stands where its row ends, at or after the row's first page.
        let from = self.page_of(after.as_deref().unwrap_or(id))?;
        (from..self.page_count()).find_map(|index| {
            let found = self.inserts(index).into_iter().find(|b| b.id == id);
            found.map(|b| (index, b.rect))
        })
    }

    /// Where row `id` ends, if page `at` of the text is its last.
    fn end_on(&mut self, at: usize, id: &str) -> Option<f32> {
        let bottom = |book: &mut Book, at: usize| {
            let page = book.body_mut().page(at)?;
            let text = page.fragments.iter().filter(|f| f.row == id);
            let boxes = page.boxes.iter().filter(|b| b.row == id);
            let ends = text
                .map(|f| f.rect.y + f.rect.height)
                .chain(boxes.map(|b| b.rect.y + b.rect.height));
            ends.reduce(f32::max)
        };
        let here = bottom(self, at)?;
        bottom(self, at + 1).is_none().then_some(here)
    }
}
