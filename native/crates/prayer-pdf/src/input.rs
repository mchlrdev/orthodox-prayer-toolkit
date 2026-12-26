//! Core's `PrintDocumentInput` (`printStyle.ts`).

use std::collections::HashMap;

use prayer_typeset::{Column, Look, PageSpec, StyledRow};
use serde::Deserialize;

use crate::cover::Cover;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct PrintInput {
    /// The Prayer's title: running head, contents and the file's title.
    pub title: String,
    pub page: PageSpec,
    pub columns: Vec<Column>,
    /// The palette the looks' colour keys name; `base` is the text colour.
    pub colors: HashMap<String, PaletteColor>,
    pub settings: Settings,
    pub rows: Vec<PrintRow>,
    pub furniture: Furniture,
    pub problems: Vec<String>,
    /// The layout's page breaks: they make no row of their own.
    pub breaks: Vec<Break>,
    pub cover: Option<Cover>,
}

/// A page break of the layout and the row it follows.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Break {
    pub id: String,
    pub after: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct PrintRow {
    #[serde(flatten)]
    pub row: StyledRow,
    pub image: Option<PrintImage>,
    /// A page of its own, without running head and page number.
    pub bare: bool,
    /// A bookmark of this level.
    pub heading: Option<u8>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct PaletteColor {
    pub name: String,
    /// Percent.
    pub cmyk: [f32; 4],
    pub spot: bool,
}

/// The layout's page settings that are not already in [`PageSpec`].
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// mm.
    pub bleed: f32,
    pub crop_marks: bool,
    pub running_head: bool,
    pub folio: Folio,
    pub title_page: bool,
    pub contents: bool,
    /// Above the contents' entries; empty: none.
    pub contents_title: String,
    /// Blank pages at the end up to a multiple of this; "none": no padding.
    pub pad_to: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            bleed: 3.0,
            crop_marks: false,
            running_head: true,
            folio: Folio::Outside,
            title_page: false,
            contents: false,
            contents_title: String::new(),
            pad_to: "none".into(),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Folio {
    #[default]
    Outside,
    Center,
    None,
}

/// The looks of what stands around the rows.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Furniture {
    pub head: Look,
    pub folio: Look,
    pub title_page: Look,
    pub contents: Look,
    pub contents_title: Look,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct PrintImage {
    /// `data:<mime>;base64,…`
    pub data: String,
    /// `flow`, `page` or `bleed`.
    pub placement: String,
    /// `all`, `first` or `second`.
    pub column: String,
    /// `start`, `center` or `end`.
    pub align: String,
    /// pt. A vector picture comes with height 0 (see `fit.rs`).
    pub width: f32,
    pub height: f32,
    /// How high it may get, pt.
    #[serde(rename = "maxHeight")]
    pub max_height: f32,
}
