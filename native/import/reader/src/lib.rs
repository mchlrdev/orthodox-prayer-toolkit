//! Reading foreign files (PDF, scans, Word) for Import. Used by the
//! `prayer-reader` helper process only: a hostile file may crash it, never the app.

pub mod docx;
pub mod html;
pub mod jobs;
pub mod ocr;
pub mod pdf;
pub mod picture;
pub mod tree;
