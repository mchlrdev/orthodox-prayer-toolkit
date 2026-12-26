//! The print view's pages: Core's print input laid out as a book
//! (`prayer-pdf`), drawn page by page, and the same book written as PDF.
//! TSX uses it through `src/print/PrintPages.tsx`.

mod color;
mod edit;
mod fonts;
mod geometry;
mod inserts;
mod paint;
mod raster;
mod state;
mod view;

pub use view::{PrintSurface, PrintTypefaces};
