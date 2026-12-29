//! Cutting the galley (the rows with their lines) into pages.
//!
//! The rules, per page from the top:
//! - space above the first row is dropped; between two rows stands the larger
//!   of the one's `after` and the next one's `before`,
//! - a row splits between lines, each column by itself; a paragraph leaves at
//!   least `orphans` lines behind and takes at least `widows` along. A row
//!   starts on a page only if every column can, so the columns stay in step,
//! - `keep_together` rows and boxes do not split, `keep_with_next` rows do not
//!   end a page, `break_before` starts a page (`Right`: an odd one),
//! - a row with nothing to draw takes no height; its spacing stays, as in Typst,
//! - what cannot be kept (a row higher than the page) is split anyway.
//!
//! After an edit the pages are cut again from the first one that had looked at
//! a changed row, until a page begins where an old one did.

use std::sync::Arc;

use crate::document::RowState;
use crate::input::{BreakBefore, PageSpec};
use crate::layout::CellLines;

/// No document gets more pages: a size or margins that leave next to no room
/// would otherwise make thousands of nearly empty ones. A count of this many
/// means the rest was not paged.
pub const MAX_PAGES: usize = 4000;

/// Rounding room when something is fitted into the page.
const SLACK: f32 = 0.01;

/// Where a page begins: a row and, per column, the lines already set.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Cut {
    pub row: usize,
    pub from: Vec<u32>,
}

/// One row, or the part of it, on a page.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Item {
    pub row: usize,
    /// Its top, from the top of the text area.
    pub y: f32,
    /// Per column the lines shown here.
    pub lines: Vec<(u32, u32)>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Page {
    pub start: Cut,
    /// Empty on a page left blank before a right page.
    pub items: Vec<Item>,
    /// The last row looked at to end this page: a change before or at it can
    /// move the break. `usize::MAX` on the last page, which a row added at the
    /// end can change.
    seen: usize,
}

/// What a row looked like when the pages were cut.
#[derive(Debug, Clone)]
struct Seen {
    before: f32,
    after: f32,
    keep_with_next: bool,
    keep_together: bool,
    break_before: BreakBefore,
    height: Option<f32>,
    held: bool,
    /// Held, so that a new setting never has an old one's address.
    lines: Vec<Option<Arc<CellLines>>>,
}

impl Seen {
    fn of(row: &RowState, columns: usize) -> Self {
        Self {
            before: row.before,
            after: row.after,
            keep_with_next: row.keep_with_next,
            keep_together: row.keep_together,
            break_before: row.break_before,
            height: row.height,
            held: row.held,
            lines: (0..columns)
                .map(|c| row.cells.get(c)?.as_ref()?.lines.clone())
                .collect(),
        }
    }

    fn same(&self, other: &Self) -> bool {
        self.before == other.before
            && self.after == other.after
            && self.keep_with_next == other.keep_with_next
            && self.keep_together == other.keep_together
            && self.break_before == other.break_before
            && self.height == other.height
            && self.held == other.held
            && self.lines.len() == other.lines.len()
            && self
                .lines
                .iter()
                .zip(&other.lines)
                .all(|(a, b)| match (a, b) {
                    (Some(a), Some(b)) => Arc::ptr_eq(a, b),
                    (None, None) => true,
                    _ => false,
                })
    }
}

/// The pages of a document, kept up to date edit by edit.
#[derive(Clone, Debug)]
pub(crate) struct Pages {
    pub spec: PageSpec,
    pub pages: Vec<Page>,
    seen: Vec<Seen>,
}

impl Pages {
    pub fn new(spec: PageSpec) -> Self {
        Self {
            spec,
            pages: Vec::new(),
            seen: Vec::new(),
        }
    }

    /// Cuts again what changed since the last call. Every row must be laid out.
    /// Returns how many pages were cut anew.
    pub fn update(&mut self, rows: &[RowState], columns: usize) -> usize {
        let now: Vec<Seen> = rows.iter().map(|r| Seen::of(r, columns)).collect();
        let old = std::mem::replace(&mut self.seen, now);
        let prefix = old
            .iter()
            .zip(&self.seen)
            .take_while(|(a, b)| a.same(b))
            .count();
        if prefix == old.len() && prefix == self.seen.len() && !self.pages.is_empty() {
            return 0;
        }
        // Cut short at the limit: the old pages lack rows, so none is reused.
        if self.pages.len() >= MAX_PAGES {
            self.pages.clear();
        }
        let most = old.len().min(self.seen.len()) - prefix;
        let suffix = old
            .iter()
            .rev()
            .zip(self.seen.iter().rev())
            .take(most)
            .take_while(|(a, b)| a.same(b))
            .count();
        // New rows from `tail` on are old rows, moved by `shift`.
        let tail = self.seen.len() - suffix;
        let shift = self.seen.len() as isize - old.len() as isize;
        let restart = self
            .pages
            .iter()
            .position(|p| p.seen >= prefix)
            .unwrap_or(0);
        let mut rest = self.pages.split_off(restart);
        let right_breaks = self.seen[tail..]
            .iter()
            .any(|r| r.break_before == BreakBefore::Right);

        let mut cut = match rest.first() {
            // Another number of columns starts over.
            Some(page) if restart > 0 => page.start.clone(),
            _ => Cut {
                row: 0,
                from: vec![0; columns],
            },
        };
        let mut made = 0;
        while self.pages.len() < MAX_PAGES {
            if cut.row >= tail && made > 0 {
                let was = (cut.row as isize - shift) as usize;
                let at = rest.partition_point(|p| p.start.row < was);
                let found = rest[at..]
                    .iter()
                    .take_while(|p| p.start.row == was)
                    .position(|p| p.start.from == cut.from)
                    .map(|i| at + i);
                // Left and right must stay where a row asks for a right page.
                if let Some(at) = found
                    && (!right_breaks || (restart + at) % 2 == self.pages.len() % 2)
                {
                    let room = MAX_PAGES - self.pages.len();
                    for mut page in rest.drain(at..).take(room) {
                        page.start.row = (page.start.row as isize + shift) as usize;
                        if page.seen != usize::MAX {
                            page.seen = page.seen.saturating_add_signed(shift);
                        }
                        for item in &mut page.items {
                            item.row = (item.row as isize + shift) as usize;
                        }
                        self.pages.push(page);
                    }
                    return made;
                }
            }
            let left = self.spec.number(self.pages.len()).is_multiple_of(2);
            let wants_right = cut.from.iter().all(|f| *f == 0)
                && rows
                    .get(cut.row)
                    .is_some_and(|r| r.break_before == BreakBefore::Right);
            if left && wants_right {
                let seen = self.pages.last().map_or(0, |p| p.seen);
                self.pages.push(Page {
                    start: cut.clone(),
                    items: Vec::new(),
                    seen,
                });
                made += 1;
                continue;
            }
            let (page, next) = fill(&self.spec, rows, columns, cut);
            self.pages.push(page);
            made += 1;
            match next {
                Some(next) => cut = next,
                None => return made,
            }
        }
        made
    }

    /// The first page with (part of) the row.
    pub fn page_of(&self, row: usize) -> Option<usize> {
        let first = self
            .pages
            .partition_point(|p| p.start.row < row)
            .saturating_sub(1);
        self.pages
            .iter()
            .enumerate()
            .skip(first)
            .take_while(|(_, p)| p.start.row <= row)
            .find(|(_, p)| p.items.binary_search_by_key(&row, |i| i.row).is_ok())
            .map(|(n, _)| n)
    }

    /// The page and item that show `line` of a cell.
    pub fn find(&self, row: usize, column: usize, line: u32) -> Option<(usize, &Item)> {
        // The pages that may hold the row: from the last one starting before it.
        let first = self
            .pages
            .partition_point(|p| p.start.row < row)
            .saturating_sub(1);
        for (n, page) in self.pages.iter().enumerate().skip(first) {
            if page.start.row > row {
                break;
            }
            let at = page.items.partition_point(|i| i.row < row);
            if let Some(item) = page.items.get(at).filter(|i| i.row == row)
                && item
                    .lines
                    .get(column)
                    .is_some_and(|(from, to)| (*from..*to).contains(&line))
            {
                return Some((n, item));
            }
        }
        None
    }
}

/// A column's lines of one row, from the first not set yet.
struct Column<'a> {
    lines: &'a CellLines,
    from: usize,
}

impl Column<'_> {
    fn left(&self) -> usize {
        self.lines.lines.len() - self.from
    }

    /// Height of the next `count` lines.
    fn height(&self, count: usize) -> f32 {
        if count == 0 {
            return 0.0;
        }
        let lines = &self.lines.lines;
        self.lines.bottom(self.from + count - 1) - lines[self.from].top
    }

    /// How many of the next lines fit into `room`.
    fn fits(&self, room: f32) -> usize {
        (1..=self.left())
            .take_while(|n| self.height(*n) <= room + SLACK)
            .count()
    }

    /// How many lines to set here, given room for `fit` of them.
    fn split(&self, fit: usize, spec: &PageSpec) -> usize {
        let left = self.left();
        if fit >= left {
            return left;
        }
        let count = fit.min(left.saturating_sub(spec.widows as usize));
        if self.from == 0 && count < spec.orphans as usize {
            0
        } else {
            count
        }
    }
}

/// One page from `start`, and where the next one begins.
fn fill(spec: &PageSpec, rows: &[RowState], columns: usize, start: Cut) -> (Page, Option<Cut>) {
    let height = spec.text_height();
    let mut page = Page {
        start: start.clone(),
        items: Vec::new(),
        seen: usize::MAX,
    };
    let mut y = 0.0f32;
    let mut after = 0.0f32;
    let top = |row: usize| Cut {
        row,
        from: vec![0; columns],
    };
    for index in start.row..rows.len() {
        let row = &rows[index];
        let resumed = index == start.row;
        let cells: Vec<Option<Column>> = (0..columns)
            .map(|c| {
                let lines = row.cells.get(c)?.as_ref()?.lines.as_deref()?;
                let from = if resumed {
                    start.from.get(c).map_or(0, |f| *f as usize)
                } else {
                    0
                };
                Some(Column {
                    lines,
                    from: from.min(lines.lines.len()),
                })
            })
            .collect();
        let begins = cells.iter().flatten().all(|c| c.from == 0);
        if begins && !page.items.is_empty() && row.break_before != BreakBefore::None {
            page.seen = index;
            return (page, Some(top(index)));
        }
        let gap = if page.items.is_empty() {
            0.0
        } else {
            after.max(row.before)
        };
        let room = height - y - gap;
        let blank =
            !row.held && row.height.is_none() && cells.iter().flatten().all(|c| c.lines.is_blank());
        let tall = match row.height {
            Some(height) => height,
            None if blank => 0.0,
            None => cells
                .iter()
                .flatten()
                .map(|c| c.height(c.left()))
                .fold(0.0f32, f32::max),
        };
        let done = |c: &Option<Column>, count: usize| match c {
            Some(c) => (c.from as u32, (c.from + count) as u32),
            None => (0, 0),
        };
        if tall <= room + SLACK || blank {
            page.items.push(Item {
                row: index,
                // A row without height has room even at the very end.
                y: (y + gap).min(height),
                lines: cells
                    .iter()
                    .map(|c| done(c, c.as_ref().map_or(0, Column::left)))
                    .collect(),
            });
            y += gap + tall;
            after = row.after;
            continue;
        }

        let mut counts: Vec<usize> = cells
            .iter()
            .map(|c| c.as_ref().map_or(0, |c| c.split(c.fits(room), spec)))
            .collect();
        let stuck = cells
            .iter()
            .zip(&counts)
            .any(|(c, n)| *n == 0 && c.as_ref().is_some_and(|c| c.left() > 0));
        page.seen = index;
        if page.items.is_empty() {
            // Nowhere else to go: at least one line of every column is set.
            for (count, c) in counts.iter_mut().zip(&cells) {
                if let Some(c) = c
                    && *count == 0
                {
                    *count = c.fits(room).max(1).min(c.left());
                }
            }
        } else if stuck || row.keep_together || row.height.is_some() {
            // The row moves on, with the rows that must not end a page.
            let mut first = index;
            while first > start.row && rows[first - 1].keep_with_next {
                first -= 1;
            }
            if first == start.row {
                first = index;
            }
            page.items.retain(|i| i.row < first);
            return (page, Some(top(first)));
        }
        page.items.push(Item {
            row: index,
            y: y + gap,
            lines: cells
                .iter()
                .zip(&counts)
                .map(|(c, n)| done(c, *n))
                .collect(),
        });
        let from: Vec<u32> = page
            .items
            .last()
            .map_or_else(Vec::new, |i| i.lines.iter().map(|(_, to)| *to).collect());
        let finished = cells
            .iter()
            .zip(&counts)
            .all(|(c, n)| c.as_ref().is_none_or(|c| c.left() == *n));
        if !finished {
            return (page, Some(Cut { row: index, from }));
        }
        // Whether anything follows is part of what ends this page.
        if index + 1 < rows.len() {
            page.seen = index + 1;
            return (page, Some(top(index + 1)));
        }
        page.seen = usize::MAX;
        return (page, None);
    }
    (page, None)
}
