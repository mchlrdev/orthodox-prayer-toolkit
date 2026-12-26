//! Glyphs → text runs, the shape pdf.js gives: a run is one look on one
//! baseline and never starts or ends with a space; spaces between runs are
//! runs of their own, so they never widen a line.

use super::text::TextItem;

/// A gap wider than this part of the font size starts a new run
/// (`pdfLayout.ts` puts a space there).
const RUN_GAP: f64 = 0.15;
/// A space the next letter does not leave this much room for was taken back by
/// the PDF (it moved the pen backwards): it is not part of the text.
const SPACE_ROOM: f64 = 0.02;

/// One glyph on the page.
pub struct Placed<'a> {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub size: f64,
    pub font: &'a str,
    pub bold: bool,
    pub italic: bool,
    pub color: Option<String>,
}

#[derive(Default)]
pub struct Runs {
    items: Vec<TextItem>,
    /// Spaces seen since the last letter, not placed yet.
    spaces: Option<TextItem>,
}

fn item(g: Placed<'_>) -> TextItem {
    TextItem {
        text: g.text,
        x: g.x,
        y: g.y,
        width: g.width,
        size: g.size,
        font: g.font.to_string(),
        bold: g.bold,
        italic: g.italic,
        color: g.color,
    }
}

impl Runs {
    pub fn push(&mut self, g: Placed<'_>) {
        if g.text.chars().all(char::is_whitespace) {
            match &mut self.spaces {
                Some(s) if (s.y - g.y).abs() < g.size * 0.1 => {
                    s.text.push_str(&g.text);
                    s.width = (g.x + g.width - s.x).max(s.width);
                }
                _ => {
                    self.flush_spaces();
                    self.spaces = Some(item(g));
                }
            }
            return;
        }
        let Some(last) = self.items.last_mut() else {
            self.flush_spaces();
            self.items.push(item(g));
            return;
        };
        let same_line = (last.y - g.y).abs() < g.size * 0.1;
        let gap = g.x - (last.x + last.width);
        if same_line && gap < g.size * SPACE_ROOM && gap >= -g.size * 0.5 {
            self.spaces = None;
        }
        let spaced = self.spaces.as_ref().map_or(0.0, |s| s.width);
        let joins = same_line
            && last.font == g.font
            && (last.size - g.size).abs() < 0.05
            && last.color == g.color
            && gap - spaced <= g.size * RUN_GAP
            && gap >= -g.size * 0.5;
        if joins {
            if let Some(spaces) = self.spaces.take() {
                last.text.push_str(&spaces.text);
            }
            last.text.push_str(&g.text);
            last.width = g.x + g.width - last.x;
        } else {
            self.flush_spaces();
            self.items.push(item(g));
        }
    }

    fn flush_spaces(&mut self) {
        if let Some(spaces) = self.spaces.take() {
            self.items.push(spaces);
        }
    }

    pub fn finish(mut self) -> Vec<TextItem> {
        self.flush_spaces();
        self.items
    }
}
