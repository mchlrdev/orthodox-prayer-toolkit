//! Styled runs → [`Cell`]: the one place that says how a Block's text becomes a
//! paragraph. The caller resolves the Kind style into a [`Look`] (Core does:
//! `editorCellStyle`, or the print settings); this module applies the rules that
//! depend on the text itself:
//!
//! - an inline note takes the note style,
//! - the first letter of the first line takes the initial's colour, when the
//!   paragraph starts with a letter,
//! - a printed speaker label stands before the text without being part of it,
//! - a cell without text keeps one empty run, so typed text has its style.

use serde::{Deserialize, Serialize};
use unicode_normalization::char::is_combining_mark;

use crate::input::{Align, BreakBefore, Caps, Cell, Dir, LineBox, Row, Run};

/// How one run is set.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct RunStyle {
    pub weight: u16,
    pub italic: bool,
    pub color: String,
    pub tracking: f32,
    pub caps: Caps,
}

/// One Kind in one column, resolved. The JSON names are those of Core's
/// `editorCellStyle`; what the editor does not set is off.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Look {
    pub lang: String,
    pub dir: Dir,
    pub font: String,
    pub fallback_fonts: Vec<String>,
    pub size: f32,
    /// Baseline to baseline.
    pub pitch: f32,
    pub line_box: LineBox,
    pub align: Align,
    pub min_space: Option<f32>,
    pub first_fit: bool,
    /// Indent of the first line, and of all lines, on the start side.
    pub first_indent: f32,
    pub indent: f32,
    pub hyphenate: bool,
    pub hanging_punctuation: bool,
    /// Plain text.
    pub run: RunStyle,
    /// Notes in the plain style with this colour, unless `note` says more.
    pub note_color: String,
    pub note: Option<RunStyle>,
    /// Colour of the first letter; `None`: no initial.
    pub initial_color: Option<String>,
    /// Style of a printed speaker label; `None`: the label is not set.
    pub speaker: Option<RunStyle>,
    /// A mark the shell draws beside the row ("indicate").
    pub marker: Option<String>,
}

/// A stretch of a cell's text: plain or an inline note; `\n` ends a verse line.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Span<'a> {
    pub text: &'a str,
    pub note: bool,
    /// Hyphenation points the kernel cannot find itself (UTF-16, into `text`).
    pub breaks: &'a [u32],
}

/// What stands around the text in one cell.
#[derive(Debug, Clone, Copy, Default)]
pub struct Around<'a> {
    /// Room kept free at the start of the first line (the editor's speaker chip).
    pub first_indent: f32,
    /// A speaker label to print ([`Look::speaker`]).
    pub speaker: Option<&'a str>,
}

/// The paragraph of `spans` in the look `look`.
pub fn compose<'a>(look: &Look, spans: impl IntoIterator<Item = Span<'a>>, around: Around) -> Cell {
    let run = |text: &str, style: &RunStyle, color: &str, breaks: Vec<u32>| Run {
        text: text.to_owned(),
        weight: style.weight,
        italic: style.italic,
        color: color.to_owned(),
        tracking: style.tracking,
        caps: style.caps,
        breaks,
        ..Run::default()
    };
    let plain = &look.run;
    let mut runs = Vec::new();
    if let (Some(label), Some(style)) = (around.speaker, &look.speaker) {
        runs.push(Run {
            decoration: true,
            ..run(&format!("{label} "), style, &style.color, Vec::new())
        });
    }
    let labelled = runs.len();
    // Looked for in the first line's first plain text.
    let mut initial = look.initial_color.as_deref();
    for span in spans {
        if span.text.is_empty() {
            continue;
        }
        if span.note {
            let style = look.note.as_ref().unwrap_or(plain);
            let color = look.note.as_ref().map_or(&look.note_color, |n| &n.color);
            runs.push(run(span.text, style, color, span.breaks.to_vec()));
            if span.text.contains('\n') {
                initial = None;
            }
            continue;
        }
        let (mut text, mut skipped) = (span.text, 0);
        if let Some(color) = initial.take() {
            let letter = leading_initial(text);
            if !letter.is_empty() {
                runs.push(run(letter, plain, color, Vec::new()));
                text = &text[letter.len()..];
                skipped = letter.encode_utf16().count() as u32;
            }
        }
        if !text.is_empty() {
            let breaks = span.breaks.iter().filter(|b| **b > skipped);
            let breaks = breaks.map(|b| b - skipped).collect();
            runs.push(run(text, plain, &plain.color, breaks));
        }
    }
    if runs.len() == labelled {
        runs.push(run("", plain, &plain.color, Vec::new()));
    }
    Cell {
        lang: look.lang.clone(),
        dir: look.dir,
        font: look.font.clone(),
        fallback_fonts: look.fallback_fonts.clone(),
        size: look.size,
        pitch: look.pitch,
        line_box: look.line_box,
        align: look.align,
        min_space: look.min_space,
        first_fit: look.first_fit,
        first_indent: look.first_indent + around.first_indent,
        indent: look.indent,
        hyphenate: look.hyphenate,
        hanging_punctuation: look.hanging_punctuation,
        runs,
    }
}

/// A row with its text still to be set: what Core's `printDocumentInput` gives.
#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StyledRow {
    pub id: String,
    pub before: f32,
    pub after: f32,
    pub keep_with_next: bool,
    pub keep_together: bool,
    pub break_before: BreakBefore,
    pub height: Option<f32>,
    pub cells: Vec<Option<StyledCell>>,
}

#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(default)]
pub struct StyledCell {
    pub look: Look,
    pub spans: Vec<StyledSpan>,
    /// A speaker label to print.
    pub speaker: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(default)]
pub struct StyledSpan {
    pub text: String,
    pub note: bool,
    pub breaks: Vec<u32>,
}

impl StyledCell {
    pub fn compose(&self) -> Cell {
        let spans = self.spans.iter().map(|s| Span {
            text: &s.text,
            note: s.note,
            breaks: &s.breaks,
        });
        let around = Around {
            speaker: self.speaker.as_deref(),
            ..Around::default()
        };
        compose(&self.look, spans, around)
    }
}

impl StyledRow {
    pub fn compose(&self) -> Row {
        Row {
            id: self.id.clone(),
            before: self.before,
            after: self.after,
            marker: None,
            keep_with_next: self.keep_with_next,
            keep_together: self.keep_together,
            break_before: self.break_before,
            height: self.height,
            cells: self
                .cells
                .iter()
                .map(|c| c.as_ref().map(StyledCell::compose))
                .collect(),
        }
    }
}

/// The first letter of `text` with its marks, when it starts with a letter
/// (Core's `leadingInitial`, which the Typst print uses).
pub fn leading_initial(text: &str) -> &str {
    let mut chars = text.char_indices();
    match chars.next() {
        Some((_, first)) if first.is_alphabetic() && !is_combining_mark(first) => {}
        _ => return "",
    }
    let end = chars
        .find(|(_, c)| !is_combining_mark(*c))
        .map_or(text.len(), |(i, _)| i);
    &text[..end]
}
