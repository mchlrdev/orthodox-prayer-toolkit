//! The typesetting kernel of the prayer editor: from resolved paragraphs
//! (made from styled text by [`compose`]) to positioned glyphs, caret and
//! selection, on one endless page or on pages ([`Document::set_pages`]).
//!
//! It knows neither the Prayer format nor any UI toolkit. See
//! `docs/typeset-kernel.md`.
//!
//! ```no_run
//! use std::sync::Arc;
//! use prayer_typeset::{Column, Document, DocumentInput, FontStore, Movement};
//!
//! let mut fonts = FontStore::new();
//! fonts.add_dir("packages/typeset/fonts");
//! fonts.add_system_fonts();
//! let column = Column { x: 12.0, width: 776.0 };
//! let mut doc = Document::new(Arc::new(fonts), vec![column]);
//! let input: DocumentInput = serde_json::from_str(&std::fs::read_to_string("doc.json")?)?;
//! doc.set_input(input)?;
//!
//! let view = doc.view(0.0, 600.0); // rows and glyph runs of the first screen
//! let cell = doc.cell_view(&view.rows[0].id, 0); // words to draw, one row laid out
//! let caret = doc.hit(120.0, 40.0).expect("a position");
//! let below = doc.move_caret(&caret, Movement::Down, None).expect("moved");
//! doc.layout_some(64); // the rest, in slices
//! # let _ = (view, below);
//! # Ok::<(), Box<dyn std::error::Error>>(())
//! ```

mod breaking;
mod compose;
mod document;
mod fonts;
mod input;
mod layout;
mod navigate;
mod offsets;
mod pages;
mod place;
mod shape;
mod view;

pub use compose::{
    Around, Look, RunStyle, Span, StyledCell, StyledRow, StyledSpan, compose, leading_initial,
};
pub use document::{Composition, Document, Error};
pub use fonts::{FaceId, FontFace, FontStore};
pub use input::{
    Align, BreakBefore, Caps, Cell, Column, Dir, DocumentInput, INPUT_VERSION, LineBox, PageSpec,
    Row, Run,
};
pub use navigate::{Affinity, Moved, Movement, Position};
pub use offsets::{utf8_offset, utf16_offset};
pub use pages::MAX_PAGES;
pub use place::{Fragment, PageBox, PageInfo};
pub use view::{CellView, Glyph, GlyphRun, LineRect, Piece, Rect, RowBox, View};
