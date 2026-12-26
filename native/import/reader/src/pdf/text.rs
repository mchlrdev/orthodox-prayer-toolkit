//! The text layer as `pdfLayout.ts` reads it: runs of one look on one
//! baseline, in points from the page's top-left corner.

use hayro::hayro_interpret::font::{Glyph, GlyphRun};
use hayro::hayro_interpret::{
    BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, Image, ImageDrawProps, InterpreterCache,
    InterpreterSettings, Paint, RenderContent, SoftMask, interpret_page, util::TransformExt,
};
use hayro::hayro_syntax::Pdf;
use hayro::hayro_syntax::page::Page;
use hayro::kurbo::{Affine, BezPath, Point, Rect};
use serde::Serialize;

use super::fonts::Fonts;
use super::runs::{Placed, Runs};

#[derive(Serialize, Debug)]
pub struct TextItem {
    #[serde(rename = "str")]
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub size: f64,
    pub font: String,
    pub bold: bool,
    pub italic: bool,
    /// Ink colour when it is not black.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct PageText {
    pub page: u32,
    pub width: f64,
    pub height: f64,
    pub items: Vec<TextItem>,
}

/// Why extraction stopped early.
#[derive(Debug, PartialEq)]
pub struct TooMuchText;

/// Reads page after page; the glyph budget is for the whole document.
pub struct TextReader {
    settings: InterpreterSettings,
    fonts: Fonts,
    glyphs_left: usize,
}

impl TextReader {
    pub fn new(max_glyphs: usize) -> Self {
        let settings = InterpreterSettings {
            // Annotations are not page text.
            render_content: RenderContent::PAGE,
            ..InterpreterSettings::default()
        };
        Self {
            settings,
            fonts: Fonts::default(),
            glyphs_left: max_glyphs,
        }
    }

    pub fn page(&mut self, pdf: &Pdf, page: &Page<'_>, number: u32) -> Result<PageText, TooMuchText> {
        self.fonts.add_page(page);
        let (width, height) = page.render_dimensions();
        let cache = InterpreterCache::new();
        let mut context = Context::new(
            page.initial_transform(true).to_kurbo(),
            Rect::new(0.0, 0.0, f64::from(width), f64::from(height)),
            &cache,
            pdf.xref(),
            self.settings.clone(),
        );
        let mut device = Collector {
            fonts: &self.fonts,
            runs: Runs::default(),
            left: &mut self.glyphs_left,
            over: false,
        };
        interpret_page(page, &mut context, &mut device);
        if device.over {
            return Err(TooMuchText);
        }
        let items = device.runs.finish();
        Ok(PageText {
            page: number,
            width: f64::from(width),
            height: f64::from(height),
            items,
        })
    }
}

struct Collector<'f> {
    fonts: &'f Fonts,
    runs: Runs,
    left: &'f mut usize,
    over: bool,
}

fn hex(paint: &Paint<'_>) -> Option<String> {
    let Paint::Color(color) = paint else { return None };
    let [r, g, b, _] = color.to_rgba().to_rgba8();
    // Near black is ink, not a colour.
    if r.max(g).max(b) < 48 {
        return None;
    }
    Some(format!("#{r:02x}{g:02x}{b:02x}"))
}

/// pdf.js writes ligatures out as letters.
fn expand(c: char, into: &mut String) {
    match c {
        'ﬀ' => into.push_str("ff"),
        'ﬁ' => into.push_str("fi"),
        'ﬂ' => into.push_str("fl"),
        'ﬃ' => into.push_str("ffi"),
        'ﬄ' => into.push_str("ffl"),
        'ﬅ' | 'ﬆ' => into.push_str("st"),
        '\t' | '\n' | '\r' => into.push(' '),
        '\0' => {}
        _ => into.push(c),
    }
}

impl<'a> Device<'a> for Collector<'_> {
    fn draw_path(&mut self, _: &BezPath, _: DrawProps<'a>, _: &DrawMode) {}
    fn push_clip_path(&mut self, _: &ClipPath) {}
    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode, _: bool, _: bool) {}
    fn draw_image(&mut self, _: Image<'a, '_>, _: ImageDrawProps<'a>) {}
    fn pop_clip(&mut self) {}
    fn pop_transparency_group(&mut self) {}

    fn draw_glyph_run(&mut self, run: &GlyphRun<'_, 'a>, props: DrawProps<'a>, _: &DrawMode) {
        let color = hex(&props.paint);
        for glyph in run.glyphs() {
            if *self.left == 0 {
                self.over = true;
                return;
            }
            *self.left -= 1;
            let place: Affine = props.transform * glyph.transform();
            let origin = place * Point::ZERO;
            let up = place * Point::new(0.0, 1000.0);
            let size = (up - origin).hypot();
            if !(size.is_finite() && size > 0.0 && origin.x.is_finite() && origin.y.is_finite()) {
                continue;
            }
            let (advance, key) = match &**glyph {
                Glyph::Outline(g) => (g.advance_width(), Some(g.identifier().font_key())),
                Glyph::Type3(g) => (g.advance_width(), None),
            };
            let advance = f64::from(advance.unwrap_or(0.0));
            let width = (place * Point::new(advance, 0.0) - origin).hypot();
            let face = key.and_then(|k| self.fonts.face(k));
            let (font, bold, italic) = match face {
                Some(f) => (f.name.as_str(), f.bold, f.italic),
                None => ("unknown", false, false),
            };
            let mut text = String::new();
            match glyph.as_unicode() {
                Some(hayro::hayro_interpret::hayro_cmap::BfString::Char(c)) => expand(c, &mut text),
                Some(hayro::hayro_interpret::hayro_cmap::BfString::String(s)) => {
                    s.chars().for_each(|c| expand(c, &mut text))
                }
                // Like pdf.js: a glyph without a mapping keeps its code.
                None => expand(char::from_u32(glyph.char_code()).unwrap_or('\u{fffd}'), &mut text),
            }
            self.runs.push(Placed {
                text,
                x: origin.x,
                y: origin.y,
                width,
                size,
                font,
                bold,
                italic,
                color: color.clone(),
            });
        }
    }
}
