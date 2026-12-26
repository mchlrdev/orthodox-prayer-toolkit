//! What the editing model types into: the editor's one endless page, or the
//! print view's book. Both set their text with the same `Document`.

use std::collections::HashSet;
use std::ops::{Deref, DerefMut};

use prayer_pdf::{Book, PrintInput, PrintRow};
use prayer_typeset::{Cell, Column, Document, FontStore, StyledCell, StyledSpan};

use crate::protocol::{RowData, Run, RunKind};
use std::sync::Arc;

pub enum Paper {
    Galley(Box<Document>),
    Pages(Box<Book>),
}

impl Deref for Paper {
    type Target = Document;
    fn deref(&self) -> &Document {
        match self {
            Paper::Galley(document) => document,
            Paper::Pages(book) => book.body(),
        }
    }
}

impl DerefMut for Paper {
    fn deref_mut(&mut self) -> &mut Document {
        match self {
            Paper::Galley(document) => document,
            Paper::Pages(book) => book.body_mut(),
        }
    }
}

impl Paper {
    pub fn galley(fonts: Arc<FontStore>) -> Self {
        let columns = vec![Column { x: 0.0, width: 1.0 }];
        Paper::Galley(Box::new(Document::new(fonts, columns)))
    }

    pub fn pages(fonts: Arc<FontStore>) -> Self {
        Paper::Pages(Box::new(Book::new(fonts)))
    }

    pub fn book(&self) -> Option<&Book> {
        match self {
            Paper::Pages(book) => Some(book),
            Paper::Galley(_) => None,
        }
    }

    pub fn book_mut(&mut self) -> Option<&mut Book> {
        match self {
            Paper::Pages(book) => Some(book),
            Paper::Galley(_) => None,
        }
    }

    /// The pages follow a change of their text.
    pub fn settle(&mut self) {
        if let Paper::Pages(book) = self {
            book.recount();
        }
    }
}

/// The rows of a print input that take the caret, as the model holds them:
/// Blocks, not the title and not the boxes of inserts.
pub fn rows_of<'a>(
    input: &'a PrintInput,
    lines: &'a HashSet<String>,
) -> impl Iterator<Item = RowData> + 'a {
    input
        .rows
        .iter()
        .filter(|r| r.row.id != "@title" && r.row.height.is_none() && !r.row.cells.is_empty())
        .map(|print| RowData {
            id: print.row.id.clone(),
            line_mode: lines.contains(&print.row.id),
            cells: print.row.cells.iter().map(runs_of_cell).collect(),
            ..RowData::default()
        })
}

fn runs_of_cell(cell: &Option<StyledCell>) -> Vec<Run> {
    cell.iter()
        .flat_map(|c| &c.spans)
        .map(|span| Run {
            t: if span.note {
                RunKind::Note
            } else {
                RunKind::Text
            },
            v: span.text.clone(),
        })
        .collect()
}

pub fn print_row<'a>(input: &'a PrintInput, row: &str) -> Option<&'a PrintRow> {
    input.rows.iter().find(|r| r.row.id == row)
}

/// A cell of the page with the text being typed: the printed look, and the
/// hyphenation of what the typing left alone.
pub fn typed_cell(printed: &StyledCell, runs: &[Run]) -> Cell {
    let old: Vec<u16> = printed
        .spans
        .iter()
        .flat_map(|s| s.text.encode_utf16())
        .collect();
    let new: Vec<u16> = runs.iter().flat_map(|r| r.v.encode_utf16()).collect();
    let prefix = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
    let suffix = old
        .iter()
        .rev()
        .zip(new.iter().rev())
        .take(old.len().min(new.len()) - prefix)
        .take_while(|(a, b)| a == b)
        .count();
    let mut at = 0;
    let mut breaks = Vec::new();
    for span in &printed.spans {
        for b in &span.breaks {
            let b = at + *b as usize;
            if b < prefix {
                breaks.push(b);
            } else if b > old.len() - suffix {
                breaks.push(b + new.len() - old.len());
            }
        }
        at += span.text.encode_utf16().count();
    }
    let mut start = 0;
    let spans = runs
        .iter()
        .map(|run| {
            let end = start + run.v.encode_utf16().count();
            let own = breaks
                .iter()
                .filter(|b| **b > start && **b < end)
                .map(|b| (*b - start) as u32)
                .collect();
            start = end;
            StyledSpan {
                text: run.v.clone(),
                note: run.t == RunKind::Note,
                breaks: own,
            }
        })
        .collect();
    StyledCell {
        look: printed.look.clone(),
        speaker: printed.speaker.clone(),
        spans,
    }
    .compose()
}
