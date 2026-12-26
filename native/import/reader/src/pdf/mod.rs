//! PDF: the text layer with positions and looks, and page pictures (hayro).

mod fonts;
pub mod render;
mod runs;
pub mod text;

pub use text::{PageText, TextItem};

pub use hayro::hayro_syntax::Pdf as Document;
use hayro::hayro_syntax::Pdf;

/// Opens a PDF; encrypted files with an empty password open too.
pub fn open(data: Vec<u8>) -> Result<Pdf, String> {
    Pdf::new(data).map_err(|_| "This PDF cannot be read (damaged or password protected)".to_string())
}
