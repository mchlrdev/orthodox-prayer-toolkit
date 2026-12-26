//! The kernel's input: rows of cells ([`crate::compose`] makes them; the
//! TypeScript types are in `packages/core/src/typesetInput.ts`) and the page.
//!
//! Colours and fonts are names; lengths are in one unit of the caller's
//! choice (the editor passes CSS px). Text is UTF-8 here; offsets given in the
//! input (`breaks`) are UTF-16 code units, as Core counts them.

use std::hash::{Hash, Hasher};

use serde::{Deserialize, Serialize};

pub const INPUT_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Dir {
    #[default]
    Ltr,
    Rtl,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    #[default]
    Start,
    Center,
    End,
    Justify,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Caps {
    #[default]
    None,
    Upper,
    Small,
}

/// Where the first baseline lies and how high a paragraph is.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum LineBox {
    /// Each line is `pitch` high with the font centred in it (CSS).
    #[default]
    Centered,
    /// First baseline `top` em below the paragraph's top; the paragraph ends
    /// at its last baseline (print).
    Edge { top: f32 },
}

/// A piece of a paragraph in one style.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Run {
    /// `\n` ends a line of a verse.
    pub text: String,
    pub weight: u16,
    pub italic: bool,
    pub color: String,
    pub tracking: f32,
    pub caps: Caps,
    /// Set but not part of the text: it has no offsets.
    pub decoration: bool,
    /// Hyphenation points the kernel cannot find itself (UTF-16, into `text`).
    pub breaks: Vec<u32>,
    /// Text of the input method, set by the document.
    #[serde(skip)]
    pub composing: bool,
}

/// One paragraph: a Block in one Variant column.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Cell {
    pub lang: String,
    pub dir: Dir,
    pub font: String,
    pub fallback_fonts: Vec<String>,
    pub size: f32,
    /// Baseline to baseline.
    pub pitch: f32,
    pub line_box: LineBox,
    pub align: Align,
    /// How narrow a justified line may squeeze its spaces, as a share of their
    /// natural width; `None`: two thirds, the print rule.
    pub min_space: Option<f32>,
    /// Break as a browser does: after any space, and each justified line takes
    /// what fits (ragged ones always do).
    pub first_fit: bool,
    pub first_indent: f32,
    /// Indent of all lines on the start side.
    pub indent: f32,
    pub hyphenate: bool,
    pub hanging_punctuation: bool,
    pub runs: Vec<Run>,
}

impl Cell {
    /// The share of its width a space may lose in a justified line.
    pub(crate) fn shrink(&self) -> f32 {
        1.0 - self.min_space.unwrap_or(2.0 / 3.0).clamp(0.0, 1.0)
    }

    /// The text offsets count: all runs that are not decoration.
    pub fn source_text(&self) -> String {
        self.runs
            .iter()
            .filter(|r| !r.decoration)
            .map(|r| r.text.as_str())
            .collect()
    }
}

/// Equal inputs set equally, so a cell is its own cache key. Floats compare by
/// their bits for hashing; the input holds no NaN.
impl Eq for Cell {}

impl Hash for Cell {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.lang.hash(state);
        self.dir.hash(state);
        self.font.hash(state);
        self.fallback_fonts.hash(state);
        for v in [self.size, self.pitch, self.first_indent, self.indent] {
            v.to_bits().hash(state);
        }
        match self.line_box {
            LineBox::Centered => 0u8.hash(state),
            LineBox::Edge { top } => (1u8, top.to_bits()).hash(state),
        }
        self.align.hash(state);
        self.min_space.map(f32::to_bits).hash(state);
        self.first_fit.hash(state);
        self.hyphenate.hash(state);
        self.hanging_punctuation.hash(state);
        for run in &self.runs {
            run.text.hash(state);
            run.weight.hash(state);
            run.italic.hash(state);
            run.color.hash(state);
            run.tracking.to_bits().hash(state);
            run.caps.hash(state);
            run.decoration.hash(state);
            run.breaks.hash(state);
            run.composing.hash(state);
        }
    }
}

/// Whether a row starts on a new page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BreakBefore {
    /// Where it falls.
    #[default]
    None,
    Page,
    /// The next right-hand (odd) page; a left page passed over stays blank.
    Right,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Row {
    /// The Block id.
    pub id: String,
    /// Space above and below.
    pub before: f32,
    pub after: f32,
    /// A mark the shell draws beside the row.
    pub marker: Option<String>,
    /// Page rules, without effect on one endless page.
    #[serde(rename = "keepWithNext")]
    pub keep_with_next: bool,
    #[serde(rename = "keepTogether")]
    pub keep_together: bool,
    #[serde(rename = "breakBefore")]
    pub break_before: BreakBefore,
    /// A box without text (an image, a blank page): this high, never split,
    /// and its `cells` are not set. The shell draws what belongs there.
    pub height: Option<f32>,
    /// One per column; `None`: the column shows nothing here.
    pub cells: Vec<Option<Cell>>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct DocumentInput {
    pub version: u32,
    pub rows: Vec<Row>,
}

/// The horizontal room of one column: of the document, or with pages of the
/// page's text area.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
pub struct Column {
    pub x: f32,
    pub width: f32,
}

/// Pages of one size with mirrored margins: an odd page is a right page, its
/// inside margin on the left. Columns come from the document.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PageSpec {
    pub width: f32,
    pub height: f32,
    pub margin_top: f32,
    pub margin_bottom: f32,
    pub margin_inside: f32,
    pub margin_outside: f32,
    /// Fewest lines of a split paragraph that go to the next page.
    pub widows: u8,
    /// Fewest lines of a split paragraph that stay on the page it starts on.
    pub orphans: u8,
    /// The number of the first page.
    pub first: u32,
}

impl Default for PageSpec {
    /// A5 in pt with the print's margins (18, 14, 16 and 20 mm).
    fn default() -> Self {
        const MM: f32 = 72.0 / 25.4;
        Self {
            width: 148.0 * MM,
            height: 210.0 * MM,
            margin_top: 16.0 * MM,
            margin_bottom: 20.0 * MM,
            margin_inside: 18.0 * MM,
            margin_outside: 14.0 * MM,
            widows: 2,
            orphans: 2,
            first: 1,
        }
    }
}

impl PageSpec {
    pub fn text_width(&self) -> f32 {
        (self.width - self.margin_inside - self.margin_outside).max(1.0)
    }

    pub fn text_height(&self) -> f32 {
        (self.height - self.margin_top - self.margin_bottom).max(1.0)
    }

    /// The printed number of page `index` (from 0).
    pub fn number(&self, index: usize) -> usize {
        self.first as usize + index
    }

    /// Where the text area starts on page `index`.
    pub fn text_left(&self, index: usize) -> f32 {
        if self.number(index).is_multiple_of(2) {
            self.margin_outside
        } else {
            self.margin_inside
        }
    }
}
