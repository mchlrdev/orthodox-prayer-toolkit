//! Pointer and caret: from points to text positions and back, caret movement
//! and selections. Positions count UTF-16 code units, as Core does.

use std::ops::Range;

use unicode_segmentation::UnicodeSegmentation;

use crate::document::{CellState, Document};
use crate::layout::Line;
use crate::view::Rect;

/// Which of two places an offset at a line wrap means.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Affinity {
    /// The start of the line that begins at the offset.
    #[default]
    Downstream,
    /// The end of the line that ends at the offset.
    Upstream,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Position {
    /// Row (Block) id.
    pub row: String,
    pub column: usize,
    /// UTF-16 code units into [`Document::cell_text`].
    pub offset: usize,
    pub affinity: Affinity,
}

impl Position {
    pub fn new(row: impl Into<String>, column: usize, offset: usize) -> Self {
        Self {
            row: row.into(),
            column,
            offset,
            affinity: Affinity::Downstream,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Movement {
    Left,
    Right,
    Up,
    Down,
    WordLeft,
    WordRight,
    LineStart,
    LineEnd,
    DocumentStart,
    DocumentEnd,
}

/// Where a movement went. `goal_x` is to be passed on to the next Up or Down,
/// so the caret keeps its column over short lines.
#[derive(Debug, Clone, PartialEq)]
pub struct Moved {
    pub position: Position,
    pub goal_x: Option<f32>,
}

/// The line of a byte offset.
fn line_of(lines: &[Line], at: usize, affinity: Affinity) -> usize {
    let at = at as u32;
    for (i, line) in lines.iter().enumerate() {
        if at < line.end {
            return i;
        }
        if at == line.end && (!line.wraps || affinity == Affinity::Upstream) {
            return i;
        }
    }
    lines.len() - 1
}

/// Caret x of a byte offset on a line, relative to the column.
fn x_of(line: &Line, at: usize) -> f32 {
    let at = at as u32;
    if let Some(stop) = line.stops.iter().find(|s| s.start == at) {
        return stop.leading();
    }
    if let Some(stop) = line.stops.iter().find(|s| s.end == at) {
        return stop.trailing();
    }
    if let Some(stop) = line.stops.iter().find(|s| s.start < at && at < s.end) {
        return stop.leading();
    }
    if line.rtl {
        line.x + line.width
    } else {
        line.x
    }
}

/// The byte offset at `x` on a line.
fn offset_at(line: &Line, x: f32) -> (usize, Affinity) {
    let distance = |s: &&crate::layout::Stop| {
        if x < s.x0 {
            s.x0 - x
        } else if x > s.x1 {
            x - s.x1
        } else {
            0.0
        }
    };
    let Some(stop) = line
        .stops
        .iter()
        .min_by(|a, b| distance(a).total_cmp(&distance(b)))
    else {
        return (line.start as usize, Affinity::Downstream);
    };
    let first_half = x - stop.x0 < stop.x1 - x;
    let offset = if first_half != stop.rtl {
        stop.start
    } else {
        stop.end
    };
    let affinity = if offset == line.end && line.wraps {
        Affinity::Upstream
    } else {
        Affinity::Downstream
    };
    (offset as usize, affinity)
}

/// Where the caret shows on a line, with the offset there. A wrapped line's
/// end belongs to the next line.
fn caret_places(line: &Line) -> impl Iterator<Item = (f32, usize)> + '_ {
    let empty = line.stops.is_empty().then_some(line.start);
    line.stops
        .iter()
        .flat_map(|s| [s.start, s.end])
        .chain(empty)
        .filter(|o| !(line.wraps && *o == line.end))
        .map(|o| (x_of(line, o as usize), o as usize))
}

struct Found<'a> {
    cell: &'a CellState,
    lines: &'a [Line],
    /// The offset in bytes.
    at: usize,
    line: usize,
}

impl Document {
    /// The laid out cell of a position.
    fn find(&mut self, position: &Position) -> Option<(usize, Found<'_>)> {
        let row = self.row_index(&position.row)?;
        self.ensure_row(row);
        let cell = self.rows[row].cells.get(position.column)?.as_ref()?;
        let lines = &cell.lines.as_ref()?.lines;
        let at = cell.text.utf8(position.offset);
        let line = line_of(lines, at, position.affinity);
        Some((
            row,
            Found {
                cell,
                lines,
                at,
                line,
            },
        ))
    }

    fn position(
        &self,
        row: usize,
        column: usize,
        byte: usize,
        affinity: Affinity,
    ) -> Option<Position> {
        let state = &self.rows[row];
        let cell = state.cells.get(column)?.as_ref()?;
        Some(Position {
            row: state.id.clone(),
            column,
            offset: cell.text.utf16(byte),
            affinity,
        })
    }

    /// The position nearest to a point of the endless page.
    pub fn hit(&mut self, x: f32, y: f32) -> Option<Position> {
        self.hit_page(0, x, y)
    }

    /// The position nearest to a point of page `page` (from 0).
    pub fn hit_page(&mut self, page: usize, x: f32, y: f32) -> Option<Position> {
        let (row, column, spot) = self.cell_at(page, x, y)?;
        let (x, y) = (x - spot.x, y - spot.y);
        let lines = &self.rows[row].cells[column].as_ref()?.lines.as_ref()?.lines;
        let lines = &lines[spot.lines];
        let line = lines
            .iter()
            .find(|l| y < l.top + l.height)
            .or_else(|| lines.last())?;
        let (byte, affinity) = offset_at(line, x);
        self.position(row, column, byte, affinity)
    }

    /// The caret: a zero width rectangle as high as its line.
    pub fn caret(&mut self, position: &Position) -> Option<Rect> {
        self.caret_on_page(position).map(|(_, rect)| rect)
    }

    /// The caret and the page it shows on (from 0).
    pub fn caret_on_page(&mut self, position: &Position) -> Option<(usize, Rect)> {
        let (row, found) = self.find(position)?;
        let index = found.line;
        let line = &found.lines[index];
        let (x, top, height) = (x_of(line, found.at), line.top, line.height);
        let spot = self.spot(row, position.column, index)?;
        let rect = Rect {
            x: spot.x + x,
            y: spot.y + top,
            width: 0.0,
            height,
        };
        Some((spot.page, rect))
    }

    /// The next row above or below with a cell in `column`.
    fn neighbour(&self, row: usize, column: usize, down: bool) -> Option<usize> {
        let has = |i: &usize| self.rows[*i].cells.get(column).is_some_and(Option::is_some);
        if down {
            (row + 1..self.rows.len()).find(has)
        } else {
            (0..row).rev().find(has)
        }
    }

    pub fn move_caret(
        &mut self,
        position: &Position,
        movement: Movement,
        goal_x: Option<f32>,
    ) -> Option<Moved> {
        let column = position.column;
        let place = *self.columns.get(column)?;
        let (row, found) = self.find(position)?;
        let (at, index, count) = (found.at, found.line, found.lines.len());
        let line = &found.lines[index];
        let rtl = line.rtl;
        let text_len = found.cell.text.text.len();
        let moved = |position: Position| {
            Some(Moved {
                position,
                goal_x: None,
            })
        };

        match movement {
            Movement::Up | Movement::Down => {
                let down = movement == Movement::Down;
                let x = goal_x.unwrap_or_else(|| place.x + x_of(line, at));
                let next = if down {
                    (index + 1 < count).then_some(index + 1)
                } else {
                    index.checked_sub(1)
                };
                let (row, byte, affinity) = match next {
                    Some(n) => {
                        let (byte, affinity) = offset_at(&found.lines[n], x - place.x);
                        (row, byte, affinity)
                    }
                    None => match self.neighbour(row, column, down) {
                        Some(other) => {
                            self.ensure_row(other);
                            let lines = &self.rows[other].cells[column]
                                .as_ref()?
                                .lines
                                .as_ref()?
                                .lines;
                            let line = if down { lines.first() } else { lines.last() }?;
                            let (byte, affinity) = offset_at(line, x - place.x);
                            (other, byte, affinity)
                        }
                        // Past the first or last line: to the very start or end.
                        None => (row, if down { text_len } else { 0 }, Affinity::Downstream),
                    },
                };
                Some(Moved {
                    position: self.position(row, column, byte, affinity)?,
                    goal_x: Some(x),
                })
            }
            Movement::Left | Movement::Right => {
                let right = movement == Movement::Right;
                let x = x_of(line, at);
                // The nearest place on this line where the caret would show on that side.
                let beside = caret_places(line)
                    .filter(|(sx, o)| {
                        *o != at
                            && if right {
                                *sx > x + 0.01
                            } else {
                                *sx < x - 0.01
                            }
                    })
                    .min_by(|a, b| {
                        (a.0 - x)
                            .abs()
                            .total_cmp(&(b.0 - x).abs())
                            .then(a.1.cmp(&b.1))
                    });
                if let Some((_, byte)) = beside {
                    return moved(self.position(row, column, byte, Affinity::Downstream)?);
                }
                // Past the line's side: on to the near side of the next line in
                // reading order.
                let forward = right != rtl;
                let near = |line: &Line| {
                    let places = caret_places(line);
                    let side = |a: &(f32, usize), b: &(f32, usize)| a.0.total_cmp(&b.0);
                    if right {
                        places.min_by(side)
                    } else {
                        places.max_by(side)
                    }
                    .map_or(line.start as usize, |p| p.1)
                };
                let next = if forward {
                    (index + 1 < count).then_some(index + 1)
                } else {
                    index.checked_sub(1)
                };
                if let Some(n) = next {
                    let byte = near(&found.lines[n]);
                    return moved(self.position(row, column, byte, Affinity::Downstream)?);
                }
                let Some(other) = self.neighbour(row, column, forward) else {
                    return moved(position.clone());
                };
                self.ensure_row(other);
                let lines = &self.rows[other].cells[column]
                    .as_ref()?
                    .lines
                    .as_ref()?
                    .lines;
                let byte = near(if forward { lines.first() } else { lines.last() }?);
                moved(self.position(other, column, byte, Affinity::Downstream)?)
            }
            Movement::WordLeft | Movement::WordRight => {
                let forward = (movement == Movement::WordRight) != rtl;
                let text = &found.cell.text.text;
                let byte = if forward {
                    text.unicode_word_indices()
                        .map(|(i, w)| i + w.len())
                        .find(|end| *end > at)
                } else {
                    text.unicode_word_indices()
                        .map(|(i, _)| i)
                        .rfind(|start| *start < at)
                };
                if let Some(byte) = byte {
                    return moved(self.position(row, column, byte, Affinity::Downstream)?);
                }
                let edge = if forward { text_len } else { 0 };
                if at != edge {
                    return moved(self.position(row, column, edge, Affinity::Downstream)?);
                }
                let Some(other) = self.neighbour(row, column, forward) else {
                    return moved(position.clone());
                };
                let end = self.rows[other].cells[column].as_ref()?.text.text.len();
                moved(self.position(
                    other,
                    column,
                    if forward { 0 } else { end },
                    Affinity::Downstream,
                )?)
            }
            Movement::LineStart => {
                let byte = line.start as usize;
                moved(self.position(row, column, byte, Affinity::Downstream)?)
            }
            Movement::LineEnd => {
                let mut byte = line.end as usize;
                let text = &found.cell.text.text;
                if text[..byte].ends_with('\n') {
                    byte -= 1;
                }
                let affinity = if line.wraps {
                    Affinity::Upstream
                } else {
                    Affinity::Downstream
                };
                moved(self.position(row, column, byte, affinity)?)
            }
            Movement::DocumentStart => {
                let first = (0..self.rows.len())
                    .find(|&i| self.rows[i].cells.get(column).is_some_and(Option::is_some))?;
                moved(self.position(first, column, 0, Affinity::Downstream)?)
            }
            Movement::DocumentEnd => {
                let last = (0..self.rows.len())
                    .rfind(|&i| self.rows[i].cells.get(column).is_some_and(Option::is_some))?;
                let end = self.rows[last].cells[column].as_ref()?.text.text.len();
                moved(self.position(last, column, end, Affinity::Downstream)?)
            }
        }
    }

    /// The line of a position and how many lines its cell has.
    pub fn line_of(&mut self, position: &Position) -> Option<(usize, usize)> {
        let (_, found) = self.find(position)?;
        Some((found.line, found.lines.len()))
    }

    /// The caret's x in the columns' own coordinates, wherever the line shows:
    /// what Up and Down keep.
    pub fn goal_x(&mut self, position: &Position) -> Option<f32> {
        let place = *self.columns.get(position.column)?;
        let (_, found) = self.find(position)?;
        Some(place.x + x_of(&found.lines[found.line], found.at))
    }

    /// The position nearest `x` (as of [`Self::goal_x`]) on line `line` of a cell.
    pub fn hit_line(&mut self, row: &str, column: usize, line: usize, x: f32) -> Option<Position> {
        let place = *self.columns.get(column)?;
        let index = self.row_index(row)?;
        self.ensure_row(index);
        let lines = &self.rows[index]
            .cells
            .get(column)?
            .as_ref()?
            .lines
            .as_ref()?
            .lines;
        let (byte, affinity) = offset_at(lines.get(line)?, x - place.x);
        self.position(index, column, byte, affinity)
    }

    /// The position in one cell nearest to a point of page `page`: above the
    /// cell its start, below its end, as dragging past a browser's cell.
    pub fn hit_cell(
        &mut self,
        page: usize,
        row: &str,
        column: usize,
        x: f32,
        y: f32,
    ) -> Option<Position> {
        let index = self.row_index(row)?;
        let place = *self.columns.get(column)?;
        let spots = self.spots(index, column);
        let cell = self.rows[index].cells.get(column)?.as_ref()?;
        let lines = &cell.lines.as_ref()?.lines;
        let (start, end) = (0, cell.text.text.len());
        let Some(spot) = spots.iter().find(|s| s.page == page) else {
            // The cell lies on other pages: before or after this one.
            let before = spots.last().is_some_and(|s| s.page < page);
            return self.position(
                index,
                column,
                if before { end } else { start },
                Affinity::Downstream,
            );
        };
        let shown = &lines[spot.lines.clone()];
        let local = y - spot.y;
        let (first, last) = (shown.first()?, shown.last()?);
        if local < first.top && spot.lines.start == 0 {
            return self.position(index, column, start, Affinity::Downstream);
        }
        if local >= last.top + last.height && spot.lines.end == lines.len() {
            return self.position(index, column, end, Affinity::Downstream);
        }
        let line = shown
            .iter()
            .find(|l| local < l.top + l.height)
            .unwrap_or(last);
        let x = (x - spot.x).clamp(0.0, (place.width - 0.01).max(0.0));
        let (byte, affinity) = offset_at(line, x);
        self.position(index, column, byte, affinity)
    }

    /// The word (or the space, or the mark) at a position, for double clicks.
    pub fn word_at(&mut self, position: &Position) -> Option<(Position, Position)> {
        let (row, found) = self.find(position)?;
        let (at, text) = (found.at, &found.cell.text.text);
        let (start, word) = text
            .split_word_bound_indices()
            .take_while(|(i, _)| *i <= at)
            .last()
            .unwrap_or((0, ""));
        let end = start + word.len();
        Some((
            self.position(row, position.column, start, Affinity::Downstream)?,
            self.position(row, position.column, end, Affinity::Upstream)?,
        ))
    }

    /// Highlight rectangles of the text between two positions of one column on
    /// the endless page, for the lines between `y0` and `y1` only when given.
    pub fn selection_rects(
        &mut self,
        anchor: &Position,
        focus: &Position,
        visible: Option<(f32, f32)>,
    ) -> Vec<Rect> {
        // Rows out of sight need no layout for a long selection.
        let shown = visible.map(|(y0, y1)| self.layout_range(y0, y1));
        self.selected(anchor, focus, shown)
            .into_iter()
            .map(|(_, rect)| rect)
            .collect()
    }

    /// The same with the page (from 0) of each rectangle.
    pub fn selection_on_pages(
        &mut self,
        anchor: &Position,
        focus: &Position,
    ) -> Vec<(usize, Rect)> {
        self.selected(anchor, focus, None)
    }

    fn selected(
        &mut self,
        anchor: &Position,
        focus: &Position,
        only: Option<Range<usize>>,
    ) -> Vec<(usize, Rect)> {
        let column = anchor.column;
        if column >= self.columns.len() {
            return Vec::new();
        }
        let (Some(a), Some(b)) = (self.row_index(&anchor.row), self.row_index(&focus.row)) else {
            return Vec::new();
        };
        let ((mut first, mut from), (mut last, mut to)) = ((a, anchor.offset), (b, focus.offset));
        if (first, from) > (last, to) {
            std::mem::swap(&mut first, &mut last);
            std::mem::swap(&mut from, &mut to);
        }
        let mut out = Vec::new();
        for row in first..=last {
            if only.as_ref().is_some_and(|r| !r.contains(&row)) {
                continue;
            }
            let spots = self.spots(row, column);
            let Some(Some(cell)) = self.rows[row].cells.get(column) else {
                continue;
            };
            let Some(lines) = &cell.lines else { continue };
            let from = if row == first {
                cell.text.utf8(from)
            } else {
                0
            } as u32;
            let to = if row == last {
                cell.text.utf8(to)
            } else {
                cell.text.text.len()
            } as u32;
            for spot in spots {
                for line in &lines.lines[spot.lines.clone()] {
                    let mut spans: Vec<(f32, f32)> = Vec::new();
                    for stop in line.stops.iter().filter(|s| s.start >= from && s.end <= to) {
                        match spans.last_mut() {
                            Some(last) if stop.x0 - last.1 < 0.5 => last.1 = last.1.max(stop.x1),
                            _ => spans.push((stop.x0, stop.x1)),
                        }
                    }
                    out.extend(spans.into_iter().map(|(x0, x1)| {
                        let rect = Rect {
                            x: spot.x + x0,
                            y: spot.y + line.top,
                            width: x1 - x0,
                            height: line.height,
                        };
                        (spot.page, rect)
                    }));
                }
            }
        }
        out
    }
}
