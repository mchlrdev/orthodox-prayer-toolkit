//! What shows: positioned glyphs, and the same content as words ready to draw.
//!
//! A shell that draws text with its platform uses [`Piece`]s (one `fillText`
//! each, at the given place); glyph runs serve where it must draw outlines.

use std::ops::Range;
use std::sync::Arc;

use unicode_normalization::char::is_combining_mark;

use crate::document::{CellState, Document};
use crate::fonts::{FaceId, FontFace, FontStore};
use crate::layout::{COMPOSING, HYPHEN, Line, LineGlyph, RTL, SMALL_CAPS, SPACE, TRACKED};
use crate::shape::{Display, SOFT_HYPHEN, is_breaking_space};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Glyph {
    pub id: u16,
    /// Origin on the baseline.
    pub x: f32,
    pub y: f32,
    /// The text it stands for (UTF-16 offsets in the cell); empty for a
    /// speaker label or an added hyphen.
    pub start: u32,
    pub end: u32,
    /// The characters it draws, as bytes of [`GlyphRun::text`]: what copying
    /// and searching see, labels and added hyphens included. Glyphs of one
    /// cluster share them.
    pub from: u32,
    pub to: u32,
}

/// Glyphs of one face, size and colour on one line.
#[derive(Debug, Clone, PartialEq)]
pub struct GlyphRun {
    pub face: FaceId,
    pub size: f32,
    /// The colour key of the input.
    pub color: Arc<str>,
    pub row: usize,
    pub column: usize,
    /// Text of the input method, not committed yet: underline it.
    pub composing: bool,
    /// The line's baseline; a glyph's `y` may lie off it (marks).
    pub baseline: f32,
    /// The cell's text as shown (labels, capitals), and a soft hyphen for
    /// added hyphens, so that copying and searching find the word whole. The
    /// glyphs' `from..to` point into it.
    pub text: Arc<str>,
    pub glyphs: Vec<Glyph>,
}

/// A word, or with letter spacing a single letter: draw `text` with this font
/// so that it starts at `x`. It ends at white space, at a change of font,
/// colour or direction, and at the line end.
#[derive(Debug, Clone, PartialEq)]
pub struct Piece {
    /// In reading order. Arabic letters that join a neighbouring piece carry a
    /// zero width joiner, so they keep their joined form. A letter the face only
    /// has in parts is spelled in parts: a platform would take another font.
    pub text: String,
    /// The text it stands for (UTF-16 offsets in the cell); empty for a
    /// speaker label or an added hyphen.
    pub start: u32,
    pub end: u32,
    /// Left edge, also of right to left text.
    pub x: f32,
    pub baseline: f32,
    pub width: f32,
    pub face: FaceId,
    pub family: Arc<str>,
    pub size: f32,
    /// Of the face, never asking for more than it has.
    pub weight: u16,
    pub italic: bool,
    pub small_caps: bool,
    pub color: Arc<str>,
    pub rtl: bool,
    pub composing: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LineRect {
    pub top: f32,
    pub height: f32,
    pub baseline: f32,
}

/// One cell, in coordinates of its own: (0, 0) is its column's left edge at the
/// top of its text. On a page only the lines shown there, with `y` so that
/// `y + line.top` is their place.
#[derive(Debug, Clone, PartialEq)]
pub struct CellView {
    /// Where that origin lies in the document.
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub lines: Vec<LineRect>,
    pub pieces: Vec<Piece>,
    pub runs: Vec<GlyphRun>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RowBox {
    pub id: String,
    pub index: usize,
    pub top: f32,
    pub height: f32,
    /// False while the row is not laid out: the height is an estimate.
    pub exact: bool,
    pub marker: Option<Arc<str>>,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct View {
    pub rows: Vec<RowBox>,
    pub runs: Vec<GlyphRun>,
}

/// Where a cell's glyphs go and what they belong to.
struct Placement {
    x: f32,
    y: f32,
    row: usize,
    column: usize,
}

fn colors_of(cell: &CellState) -> Vec<Arc<str>> {
    cell.shaped
        .as_ref()
        .map(|s| {
            s.shaped
                .colors
                .iter()
                .map(|c| Arc::from(c.as_str()))
                .collect()
        })
        .unwrap_or_default()
}

/// The text the glyphs of a cell stand for ([`GlyphRun::text`]).
fn shown_text(cell: &CellState) -> Arc<str> {
    let display = cell.shaped.as_ref().map(|s| s.shaped.display.text.as_str());
    format!("{}{SOFT_HYPHEN}", display.unwrap_or_default()).into()
}

fn push_runs(
    runs: &mut Vec<GlyphRun>,
    cell: &CellState,
    text: &Arc<str>,
    colors: &[Arc<str>],
    line: &Line,
    at: &Placement,
) {
    let baseline = at.y + line.baseline;
    for g in &line.glyphs {
        let composing = g.flags & COMPOSING != 0;
        let color = &colors[g.color as usize];
        let glyph = Glyph {
            id: g.id,
            x: at.x + g.x,
            y: baseline + g.dy,
            start: cell.text.utf16(g.start as usize) as u32,
            end: cell.text.utf16(g.end as usize) as u32,
            from: if g.flags & HYPHEN != 0 {
                (text.len() - SOFT_HYPHEN.len_utf8()) as u32
            } else {
                g.from
            },
            to: if g.flags & HYPHEN != 0 {
                text.len() as u32
            } else {
                g.to
            },
        };
        match runs.last_mut() {
            Some(run)
                if run.row == at.row
                    && run.column == at.column
                    && run.face == g.face
                    && run.size == g.size
                    && run.composing == composing
                    && run.baseline == baseline
                    && Arc::ptr_eq(&run.color, color) =>
            {
                run.glyphs.push(glyph);
            }
            _ => runs.push(GlyphRun {
                face: g.face,
                size: g.size,
                color: color.clone(),
                row: at.row,
                column: at.column,
                composing,
                baseline,
                text: text.clone(),
                glyphs: vec![glyph],
            }),
        }
    }
}

/// Arabic letters that connect to the letter after them.
fn joins_forward(c: char) -> bool {
    joinable(c)
        && !matches!(c,
            '\u{622}'..='\u{625}' | '\u{627}' | '\u{629}' | '\u{62f}'..='\u{632}' | '\u{648}'
            | '\u{671}'..='\u{677}' | '\u{688}'..='\u{699}' | '\u{6c0}' | '\u{6c3}'..='\u{6cb}'
            | '\u{6cd}' | '\u{6cf}' | '\u{6d2}'..='\u{6d5}' | '\u{6ee}' | '\u{6ef}')
}

/// Arabic letters that connect to the letter before them.
fn joinable(c: char) -> bool {
    matches!(c, '\u{620}' | '\u{622}'..='\u{64a}' | '\u{66e}'..='\u{66f}' | '\u{671}'..='\u{6d3}' | '\u{6d5}' | '\u{6ee}'..='\u{6ef}' | '\u{6fa}'..='\u{6fc}')
}

/// Do the letters around a cut connect?
fn joined(before: &str, after: &str) -> bool {
    let left = before.chars().rev().find(|c| !is_combining_mark(*c));
    let right = after.chars().find(|c| !is_combining_mark(*c));
    left.is_some_and(joins_forward) && right.is_some_and(joinable)
}

/// Builds the pieces of one cell.
struct Pieces<'a> {
    fonts: &'a FontStore,
    display: &'a Display,
    cell: &'a CellState,
    colors: &'a [Arc<str>],
    faces: Vec<(FaceId, Arc<FontFace>, Arc<str>)>,
    out: Vec<Piece>,
}

/// The glyphs gathered for one piece.
struct Open {
    first: LineGlyph,
    last: LineGlyph,
    from: u32,
    to: u32,
    /// In the source text (UTF-8).
    start: u32,
    end: u32,
    x: f32,
    width: f32,
}

impl Pieces<'_> {
    fn takes(open: &Open, g: &LineGlyph) -> bool {
        let last = &open.last;
        let same_cluster = g.from == last.from && g.flags & HYPHEN == 0;
        let next_in_text = if g.flags & RTL != 0 {
            g.to == last.from
        } else {
            g.from == last.to
        };
        g.face == last.face
            && g.size == last.size
            && g.color == last.color
            && g.flags == last.flags
            && (same_cluster || (g.flags & (TRACKED | HYPHEN) == 0 && next_in_text))
    }

    fn line(&mut self, line: &Line) {
        let mut open: Option<Open> = None;
        for g in &line.glyphs {
            let blank = g.flags & HYPHEN == 0
                && (g.flags & SPACE != 0
                    || self.display.text[g.from as usize..g.to as usize]
                        .chars()
                        .all(is_breaking_space));
            if blank {
                self.close(open.take(), line.baseline);
                continue;
            }
            match &mut open {
                Some(open) if Self::takes(open, g) => {
                    open.last = *g;
                    open.from = open.from.min(g.from);
                    open.to = open.to.max(g.to);
                    open.start = open.start.min(g.start);
                    open.end = open.end.max(g.end);
                    open.width += g.advance;
                }
                _ => {
                    self.close(open.take(), line.baseline);
                    open = Some(Open {
                        first: *g,
                        last: *g,
                        from: g.from,
                        to: g.to,
                        start: g.start,
                        end: g.end,
                        x: g.x - g.dx,
                        width: g.advance,
                    });
                }
            }
        }
        self.close(open, line.baseline);
    }

    fn close(&mut self, open: Option<Open>, baseline: f32) {
        let Some(open) = open else { return };
        let g = open.first;
        let rtl = g.flags & RTL != 0;
        let text = if g.flags & HYPHEN != 0 {
            "-".to_owned()
        } else {
            let (from, to) = (open.from as usize, open.to as usize);
            let all = &self.display.text;
            let inner: String = all[from..to]
                .chars()
                .filter(|c| *c != SOFT_HYPHEN)
                .collect();
            let before = joined(&all[..from], &all[from..to]);
            let after = joined(&all[from..to], &all[to..]);
            match (before, after) {
                (false, false) => inner,
                (before, after) => {
                    let joiner = |on: bool| if on { "\u{200d}" } else { "" };
                    format!("{}{inner}{}", joiner(before), joiner(after))
                }
            }
        };
        let i = match self.faces.iter().position(|(id, ..)| *id == g.face) {
            Some(i) => i,
            None => {
                let face = self.fonts.face(g.face);
                let family = Arc::from(face.family.as_str());
                self.faces.push((g.face, face, family));
                self.faces.len() - 1
            }
        };
        let (_, face, family) = &self.faces[i];
        self.out.push(Piece {
            text: face.spelled(text),
            start: self.cell.text.utf16(open.start as usize) as u32,
            end: self.cell.text.utf16(open.end as usize) as u32,
            x: open.x,
            baseline,
            width: open.width,
            face: g.face,
            family: family.clone(),
            size: g.size,
            weight: face.weight,
            italic: face.italic,
            small_caps: g.flags & SMALL_CAPS != 0,
            color: self.colors[g.color as usize].clone(),
            rtl,
            composing: g.flags & COMPOSING != 0,
        });
    }
}

impl Document {
    fn row_box(&self, index: usize, top: f32, bottom: f32) -> RowBox {
        let row = &self.rows[index];
        RowBox {
            id: row.id.clone(),
            index,
            top,
            height: bottom - top,
            exact: row.laid_out(&self.columns),
            marker: row.marker.clone(),
        }
    }

    /// Every row's place, without laying anything out: what a shell needs for
    /// the scroll height and to know which rows to ask for.
    pub fn row_boxes(&mut self) -> Vec<RowBox> {
        let tops = self.tops().to_vec();
        (0..self.rows.len())
            .map(|i| self.row_box(i, tops[i], tops[i + 1]))
            .collect()
    }

    /// One cell of the galley, laying out its row only.
    pub fn cell_view(&mut self, row: &str, column: usize) -> Option<CellView> {
        let index = self.row_index(row)?;
        let place = *self.columns.get(column)?;
        let top = self.ensure_row(index);
        let state = &self.rows[index];
        let count = state
            .cells
            .get(column)?
            .as_ref()?
            .lines
            .as_ref()?
            .lines
            .len();
        self.lines_view(index, column, 0..count, place.x, top + state.before)
    }

    /// The lines `shown` of a laid out cell, its origin at `x`, `y`.
    pub(crate) fn lines_view(
        &self,
        index: usize,
        column: usize,
        shown: Range<usize>,
        x: f32,
        y: f32,
    ) -> Option<CellView> {
        let place = *self.columns.get(column)?;
        let cell = self.rows[index].cells.get(column)?.as_ref()?;
        let (lines, shaped) = (cell.lines.as_ref()?, cell.shaped.as_ref()?);
        let colors = colors_of(cell);
        let origin = Placement {
            x: 0.0,
            y: 0.0,
            row: index,
            column,
        };
        let text = shown_text(cell);
        let mut runs = Vec::new();
        let mut pieces = Pieces {
            fonts: &self.fonts,
            display: &shaped.shaped.display,
            cell,
            colors: &colors,
            faces: Vec::new(),
            out: Vec::new(),
        };
        for line in &lines.lines[shown.clone()] {
            push_runs(&mut runs, cell, &text, &colors, line, &origin);
            pieces.line(line);
        }
        Some(CellView {
            x,
            y,
            width: place.width,
            height: lines.height,
            lines: lines.lines[shown]
                .iter()
                .map(|l| LineRect {
                    top: l.top,
                    height: l.height,
                    baseline: l.baseline,
                })
                .collect(),
            pieces: pieces.out,
            runs,
        })
    }

    /// The rows and glyphs between `y0` and `y1`, laying them out first; in
    /// document coordinates.
    pub fn view(&mut self, y0: f32, y1: f32) -> View {
        let range = self.layout_range(y0, y1);
        let tops: Vec<f32> = self.tops()[range.start..=range.end].to_vec();
        let mut view = View::default();
        for (n, index) in range.enumerate() {
            view.rows.push(self.row_box(index, tops[n], tops[n + 1]));
            let row = &self.rows[index];
            let cell_top = tops[n] + row.before;
            for (column, (cell, place)) in row.cells.iter().zip(&self.columns).enumerate() {
                let Some(cell) = cell else { continue };
                let Some(lines) = &cell.lines else { continue };
                let colors = colors_of(cell);
                let text = shown_text(cell);
                let at = Placement {
                    x: place.x,
                    y: cell_top,
                    row: index,
                    column,
                };
                for line in &lines.lines {
                    let top = cell_top + line.top;
                    // Descenders and marks reach outside the line box.
                    if top + line.height * 1.5 < y0 || top - line.height * 0.5 > y1 {
                        continue;
                    }
                    push_runs(&mut view.runs, cell, &text, &colors, line, &at);
                }
            }
        }
        view
    }
}
