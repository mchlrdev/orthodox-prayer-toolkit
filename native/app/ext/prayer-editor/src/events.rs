//! The events and their payloads, as TSX receives them. Columns are keys
//! ("lang::variant"), offsets UTF-16 code units; rectangles are relative to
//! the surface's top left corner.

use nsh_core::prelude::*;

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct RunJs {
    /// "text" or "note".
    pub t: String,
    pub v: String,
}

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct CellJs {
    /// The Prayer the surface showed (`Update::prayer`).
    pub prayer: String,
    pub block_id: String,
    pub column: String,
}

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct RangeJs {
    pub prayer: String,
    pub block_id: String,
    pub column: String,
    pub start: u32,
    pub end: u32,
}

/// Text of a cell for the app to store.
#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct CommitJs {
    /// The Prayer the text was typed into.
    pub prayer: String,
    /// The cell holds lines (a verse).
    pub line_mode: bool,
    pub block_id: String,
    pub column: String,
    pub runs: Vec<RunJs>,
    /// The caret is still in the cell (the user paused); false: left.
    pub focused: bool,
    /// Which edit this is, for `committed()`.
    pub generation: f64,
}

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct RectJs {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct SelectionJs {
    pub block_id: String,
    pub column: String,
    pub start: u32,
    pub end: u32,
    /// The selection (or caret) is inside an inline note.
    pub over_note: bool,
    /// The selected text.
    pub text: String,
    /// The box of the selection, or of the caret.
    pub rect: Option<RectJs>,
    /// On the pages: the space between a Prayer title above and the box.
    pub room: Option<f32>,
}

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct NoteJs {
    pub block_id: String,
    pub column: String,
    pub start: u32,
    pub end: u32,
    pub rect: RectJs,
    /// On the pages: the space between a Prayer title above and the box.
    pub room: Option<f32>,
}

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct SpeakerJs {
    pub block_id: String,
    pub rect: RectJs,
}

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct ContextJs {
    pub block_id: String,
    pub column: String,
    /// Page coordinates, for the menu.
    pub x: f32,
    pub y: f32,
    /// On the cell's text (Cut, Copy and Paste apply).
    pub in_text: bool,
    /// What the click points at (nothing is selected by it): the marked word,
    /// else the place itself. UTF-16 offsets in the cell.
    pub text_start: Option<u32>,
    pub text_end: Option<u32>,
    /// The marked word under the pointer.
    pub misspelled: Option<String>,
    pub suggestions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct RowRectJs {
    pub block_id: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    /// From the top of the `layer`: where the row is in the scrolled text.
    pub top: f32,
    /// The room above and under the text that `height` has in it (the row's
    /// `head` and `tail` as laid out here). Reports arrive a few frames late,
    /// so they say this themselves.
    pub head: f32,
    pub tail: f32,
}

/// What the surface reports.
#[derive(Debug, Clone, PartialEq, Event)]
pub enum SurfaceEvent {
    /// The user paused, left the cell or a structural key needs the text.
    Commit(CommitJs),
    /// The text a flush would commit (after every edit).
    Pending(CommitJs),
    /// Typing not yet committed exists (or no longer).
    UncommittedChange(bool),
    /// Enter: a new Block starts at the selection.
    Split(RangeJs),
    /// Cmd/Ctrl+Enter: the text after the caret moves into the next Block.
    SpillToNext(RangeJs),
    /// Backspace at the start of a cell.
    MergePrevious(CellJs),
    /// Delete at the end of a cell.
    MergeNext(CellJs),
    /// Make the selection an inline note, or plain text again.
    ToggleNote(RangeJs),
    /// Undo beyond the cell's own history.
    UndoRequest,
    /// Redo beyond the cell's own history.
    RedoRequest,
    /// The caret or selection moved; none without a focused cell.
    SelectionChange(Option<SelectionJs>),
    /// The cell holding the caret.
    FocusChange(Option<CellJs>),
    /// The row under the pointer.
    HoverRow(Option<String>),
    /// A speaker chip was pressed.
    SpeakerClick(SpeakerJs),
    /// The pointer is over an inline note (none: it left).
    NoteHover(Option<NoteJs>),
    /// A secondary press in a cell.
    ContextMenu(ContextJs),
    /// The rows in view.
    RowRects(Vec<RowRectJs>),
    /// The top row in view.
    ScrollAnchor(Option<String>),
    /// The pointer is over an unclear word (none: it left).
    UnclearHover(Option<RectJs>),
}
