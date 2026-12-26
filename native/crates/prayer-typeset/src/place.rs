//! Where rows, columns and lines show: on the one endless page of the editor,
//! or on pages ([`crate::pages`]). Hit testing, caret, selection and drawing
//! all ask here; points are in the coordinates of their page.

use std::ops::Range;

use crate::document::Document;
use crate::input::PageSpec;
use crate::pages::Pages;
use crate::view::{CellView, Rect};

/// Lines of one cell where they show: the page and the cell's origin there
/// (a line lies at `y + line.top`).
#[derive(Debug, Clone)]
pub(crate) struct Spot {
    pub page: usize,
    pub x: f32,
    pub y: f32,
    pub lines: Range<usize>,
}

/// Lines of one cell on one page.
#[derive(Debug, Clone, PartialEq)]
pub struct Fragment {
    pub row: String,
    pub column: usize,
    /// The cell's lines shown here.
    pub lines: Range<usize>,
    /// The text on them (UTF-16 offsets in the cell).
    pub start: u32,
    pub end: u32,
    /// The column's width from the first line's top to the last one's end.
    pub rect: Rect,
}

/// Where a box row ([`crate::Row::height`]) landed.
#[derive(Debug, Clone, PartialEq)]
pub struct PageBox {
    pub row: String,
    /// As wide as the text area, or on the endless page as the columns.
    pub rect: Rect,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PageInfo {
    /// The printed number, [`PageSpec::first`] for the first page.
    pub number: usize,
    /// In reading order: rows from the top, columns from the first.
    pub fragments: Vec<Fragment>,
    pub boxes: Vec<PageBox>,
}

impl Document {
    /// Sets the document on pages of `spec`; `None` for one endless page.
    /// Columns are then measured from the left of the page's text area.
    pub fn set_pages(&mut self, spec: Option<PageSpec>) {
        if self.paged.as_ref().map(|p| p.spec) != spec {
            self.paged = spec.map(Pages::new);
            self.pages_stale = true;
        }
    }

    pub fn page_spec(&self) -> Option<PageSpec> {
        self.paged.as_ref().map(|p| p.spec)
    }

    /// Cuts the pages again where something changed; the number of pages cut
    /// anew. Pages are cut when next asked for: a shell calls this only to
    /// choose the moment.
    pub fn paginate(&mut self) -> usize {
        if self.paged.is_none() || !self.pages_stale {
            return 0;
        }
        self.layout_all();
        let columns = self.columns.len();
        let pages = self.paged.as_mut().expect("paged");
        let made = pages.update(&self.rows, columns);
        self.pages_stale = false;
        made
    }

    /// The number of pages; 1 for the endless one.
    pub fn page_count(&mut self) -> usize {
        self.paginate();
        self.paged.as_ref().map_or(1, |p| p.pages.len())
    }

    /// Which rows and columns show on page `index` (from 0), and where the
    /// lines of each are.
    fn cells_on(&mut self, index: usize) -> Vec<(usize, usize, Spot)> {
        self.paginate();
        let mut out = Vec::new();
        match &self.paged {
            Some(paged) => {
                let Some(page) = paged.pages.get(index) else {
                    return out;
                };
                for item in &page.items {
                    for column in 0..self.columns.len() {
                        if let Some(spot) =
                            self.spot_of(index, item.row, column, item.lines[column])
                        {
                            out.push((item.row, column, spot));
                        }
                    }
                }
            }
            None if index == 0 => {
                self.layout_all();
                for row in 0..self.rows.len() {
                    for column in 0..self.columns.len() {
                        for spot in self.spots(row, column) {
                            out.push((row, column, spot));
                        }
                    }
                }
            }
            None => {}
        }
        out
    }

    /// The page (from 0) on which a row begins.
    pub fn page_of(&mut self, row: &str) -> Option<usize> {
        let index = self.row_index(row)?;
        self.paginate();
        let Some(paged) = &self.paged else {
            return Some(0);
        };
        paged.page_of(index)
    }

    fn boxes_on(&mut self, index: usize) -> Vec<PageBox> {
        let placed: Vec<(usize, f32, f32, f32)> = match &self.paged {
            Some(paged) => {
                let left = paged.spec.text_left(index);
                let width = paged.spec.text_width();
                paged.pages[index]
                    .items
                    .iter()
                    .map(|i| (i.row, left, paged.spec.margin_top + i.y, width))
                    .collect()
            }
            None => {
                let left = self.columns.first().map_or(0.0, |c| c.x);
                let width = self.columns.last().map_or(0.0, |c| c.x + c.width - left);
                let tops = self.tops().to_vec();
                (0..self.rows.len())
                    .map(|row| (row, left, tops[row] + self.rows[row].before, width))
                    .collect()
            }
        };
        placed
            .into_iter()
            .filter_map(|(row, x, y, width)| {
                let state = &self.rows[row];
                let height = state.height?;
                Some(PageBox {
                    row: state.id.clone(),
                    rect: Rect {
                        x,
                        y,
                        width,
                        height,
                    },
                })
            })
            .collect()
    }

    /// The spot of the lines `from..to` of a cell on the paged `index`; `None`
    /// without a line there.
    fn spot_of(
        &self,
        index: usize,
        row: usize,
        column: usize,
        (from, to): (u32, u32),
    ) -> Option<Spot> {
        let paged = self.paged.as_ref()?;
        let cell = self.rows[row].cells.get(column)?.as_ref()?;
        let lines = &cell.lines.as_ref()?.lines;
        let (from, to) = (from as usize, to as usize);
        if from >= to {
            return None;
        }
        let item = paged.pages[index].items.iter().find(|i| i.row == row)?;
        Some(Spot {
            page: index,
            x: paged.spec.text_left(index) + self.columns[column].x,
            y: paged.spec.margin_top + item.y - lines[from].top,
            lines: from..to,
        })
    }

    /// Every place a cell shows: one on the endless page, one per page it is
    /// split over. The row must be there.
    pub(crate) fn spots(&mut self, row: usize, column: usize) -> Vec<Spot> {
        self.paginate();
        let top = self.ensure_row(row);
        let Some(Some(cell)) = self.rows[row].cells.get(column) else {
            return Vec::new();
        };
        let Some(count) = cell.lines.as_ref().map(|l| l.lines.len()) else {
            return Vec::new();
        };
        let Some(paged) = &self.paged else {
            return vec![Spot {
                page: 0,
                x: self.columns[column].x,
                y: top + self.rows[row].before,
                lines: 0..count,
            }];
        };
        let mut out = Vec::new();
        let mut line = 0;
        while line < count {
            let Some((page, item)) = paged.find(row, column, line as u32) else {
                break;
            };
            let range = item.lines[column];
            out.extend(self.spot_of(page, row, column, range));
            line = (range.1 as usize).max(line + 1);
        }
        out
    }

    /// The spot that shows line `line` of a cell.
    pub(crate) fn spot(&mut self, row: usize, column: usize, line: usize) -> Option<Spot> {
        self.spots(row, column)
            .into_iter()
            .find(|s| s.lines.contains(&line))
    }

    /// The row and column nearest to a point of page `page`, and where their
    /// lines are.
    pub(crate) fn cell_at(&mut self, page: usize, x: f32, y: f32) -> Option<(usize, usize, Spot)> {
        if self.rows.is_empty() {
            return None;
        }
        self.paginate();
        let spots: Vec<(usize, usize, Spot)> = match &self.paged {
            None if page == 0 => {
                self.layout_range(y, y + 1.0);
                let count = self.rows.len();
                let row = self
                    .tops()
                    .partition_point(|t| *t <= y)
                    .saturating_sub(1)
                    .min(count - 1);
                (0..self.columns.len())
                    .filter_map(|column| Some((row, column, self.spots(row, column).pop()?)))
                    .collect()
            }
            None => Vec::new(),
            Some(paged) => {
                let items = &paged.pages.get(page)?.items;
                // Rows with text only: a box has nothing to point at.
                let text = |i: &&crate::pages::Item| i.lines.iter().any(|(from, to)| from < to);
                let above = |i: &&crate::pages::Item| paged.spec.margin_top + i.y <= y;
                let item = items
                    .iter()
                    .rev()
                    .filter(text)
                    .find(above)
                    .or_else(|| items.iter().find(text))?;
                (0..self.columns.len())
                    .filter_map(|column| {
                        let spot = self.spot_of(page, item.row, column, item.lines[column])?;
                        Some((item.row, column, spot))
                    })
                    .collect()
            }
        };
        let columns = &self.columns;
        let distance = |(_, column, spot): &(usize, usize, Spot)| {
            (spot.x - x)
                .max(x - spot.x - columns[*column].width)
                .max(0.0)
        };
        spots
            .into_iter()
            .min_by(|a, b| distance(a).total_cmp(&distance(b)))
    }

    /// The fragments of page `index` (from 0), without setting their glyphs.
    pub fn page(&mut self, index: usize) -> Option<PageInfo> {
        if index >= self.page_count() {
            return None;
        }
        let fragments = self
            .cells_on(index)
            .into_iter()
            .filter_map(|(row, column, spot)| self.fragment(row, column, &spot))
            .collect();
        Some(PageInfo {
            number: self.paged.as_ref().map_or(1, |p| p.spec.number(index)),
            fragments,
            boxes: self.boxes_on(index),
        })
    }

    /// What to draw on page `index`: per fragment the words and glyphs, in the
    /// cell's coordinates with their origin on the page.
    pub fn page_view(&mut self, index: usize) -> Vec<(Fragment, CellView)> {
        self.cells_on(index)
            .into_iter()
            .filter_map(|(row, column, spot)| {
                let fragment = self.fragment(row, column, &spot)?;
                let view = self.lines_view(row, column, spot.lines.clone(), spot.x, spot.y)?;
                Some((fragment, view))
            })
            .collect()
    }

    fn fragment(&self, row: usize, column: usize, spot: &Spot) -> Option<Fragment> {
        let state = &self.rows[row];
        let cell = state.cells.get(column)?.as_ref()?;
        let lines = cell.lines.as_deref()?;
        let shown = &lines.lines[spot.lines.clone()];
        let top = shown.first()?.top;
        // On pages a row with nothing to draw has no height.
        let blank = self.paged.is_some()
            && !state.held
            && state
                .cells
                .iter()
                .flatten()
                .all(|c| c.lines.as_ref().is_some_and(|l| l.is_blank()));
        Some(Fragment {
            row: state.id.clone(),
            column,
            lines: spot.lines.clone(),
            start: cell.text.utf16(shown.first()?.start as usize) as u32,
            end: cell.text.utf16(shown.last()?.end as usize) as u32,
            rect: Rect {
                x: spot.x,
                y: spot.y + top,
                width: self.columns[column].width,
                height: if blank {
                    0.0
                } else {
                    lines.bottom(spot.lines.end - 1) - top
                },
            },
        })
    }
}
