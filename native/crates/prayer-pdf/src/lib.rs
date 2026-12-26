//! The book of a Prayer and its PDF: from Core's print input
//! (`printDocumentInput`) through the typesetting kernel. [`Book`] says what
//! stands on each page; the PDF writer and the screen draw that, so neither
//! breaks a line again. See `docs/typeset-kernel.md`.
//!
//! ```no_run
//! use std::sync::Arc;
//! use prayer_pdf::{Options, PrintInput, print_pdf};
//! use prayer_typeset::FontStore;
//!
//! let mut fonts = FontStore::new();
//! fonts.add_dir("packages/typeset/fonts");
//! let input: PrintInput = serde_json::from_str(&std::fs::read_to_string("print.json")?)?;
//! let out = print_pdf(&input, Arc::new(fonts), &Options::default())?;
//! std::fs::write("out.pdf", out.pdf)?;
//! # Ok::<(), Box<dyn std::error::Error>>(())
//! ```

mod block;
mod book;
mod cover;
mod draw;
mod fit;
mod input;
mod inserts;
mod pdf;
mod picture;

pub use book::{Book, Error, Heading, Item, Picture, Sheet};
pub use cover::{Cover, CoverMode, CoverPicture, CoverSheet, CoverText, Spine, TitlePosition};
pub use input::{
    Break, Folio, Furniture, PaletteColor, PrintImage, PrintInput, PrintRow, Settings,
};
pub use inserts::{InsertBox, Shape};
pub use pdf::{Printed, print_pdf};
pub use picture::{data_url_bytes, vector_size};

/// How the palette's colours are written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ColorMode {
    /// Spot colours on their own plates, the others in CMYK: for the print shop.
    #[default]
    Print,
    /// Everything in RGB: for screens.
    Screen,
}

#[derive(Debug, Clone, Default)]
pub struct Options {
    pub color: ColorMode,
    /// Written into the file's metadata.
    pub authors: Vec<String>,
}
