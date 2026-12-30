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

    fn style(&self, kind: &str, column: usize) -> CellStyle {
        self.setup
            .styles
            .get(kind)
            .and_then(|s| s.get(column))
            .cloned()
            .unwrap_or_else(|| CellStyle {
                font: "Source Serif 4".into(),
                size: 16.0,
                pitch: 16.0 * 1.55,
                run: crate::protocol::RunStyle {
                    weight: 400,
                    color: "base".into(),
                    ..Default::default()
                },
                note_color: "accent".into(),
                ..Default::default()
            })
    }

    /// The kernel's cell for `runs` ([`compose`] has the text rules). The
    /// speaker is a chip of the shell's, which only takes room.
    fn typeset_cell(&self, data: &RowData, column: usize, runs: &[Run]) -> Option<Cell> {
        if let Some(book) = self.doc.book() {
            let printed = print_row(book.input(), &data.id)?.row.cells.get(column)?;
            return Some(typed_cell(printed.as_ref()?, runs));
        }
        let spans = runs.iter().map(|run| Span {
            text: &run.v,
            note: run.t == RunKind::Note,
            ..Span::default()
        });
        let chip = data.speakers.get(column).and_then(Option::as_ref);
        let around = Around {
            first_indent: chip.map_or(0.0, |c| c.inset),
            ..Around::default()
        };
        Some(compose(&self.style(&data.kind, column), spans, around))
    }

    /// The extra room the app asked for above and under a row's text.
    pub fn room(&self, id: &str) -> (f32, f32) {
        self.rows.get(id).map_or((0.0, 0.0), |data| {
            (
                data.head.clamp(0.0, 20_000.0),
                data.tail.clamp(0.0, 20_000.0),
            )
        })
    }

    fn typeset_row(&self, data: &RowData) -> Row {
        let (head, tail) = self.room(&data.id);
        Row {
            id: data.id.clone(),
            before: ROW_PADDING + head,
            after: ROW_PADDING + tail,
            marker: self.style(&data.kind, 0).marker,
            cells: (0..self.setup.columns.len())
                .map(|column| {
                    let runs = data.cells.get(column).map_or(&[][..], Vec::as_slice);
                    self.typeset_cell(data, column, runs)
                })
                .collect(),
            ..Row::default()
        }
    }

    fn columns_of(geometry: &Geometry, count: usize) -> Vec<Column> {
        (0..count.max(1))
            .map(|i| {
                let pad = geometry.cells.get(i).copied().unwrap_or_default();
                let (x, width) = if geometry.split {
                    (
                        geometry.row_left + i as f32 * geometry.column_width,
                        geometry.column_width,
                    )
                } else {
                    (geometry.row_left, geometry.row_width)
                };
                Column {
                    x: x + pad.padding_left,
                    width: (width - pad.padding_left - pad.padding_right).max(1.0),
                }
            })
            .collect()
    }

    /// Takes a change from the app.
    pub fn update(&mut self, update: Update) {
        let mut everything = false;
        if let Some(prayer) = update.prayer
            && prayer != self.prayer
        {
            // Ids like "v1" repeat: nothing is carried over. Pending typing is
            // committed first, under the Prayer it was typed into.
            self.leave();
            self.drop_active();
            self.pending_focus = None;
            self.follow = None;
            self.rows.clear();
            self.order.clear();
            self.prayer = prayer;
            everything = true;
        }
        if let Some(setup) = update.setup {
            if setup.columns != self.setup.columns {
                self.leave();
                self.drop_active();
            }
            self.setup = setup;
            everything = true;
        }
        if let Some(geometry) = update.geometry
            && geometry != self.geometry
        {
            self.geometry = geometry;
            everything = true;
        }
        let columns = Self::columns_of(&self.geometry, self.setup.columns.len());
        if columns != self.doc.columns() {
            self.doc.set_columns(columns);
        }

        let before = (self.follow.is_some() && (!update.rows.is_empty() || update.order.is_some()))
            .then(|| (self.rows.clone(), self.order.clone()));

        let mut changed = Vec::new();
        for mut data in update.rows {
            let id = data.id.clone();
            if self.active.as_ref().is_some_and(|a| a.row == id) {
                self.adopt(&mut data);
            }
            self.rows.insert(id.clone(), data);
            changed.push(id);
        }
        let reorder = update.order.is_some();
        if let Some(order) = update.order {
            self.order = order;
            let live: HashSet<&String> = self.order.iter().collect();
            self.rows.retain(|id, _| {
                let keep = live.contains(id);
                if !keep {
                    self.dirty_rows.insert(id.clone());
                }
                keep
            });
            if self
                .active
                .as_ref()
                .is_some_and(|a| !self.rows.contains_key(&a.row))
            {
                self.drop_active();
            }
        }

        // A new order alone (a split, a join, a move) typesets only what
        // changed; the document keeps the other rows.
        let reordered = reorder && !everything && {
            let rows: Vec<Row> = changed
                .iter()
                .filter_map(|id| self.rows.get(id))
                .map(|data| self.typeset_row(data))
                .collect();
            self.set_composition_shown(false);
            self.doc.set_order(&self.order, rows).is_ok()
        };

        if reordered {
            self.refresh_active();
            // The drawing and accessibility boxes are relative to the row.
            // A pure move still needs a frame to place them at the new tops.
            self.dirty_rows.extend(changed);
            if self.dirty_rows.is_empty()
                && let Some(id) = self.order.first()
            {
                self.dirty_rows.insert(id.clone());
            }
        } else if everything || reorder {
            let mut rows: Vec<Row> = Vec::with_capacity(self.order.len());
            for id in &self.order {
                let Some(data) = self.rows.get(id) else {
                    continue;
                };
                rows.push(self.typeset_row(data));
            }
            self.set_composition_shown(false);
            let _ = self.doc.set_input(DocumentInput {
                version: INPUT_VERSION,
                rows,
            });
            self.refresh_active();
            self.dirty_rows.extend(self.order.iter().cloned());
        } else {
            for id in changed {
                let Some(data) = self.rows.get(&id) else {
                    continue;
                };
                let row = self.typeset_row(data);
                if self.doc.replace_row(row).is_ok() {
                    if self.active.as_ref().is_some_and(|a| a.row == id) {
                        self.refresh_active();
                    }
                    self.dirty_rows.insert(id);
                }
            }
        }

        if let Some((rows, order)) = before {
            self.land(&rows, &order);
        }
        if let Some((row, column, start, end)) = self.pending_focus.take() {
            self.focus_cell(&row, &column, start, end);
        }
    }

    /// The app is about to take a step the keys here did not ask for (the menu,
    /// the key with the focus elsewhere): it shows its place all the same.
    pub fn follow_step(&mut self) {
        self.follow = Some(self.active.as_ref().map_or(0, |a| a.column));
    }

    /// The step brought no text: a later change from elsewhere is not it.
    pub fn unfollow(&mut self) {
        self.follow = None;
    }

    /// The session's Undo or Redo arrived: the caret goes to the end of what
    /// the step changed (a cell, a Block that came or went), and into view.
    /// Nothing different yet (an earlier commit coming back): it waits.
    fn land(&mut self, rows: &HashMap<String, RowData>, order: &[String]) {
        let Some(column) = self.follow else {
            return;
        };
        let text = |data: &RowData, column: usize| {
            data.cells
                .get(column)
                .map(|runs| Buffer::from_runs(runs).text().to_owned())
                .unwrap_or_default()
        };
        let here = |id: &&String| self.rows.contains_key(*id);
        // The row, its column, and the place (none: the end).
        let cell = self.order.iter().find_map(|id| {
            let now = self.rows.get(id)?;
            let Some(was) = rows.get(id) else {
                return Some((id.clone(), column, None));
            };
            let at = std::iter::once(column)
                .chain(0..now.cells.len())
                .find(|&c| was.cells.get(c) != now.cells.get(c))?;
            let (old, new) = (text(was, at), text(now, at));
            Some((id.clone(), at, (old != new).then(|| changed_end(&old, &new))))
        });
        let gone = || {
            let at = order.iter().position(|id| !self.rows.contains_key(id))?;
            let near = order[..at].iter().rev().find(here).or_else(|| order[at..].iter().find(here))?;
            Some((near.clone(), column, None))
        };
        // Kind or speaker alone.
        let other = || {
            let id = self.order.iter().find(|&id| rows.get(id) != self.rows.get(id))?;
            Some((id.clone(), column, None))
        };
        let moved = order != self.order.as_slice();
        let Some((row, column, place)) = cell.or_else(gone).or_else(other) else {
            if moved {
                self.follow = None;
                self.reveal_caret();
            }
            return;
        };
        self.follow = None;
        let Some(runs) = self.rows.get(&row).and_then(|data| data.cells.get(column)) else {
            return;
        };
        let end = Buffer::from_runs(runs).text().len();
        // Changed in form only, under the caret: it stays.
        let stays = place.is_none()
            && self.active.as_ref().is_some_and(|a| a.row == row && a.column == column);
        let at = match &self.active {
            Some(a) if stays => a.head,
            _ => place.unwrap_or(end),
        };
        if self.activate(&row, column, at, at) {
            self.reveal_caret();
        }
    }

    /// Takes the print view's input. `prayer` names the Prayer and edition,
    /// `columns` are the column keys, `names` what they are called, `lines` the
    /// rows that hold verse lines.
    pub fn update_pages(
        &mut self,
        prayer: &str,
        columns: &[String],
        names: &[String],
        lines: &HashSet<String>,
        input: PrintInput,
    ) -> Result<(), prayer_pdf::Error> {
        if self.prayer != prayer || self.setup.columns != columns {
            self.leave();
            self.drop_active();
            self.pending_focus = None;
            self.rows.clear();
            self.prayer = prayer.to_owned();
            self.setup.columns = columns.to_vec();
        }
        self.setup.names = names.to_vec();
        let before = self.follow.is_some().then(|| (self.rows.clone(), self.order.clone()));
        self.order.clear();
        let mut live = HashSet::new();
        for mut data in rows_of(&input, lines) {
            let id = data.id.clone();
            if self.active.as_ref().is_some_and(|a| a.row == id) {
                self.adopt(&mut data);
            }
            self.order.push(id.clone());
            live.insert(id.clone());
            self.rows.insert(id, data);
        }
        self.rows.retain(|id, _| live.contains(id));
        if self.active.as_ref().is_some_and(|a| !live.contains(&a.row)) {
            self.drop_active();
        }
        self.set_composition_shown(false);
        let Some(book) = self.doc.book_mut() else {
            return Ok(());
        };
        if let Err(error) = book.set(input) {
            // Nothing of the text stands on the empty page.
            if !matches!(error, prayer_pdf::Error::Input(_)) {
                self.leave();
                self.drop_active();
                self.order.clear();
                self.rows.clear();
            }
            return Err(error);
        }
        // What is typed and not yet the app's lies over its text again.
        self.refresh_active();
        self.hold_row();
        self.dirty_rows.extend(self.order.iter().cloned());
        if let Some((rows, order)) = before {
            self.land(&rows, &order);
        }
        if let Some((row, column, start, end)) = self.pending_focus.take() {
            self.focus_cell(&row, &column, start, end);
        }
        Ok(())
    }

    /// New content for the cell being typed in. The app's wins unless the user
    /// typed since (the next commit carries that).
    fn adopt(&mut self, data: &mut RowData) {
        let Some(active) = self.active.as_mut() else {
            return;
        };
        let Some(runs) = data.cells.get(active.column) else {
            return;
        };
        let incoming = Buffer::from_runs(runs);
        if incoming.normalized() == active.buffer.normalized() || active.dirty {
            return;
        }
        active.buffer = incoming;
        active.anchor = floor_char(active.buffer.text(), active.anchor);
        active.head = floor_char(active.buffer.text(), active.head);
        active.history = History::default();
        active.touched = false;
        active.composing = None;
    }

    /// Puts the buffer of the active cell into the typeset document.
    fn refresh_active(&mut self) {
        let Some(active) = &self.active else {
            return;
        };
        let (row, column) = (active.row.clone(), active.column);
        let runs = active.buffer.runs();
        let Some(data) = self.rows.get(&row) else {
            return;
        };
        let Some(cell) = self.typeset_cell(data, column, &runs) else {
            return;
        };
        let _ = self.doc.set_cell(&row, column, Some(cell));
        self.set_composition_shown(true);
        self.doc.settle();
        self.dirty_rows.insert(row);
    }

    fn set_composition_shown(&mut self, shown: bool) {
        let composition = self.active.as_ref().and_then(|a| {
            let c = a.composing.as_ref()?;
            Some(Composition {
                row: a.row.clone(),
                column: a.column,
                range: a.utf16(c.range.start) as usize..a.utf16(c.range.end) as usize,
                text: c.text.clone(),
            })
        });
        let _ = self.doc.set_composition(composition.filter(|_| shown));
    }

    /// The row being typed in keeps a line on the pages while it is blank.
    fn hold_row(&mut self) {
        let row = self.active.as_ref().map(|a| a.row.clone());
        self.doc.hold_blank(row.as_deref());
        self.doc.settle();
    }

    // ----- commits, focus --------------------------------------------------

    fn set_uncommitted(&mut self, value: bool) {
        if self.uncommitted != value {
            self.uncommitted = value;
            self.out.push(Out::Uncommitted(value));
        }
    }

    fn commit(&mut self, focused: bool) {
        let Some(active) = self.active.as_mut() else {
            return;
        };
        if !active.dirty {
            return;
        }
        active.dirty = false;
        let cell = CellRef {
            row: active.row.clone(),
            column: active.column,
        };
        let runs = active.buffer.normalized().runs();
        let line_mode = self.rows.get(&cell.row).is_some_and(|r| r.line_mode);
        self.out.push(Out::Commit {
            cell,
            runs,
            focused,
            generation: self.idle_generation,
            prayer: self.prayer.clone(),
            line_mode,
        });
        self.set_uncommitted(false);
    }

    /// The app took the pending text of `generation` itself.
    pub fn committed(&mut self, generation: u64) {
        if generation == self.idle_generation
            && let Some(a) = self.active.as_mut()
            && a.dirty
        {
            a.dirty = false;
            self.set_uncommitted(false);
        }
    }

    /// Commits pending typing without leaving the cell.
    pub fn flush(&mut self) {
        self.commit(true);
    }

    /// The user paused.
    pub fn idle(&mut self, generation: u64) {
        if generation == self.idle_generation
            && self.active.as_ref().is_some_and(|a| !a.composing())
        {
            self.commit(true);
        }
    }

    /// The end of editing a cell: commits, and the cell shows what the app
    /// will store.
    fn leave(&mut self) {
        // A composition in progress is committed, as a browser's blur does.
        if let Some(text) = self
            .active
            .as_ref()
            .and_then(|a| a.composing.as_ref().map(|c| c.text.clone()))
        {
            self.insert(&text);
        }
        self.commit(false);
        let Some(active) = self.active.as_mut() else {
            return;
        };
        active.history = History::default();
        if !active.touched {
            return;
        }
        active.touched = false;
        let normalized = active.buffer.normalized();
        active.anchor = active.buffer.normalized_offset(active.anchor);
        active.head = active.buffer.normalized_offset(active.head);
        active.buffer = normalized;
        let (row, column, runs) = (active.row.clone(), active.column, active.buffer.runs());
        if let Some(data) = self.rows.get_mut(&row)
            && let Some(cell) = data.cells.get_mut(column)
        {
            *cell = runs;
        }
        self.refresh_active();
    }

    fn drop_active(&mut self) {
        if self.active.take().is_some() {
            self.hold_row();
            self.set_uncommitted(false);
            self.out.push(Out::Focus(None));
        }
        self.drag = None;
    }

    pub fn focus_gained(&mut self) {
        if self.focused {
            return;
        }
        self.focused = true;
        self.touch_active();
        self.report_focus();
    }

    pub fn focus_lost(&mut self) {
        if !self.focused {
            return;
        }
        self.leave();
        self.follow = None;
        self.focused = false;
        self.typing = false;
        self.drag = None;
        self.touch_active();
        self.out.push(Out::Focus(None));
    }

    fn report_focus(&mut self) {
        if let Some(a) = &self.active {
            self.out.push(Out::Focus(Some(CellRef {
                row: a.row.clone(),
                column: a.column,
            })));
        }
    }

    fn touch_active(&mut self) {
        if let Some(a) = &self.active {
            self.dirty_rows.insert(a.row.clone());
        }
    }

    /// The view scrolled: selected text is said again, with where it is now.
    pub fn selection_moved(&mut self) {
        if self
            .active
            .as_ref()
            .is_some_and(|a| !a.selection().is_empty())
        {
            self.selection_sent = None;
            self.report_selection();
        }
    }

    fn report_selection(&mut self) {
        let now = self.active.as_ref().filter(|_| self.focused).map(|a| {
            let range = a.selection();
            // Offsets and text of the content the app has (empty lines gone),
            // as for Split.
            let (start, end, text) = normalized_selection(a, range.clone());
            Selected {
                range: CellRange {
                    row: a.row.clone(),
                    column: a.column,
                    start,
                    end,
                },
                over_note: a.buffer.over_note(range),
                text,
            }
        });
        if now != self.selection_sent {
            self.selection_sent.clone_from(&now);
            self.out.push(Out::Selection(now));
        }
    }

    /// Moves the caret into a cell, committing the one it leaves.
    fn activate(&mut self, row: &str, column: usize, anchor: usize, head: usize) -> bool {
        let same = self
            .active
            .as_ref()
            .is_some_and(|a| a.row == row && a.column == column);
        if !same {
            let Some(data) = self.rows.get(row) else {
                return false;
            };
            let Some(runs) = data.cells.get(column) else {
                return false;
            };
            let buffer = Buffer::from_runs(runs);
            self.leave();
            self.touch_active();
            self.active = Some(Active {
                row: row.to_owned(),
                column,
                buffer,
                anchor: 0,
                head: 0,
                affinity: Affinity::Downstream,
                goal_x: None,
                history: History::default(),
                dirty: false,
                touched: false,
                composing: None,
            });
            self.hold_row();
            if self.focused {
                self.report_focus();
            }
        }
        if !self.focused {
            self.focused = true;
            self.out.push(Out::Grab);
            self.report_focus();
        }
        self.select(anchor, head, Affinity::Downstream);
        true
    }

    /// Sets the selection in the active cell.
    fn select(&mut self, anchor: usize, head: usize, affinity: Affinity) {
        let Some(a) = self.active.as_mut() else {
            return;
        };
        let text = a.buffer.text();
        a.anchor = floor_char(text, anchor);
        a.head = floor_char(text, head);
        a.affinity = affinity;
        a.goal_x = None;
        a.history.seal();
        self.follow = None;
        self.typing = false;
        self.dirty_rows.insert(a.row.clone());
    }

    /// The app puts the caret somewhere. Offsets are UTF-16 in the app's
    /// content (empty lines gone); -1 is the end.
    pub fn focus_cell(&mut self, row: &str, column: &str, start: i64, end: i64) {
        let Some(index) = self.setup.columns.iter().position(|c| c == column) else {
            return;
        };
        if !self.rows.contains_key(row) {
            // Its row is still on the way (a split, an added block).
            self.pending_focus = Some((row.to_owned(), column.to_owned(), start, end));
            return;
        }
        let Some(runs) = self.rows[row].cells.get(index) else {
            return;
        };
        // The cell being typed in keeps empty lines the app's content lacks:
        // the app's offsets land in the normalized text, then in the buffer.
        let buffer = match &self.active {
            Some(a) if a.row == row && a.column == index => a.buffer.clone(),
            _ => Buffer::from_runs(runs),
        };
        let normalized = buffer.normalized();
        let at = |offset: i64| {
            if offset < 0 {
                buffer.len()
            } else {
                let byte = utf8_offset(normalized.text(), offset as usize);
                buffer.raw_offset(byte)
            }
        };
        let (anchor, head) = (at(start), at(end));
        self.focused = false;
        if self.activate(row, index, anchor, head) {
            self.reveal_caret();
        }
    }

    pub fn blur(&mut self) {
        if self.focused {
            self.out.push(Out::Blur);
        }
        self.focus_lost();
    }

    pub fn selection_text(&self) -> String {
        self.active
            .as_ref()
            .map_or_else(String::new, |a| a.buffer.text()[a.selection()].to_owned())
    }

    // ----- editing ---------------------------------------------------------

    /// After every change of the buffer.
    fn edited(&mut self) {
        self.follow = None;
        let Some(a) = self.active.as_mut() else {
            return;
        };
        a.dirty = true;
        a.touched = true;
        a.goal_x = None;
        a.affinity = Affinity::Downstream;
        self.idle_generation += 1;
        let cell = CellRef {
            row: a.row.clone(),
            column: a.column,
        };
        let runs = a.buffer.runs();
        self.set_uncommitted(true);
        let line_mode = self.rows.get(&cell.row).is_some_and(|r| r.line_mode);
        self.out.push(Out::Pending {
            cell,
            runs,
            generation: self.idle_generation,
            prayer: self.prayer.clone(),
            line_mode,
        });
        self.refresh_active();
        self.reveal_caret();
    }

    fn replace(&mut self, range: Range<usize>, text: &str, kind: EditKind) {
        let Some(a) = self.active.as_mut() else {
            return;
        };
        if range.is_empty() && text.is_empty() {
            return;
        }
        let before = a.snapshot();
        // Typing over a selection is a step of its own.
        if !range.is_empty() && kind == EditKind::Typing {
            a.history.seal();
        }
        a.history.record(kind, before);
        let start = range.start;
        a.buffer.replace(range, text);
        a.anchor = start + text.len();
        a.head = a.anchor;
        self.typing = true;
        self.edited();
    }

    /// Replaces the selection.
    fn insert(&mut self, text: &str) {
        let Some(a) = self.active.as_mut() else {
            return;
        };
        if let Some(c) = a.composing.take() {
            self.set_composition_shown(false);
            self.replace(c.range, text, EditKind::Typing);
            return;
        }
        let range = a.selection();
        let kind = if text.contains('\n') {
            EditKind::Other
        } else {
            EditKind::Typing
        };
        self.replace(range, text, kind);
    }

    /// Text the keyboard (or input method) types.
    pub fn text_input(&mut self, text: &str) {
        if !self.focused || text.chars().all(|c| c.is_control() && c != '\n') {
            return;
        }
        self.insert(text);
    }

    /// The input method's marked text; empty or not composing ends it.
    pub fn composition(&mut self, composing: bool, text: &str) {
        let Some(a) = self.active.as_mut() else {
            return;
        };
        if composing && !text.is_empty() {
            let range = a
                .composing
                .as_ref()
                .map_or(a.selection(), |c| c.range.clone());
            a.anchor = range.start;
            a.head = range.end;
            a.composing = Some(Composing {
                range,
                text: text.to_owned(),
            });
        } else if a.composing.take().is_none() {
            return;
        }
        self.set_composition_shown(true);
        self.touch_active();
        self.reveal_caret();
    }

    pub fn paste(&mut self, text: &str) {
        // A vertical tab is a line break (Word's clipboard); other control
        // characters would break the Word export.
        let text = text.replace("\r\n", "\n").replace(['\r', '\u{b}'], "\n");
        let text = text.replace(|c: char| c < ' ' && c != '\n' && c != '\t', "");
        if text.is_empty() || !self.focused {
            return;
        }
        let Some(range) = self.active.as_ref().map(Active::selection) else {
            return;
        };
        self.replace(range, &text, EditKind::Other);
    }

    pub fn copy(&mut self) {
        let text = self.selection_text();
        if !text.is_empty() {
            self.out.push(Out::Copy(text));
        }
    }

    pub fn cut(&mut self) {
        let text = self.selection_text();
        if text.is_empty() {
            return;
        }
        self.out.push(Out::Copy(text));
        let Some(range) = self.active.as_ref().map(Active::selection) else {
            return;
        };
        self.replace(range, "", EditKind::Other);
    }

    pub fn select_all(&mut self) {
        let Some(len) = self.active.as_ref().map(|a| a.buffer.len()) else {
            return;
        };
        self.select(0, len, Affinity::Downstream);
    }

    fn range_in_normalized(&self) -> Option<CellRange> {
        let a = self.active.as_ref()?;
        let range = a.selection();
        let (start, end) = normalized_offsets(a, range.start, range.end);
        Some(CellRange {
            row: a.row.clone(),
            column: a.column,
            start,
            end,
        })
    }

    /// Mod+Shift+M: nothing for a caret, or across the lines of a verse.
    pub fn toggle_note(&mut self) {
        let Some(a) = &self.active else {
            return;
        };
        if a.selection().is_empty() {
            return;
        }
        let Some(range) = self.range_in_normalized() else {
            return;
        };
        self.flush();
        self.out.push(Out::ToggleNote(range));
    }

    /// Only white space: the placeholder shows, and the edges are the caret.
    fn blank(&self) -> bool {
        self.active.as_ref().is_some_and(|a| a.buffer.is_blank())
    }

    /// Backspace at the start (or Delete at the end) of a cell.
    fn at_edge(&self, backward: bool) -> bool {
        let Some(a) = &self.active else {
            return false;
        };
        if a.buffer.is_blank() {
            return true;
        }
        if !a.selection().is_empty() {
            return false;
        }
        let rest = if backward {
            &a.buffer.text()[..a.head]
        } else {
            &a.buffer.text()[a.head..]
        };
        rest.chars().all(|c| c == '\n')
    }

    fn delete(&mut self, backward: bool, unit: Unit) {
        let Some(a) = &self.active else {
            return;
        };
        let (selected, head) = (a.selection(), a.head);
        // Measuring the line lays the cell out, so ask before the text.
        let line_edge = (unit == Unit::Line).then(|| self.line_edge(!backward));
        let Some(a) = &self.active else {
            return;
        };
        let text = a.buffer.text();
        let range = if !selected.is_empty() {
            selected
        } else {
            match unit {
                Unit::Char if backward => backspace_start(text, head)..head,
                Unit::Char => head..next_grapheme(text, head),
                Unit::Word if backward => self.word_left(head)..head,
                Unit::Word => head..self.word_right(head),
                Unit::Line => {
                    let edge = match line_edge.unwrap_or(head) {
                        // At the line's edge already: the break itself goes.
                        e if e == head && backward => previous_grapheme(text, head),
                        e if e == head => next_grapheme(text, head),
                        e => e,
                    };
                    edge.min(head)..edge.max(head)
                }
            }
        };
        self.replace(range, "", EditKind::Deleting);
    }

    // ----- moving the caret ------------------------------------------------

    fn position(&self) -> Option<Position> {
        let a = self.active.as_ref()?;
        Some(Position {
            row: a.row.clone(),
            column: a.column,
            offset: a.utf16(a.head) as usize,
            affinity: a.affinity,
        })
    }

    /// The kernel's movement, kept inside the cell: `None` when it left it.
    fn kernel_move(&mut self, movement: Movement) -> Option<(usize, Affinity, Option<f32>)> {
        let position = self.position()?;
        let goal = self.active.as_ref()?.goal_x;
        let moved = self.doc.move_caret(&position, movement, goal)?;
        if moved.position.row != position.row || moved.position.column != position.column {
            return None;
        }
        let a = self.active.as_ref()?;
        Some((
            utf8_offset(a.buffer.text(), moved.position.offset),
            moved.position.affinity,
            moved.goal_x,
        ))
    }

    fn move_to(&mut self, head: usize, affinity: Affinity, extend: bool) {
        let Some(a) = &self.active else {
            return;
        };
        let anchor = if extend { a.anchor } else { head };
        self.select(anchor, head, affinity);
        self.reveal_caret();
    }

    fn rtl(&self) -> bool {
        self.active.as_ref().is_some_and(|a| {
            let dir = match self.doc.book() {
                Some(book) => print_row(book.input(), &a.row)
                    .and_then(|r| r.row.cells.get(a.column)?.as_ref())
                    .map(|c| c.look.dir),
                None => self
                    .rows
                    .get(&a.row)
                    .map(|r| self.style(&r.kind, a.column).dir),
            };
            dir == Some(Dir::Rtl)
        })
    }

    fn horizontal(&mut self, right: bool, extend: bool) {
        let Some(a) = &self.active else {
            return;
        };
        let selected = a.selection();
        if !extend && !selected.is_empty() {
            let to_end = right != self.rtl();
            let at = if to_end { selected.end } else { selected.start };
            return self.move_to(at, Affinity::Downstream, false);
        }
        let movement = if right {
            Movement::Right
        } else {
            Movement::Left
        };
        // At the cell's edge the caret stays, as in a browser's cell.
        if let Some((head, affinity, _)) = self.kernel_move(movement) {
            self.move_to(head, affinity, extend);
        }
    }

    fn word_right(&self, at: usize) -> usize {
        let Some(a) = &self.active else {
            return at;
        };
        let text = a.buffer.text();
        if self.mac {
            text.unicode_word_indices()
                .map(|(i, w)| i + w.len())
                .find(|end| *end > at)
                .unwrap_or(text.len())
        } else {
            text.unicode_word_indices()
                .map(|(i, _)| i)
                .find(|start| *start > at)
                .unwrap_or(text.len())
        }
    }

    fn word_left(&self, at: usize) -> usize {
        let Some(a) = &self.active else {
            return at;
        };
        a.buffer
            .text()
            .unicode_word_indices()
            .map(|(i, _)| i)
            .take_while(|start| *start < at)
            .last()
            .unwrap_or(0)
    }

    /// The start or end of the shown line the caret is on.
    fn line_edge(&mut self, end: bool) -> usize {
        let movement = if end {
            Movement::LineEnd
        } else {
            Movement::LineStart
        };
        let head = self.active.as_ref().map_or(0, |a| a.head);
        self.kernel_move(movement).map_or(head, |(at, ..)| at)
    }

    fn line_key(&mut self, end: bool, extend: bool) {
        let movement = if end {
            Movement::LineEnd
        } else {
            Movement::LineStart
        };
        if let Some((head, affinity, _)) = self.kernel_move(movement) {
            self.move_to(head, affinity, extend);
        }
    }

    /// The start or end of the line between breaks, stepping to the next one
    /// when already there.
    fn paragraph(&mut self, down: bool, extend: bool) {
        let Some(a) = &self.active else {
            return;
        };
        let (text, head) = (a.buffer.text(), a.head);
        let at = if down {
            let from = if text[head..].starts_with('\n') {
                head + 1
            } else {
                head
            };
            text[from..].find('\n').map_or(text.len(), |i| from + i)
        } else {
            let to = if text[..head].ends_with('\n') {
                head - 1
            } else {
                head
            };
            text[..to].rfind('\n').map_or(0, |i| i + 1)
        };
        self.move_to(at, Affinity::Downstream, extend);
    }

    /// The line of the caret and the number of lines in the cell.
    fn caret_line(&mut self) -> Option<(usize, usize)> {
        let position = self.position()?;
        self.doc.line_of(&position)
    }

    fn caret_x(&mut self) -> Option<f32> {
        let position = self.position()?;
        self.doc.goal_x(&position)
    }

    fn vertical(&mut self, down: bool, extend: bool) {
        let Some(a) = &self.active else {
            return;
        };
        let selected = a.selection();
        let collapsed = selected.is_empty();
        if !extend && !collapsed {
            let at = if down { selected.end } else { selected.start };
            self.move_to(at, Affinity::Downstream, false);
        }
        let Some((line, lines)) = self.caret_line() else {
            return;
        };
        let boundary = self.blank() || if down { line + 1 >= lines } else { line == 0 };
        let len = self.active.as_ref().map_or(0, |a| a.buffer.len());
        let edge = if down { len } else { 0 };
        if boundary {
            if !extend && collapsed && self.leave_vertically(down) {
                return;
            }
            return self.move_to(edge, Affinity::Downstream, extend);
        }
        let movement = if down { Movement::Down } else { Movement::Up };
        if let Some((head, affinity, goal)) = self.kernel_move(movement) {
            self.move_to(head, affinity, extend);
            if let Some(a) = self.active.as_mut() {
                a.goal_x = goal;
            }
        }
    }

    /// Up on the first line or Down on the last: into the neighbouring row, at
    /// the same x.
    fn leave_vertically(&mut self, down: bool) -> bool {
        let Some(a) = &self.active else {
            return false;
        };
        let (row, column, goal) = (a.row.clone(), a.column, a.goal_x);
        let Some(index) = self.order.iter().position(|id| *id == row) else {
            return false;
        };
        let target = if down {
            index + 1
        } else {
            index.wrapping_sub(1)
        };
        let Some(target) = self.order.get(target).cloned() else {
            return false;
        };
        let Some(x) = goal.or_else(|| self.caret_x()) else {
            return false;
        };
        let offset = self.offset_on_line(&target, column, !down, x);
        if !self.activate(&target, column, 0, 0) {
            return false;
        }
        let at = self
            .active
            .as_ref()
            .map_or(0, |a| utf8_offset(a.buffer.text(), offset.0));
        self.select(at, at, offset.1);
        if let Some(a) = self.active.as_mut() {
            a.goal_x = Some(x);
        }
        self.reveal_caret();
        true
    }

    /// Where the caret lands on the first (or last) line of a cell at `x`.
    fn offset_on_line(
        &mut self,
        row: &str,
        column: usize,
        last: bool,
        x: f32,
    ) -> (usize, Affinity) {
        let start = (0, Affinity::Downstream);
        let text = self
            .doc
            .cell_text(row, column)
            .unwrap_or_default()
            .to_owned();
        if is_blank(&text) {
            return start;
        }
        let Some(view) = self.doc.cell_view(row, column) else {
            return start;
        };
        let index = if last {
            view.lines.len().saturating_sub(1)
        } else {
            0
        };
        let Some(line) = view.lines.get(index) else {
            return start;
        };
        let on_line = view
            .pieces
            .iter()
            .filter(|p| p.baseline >= line.top && p.baseline <= line.top + line.height);
        let (left, right) = on_line.fold((f32::MAX, f32::MIN), |(l, r), p| {
            (l.min(view.x + p.x), r.max(view.x + p.x + p.width))
        });
        let end = (utf16_offset(&text, text.len()), Affinity::Downstream);
        if left > right {
            return if last { end } else { start };
        }
        let x = x.clamp(left, right);
        if !last && x <= left + 2.0 {
            return start;
        }
        if last && x >= right - 2.0 {
            return end;
        }
        match self.doc.hit_line(row, column, index, x) {
            Some(p) => (p.offset, p.affinity),
            None => end,
        }
    }

    /// Tab: the next cell, row by row.
    fn tab(&mut self, back: bool) {
        let Some(a) = &self.active else {
            return;
        };
        let columns = self.setup.columns.len();
        let Some(index) = self.order.iter().position(|id| *id == a.row) else {
            return;
        };
        let at = index * columns + a.column;
        let next = if back {
            at.checked_sub(1)
        } else {
            (at + 1 < self.order.len() * columns).then_some(at + 1)
        };
        let Some(next) = next else {
            return self.blur();
        };
        let row = self.order[next / columns].clone();
        if self.activate(&row, next % columns, 0, 0) {
            self.reveal_caret();
        }
    }

    fn undo_redo(&mut self, redo: bool) {
        let Some(a) = self.active.as_mut() else {
            return;
        };
        if a.dirty {
            // The cell's own typing, as a browser undoes it.
            let now = a.snapshot();
            let back = if redo {
                a.history.redo(now)
            } else {
                a.history.undo(now)
            };
            let Some(back) = back else {
                return;
            };
            a.buffer = back.buffer;
            a.anchor = back.anchor;
            a.head = back.head;
            self.edited();
            return;
        }
        // The session's history. The cell keeps the keys: what it holds is
        // committed, so it takes the restored text.
        let column = a.column;
        self.leave();
        self.follow = Some(column);
        self.out.push(if redo { Out::Redo } else { Out::Undo });
    }

    // ----- keys ------------------------------------------------------------

    /// A named key or a shortcut. `key` is the DOM's `KeyboardEvent.key`.
    /// False when the key is not the editor's.
    pub fn key(&mut self, key: &str, m: Mods) -> bool {
        let composing = self.active.as_ref().is_some_and(Active::composing);
        if !self.focused || self.active.is_none() || composing {
            return false;
        }
        let shift = m.shift;
        let mac = self.mac;
        // The modifier of shortcuts, and of moving by words.
        let primary = if mac { m.platform } else { m.control };
        let word = if mac { m.alt } else { m.control };
        match key {
            "Enter" => {
                if shift {
                    self.insert("\n");
                } else if (m.control || m.platform) && !m.alt {
                    if let Some(range) = self.range_in_normalized() {
                        self.flush();
                        self.out.push(Out::Spill(range));
                    }
                } else if m.alt {
                    self.insert("\n");
                } else if let Some(range) = self.range_in_normalized() {
                    self.flush();
                    self.out.push(Out::Split(range));
                }
            }
            "Backspace" | "Delete" => {
                let backward = key == "Backspace";
                let plain = !(m.alt || m.control || m.platform || shift);
                if plain && self.at_edge(backward) {
                    let cell = self.active.as_ref().map(|a| CellRef {
                        row: a.row.clone(),
                        column: a.column,
                    });
                    self.flush();
                    if let Some(cell) = cell {
                        self.out.push(if backward {
                            Out::MergePrevious(cell)
                        } else {
                            Out::MergeNext(cell)
                        });
                    }
                } else {
                    let unit = if word {
                        Unit::Word
                    } else if m.platform {
                        Unit::Line
                    } else {
                        Unit::Char
                    };
                    self.delete(backward, unit);
                }
            }
            "ArrowLeft" | "ArrowRight" => {
                let right = key == "ArrowRight";
                if mac && m.platform {
                    self.line_key(right != self.rtl(), shift);
                } else if word {
                    let forward = right != self.rtl();
                    let head = self.active.as_ref().map_or(0, |a| a.head);
                    let at = if forward {
                        self.word_right(head)
                    } else {
                        self.word_left(head)
                    };
                    self.move_to(at, Affinity::Downstream, shift);
                } else {
                    self.horizontal(right, shift);
                }
            }
            "ArrowUp" | "ArrowDown" => {
                let down = key == "ArrowDown";
                if mac && m.platform || !mac && m.control {
                    if mac {
                        let len = self.active.as_ref().map_or(0, |a| a.buffer.len());
                        self.move_to(if down { len } else { 0 }, Affinity::Downstream, shift);
                    } else {
                        self.paragraph(down, shift);
                    }
                } else if m.alt {
                    self.paragraph(down, shift);
                } else {
                    self.vertical(down, shift);
                }
            }
            "Home" | "End" => {
                let end = key == "End";
                if mac {
                    if shift {
                        let len = self.active.as_ref().map_or(0, |a| a.buffer.len());
                        self.move_to(if end { len } else { 0 }, Affinity::Downstream, true);
                    } else {
                        self.out.push(Out::ScrollEnd(end));
                    }
                } else if m.control {
                    let len = self.active.as_ref().map_or(0, |a| a.buffer.len());
                    self.move_to(if end { len } else { 0 }, Affinity::Downstream, shift);
                } else {
                    self.line_key(end, shift);
                }
            }
            "PageUp" | "PageDown" => {
                self.out
                    .push(Out::ScrollPage(if key == "PageUp" { -0.9 } else { 0.9 }));
            }
            "Tab" => self.tab(shift),
            _ => {
                let letter = key.to_lowercase();
                if primary && !m.alt {
                    match letter.as_str() {
                        "a" if !shift => self.select_all(),
                        "c" if !shift => self.copy(),
                        "x" if !shift => self.cut(),
                        "v" => self.out.push(Out::PasteRequest),
                        "z" => self.undo_redo(shift),
                        "y" if !mac && !shift => self.undo_redo(true),
                        "m" if shift => self.toggle_note(),
                        _ => return false,
                    }
                } else if mac && m.control && !m.alt && !m.platform {
                    return self.emacs(&letter, shift);
                } else {
                    return false;
                }
            }
        }
        true
    }

    /// The Control keys of macOS text fields.
    fn emacs(&mut self, letter: &str, shift: bool) -> bool {
        match letter {
            "a" => self.paragraph(false, shift),
            "e" => self.paragraph(true, shift),
            "b" => self.horizontal(false, shift),
            "f" => self.horizontal(true, shift),
            "p" | "n" => {
                let movement = if letter == "n" {
                    Movement::Down
                } else {
                    Movement::Up
                };
                if let Some((head, affinity, goal)) = self.kernel_move(movement) {
                    self.move_to(head, affinity, shift);
                    if let Some(a) = self.active.as_mut() {
                        a.goal_x = goal;
                    }
                }
            }
            "h" => self.delete(true, Unit::Char),
            "d" => self.delete(false, Unit::Char),
            "k" => {
                let Some(a) = &self.active else {
                    return false;
                };
                let (text, head) = (a.buffer.text(), a.head);
                let end = text[head..].find('\n').map_or(text.len(), |i| head + i);
                let end = if end == head {
                    next_grapheme(text, head)
                } else {
                    end
                };
                self.replace(head..end, "", EditKind::Other);
            }
            _ => return false,
        }
        true
    }

    // ----- the pointer -----------------------------------------------------

    /// The row at document y.
    pub fn row_at(&mut self, y: f32) -> Option<(String, f32, f32)> {
        if y < 0.0 || y >= self.doc.height() {
            return None;
        }
        let index = self.doc.layout_range(y, y + 0.1).start;
        let id = self.doc.row_id(index)?.to_owned();
        let (top, height) = self.doc.row_rect(&id)?;
        Some((id, top, height))
    }

    fn in_row_box(&self, x: f32) -> bool {
        x >= self.geometry.row_left && x <= self.geometry.row_left + self.geometry.row_width
    }

    fn column_at(&self, x: f32) -> usize {
        let count = self.setup.columns.len();
        if !self.geometry.split || count < 2 {
            return 0;
        }
        let at = (x - self.geometry.row_left) / self.geometry.column_width;
        (at.floor().max(0.0) as usize).min(count - 1)
    }

    /// The speaker chips of a row, by column.
    pub fn chips(&mut self, row: &str) -> Vec<Option<ChipBox>> {
        let Some(data) = self.rows.get(row) else {
            return Vec::new();
        };
        let (kind, speakers) = (data.kind.clone(), data.speakers.clone());
        speakers
            .iter()
            .enumerate()
            .map(|(column, chip)| {
                let chip = chip.as_ref()?;
                let style = self.style(&kind, column);
                let view = self.doc.cell_view(row, column)?;
                let line = view.lines.first()?;
                let width = (chip.inset - CHIP_GAP).max(CHIP_HEIGHT);
                let x = if style.dir == Dir::Rtl {
                    view.x + view.width - width
                } else {
                    view.x
                };
                Some(ChipBox {
                    label: chip.label.clone(),
                    area: Area {
                        x,
                        y: view.y + line.top + (line.height - CHIP_HEIGHT) / 2.0,
                        width,
                        height: CHIP_HEIGHT,
                    },
                })
            })
            .collect()
    }

    /// The offset of a cell nearest a point (above it: the start, below: the
    /// end, as dragging past a browser's cell).
    fn offset_in(&mut self, row: &str, column: usize, at: At) -> Option<(usize, Affinity)> {
        let hit = self.doc.hit_cell(at.page, row, column, at.x, at.y)?;
        let text = self.doc.cell_text(row, column)?;
        Some((utf8_offset(text, hit.offset), hit.affinity))
    }

    fn unit(&self, grain: Grain, at: usize) -> Range<usize> {
        let Some(a) = &self.active else {
            return at..at;
        };
        let text = a.buffer.text();
        match grain {
            Grain::Char => at..at,
            Grain::Word => {
                let (start, word) = text
                    .split_word_bound_indices()
                    .take_while(|(i, _)| *i <= at)
                    .last()
                    .unwrap_or((0, ""));
                let mut end = start + word.len();
                if !self.mac && !is_blank(word) {
                    end += text[end..].len() - text[end..].trim_start_matches(' ').len();
                }
                start..end
            }
            Grain::Line => {
                let start = text[..at].rfind('\n').map_or(0, |i| i + 1);
                let end = text[at..].find('\n').map_or(text.len(), |i| at + i);
                start..end
            }
        }
    }

    /// The character under the pointer, where `at` is the caret place nearest
    /// to it: the one before the caret when the pointer is on its side.
    fn under_pointer(&mut self, x: f32, at: usize) -> usize {
        let Some(mut position) = self.position() else {
            return at;
        };
        let rtl = self.rtl();
        let Some(a) = &self.active else {
            return at;
        };
        let text = a.buffer.text();
        if at == 0 || text[..at].ends_with('\n') {
            return at;
        }
        let before = previous_grapheme(text, at);
        position.offset = a.utf16(at) as usize;
        position.affinity = a.affinity;
        match self.doc.caret(&position) {
            Some(caret) if (x < caret.x) != rtl => before,
            _ => at,
        }
    }

    /// A press in the text area. True when a drag may follow.
    pub fn press(&mut self, x: f32, y: f32, clicks: u32, shift: bool) -> bool {
        self.drag = None;
        let row = self.row_at(y);
        let Some((row, ..)) = row.filter(|_| self.in_row_box(x)) else {
            self.blur();
            return false;
        };
        let chip = self
            .chips(&row)
            .into_iter()
            .flatten()
            .find(|c| inside(c.area, x, y));
        if let Some(chip) = chip {
            // The chip is a control of its own: the cell is left.
            self.blur();
            self.out.push(Out::SpeakerClick {
                row,
                area: chip.area,
            });
            return false;
        }
        let column = self.column_at(x);
        self.press_in(&row, column, At { page: 0, x, y }, clicks, shift)
    }

    /// A press on the cell of `row` in `column`. True when a drag may follow.
    pub fn press_in(&mut self, row: &str, column: usize, at: At, clicks: u32, shift: bool) -> bool {
        self.drag = None;
        let extend = shift
            && self.focused
            && self
                .active
                .as_ref()
                .is_some_and(|a| a.row == row && a.column == column);
        // The cell shows the buffer's text if it is the active one.
        let Some((offset, affinity)) = self.offset_in(row, column, at) else {
            return false;
        };
        if extend {
            let anchor = self.active.as_ref().map_or(0, |a| a.anchor);
            self.select(anchor, offset, affinity);
            self.drag = Some(Drag {
                grain: Grain::Char,
                origin: anchor..anchor,
            });
            return true;
        }
        if !self.activate(row, column, offset, offset) {
            return false;
        }
        // Keeping the keyboard: the press took it from the sink for a moment.
        self.out.push(Out::Grab);
        let grain = match clicks {
            0 | 1 => Grain::Char,
            2 => Grain::Word,
            _ => Grain::Line,
        };
        let mut head = self.active.as_ref().map_or(0, |a| a.head);
        if grain != Grain::Char {
            head = self.under_pointer(at.x, head);
        }
        let origin = self.unit(grain, head);
        if grain == Grain::Char {
            self.select(head, head, affinity);
        } else {
            self.select(origin.start, origin.end, Affinity::Upstream);
        }
        self.drag = Some(Drag { grain, origin });
        true
    }

    /// The pointer moved with the button down.
    pub fn drag_to(&mut self, x: f32, y: f32) {
        self.drag_at(At { page: 0, x, y });
    }

    pub fn drag_at(&mut self, pointer: At) {
        let Some(drag) = self.drag.clone() else {
            return;
        };
        let Some(a) = &self.active else {
            return;
        };
        let (row, column) = (a.row.clone(), a.column);
        let Some((at, affinity)) = self.offset_in(&row, column, pointer) else {
            return;
        };
        let unit = self.unit(drag.grain, at);
        let (anchor, head) = match drag.grain {
            Grain::Char => (drag.origin.start, at),
            _ if unit.start < drag.origin.start => (drag.origin.end, unit.start),
            _ => (drag.origin.start, unit.end.max(drag.origin.end)),
        };
        if self
            .active
            .as_ref()
            .is_some_and(|a| a.anchor != anchor || a.head != head)
        {
            self.select(anchor, head, affinity);
        }
    }

    pub fn release(&mut self) {
        self.drag = None;
    }

    pub fn dragging(&self) -> bool {
        self.drag.is_some()
    }

    /// A right click: the column it hit, and whether it was on the text.
    /// The third value is the marked word under the pointer, which is then the selection.
    pub fn context(&mut self, x: f32, y: f32) -> Option<(CellRef, bool, Option<Pointed>)> {
        let (row, ..) = self.row_at(y).filter(|_| self.in_row_box(x))?;
        let column = self.column_at(x);
        let view = self.doc.cell_view(&row, column)?;
        let in_text = x >= view.x - 0.5
            && x <= view.x + view.width + 0.5
            && y >= view.y
            && y <= view.y + view.height;
        let cell = CellRef {
            row: row.clone(),
            column,
        };
        if !in_text {
            return Some((cell, false, None));
        }
        let pointed = self.context_in(&row, column, At { page: 0, x, y });
        Some((cell, true, pointed))
    }

    /// A right click on a cell's text. It moves no caret and selects nothing:
    /// it only says what is under the pointer, for the menu to act on.
    pub fn context_in(&mut self, row: &str, column: usize, pointer: At) -> Option<Pointed> {
        let At { page, x, y } = pointer;
        let mark = self.marks(row, column).into_iter().find(|m| {
            self.rects_on(page, row, column, m.clone())
                .iter()
                .any(|r| inside(*r, x, y))
        });
        let range = match &mark {
            Some(mark) => mark.clone(),
            None => {
                let (at, _) = self.offset_in(row, column, pointer)?;
                at..at
            }
        };
        let text = self.doc.cell_text(row, column)?;
        let word = mark.and_then(|m| text.get(m)).map(str::to_owned);
        let (start, end) = match self.active.as_ref() {
            Some(a) if a.row == row && a.column == column => {
                normalized_offsets(a, range.start, range.end)
            }
            _ => (
                utf16_offset(text, range.start) as u32,
                utf16_offset(text, range.end) as u32,
            ),
        };
        Some(Pointed { start, end, word })
    }

    // ----- spelling --------------------------------------------------------

    /// The cell with the caret: the only one checked and marked, as the
    /// browser does in today's editor.
    fn caret_cell(&self) -> Option<(&str, usize)> {
        let a = self.active.as_ref().filter(|_| self.focused)?;
        Some((&a.row, a.column))
    }

    /// The cell with the caret, if it still has to be checked (then counted as
    /// asked for). `dictionary` names the system's for a Variant's language.
    pub fn unchecked(&mut self, dictionary: impl Fn(&str) -> Option<String>) -> Option<Job> {
        let (row, column) = self.caret_cell()?;
        let key = self.setup.columns.get(column)?;
        let text = self.doc.cell_text(row, column).filter(|t| !is_blank(t))?;
        let job = Job {
            row: row.to_owned(),
            column,
            text: text.to_owned(),
            dictionary: dictionary(key.split("::").next().unwrap_or(key))?,
        };
        if !self.spelling.needs(&job) {
            return None;
        }
        self.spelling.ask(job.clone());
        Some(job)
    }

    pub fn checked(&mut self, answer: Answer) {
        let row = answer.job.row.clone();
        if self.spelling.answer(answer) {
            self.dirty_rows.insert(row);
        }
    }

    /// The marked words of a cell (byte ranges of the text as it shows).
    pub fn marks(&self, row: &str, column: usize) -> Vec<Range<usize>> {
        if self.caret_cell() != Some((row, column)) {
            return Vec::new();
        }
        let Some(text) = self.doc.cell_text(row, column) else {
            return Vec::new();
        };
        let mut marks = self.spelling.marks(row, column, text);
        // The word being typed is not marked yet.
        if self.typing
            && let Some(a) = self
                .active
                .as_ref()
                .filter(|a| a.row == row && a.column == column)
        {
            marks.retain(|m| a.head < m.start || a.head > m.end);
        }
        marks
    }

    /// A word was learned: everything is checked again.
    pub fn forget_spelling(&mut self) {
        let rows = self.spelling.clear();
        self.dirty_rows.extend(rows);
    }

    /// Highlight areas of a byte range of a cell.
    pub fn rects(&mut self, row: &str, column: usize, range: Range<usize>) -> Vec<Area> {
        self.rects_on(0, row, column, range)
    }

    /// The same on page `page`.
    pub fn rects_on(
        &mut self,
        page: usize,
        row: &str,
        column: usize,
        range: Range<usize>,
    ) -> Vec<Area> {
        let Some(text) = self.doc.cell_text(row, column) else {
            return Vec::new();
        };
        let at = |o: usize| utf16_offset(text, floor_char(text, o)) as u32;
        let (start, end) = (at(range.start), at(range.end));
        self.areas(page, row, column, start, end)
    }

    /// Areas of a UTF-16 range (find hits count like that).
    pub fn rects16(&mut self, row: &str, column: usize, start: u32, end: u32) -> Vec<Area> {
        self.areas(0, row, column, start, end)
    }

    /// A range of the app's content (UTF-16, empty lines gone) as the cell is
    /// laid out (UTF-16, the empty lines of the cell being typed in included).
    pub fn laid_out16(&self, row: &str, column: usize, start: u32, end: u32) -> (u32, u32) {
        let buffer = match &self.active {
            Some(a) if a.row == row && a.column == column => a.buffer.clone(),
            _ => match self.rows.get(row).and_then(|r| r.cells.get(column)) {
                Some(runs) => Buffer::from_runs(runs),
                None => return (start, end),
            },
        };
        let raw = buffer.text();
        if !has_empty_lines(raw) {
            return (start, end);
        }
        let normalized = buffer.normalized();
        let at = |o: u32| {
            let byte = utf8_offset(normalized.text(), o as usize);
            utf16_offset(raw, buffer.raw_offset(byte)) as u32
        };
        (at(start), at(end))
    }

    /// Where a find hit (UTF-16, as hits count) begins: its page and first
    /// area. None: the cell is not shown.
    pub fn hit_area(&mut self, row: &str, column: &str, start: u32, end: u32) -> Option<(usize, Area)> {
        let column = self.setup.columns.iter().position(|c| c == column)?;
        let from = Position::new(row, column, start as usize);
        let to = Position::new(row, column, end as usize);
        let (page, r) = self.doc.selection_on_pages(&from, &to).into_iter().next()?;
        Some((page, r))
    }

    /// Brings a find hit into view when it is not: its own line, however tall
    /// its Block is. The editor's one page.
    pub fn reveal_hit(&mut self, row: &str, column: &str, start: u32, end: u32) {
        match self.hit_area(row, column, start, end) {
            Some((_, area)) => self.out.push(Out::Reveal {
                top: area.y,
                bottom: area.y + area.height,
                mode: RevealMode::Unseen,
            }),
            None => self.reveal(row, RevealMode::Center),
        }
    }

    /// Areas of a UTF-16 range on page `page`.
    pub fn areas(
        &mut self,
        page: usize,
        row: &str,
        column: usize,
        start: u32,
        end: u32,
    ) -> Vec<Area> {
        let from = Position::new(row, column, start as usize);
        let to = Position::new(row, column, end as usize);
        self.doc
            .selection_on_pages(&from, &to)
            .into_iter()
            .filter(|(on, _)| *on == page)
            .map(|(_, r)| r)
            .collect()
    }

    /// The pointer moved without a button: which note is under it.
    pub fn hover(&mut self, x: f32, y: f32) {
        let note = self
            .row_at(y)
            .filter(|_| self.in_row_box(x))
            .and_then(|(row, ..)| {
                let column = self.column_at(x);
                self.note_at(&row, column, At { page: 0, x, y })
            });
        self.hover_note(note);
    }

    /// The same for a pointer over the cell of `over`, or over none.
    pub fn hover_in(&mut self, over: Option<(&str, usize, At)>) {
        let note = over.and_then(|(row, column, at)| self.note_at(row, column, at));
        self.hover_note(note);
    }

    fn hover_note(&mut self, note: Option<CellRange>) {
        if note != self.hovered_note {
            self.hovered_note.clone_from(&note);
            self.out.push(Out::NoteHover(note));
        }
    }

    /// Whether a speaker chip is there: it is pressed, not typed into.
    pub fn over_chip(&mut self, x: f32, y: f32) -> bool {
        let Some((row, ..)) = self.row_at(y).filter(|_| self.in_row_box(x)) else {
            return false;
        };
        let mut chips = self.chips(&row).into_iter().flatten();
        chips.any(|c| inside(c.area, x, y))
    }

    /// The unclear word at a point of the document.
    pub fn unclear_at(&mut self, x: f32, y: f32) -> Option<Area> {
        let (row, ..) = self.row_at(y)?;
        let marks: Vec<(usize, u32, u32)> = self
            .unclear
            .iter()
            .filter(|m| m.block_id == row)
            .filter_map(|m| {
                Some((
                    self.setup.columns.iter().position(|c| *c == m.column)?,
                    m.start,
                    m.end,
                ))
            })
            .collect();
        marks.into_iter().find_map(|(column, start, end)| {
            self.rects16(&row, column, start, end)
                .into_iter()
                .find(|area| inside(*area, x, y))
        })
    }

    pub fn leave_hover(&mut self) {
        if self.hovered_note.take().is_some() {
            self.out.push(Out::NoteHover(None));
        }
    }

    fn note_at(&mut self, row: &str, column: usize, pointer: At) -> Option<CellRange> {
        let At { page, x, y } = pointer;
        let buffer = match &self.active {
            Some(a) if a.row == row && a.column == column => a.buffer.clone(),
            _ => Buffer::from_runs(self.rows.get(row)?.cells.get(column)?),
        };
        if !(0..buffer.len()).any(|i| buffer.note_at(i)) {
            return None;
        }
        let (at, _) = self.offset_in(row, column, pointer)?;
        // The pointer is over the note only when it is inside its boxes.
        for probe in [at, previous_grapheme(buffer.text(), at)] {
            let Some(range) = buffer.note_range(probe) else {
                continue;
            };
            if self
                .rects_on(page, row, column, range.clone())
                .iter()
                .any(|r| inside(*r, x, y))
            {
                // Offsets of the content the app has (empty lines gone).
                let normalized = buffer.normalized();
                let at = |o: usize| utf16_offset(normalized.text(), buffer.normalized_offset(o)) as u32;
                return Some(CellRange {
                    row: row.to_owned(),
                    column,
                    start: at(range.start),
                    end: at(range.end),
                });
            }
        }
        None
    }

    // ----- where things are --------------------------------------------------

    /// The caret: document coordinates, as high as its line.
    pub fn caret(&mut self) -> Option<Area> {
        self.caret_on_page().map(|c| c.1)
    }

    /// The caret and the page it shows on.
    pub fn caret_on_page(&mut self) -> Option<(usize, Area)> {
        let mut position = self.position()?;
        let a = self.active.as_ref()?;
        // While composing, the caret follows the marked text.
        if let Some(c) = &a.composing {
            position.offset = a.utf16(c.range.start) as usize + c.text.encode_utf16().count();
            position.affinity = Affinity::Upstream;
        }
        let (page, caret) = self.doc.caret_on_page(&position)?;
        Some((
            page,
            Area {
                x: caret.x,
                y: caret.y,
                width: 0.0,
                height: caret.height,
            },
        ))
    }

    /// The box of the selection (or the caret), and its page.
    pub fn selection_area(&mut self) -> Option<(usize, Area)> {
        let (page, caret) = self.caret_on_page()?;
        let a = self.active.as_ref()?;
        let (row, column, range) = (a.row.clone(), a.column, a.selection());
        if range.is_empty() {
            return Some((page, caret));
        }
        // Of a selection over pages: the part where the caret is.
        let areas = self.rects_on(page, &row, column, range).into_iter();
        let all = areas.reduce(|a, b| {
            let (x, y) = (a.x.min(b.x), a.y.min(b.y));
            Area {
                x,
                y,
                width: (a.x + a.width).max(b.x + b.width) - x,
                height: (a.y + a.height).max(b.y + b.height) - y,
            }
        });
        Some((page, all.unwrap_or(caret)))
    }

    fn reveal_caret(&mut self) {
        if self.active.is_some() {
            self.out.push(Out::RevealCaret);
        }
    }

    /// Scroll to a block.
    pub fn reveal(&mut self, row: &str, mode: RevealMode) {
        if let Some((top, height)) = self.doc.row_rect(row) {
            self.out.push(Out::Reveal {
                top,
                bottom: top + height,
                mode,
            });
        }
    }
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
