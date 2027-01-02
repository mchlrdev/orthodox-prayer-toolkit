//! The text surface without a screen: the typeset document, the cell being
//! typed in, what keys and the pointer do (as the Electron editor's
//! `InlineEditor.tsx` does it), and what the app is told.
//!
//! Coordinates are the typeset document's: y 0 is the top of the first row, x
//! is the surface's. Offsets of the cell being typed in are bytes; everything
//! that leaves the model counts UTF-16 code units of the app's content, which
//! has no empty lines (see [`Buffer::normalized`]).

use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::sync::Arc;

use prayer_pdf::{Book, PrintInput};
use prayer_typeset::{
    Affinity, Around, Cell, Column, Composition, Dir, DocumentInput, FontStore, INPUT_VERSION,
    Movement, Position, Row, Span, compose, utf8_offset, utf16_offset,
};
use unicode_normalization::char::is_combining_mark;
use unicode_segmentation::UnicodeSegmentation;

use crate::buffer::{Buffer, EditKind, History, Snapshot, has_empty_lines, is_blank};
use crate::paper::{Paper, print_row, rows_of, typed_cell};
use crate::protocol::{CellStyle, Geometry, Match, RowData, Run, RunKind, Setup, Update};
use crate::spell::{Answer, Job, Spelling};

mod cell;
mod edit;
mod geometry;
mod keys;
mod navigate;
mod pointer;
mod spelling;
mod sync;

/// Space above and below every row (`EDITOR_ROW_PADDING`).
pub const ROW_PADDING: f32 = 8.0;
/// The speaker chip's height and the room beside it.
pub const CHIP_HEIGHT: f32 = 19.0;
pub const CHIP_GAP: f32 = 8.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Mods {
    pub shift: bool,
    pub control: bool,
    pub alt: bool,
    /// Command on macOS.
    pub platform: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CellRef {
    pub row: String,
    pub column: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CellRange {
    pub row: String,
    pub column: usize,
    pub start: u32,
    pub end: u32,
}

/// The selection (or caret) as the app hears of it.
#[derive(Debug, Clone, PartialEq)]
pub struct Selected {
    pub range: CellRange,
    pub over_note: bool,
    pub text: String,
}

pub use prayer_typeset::Rect as Area;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RevealMode {
    Nearest,
    Center,
    Start,
    /// To the middle, and only when it is not in view.
    Unseen,
}

/// Where the pointer is: a page and a point on it. The editor has one page,
/// and its points are the document's.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct At {
    pub page: usize,
    pub x: f32,
    pub y: f32,
}

/// What the model asks of its surroundings.
#[derive(Debug, Clone, PartialEq)]
pub enum Out {
    /// Pending text for the app. `focused` is false when the cell was left.
    Commit {
        cell: CellRef,
        runs: Vec<Run>,
        focused: bool,
        generation: u64,
        /// The Prayer the cell belongs to, and how its runs are to be read:
        /// the app may show another one when it hears this.
        prayer: String,
        line_mode: bool,
    },
    Uncommitted(bool),
    /// Typing the app has not taken: what a flush would commit right now.
    Pending {
        cell: CellRef,
        runs: Vec<Run>,
        generation: u64,
        prayer: String,
        line_mode: bool,
    },
    Split(CellRange),
    Spill(CellRange),
    MergePrevious(CellRef),
    MergeNext(CellRef),
    ToggleNote(CellRange),
    Undo,
    Redo,
    Selection(Option<Selected>),
    Focus(Option<CellRef>),
    SpeakerClick {
        row: String,
        area: Area,
    },
    NoteHover(Option<CellRange>),
    Copy(String),
    /// Read the clipboard, then call [`Editor::paste`].
    PasteRequest,
    /// Take the keyboard.
    Grab,
    /// Give the keyboard up.
    Blur,
    /// Scroll so that `top..bottom` shows.
    Reveal {
        top: f32,
        bottom: f32,
        mode: RevealMode,
    },
    /// Scroll so that the caret shows.
    RevealCaret,
    /// Scroll by a part of the viewport (Page Up / Down) or to an end.
    ScrollPage(f32),
    ScrollEnd(bool),
}

#[derive(Debug, Clone)]
struct Composing {
    range: Range<usize>,
    text: String,
}

/// The cell holding the caret.
#[derive(Debug)]
pub struct Active {
    pub row: String,
    pub column: usize,
    pub buffer: Buffer,
    pub anchor: usize,
    pub head: usize,
    pub affinity: Affinity,
    goal_x: Option<f32>,
    history: History,
    /// Typing the app has not taken yet.
    dirty: bool,
    /// Edited since the cell was entered.
    touched: bool,
    composing: Option<Composing>,
}

impl Active {
    pub fn selection(&self) -> Range<usize> {
        self.anchor.min(self.head)..self.anchor.max(self.head)
    }

    pub fn composing(&self) -> bool {
        self.composing.is_some()
    }

    fn snapshot(&self) -> Snapshot {
        Snapshot {
            buffer: self.buffer.clone(),
            anchor: self.anchor,
            head: self.head,
        }
    }

    fn utf16(&self, at: usize) -> u32 {
        utf16_offset(self.buffer.text(), at) as u32
    }
}

/// What a right click points at: the marked word, else the place itself. The
/// offsets are UTF-16, in the cell as the app has it.
#[derive(Debug, Clone, PartialEq)]
pub struct Pointed {
    pub start: u32,
    pub end: u32,
    pub word: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Grain {
    Char,
    Word,
    Line,
}

#[derive(Debug, Clone)]
struct Drag {
    grain: Grain,
    /// The unit the press selected.
    origin: Range<usize>,
}

/// The chip of a speaker beside the first line of a cell.
#[derive(Debug, Clone, PartialEq)]
pub struct ChipBox {
    pub label: String,
    pub area: Area,
}

pub struct Editor {
    pub doc: Paper,
    pub setup: Setup,
    pub geometry: Geometry,
    pub rows: HashMap<String, RowData>,
    order: Vec<String>,
    /// The Prayer the rows belong to.
    pub prayer: String,
    pub active: Option<Active>,
    /// The surface has the keyboard.
    pub focused: bool,
    pub matches: Vec<Match>,
    /// Words text recognition is unsure about: underlined.
    pub unclear: Vec<Match>,
    pending_focus: Option<(String, String, i64, i64)>,
    out: Vec<Out>,
    /// Rows whose drawing is out of date.
    dirty_rows: HashSet<String>,
    drag: Option<Drag>,
    hovered_note: Option<CellRange>,
    selection_sent: Option<Selected>,
    uncommitted: bool,
    /// The session's Undo or Redo was asked for from a cell in this column:
    /// the caret goes to where the step changed the text, once that arrives.
    follow: Option<usize>,
    pub spelling: Spelling,
    /// The caret sits where text was just typed.
    typing: bool,
    /// Moves with every edit: the idle commit waits for it to stand still.
    pub idle_generation: u64,
    pub mac: bool,
}

impl Editor {
    pub fn new(fonts: Arc<FontStore>, mac: bool) -> Self {
        Self {
            doc: Paper::galley(fonts),
            setup: Setup::default(),
            geometry: Geometry::default(),
            rows: HashMap::new(),
            order: Vec::new(),
            prayer: String::new(),
            active: None,
            focused: false,
            matches: Vec::new(),
            unclear: Vec::new(),
            pending_focus: None,
            out: Vec::new(),
            dirty_rows: HashSet::new(),
            drag: None,
            hovered_note: None,
            selection_sent: None,
            uncommitted: false,
            follow: None,
            spelling: Spelling::default(),
            typing: false,
            idle_generation: 0,
            mac,
        }
    }

    /// The model of the print view: it types into a book ([`Self::update_pages`]).
    pub fn pages(fonts: Arc<FontStore>, mac: bool) -> Self {
        Self {
            doc: Paper::pages(fonts.clone()),
            ..Self::new(fonts, mac)
        }
    }

    /// Other print fonts: a new book, which the next input fills.
    pub fn set_fonts(&mut self, fonts: Arc<FontStore>) {
        self.leave();
        self.drop_active();
        self.doc = Paper::pages(fonts);
    }

    /// The book as it is printed: the row typed in takes no line of its own.
    pub fn printed<R>(&mut self, f: impl FnOnce(&mut Book) -> R) -> Option<R> {
        self.doc.hold_blank(None);
        self.doc.settle();
        let result = self.doc.book_mut().map(f);
        self.hold_row();
        result
    }

    pub fn take(&mut self) -> Vec<Out> {
        self.report_selection();
        std::mem::take(&mut self.out)
    }

    pub fn take_dirty_rows(&mut self) -> HashSet<String> {
        std::mem::take(&mut self.dirty_rows)
    }

    pub fn order(&self) -> &[String] {
        &self.order
    }

    // ----- the document ----------------------------------------------------
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Unit {
    Char,
    Word,
    Line,
}

pub fn inside(area: Area, x: f32, y: f32) -> bool {
    x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height
}

/// Where what differs between `old` and `new` ends, in `new`.
fn changed_end(old: &str, new: &str) -> usize {
    let same = |a: &(char, char)| a.0 == a.1;
    let prefix: usize = old.chars().zip(new.chars()).take_while(same).map(|(c, _)| c.len_utf8()).sum();
    let suffix: usize = old[prefix..]
        .chars()
        .rev()
        .zip(new[prefix..].chars().rev())
        .take_while(same)
        .map(|(c, _)| c.len_utf8())
        .sum();
    // Never between a letter and its accent.
    let at = new.len() - suffix;
    new.grapheme_indices(true)
        .map(|(i, _)| i)
        .find(|&i| i >= at)
        .unwrap_or(new.len())
}

/// UTF-16 offsets of the cell as the app has it (empty lines gone).
fn normalized_offsets(a: &Active, start: usize, end: usize) -> (u32, u32) {
    if !has_empty_lines(a.buffer.text()) {
        return (a.utf16(start), a.utf16(end));
    }
    let normalized = a.buffer.normalized();
    let at = |o: usize| utf16_offset(normalized.text(), a.buffer.normalized_offset(o)) as u32;
    (at(start), at(end))
}

/// A selection in the app's content: UTF-16 offsets and the text between them,
/// empty lines gone.
fn normalized_selection(a: &Active, range: Range<usize>) -> (u32, u32, String) {
    if !has_empty_lines(a.buffer.text()) {
        return (
            a.utf16(range.start),
            a.utf16(range.end),
            a.buffer.text()[range].to_owned(),
        );
    }
    let normalized = a.buffer.normalized();
    let from = a.buffer.normalized_offset(range.start);
    let to = a.buffer.normalized_offset(range.end).max(from);
    (
        utf16_offset(normalized.text(), from) as u32,
        utf16_offset(normalized.text(), to) as u32,
        normalized.text()[from..to].to_owned(),
    )
}

fn floor_char(text: &str, at: usize) -> usize {
    let mut at = at.min(text.len());
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    at
}

fn previous_grapheme(text: &str, at: usize) -> usize {
    text[..at]
        .grapheme_indices(true)
        .next_back()
        .map_or(0, |(i, _)| i)
}

fn next_grapheme(text: &str, at: usize) -> usize {
    text[at..]
        .graphemes(true)
        .next()
        .map_or(at, |g| at + g.len())
}

/// Backspace takes a letter's last mark alone (accents, titla), but an emoji
/// or a flag as a whole.
fn backspace_start(text: &str, at: usize) -> usize {
    let start = previous_grapheme(text, at);
    let cluster = &text[start..at];
    let mut chars = cluster.char_indices();
    match chars.next_back() {
        Some((i, last))
            if i > 0 && is_combining_mark(last) && !('\u{fe00}'..='\u{fe0f}').contains(&last) =>
        {
            start + i
        }
        _ => start,
    }
}
