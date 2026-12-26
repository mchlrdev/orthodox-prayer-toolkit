//! The drawing of one page: white paper, what the book places on it, and what
//! typing shows (selection, find hits, spelling, the input method's text). In
//! px, from the sheet's corner.

use std::sync::Arc;

use nsh_core::Color;
use nsh_core::canvas::{CanvasImage, CanvasOp, FillRule, Paint, PathOp};
use nsh_core::geometry::px;
use prayer_pdf::{Book, Item, PrintInput};
use prayer_typeset::{CellView, Piece, Rect};

use super::color::screen_color;
use super::fonts::PrintFonts;
use super::inserts::{ACCENT, BREAK_DROP};
use super::state::{State, book};
use crate::model::{Area, Editor};
use crate::paint::{Ink, num};

/// The page is paper in both appearances.
const PAPER: Color = Color(0xffff_ffff);
const INK: Color = Color(0x1a1a_1aff);
const RUBRIC: Color = Color(0xd010_2aff);
const TRIM: Color = Color(0x1a1a_1a38);
/// The paper is white in both appearances, so these are the light ones.
const SELECTION: Color = Color(0xb0d3_faff);
const MISSPELLED: Color = Color(0xff3b_30ff);
const WHITE: Color = Color(0xffff_ffff);

/// How a page is drawn.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Look {
    /// px per pt.
    pub scale: f32,
    /// Show where the sheet is cut.
    pub guides: bool,
}

fn lines(ink: &mut Ink, segments: &[[f32; 4]], color: Color) {
    ink.op(CanvasOp::StrokeStyle(Paint::Color(color)));
    ink.op(CanvasOp::LineWidth(num(1.0)));
    ink.op(CanvasOp::BeginPath);
    for [x1, y1, x2, y2] in segments {
        ink.op(CanvasOp::Path(PathOp::MoveTo(num(*x1), num(*y1))));
        ink.op(CanvasOp::Path(PathOp::LineTo(num(*x2), num(*y2))));
    }
    ink.op(CanvasOp::Stroke(None));
}

/// The words of one cell, as [`Ink::words`] takes them.
type Words = Vec<(Piece, Arc<str>)>;

/// What typing shows on a page, in the page's coordinates (pt).
#[derive(Default)]
struct Typed {
    matched: Vec<Area>,
    current: Vec<Area>,
    selection: Vec<Area>,
    misspelled: Vec<Area>,
}

fn typed(editor: &mut Editor, index: usize, fragments: &[prayer_typeset::Fragment]) -> Typed {
    let mut out = Typed::default();
    let Some(page) = index.checked_sub(book(editor).front()) else {
        return out;
    };
    for f in fragments {
        let (row, column) = (f.row.as_str(), f.column);
        let key = editor
            .setup
            .columns
            .get(column)
            .cloned()
            .unwrap_or_default();
        let hits: Vec<(u32, u32, bool)> = editor
            .matches
            .iter()
            .filter(|m| m.block_id == row && m.column == key)
            .map(|m| (m.start, m.end, m.current))
            .collect();
        for (start, end, current) in hits {
            let areas = editor.areas(page, row, column, start, end);
            if current {
                out.current.extend(areas);
            } else {
                out.matched.extend(areas);
            }
        }
        let selected = editor
            .active
            .as_ref()
            .filter(|a| editor.focused && a.row == row && a.column == column && !a.composing())
            .map(|a| a.selection())
            .filter(|s| !s.is_empty());
        if let Some(range) = selected {
            out.selection
                .extend(editor.rects_on(page, row, column, range));
        }
        for mark in editor.marks(row, column) {
            out.misspelled
                .extend(editor.rects_on(page, row, column, mark));
        }
    }
    out
}

/// A palette colour as the screen shows it.
fn ink_of(input: &PrintInput, key: &str) -> Color {
    match input.colors.get(key).or_else(|| input.colors.get("base")) {
        Some(color) => screen_color(color),
        None if key == "accent" => RUBRIC,
        None => INK,
    }
}

/// What was drawn, for what goes over it.
struct Drawing {
    cells: Vec<(Words, f32, f32)>,
    /// The lines of the page's text, pt: left, right, top, bottom, baseline.
    lines_on: Vec<[f32; 5]>,
}

/// A cell's pieces in px, in the families the screen knows them by.
fn words(
    fonts: &PrintFonts,
    families: &mut Vec<(Arc<str>, Arc<str>)>,
    cell: &CellView,
    scale: f32,
) -> Words {
    cell.pieces
        .iter()
        .map(|p| {
            let family = match families.iter().find(|(f, _)| *f == p.family) {
                Some((_, drawn)) => drawn.clone(),
                None => {
                    let drawn: Arc<str> = fonts.draw_family(&p.family).into();
                    families.push((p.family.clone(), drawn.clone()));
                    drawn
                }
            };
            let scaled = Piece {
                x: p.x * scale,
                baseline: p.baseline * scale,
                width: p.width * scale,
                size: p.size * scale,
                family,
                ..p.clone()
            };
            (scaled, Arc::from(p.text.as_str()))
        })
        .collect()
}

/// What the book places, its trim's corner `origin` px from the canvas's.
fn draw(
    ink: &mut Ink,
    state: &State,
    book: &Book,
    items: Vec<Item>,
    scale: f32,
    origin: f32,
) -> Drawing {
    let fonts = &state.fonts;
    let color_of = |key: &str| ink_of(book.input(), key);
    let to_px = |r: Rect| Rect {
        x: origin + r.x * scale,
        y: origin + r.y * scale,
        width: r.width * scale,
        height: r.height * scale,
    };
    let mut families: Vec<(Arc<str>, Arc<str>)> = Vec::new();
    let mut cells: Vec<(Words, f32, f32)> = Vec::new();
    let mut lines_on: Vec<[f32; 5]> = Vec::new();
    for item in items {
        match item {
            Item::Image {
                picture,
                rect,
                clip,
            } => {
                let Some(uri) = book.picture(picture) else {
                    continue;
                };
                let at = to_px(rect);
                if let Some(clip) = clip {
                    let c = to_px(clip);
                    ink.op(CanvasOp::Save);
                    ink.op(CanvasOp::BeginPath);
                    ink.op(CanvasOp::Path(PathOp::Rect([
                        num(c.x),
                        num(c.y),
                        num(c.width),
                        num(c.height),
                    ])));
                    ink.op(CanvasOp::Clip(None, FillRule::NonZero));
                }
                ink.op(CanvasOp::DrawImage {
                    image: CanvasImage {
                        uri: state.rasters.uri(uri),
                    },
                    source: None,
                    dest: [num(at.x), num(at.y), num(at.width), num(at.height)],
                });
                if clip.is_some() {
                    ink.op(CanvasOp::Restore);
                    ink.forget();
                }
            }
            // Followed in the PDF only.
            Item::Link { .. } => {}
            Item::Fill { rect, color } => {
                let r = to_px(rect);
                ink.fill(color_of(&color));
                ink.rect(r.x, r.y, r.width, r.height);
            }
            Item::Turned {
                x,
                y,
                down,
                cells: turned,
            } => {
                let quarter = std::f32::consts::FRAC_PI_2;
                ink.op(CanvasOp::Save);
                ink.op(CanvasOp::Translate(
                    num(origin + x * scale),
                    num(origin + y * scale),
                ));
                ink.op(CanvasOp::Rotate(num(if down { quarter } else { -quarter })));
                for cell in turned {
                    let pieces = words(fonts, &mut families, &cell, scale);
                    ink.words(&pieces, cell.x * scale, cell.y * scale, |p| {
                        color_of(&p.color)
                    });
                }
                ink.op(CanvasOp::Restore);
                ink.forget();
            }
            Item::Cell(cell) => {
                let pieces = words(fonts, &mut families, &cell, scale);
                let (x, y) = (origin + cell.x * scale, origin + cell.y * scale);
                ink.words(&pieces, x, y, |p| color_of(&p.color));
                // Text of the input method is underlined.
                for (piece, _) in pieces.iter().filter(|(p, _)| p.composing) {
                    ink.fill(color_of(&piece.color));
                    ink.rect(x + piece.x, y + piece.baseline + 2.0, piece.width, 1.0);
                }
                for line in &cell.lines {
                    let top = cell.y + line.top;
                    lines_on.push([
                        cell.x,
                        cell.x + cell.width,
                        top,
                        top + line.height,
                        cell.y + line.baseline,
                    ]);
                }
                cells.push((pieces, x, y));
            }
        }
    }
    Drawing { cells, lines_on }
}

/// The sides of a cover sheet, pt from the trim's left: name, start, width.
pub fn sides(width: f32, spine: f32) -> [(&'static str, f32, f32); 3] {
    let page = (width - spine) / 2.0;
    [
        ("back", 0.0, page),
        ("spine", page, spine),
        ("front", page + spine, page),
    ]
}

/// The cover sheet, the picked and the hovered side outlined.
pub fn cover(
    state: &State,
    editor: &mut Editor,
    scale: f32,
    picked: Option<&str>,
    hovered: Option<&str>,
) -> Vec<CanvasOp> {
    let book = book(editor);
    let Some(cover) = book.cover_sheet() else {
        return Vec::new();
    };
    let sheet = cover.sheet;
    let origin = sheet.origin() * scale;
    let mut ink = Ink::default();
    ink.fill(PAPER);
    ink.rect(
        0.0,
        0.0,
        sheet.width * scale + 2.0 * origin,
        sheet.height * scale + 2.0 * origin,
    );
    draw(&mut ink, state, book, cover.items, scale, origin);
    let marks: Vec<[f32; 4]> = sheet
        .mark_lines()
        .into_iter()
        .map(|line| line.map(|v| origin + v * scale))
        .collect();
    if !marks.is_empty() {
        lines(&mut ink, &marks, Color(0x0000_00ff));
    }
    let outline = |ink: &mut Ink, r: [f32; 4]| {
        ink.op(CanvasOp::StrokeRect(r.map(num)));
    };
    ink.op(CanvasOp::StrokeStyle(Paint::Color(TRIM)));
    ink.op(CanvasOp::LineWidth(num(1.0)));
    ink.op(CanvasOp::LineDash(Arc::from([px(4.0), px(3.0)])));
    let trim = [sheet.width * scale, sheet.height * scale];
    outline(&mut ink, [origin, origin, trim[0], trim[1]]);
    ink.op(CanvasOp::LineDash(Arc::from([])));
    let accent = Color(ACCENT);
    for (name, from, width) in sides(sheet.width, cover.spine) {
        let (color, line) = match (picked == Some(name), hovered == Some(name)) {
            (true, _) => (accent, 2.0),
            (false, true) => (Color(accent.0 & 0xffff_ff00 | 0x73), 1.0),
            _ => continue,
        };
        ink.op(CanvasOp::StrokeStyle(Paint::Color(color)));
        ink.op(CanvasOp::LineWidth(num(line)));
        let inset = line / 2.0;
        outline(
            &mut ink,
            [
                origin + from * scale + inset,
                origin + inset,
                (width * scale).max(4.0) - line,
                sheet.height * scale - line,
            ],
        );
    }
    ink.ops
}

/// Page `index` of the book.
pub fn page(state: &mut State, editor: &mut Editor, index: usize, look: Look) -> Vec<CanvasOp> {
    let scale = look.scale;
    let sheet = book(editor).sheet();
    let origin = sheet.origin() * scale;
    let mut ink = Ink::default();
    ink.fill(PAPER);
    ink.rect(
        0.0,
        0.0,
        sheet.width * scale + 2.0 * origin,
        sheet.height * scale + 2.0 * origin,
    );
    let to_px = |r: Rect| Rect {
        x: origin + r.x * scale,
        y: origin + r.y * scale,
        width: r.width * scale,
        height: r.height * scale,
    };

    let items = book(editor).page(index);
    let fragments = book(editor).fragments(index);
    let typed = typed(editor, index, &fragments);
    let input = book(editor).input();
    let color_of = |key: &str| ink_of(input, key);
    let accent = color_of("accent");
    let fill = |ink: &mut Ink, areas: &[Area], color: Color| {
        ink.fill(color);
        for a in areas {
            let r = to_px(Rect {
                x: a.x,
                y: a.y,
                width: a.width,
                height: a.height,
            });
            ink.rect(r.x, r.y, r.width, r.height);
        }
    };
    let matched = Color(accent.0 & 0xffff_ff00 | 0x47);
    fill(&mut ink, &typed.matched, matched);
    fill(&mut ink, &typed.current, accent);
    fill(&mut ink, &typed.selection, SELECTION);

    let drawn = draw(&mut ink, state, book(editor), items, scale, origin);
    let Drawing { cells, lines_on } = drawn;
    // The current find hit is white on the accent: drawn again, clipped to it.
    if !typed.current.is_empty() {
        ink.op(CanvasOp::Save);
        ink.op(CanvasOp::BeginPath);
        for a in &typed.current {
            let (x, y) = (origin + a.x * scale, origin + a.y * scale);
            ink.op(CanvasOp::Path(PathOp::Rect([
                num(x),
                num(y),
                num(a.width * scale),
                num(a.height * scale),
            ])));
        }
        ink.op(CanvasOp::Clip(None, FillRule::NonZero));
        for (pieces, x, y) in &cells {
            ink.words(pieces, *x, *y, |_| WHITE);
        }
        ink.op(CanvasOp::Restore);
        ink.forget();
    }
    // Words the dictionary does not know: dots under them, as macOS draws.
    for a in &typed.misspelled {
        let (mid_x, mid_y) = (a.x + a.width / 2.0, a.y + a.height / 2.0);
        let Some(line) = lines_on
            .iter()
            .find(|l| mid_x >= l[0] && mid_x <= l[1] && mid_y >= l[2] && mid_y < l[3])
        else {
            continue;
        };
        ink.fill(MISSPELLED);
        let (from, to) = (origin + a.x * scale, origin + (a.x + a.width) * scale);
        let y = origin + line[4] * scale + 2.0;
        let mut dot = from;
        while dot + 2.0 <= to {
            ink.rect(dot, y, 2.0, 2.0);
            dot += 3.5;
        }
    }

    // Where the layout breaks the page.
    let breaks: Vec<[f32; 4]> = book(editor)
        .inserts(index)
        .into_iter()
        .filter(|b| b.shape == prayer_pdf::Shape::Break)
        .map(|b| {
            let y = origin + b.rect.y * scale + BREAK_DROP;
            let x = origin + b.rect.x * scale;
            [x, y, x + b.rect.width * scale, y]
        })
        .collect();
    if !breaks.is_empty() {
        ink.op(CanvasOp::LineDash(Arc::from([px(4.0), px(3.0)])));
        lines(&mut ink, &breaks, Color(0x1a1a_1a4d));
        ink.op(CanvasOp::LineDash(Arc::from([])));
    }

    let marks: Vec<[f32; 4]> = sheet
        .mark_lines()
        .into_iter()
        .map(|line| line.map(|v| origin + v * scale))
        .collect();
    if !marks.is_empty() {
        lines(&mut ink, &marks, Color(0x0000_00ff));
    }
    if look.guides {
        ink.op(CanvasOp::StrokeStyle(Paint::Color(TRIM)));
        ink.op(CanvasOp::LineWidth(num(1.0)));
        ink.op(CanvasOp::LineDash(Arc::from([px(4.0), px(3.0)])));
        ink.op(CanvasOp::StrokeRect([
            num(origin),
            num(origin),
            num(sheet.width * scale),
            num(sheet.height * scale),
        ]));
        ink.op(CanvasOp::LineDash(Arc::from([])));
    }
    ink.ops
}
