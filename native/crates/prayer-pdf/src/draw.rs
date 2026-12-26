//! PDF drawing: sheets with their boxes, and on them what the kernel placed.
//! Nothing here breaks a line or moves a glyph. Points are pt from the top left
//! corner of the trimmed page.

use std::collections::HashMap;
use std::sync::Arc;

use krilla::color::{Color, cmyk, rgb, separation};
use krilla::geom::{PathBuilder, Point, Rect, Size};
use krilla::num::NormalizedF32;
use krilla::page::PageSettings;
use krilla::paint::{Fill, FillRule, Stroke};
use krilla::surface::Surface;
use krilla::text::{Font, GlyphId, KrillaGlyph, Tag};
use prayer_typeset::{CellView, FaceId, FontStore, GlyphRun};

use crate::book::Sheet;
use crate::{ColorMode, PaletteColor};

pub(crate) fn page_settings(sheet: &Sheet) -> PageSettings {
    let around = |grow: f32| {
        let at = sheet.origin() - grow;
        Rect::from_xywh(at, at, sheet.width + 2.0 * grow, sheet.height + 2.0 * grow)
    };
    let media = sheet.width + 2.0 * sheet.origin();
    let tall = sheet.height + 2.0 * sheet.origin();
    PageSettings::new(Size::from_wh(media, tall).expect("page size"))
        .with_trim_box(around(0.0))
        .with_bleed_box(around(sheet.bleed))
}

/// Fonts and colours, shared by all pages.
pub(crate) struct Inks {
    fonts: Arc<FontStore>,
    faces: HashMap<FaceId, Font>,
    colors: HashMap<String, Color>,
}

fn tint(percent: f32) -> u8 {
    (percent.clamp(0.0, 100.0) * 2.55).round() as u8
}

/// The colour of a palette entry: as printed (its own plate if a spot colour,
/// else process), or for screens.
fn color(entry: &PaletteColor, mode: ColorMode) -> Color {
    let [c, m, y, k] = entry.cmyk;
    let process = cmyk::Color::new(tint(c), tint(m), tint(y), tint(k));
    match mode {
        ColorMode::Print if entry.spot => {
            let space = separation::SeparationSpace::new(
                separation::SeparationColorant::Custom(entry.name.clone()),
                process.into(),
            );
            separation::Color::new(255, space).into()
        }
        ColorMode::Print => process.into(),
        ColorMode::Screen => {
            let mix = |x: f32| ((1.0 - x / 100.0) * (1.0 - k / 100.0) * 255.0).round() as u8;
            rgb::Color::new(mix(c), mix(m), mix(y)).into()
        }
    }
}

fn fill(color: Color) -> Fill {
    Fill {
        paint: color.into(),
        opacity: NormalizedF32::ONE,
        rule: FillRule::NonZero,
    }
}

impl Inks {
    pub fn new(
        fonts: Arc<FontStore>,
        palette: &HashMap<String, PaletteColor>,
        mode: ColorMode,
    ) -> Self {
        Self {
            fonts,
            faces: HashMap::new(),
            colors: palette
                .iter()
                .map(|(id, entry)| (id.clone(), color(entry, mode)))
                .collect(),
        }
    }

    fn font(&mut self, id: FaceId) -> Option<Font> {
        if let Some(font) = self.faces.get(&id) {
            return Some(font.clone());
        }
        let face = self.fonts.face(id);
        let coords: Vec<(Tag, f32)> = face
            .variations
            .iter()
            .map(|(tag, value)| (Tag::new(&tag.to_bytes()), *value))
            .collect();
        let font = Font::new_variable(face.data.into(), face.index, &coords)?;
        self.faces.insert(id, font.clone());
        Some(font)
    }

    fn fill_of(&self, key: &str) -> Fill {
        let known = self.colors.get(key).or_else(|| self.colors.get("base"));
        fill(known.cloned().unwrap_or_else(|| rgb::Color::black().into()))
    }

    /// A filled rectangle in a palette colour.
    pub fn area(&mut self, surface: &mut Surface, color: &str, x: f32, y: f32, w: f32, h: f32) {
        let Some(rect) = Rect::from_xywh(x, y, w, h) else {
            return;
        };
        let mut path = PathBuilder::new();
        path.push_rect(rect);
        if let Some(path) = path.finish() {
            surface.set_fill(Some(self.fill_of(color)));
            surface.set_stroke(None);
            surface.draw_path(&path);
        }
    }

    /// One cell's glyphs; its origin lies at `x`, `y` of the surface.
    pub fn cell(&mut self, surface: &mut Surface, cell: &CellView, x: f32, y: f32) {
        for run in &cell.runs {
            let Some(font) = self.font(run.face) else {
                continue;
            };
            surface.set_fill(Some(self.fill_of(&run.color)));
            surface.set_stroke(None);
            let Some(first) = run.glyphs.first() else {
                continue;
            };
            let start = Point::from_xy(x + first.x, y + run.baseline);
            let glyphs = glyphs(run);
            surface.draw_glyphs(start, &glyphs, font, &run.text, run.size, false);
        }
    }
}

/// The run's glyphs where the kernel put them: each advances to the next one's
/// place, in em of the size.
fn glyphs(run: &GlyphRun) -> Vec<KrillaGlyph> {
    let size = run.size.max(f32::EPSILON);
    run.glyphs
        .iter()
        .enumerate()
        .map(|(i, g)| {
            let advance = run.glyphs.get(i + 1).map_or(0.0, |next| next.x - g.x);
            KrillaGlyph::new(
                GlyphId::new(u32::from(g.id)),
                advance / size,
                0.0,
                (run.baseline - g.y) / size,
                0.0,
                g.from as usize..g.to as usize,
                None,
            )
        })
        .collect()
}

/// Cuts the drawing that follows to a rectangle; end with `surface.pop()`.
pub(crate) fn clip(surface: &mut Surface, x: f32, y: f32, width: f32, height: f32) -> bool {
    let mut path = PathBuilder::new();
    let Some(rect) = Rect::from_xywh(x, y, width, height) else {
        return false;
    };
    path.push_rect(rect);
    let Some(path) = path.finish() else {
        return false;
    };
    surface.push_clip_path(&path, &FillRule::NonZero);
    true
}

/// Crop marks at the four corners of the trim, in registration black.
pub(crate) fn marks(surface: &mut Surface, sheet: &Sheet) {
    let registration: Color = cmyk::Color::new(255, 255, 255, 255).into();
    surface.set_fill(None);
    surface.set_stroke(Some(Stroke {
        paint: registration.into(),
        width: 0.25,
        ..Stroke::default()
    }));
    let origin = sheet.origin();
    let mut path = PathBuilder::new();
    for [x1, y1, x2, y2] in sheet.mark_lines() {
        path.move_to(origin + x1, origin + y1);
        path.line_to(origin + x2, origin + y2);
    }
    if let Some(path) = path.finish() {
        surface.draw_path(&path);
    }
    surface.set_stroke(None);
}
