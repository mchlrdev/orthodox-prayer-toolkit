//! The small texts around the body: title, running head, page number and the
//! contents page. Each is a kernel document of its own.

use std::ops::Range;
use std::sync::Arc;

use prayer_typeset::{
    Align, Column, Document, DocumentInput, FontStore, INPUT_VERSION, LineBox, Look, PageSpec,
    Position, Rect, Row, RunStyle, Span, compose,
};

use crate::book::{Heading, Item};

/// Between the dots of a contents line, em.
const DOT_GAP: f32 = 0.15;

/// A small text of its own: one column, one row per entry.
#[derive(Clone)]
pub(crate) struct Block {
    doc: Document,
    pub height: f32,
}

impl Block {
    /// Rows of one look; each with its alignment.
    pub fn new(fonts: &Arc<FontStore>, look: &Look, width: f32, lines: &[(&str, Align)]) -> Self {
        let rows = lines.iter().enumerate().map(|(i, (text, align))| {
            let look = Look {
                align: *align,
                ..look.clone()
            };
            let span = Span {
                text,
                ..Span::default()
            };
            Row {
                id: i.to_string(),
                cells: vec![Some(compose(&look, [span], Default::default()))],
                ..Row::default()
            }
        });
        let mut doc = Document::new(fonts.clone(), vec![Column { x: 0.0, width }]);
        // Ids are the line numbers, so none repeats.
        let _ = doc.set_input(DocumentInput {
            version: INPUT_VERSION,
            rows: rows.collect(),
        });
        doc.layout_all();
        let height = doc.height();
        Self { doc, height }
    }

    /// Its cells, the block's top left at `x`, `y`.
    pub fn place(&mut self, x: f32, y: f32, out: &mut Vec<Item>) {
        for (_, mut cell) in self.doc.page_view(0) {
            cell.x += x;
            cell.y += y;
            out.push(Item::Cell(cell));
        }
    }

    /// How wide `text` runs on one line.
    fn width_of(fonts: &Arc<FontStore>, look: &Look, text: &str) -> f32 {
        let mut block = Self::new(fonts, look, 100_000.0, &[(text, Align::Start)]);
        let end = Position::new("0", 0, text.encode_utf16().count());
        block.doc.caret(&end).map_or(0.0, |c| c.x)
    }
}

/// Dots from `from` over `room`, as Typst's outline fills a line: as many as
/// fit with [`DOT_GAP`] between them, spread over the whole room.
fn dots(
    fonts: &Arc<FontStore>,
    look: &Look,
    (from, y, room): (f32, f32, f32),
    out: &mut Vec<Item>,
) {
    let (dot, gap) = (Block::width_of(fonts, look, "."), DOT_GAP * look.size);
    let count = ((room + gap) / (dot + gap)).floor();
    if count < 2.0 {
        return;
    }
    let dots = ".".repeat(count as usize);
    // Dots in a row may kern, so the space between comes from the row's width.
    let spread = (room - Block::width_of(fonts, look, &dots)) / (count - 1.0);
    let spaced = Look {
        run: RunStyle {
            tracking: spread,
            ..look.run.clone()
        },
        ..look.clone()
    };
    // Room to spare, so that rounding never wraps the line.
    let lines = [(dots.as_str(), Align::Start)];
    Block::new(fonts, &spaced, room + look.size, &lines).place(from, y, out);
}

/// Between the contents' title and its first entry, em of the entries.
const TITLE_GAP: f32 = 2.0;
/// The widest page number there is room kept for.
const NUMBER_ROOM: &str = "0000";

/// The contents: its title and which entries stand on which of its pages.
#[derive(Clone, Default)]
pub(crate) struct Contents {
    title: Option<Block>,
    /// Under the title, to the first entry.
    gap: f32,
    pages: Vec<Range<usize>>,
}

/// One entry, set: its title, how far below the top its last line's page number
/// stands, and whether dots lead there.
struct Entry {
    title: Block,
    number_y: f32,
    dots_from: Option<f32>,
}

impl Entry {
    fn new(fonts: &Arc<FontStore>, look: &Look, width: f32, text: &str) -> Self {
        let space = Block::width_of(fonts, look, "a a") - Block::width_of(fonts, look, "aa");
        let room = width - space - Block::width_of(fonts, look, NUMBER_ROOM);
        let title_width = Block::width_of(fonts, look, text);
        // A title that would run into its number wraps before it.
        let wrap = if title_width > room {
            room.max(look.size)
        } else {
            width
        };
        let title = Block::new(fonts, look, wrap, &[(text, Align::Start)]);
        // Dots and number stand on the title's last line.
        let number_y = title.height - look.size * edge_top(look);
        let dots_from = (number_y <= 0.01).then_some(title_width + space);
        Self {
            title,
            number_y,
            dots_from,
        }
    }
}

impl Contents {
    /// `heading`: the title's look and words; no words, no title.
    pub fn new(
        fonts: &Arc<FontStore>,
        look: &Look,
        (title_look, title): (&Look, &str),
        entries: &[String],
        spec: &PageSpec,
    ) -> Self {
        let width = spec.text_width();
        let title = (!title.trim().is_empty())
            .then(|| Block::new(fonts, title_look, width, &[(title, Align::Center)]));
        let gap = TITLE_GAP * look.size;
        let mut pages = Vec::new();
        let (mut from, mut y) = (0, title.as_ref().map_or(0.0, |t| t.height + gap));
        for (i, text) in entries.iter().enumerate() {
            let height = Entry::new(fonts, look, width, text).number_y + look.pitch;
            // A page takes one entry at least; a tall title may have it alone.
            if y + height > spec.text_height() && (i > from || (pages.is_empty() && y > 0.0)) {
                pages.push(from..i);
                (from, y) = (i, 0.0);
            }
            y += height;
        }
        pages.push(from..entries.len());
        Self { title, gap, pages }
    }

    /// How many pages it takes.
    pub fn pages(&self) -> usize {
        self.pages.len()
    }

    /// Page `at` of the contents, page `page` of the book (both from 0): one
    /// line per entry, the text, dots and the page number.
    pub fn place(
        &mut self,
        fonts: &Arc<FontStore>,
        look: &Look,
        entries: &[Heading],
        spec: &PageSpec,
        (at, page): (usize, usize),
        out: &mut Vec<Item>,
    ) {
        let (left, width) = (spec.text_left(page), spec.text_width());
        let mut y = spec.margin_top;
        if let Some(title) = self.title.as_mut().filter(|_| at == 0) {
            title.place(left, y, out);
            y += title.height + self.gap;
        }
        let range = self.pages.get(at).cloned().unwrap_or_default();
        for heading in entries.get(range).unwrap_or_default() {
            let top = y;
            let number = spec.number(heading.page).to_string();
            let mut entry = Entry::new(fonts, look, width, &heading.text);
            entry.title.place(left, y, out);
            let last = y + entry.number_y;
            if let Some(from) = entry.dots_from {
                let room = width
                    - from
                    - (Block::width_of(fonts, look, "a a") - Block::width_of(fonts, look, "aa"))
                    - Block::width_of(fonts, look, &number);
                dots(fonts, look, (left + from, last, room), out);
            }
            let mut end = Block::new(fonts, look, width, &[(&number, Align::End)]);
            end.place(left, last, out);
            y = last + look.pitch;
            out.push(Item::Link {
                rect: Rect {
                    x: left,
                    y: top,
                    width,
                    height: y - top,
                },
                page: heading.page,
                to: (spec.text_left(heading.page), heading.y),
            });
        }
    }
}

/// The first baseline below a paragraph's top, em.
fn edge_top(look: &Look) -> f32 {
    match look.line_box {
        LineBox::Edge { top } => top,
        LineBox::Centered => 0.0,
    }
}
