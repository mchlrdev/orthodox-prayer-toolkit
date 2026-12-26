//! What the TSX wrapper (`PrayerEditor.tsx`) sends. Text offsets everywhere
//! are UTF-16 code units of a cell's plain text, the lines of a `lines` cell
//! joined by "\n", as in the app.

use std::collections::HashMap;

/// Core's `editorCellStyle`: one Kind in one column.
pub use prayer_typeset::{Look as CellStyle, RunStyle};
use serde::{Deserialize, Serialize};

/// One stretch of a cell: plain text or an inline note.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Run {
    pub t: RunKind,
    pub v: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunKind {
    Text,
    Note,
}

#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(default)]
pub struct Setup {
    /// Column keys ("lang::variant"), left to right.
    pub columns: Vec<String>,
    /// Accessible name per column ("lang variant").
    pub names: Vec<String>,
    /// Kind to one style per column.
    pub styles: HashMap<String, Vec<CellStyle>>,
}

#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(default)]
pub struct Chip {
    pub label: String,
    /// Room it takes on the first line (Core's `editorSpeakerInset`).
    pub inset: f32,
}

#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RowData {
    pub id: String,
    pub kind: String,
    /// A `lines` cell (verse).
    pub line_mode: bool,
    /// Placeholder of an empty cell.
    pub label: String,
    pub speakers: Vec<Option<Chip>>,
    pub speaker_name: Option<String>,
    pub cells: Vec<Vec<Run>>,
    /// Columns with a validation problem.
    pub invalid: Vec<bool>,
    /// Room above and under the row for what the app draws there (the
    /// Import's source column).
    pub head: f32,
    pub tail: f32,
}

/// Where the columns sit (`geometry.ts`, the numbers of `styles.css`).
#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Geometry {
    pub split: bool,
    /// Left edge of a row's hover box.
    pub row_left: f32,
    pub row_width: f32,
    pub column_width: f32,
    pub cells: Vec<Padding>,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Padding {
    pub padding_left: f32,
    pub padding_right: f32,
}

/// A change of the document. Rows not named stay as they are.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Update {
    /// The Prayer the rows belong to (the app's name for it); another one
    /// replaces the whole document.
    pub prayer: Option<String>,
    pub setup: Option<Setup>,
    pub geometry: Option<Geometry>,
    /// All row ids, when rows came, went or moved.
    pub order: Option<Vec<String>>,
    pub rows: Vec<RowData>,
}

/// A find hit.
#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Match {
    pub block_id: String,
    pub column: String,
    pub start: u32,
    pub end: u32,
    pub current: bool,
}
