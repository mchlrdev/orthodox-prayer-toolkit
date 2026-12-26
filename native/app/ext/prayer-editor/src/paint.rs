//! The drawing of one row: canvas operations relative to the row's top left
//! (x as in the surface). One `FillText` per word the kernel placed.

use std::sync::Arc;

use nsh_core::canvas::{
    CanvasFont, CanvasOp, CanvasTextAlign, CanvasTextBaseline, FillRule, Num, Paint, PathOp,
};
use nsh_core::geometry::px;
use nsh_core::{Color, FontVariant};
use prayer_typeset::{Dir, Piece};

use crate::buffer::is_blank;
use crate::model::{Area, Editor};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Palette {
    pub base: Color,
    pub accent: Color,
    /// Placeholders.
    pub muted: Color,
    pub selection: Color,
    pub matched: Color,
    pub current: Color,
    pub on_current: Color,
    pub chip: Color,
    pub invalid: Color,
    pub dot: Color,
    pub misspelled: Color,
    pub unclear: Color,
}

impl Palette {
    pub fn key(&self, key: &str) -> Color {
        if key == "accent" {
            self.accent
        } else {
            self.base
        }
    }
}

/// Sets canvas state only when it changes.
#[derive(Default)]
pub(crate) struct Ink {
    pub(crate) ops: Vec<CanvasOp>,
    fill: Option<Color>,
    font: Option<CanvasFont>,
}

pub(crate) fn num(v: f32) -> Num {
    Num::Const(v)
}

impl Ink {
    pub(crate) fn op(&mut self, op: CanvasOp) {
        self.ops.push(op);
    }

    pub(crate) fn fill(&mut self, color: Color) {
        if self.fill != Some(color) {
            self.fill = Some(color);
            self.ops.push(CanvasOp::FillStyle(Paint::Color(color)));
        }
    }

    fn font(&mut self, font: CanvasFont) {
        if self.font.as_ref() != Some(&font) {
            self.font = Some(font.clone());
            self.ops.push(CanvasOp::Font(font));
        }
    }

    /// The canvas state was restored: what is set is not known.
    pub(crate) fn forget(&mut self) {
        self.fill = None;
        self.font = None;
    }

    pub(crate) fn rect(&mut self, x: f32, y: f32, w: f32, h: f32) {
        self.ops
            .push(CanvasOp::FillRect([num(x), num(y), num(w), num(h)]));
    }

    fn text(&mut self, text: &Arc<str>, x: f32, y: f32) {
        self.ops.push(CanvasOp::FillText {
            text: text.clone(),
            x: num(x),
            y: num(y),
            max_width: None,
        });
    }

    pub(crate) fn words(
        &mut self,
        pieces: &[(Piece, Arc<str>)],
        x: f32,
        y: f32,
        color: impl Fn(&Piece) -> Color,
    ) {
        for (piece, text) in pieces {
            self.fill(color(piece));
            self.font(CanvasFont {
                size: px(piece.size),
                weight: piece.weight,
                italic: piece.italic,
                family: Some(piece.family.clone()),
                variant: FontVariant(if piece.small_caps {
                    FontVariant::SMALL_CAPS
                } else {
                    0
                }),
            });
            self.text(text, x + piece.x, y + piece.baseline);
        }
    }
}

/// The drawing of row `row`, whose top is at `top` in the document.
pub fn row(editor: &mut Editor, row: &str, top: f32, palette: &Palette) -> Vec<CanvasOp> {
    let mut ink = Ink::default();
    let Some(data) = editor.rows.get(row) else {
        return ink.ops;
    };
    let (label, invalid, kind) = (data.label.clone(), data.invalid.clone(), data.kind.clone());
    let columns = editor.setup.columns.len();
    let marker = editor
        .setup
        .styles
        .get(&kind)
        .and_then(|s| s.first())
        .and_then(|s| s.marker.clone());

    if marker.as_deref() == Some("indicate") {
        ink.fill(palette.dot);
        ink.op(CanvasOp::BeginPath);
        ink.op(CanvasOp::Path(PathOp::Arc {
            x: num(editor.geometry.row_left - 8.0),
            y: num(22.0),
            radius: num(4.0),
            start: num(0.0),
            end: num(std::f32::consts::TAU),
            ccw: false,
        }));
        ink.op(CanvasOp::Fill(None, FillRule::NonZero));
    }

    let chips = editor.chips(row);
    for column in 0..columns {
        let Some(view) = editor.doc.cell_view(row, column) else {
            continue;
        };
        let (x, y) = (view.x, view.y - top);
        let key = editor.setup.columns[column].clone();
        let hits: Vec<(u32, u32, bool)> = editor
            .matches
            .iter()
            .filter(|m| m.block_id == row && m.column == key)
            .map(|m| (m.start, m.end, m.current))
            .collect();
        let mut current: Vec<Area> = Vec::new();
        for (start, end, is_current) in hits {
            let areas = editor.rects16(row, column, start, end);
            ink.fill(if is_current {
                palette.current
            } else {
                palette.matched
            });
            for a in &areas {
                ink.rect(a.x, a.y - top, a.width, a.height);
            }
            if is_current {
                current.extend(areas);
            }
        }
        let unclear: Vec<(u32, u32)> = editor
            .unclear
            .iter()
            .filter(|m| m.block_id == row && m.column == key)
            .map(|m| (m.start, m.end))
            .collect();
        for (start, end) in unclear {
            // Dotted, under the word.
            ink.fill(palette.unclear);
            for a in editor.rects16(row, column, start, end) {
                let mut at = a.x;
                while at < a.x + a.width {
                    ink.rect(
                        at,
                        a.y - top + a.height - 2.0,
                        2.0f32.min(a.x + a.width - at),
                        1.5,
                    );
                    at += 4.0;
                }
            }
        }
        let selected = editor
            .active
            .as_ref()
            .filter(|a| editor.focused && a.row == row && a.column == column && !a.composing())
            .map(|a| a.selection())
            .filter(|s| !s.is_empty());
        if let Some(range) = selected {
            ink.fill(palette.selection);
            for a in editor.rects(row, column, range) {
                ink.rect(a.x, a.y - top, a.width, a.height);
            }
        }

        let pieces: Vec<(Piece, Arc<str>)> = view
            .pieces
            .iter()
            .map(|p| (p.clone(), Arc::from(p.text.as_str())))
            .collect();
        ink.words(&pieces, x, y, |p| palette.key(&p.color));

        // The current find hit is white on the accent, wherever its letters
        // lie: draw again, clipped to the hit.
        if !current.is_empty() {
            ink.op(CanvasOp::Save);
            ink.op(CanvasOp::BeginPath);
            for a in &current {
                ink.op(CanvasOp::Path(PathOp::Rect([
                    num(a.x),
                    num(a.y - top),
                    num(a.width),
                    num(a.height),
                ])));
            }
            ink.op(CanvasOp::Clip(None, FillRule::NonZero));
            ink.words(&pieces, x, y, |_| palette.on_current);
            ink.op(CanvasOp::Restore);
            // Restore brought the earlier state back.
            ink.fill = None;
            ink.font = None;
        }

        // Words the dictionary does not know: dots under them, as macOS draws.
        for mark in editor.marks(row, column) {
            for a in editor.rects(row, column, mark) {
                let middle = a.y + a.height / 2.0 - view.y;
                let Some(line) = view
                    .lines
                    .iter()
                    .find(|l| middle >= l.top && middle < l.top + l.height)
                else {
                    continue;
                };
                ink.fill(palette.misspelled);
                let mut dot = a.x;
                while dot + 2.0 <= a.x + a.width {
                    ink.rect(dot, y + line.baseline + 3.0, 2.0, 2.0);
                    dot += 3.5;
                }
            }
        }

        // Text of the input method is underlined.
        for (piece, _) in pieces.iter().filter(|(p, _)| p.composing) {
            ink.fill(palette.key(&piece.color));
            ink.rect(x + piece.x, y + piece.baseline + 2.0, piece.width, 1.0);
        }

        if invalid.get(column).copied().unwrap_or(false) {
            ink.op(CanvasOp::StrokeStyle(Paint::Color(palette.invalid)));
            ink.op(CanvasOp::LineWidth(num(1.0)));
            for line in &view.lines {
                let on_line = view
                    .pieces
                    .iter()
                    .filter(|p| p.baseline >= line.top && p.baseline <= line.top + line.height);
                let (left, right) = on_line.fold((f32::MAX, f32::MIN), |(l, r), p| {
                    (l.min(p.x), r.max(p.x + p.width))
                });
                if left < right {
                    wave(&mut ink, x + left, x + right, y + line.baseline + 4.0);
                }
            }
        }

        let text = editor.doc.cell_text(row, column).unwrap_or_default();
        let composing = view.pieces.iter().any(|p| p.composing);
        if is_blank(text) && !composing {
            let style = editor.setup.styles.get(&kind).and_then(|s| s.get(column));
            if let (Some(style), Some(line)) = (style, view.lines.first()) {
                let indent = chips
                    .get(column)
                    .and_then(Option::as_ref)
                    .map_or(0.0, |c| c.area.width + crate::model::CHIP_GAP);
                let rtl = style.dir == Dir::Rtl;
                ink.fill(palette.muted);
                ink.font(CanvasFont {
                    size: px(style.size),
                    weight: style.run.weight,
                    italic: style.run.italic,
                    family: Some(Arc::from(style.font.as_str())),
                    variant: FontVariant::default(),
                });
                let at = if rtl {
                    ink.op(CanvasOp::TextAlign(CanvasTextAlign::Right));
                    x + view.width - indent
                } else {
                    x + indent
                };
                ink.text(&Arc::from(label.as_str()), at, y + line.baseline);
                if rtl {
                    ink.op(CanvasOp::TextAlign(CanvasTextAlign::Start));
                }
            }
        }
    }

    for chip in chips.iter().flatten() {
        let a = chip.area;
        ink.fill(palette.chip);
        ink.op(CanvasOp::BeginPath);
        ink.op(CanvasOp::Path(PathOp::RoundRect(
            [num(a.x), num(a.y - top), num(a.width), num(a.height)],
            [num(5.0); 4],
        )));
        ink.op(CanvasOp::Fill(None, FillRule::NonZero));
        ink.fill(palette.accent);
        ink.font(CanvasFont {
            size: px(11.0),
            weight: 600,
            italic: false,
            family: None,
            variant: FontVariant::default(),
        });
        ink.op(CanvasOp::TextAlign(CanvasTextAlign::Center));
        ink.op(CanvasOp::TextBaseline(CanvasTextBaseline::Middle));
        ink.text(
            &Arc::from(chip.label.as_str()),
            a.x + a.width / 2.0,
            a.y - top + a.height / 2.0,
        );
        ink.op(CanvasOp::TextAlign(CanvasTextAlign::Start));
        ink.op(CanvasOp::TextBaseline(CanvasTextBaseline::Alphabetic));
    }
    ink.ops
}

/// The wavy underline of a cell with a validation problem.
fn wave(ink: &mut Ink, from: f32, to: f32, y: f32) {
    ink.op(CanvasOp::BeginPath);
    ink.op(CanvasOp::Path(PathOp::MoveTo(num(from), num(y))));
    let mut x = from;
    let mut up = true;
    while x < to {
        let next = (x + 3.0).min(to);
        let dy = if up { -2.0 } else { 2.0 };
        ink.op(CanvasOp::Path(PathOp::QuadTo([
            num((x + next) / 2.0),
            num(y + dy),
            num(next),
            num(y),
        ])));
        x = next;
        up = !up;
    }
    ink.op(CanvasOp::Stroke(None));
}
