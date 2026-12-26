//! Draws a document to a PNG, to look at what the kernel sets.
//!
//! `cargo run --release --example render -- <doc.json> <out.png> [width] [--dark] [--caret row:column:offset[-offset]]`

#[path = "../tests/common/mod.rs"]
mod common;

use prayer_typeset::{Document, Position, Rect};
use rustybuzz::ttf_parser::{GlyphId, OutlineBuilder};
use tiny_skia::{Color, FillRule, Paint, PathBuilder, Pixmap, Transform};

const SCALE: f32 = 2.0;

struct Outline(PathBuilder);

impl OutlineBuilder for Outline {
    fn move_to(&mut self, x: f32, y: f32) {
        self.0.move_to(x, y);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.0.line_to(x, y);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        self.0.quad_to(x1, y1, x, y);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        self.0.cubic_to(x1, y1, x2, y2, x, y);
    }
    fn close(&mut self) {
        self.0.close();
    }
}

fn rect(pixmap: &mut Pixmap, r: Rect, color: Color) {
    let mut paint = Paint::default();
    paint.set_color(color);
    if let Some(r) = tiny_skia::Rect::from_xywh(r.x, r.y, r.width.max(1.0), r.height) {
        pixmap.fill_rect(r, &paint, Transform::from_scale(SCALE, SCALE), None);
    }
}

pub fn draw(doc: &mut Document, width: f32, dark: bool, selection: &[Position]) -> Pixmap {
    doc.layout_all();
    let height = doc.height().max(1.0);
    let mut pixmap = Pixmap::new((width * SCALE) as u32, (height * SCALE) as u32).expect("size");
    let (paper, base, accent) = if dark {
        (
            Color::from_rgba8(18, 18, 18, 255),
            Color::from_rgba8(242, 242, 242, 255),
            Color::from_rgba8(212, 107, 130, 255),
        )
    } else {
        (
            Color::WHITE,
            Color::from_rgba8(26, 26, 26, 255),
            Color::from_rgba8(150, 20, 50, 255),
        )
    };
    pixmap.fill(paper);
    if let [anchor, focus] = selection {
        for r in doc.selection_rects(anchor, focus, None) {
            rect(&mut pixmap, r, Color::from_rgba8(80, 140, 240, 80));
        }
    }
    let view = doc.view(0.0, height);
    for row in &view.rows {
        if row.marker.is_some() {
            rect(
                &mut pixmap,
                Rect {
                    x: 1.0,
                    y: row.top + 18.0,
                    width: 6.0,
                    height: 6.0,
                },
                accent,
            );
        }
    }
    for run in &view.runs {
        let face = doc.fonts().face(run.face);
        let size = run.size / face.units_per_em;
        let mut paint = Paint::default();
        paint.set_color(if &*run.color == "accent" {
            accent
        } else {
            base
        });
        paint.anti_alias = true;
        for glyph in &run.glyphs {
            let mut outline = Outline(PathBuilder::new());
            if face
                .face
                .outline_glyph(GlyphId(glyph.id), &mut outline)
                .is_none()
            {
                continue;
            }
            let Some(path) = outline.0.finish() else {
                continue;
            };
            let transform = Transform::from_row(size, 0.0, 0.0, -size, glyph.x, glyph.y)
                .post_scale(SCALE, SCALE);
            pixmap.fill_path(&path, &paint, FillRule::Winding, transform, None);
            if run.composing {
                rect(
                    &mut pixmap,
                    Rect {
                        x: glyph.x,
                        y: glyph.y + 3.0,
                        width: run.size * 0.5,
                        height: 1.0,
                    },
                    base,
                );
            }
        }
    }
    if let Some(focus) = selection.last()
        && let Some(caret) = doc.caret(focus)
    {
        rect(
            &mut pixmap,
            Rect {
                width: 1.0,
                ..caret
            },
            base,
        );
    }
    pixmap
}

/// `row:column:offset` or `row:column:from-to`.
fn parse(spec: &str) -> Vec<Position> {
    let mut parts = spec.split(':');
    let (Some(row), Some(column), Some(offsets)) = (parts.next(), parts.next(), parts.next())
    else {
        return Vec::new();
    };
    let column = column.parse().expect("column");
    offsets
        .split('-')
        .map(|o| Position::new(row, column, o.parse().expect("offset")))
        .collect()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let input = common::read(std::path::Path::new(&args[0]));
    let width: f32 = args.get(2).and_then(|w| w.parse().ok()).unwrap_or(820.0);
    let dark = args.iter().any(|a| a == "--dark");
    let selection = args
        .iter()
        .position(|a| a == "--caret")
        .map(|i| parse(&args[i + 1]))
        .unwrap_or_default();
    let mut doc = common::document(input, width, true);
    let pixmap = draw(&mut doc, width, dark, &selection);
    pixmap.save_png(&args[1]).expect("png");
    println!(
        "{} rows, {:.0} px high; missing characters: {:?}; missing families: {:?}",
        doc.row_count(),
        doc.height(),
        doc.fonts().missing_chars(),
        doc.fonts().missing_families()
    );
}
