//! The nsh component: a scroll view of spreads with one canvas per page near
//! the viewport. Scrolling both ways and the PDF. What it shows comes from
//! [`super::state`], where it lies from [`super::geometry`], typing on it is
//! [`super::edit`].

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};

use nsh_core::BoxShadow;
use nsh_core::Color;
use nsh_core::KeyCapture;
use nsh_core::canvas::CanvasOp;
use nsh_core::keymap::Keystroke;
use nsh_core::prelude::*;
use prayer_pdf::Options;

use super::edit;
use super::fonts::PrintFonts;
use super::geometry::{Placed, Spreads};
use super::inserts::{self, Shown};
use super::paint::{self, Look};
use super::state::{self, State, Update, book};
use crate::events::*;
use crate::model::Editor;
use crate::protocol::Match;
use crate::typing::{self, Command, Typing, act, command};
use crate::view::{epoch_ms, timing};

/// Pages drawn above and below the viewport, px.
const OVERSCAN: f32 = 800.0;
/// Room above a Block brought into view.
const REVEAL_ROOM: f32 = 28.0;
const MM: f32 = 72.0 / 25.4;

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct PickJs {
    pub block_id: String,
    pub column: u32,
    /// The press was on the printed speaker label.
    pub speaker: bool,
    /// The press was on an insert; then there is no Block.
    pub insert: Option<String>,
    /// A side of the cover (`front`, `back`, `spine`); then there is no Block.
    pub cover: Option<String>,
    /// Where it was, in page coordinates: the label's box, else the pointer.
    pub x: f32,
    pub y: f32,
    pub height: f32,
    /// A right click on text that takes the caret: Cut, Copy and Paste apply.
    pub in_text: bool,
    /// The marked word under it, now selected, and proposals for it.
    pub misspelled: Option<String>,
    pub suggestions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Default, JsObject)]
pub struct LaidOutJs {
    pub pages: u32,
    /// The first characters no print font has; empty: all are there.
    pub missing: String,
    /// Why the pages could not be set.
    pub error: Option<String>,
    /// The width of the cover sheet's spine, mm.
    pub spine: Option<f32>,
    /// Pictures that cannot be set: insert ids, `cover:front`, `cover:back`.
    pub unread: Vec<String>,
}

/// What the pages report.
#[derive(Debug, Clone, PartialEq, Event)]
pub enum PrintEvent {
    /// The pages were set again.
    LaidOut(LaidOutJs),
    /// A Block was pressed; none: the paper or beside it.
    Pick(Option<PickJs>),
    /// A secondary press on a Block.
    ContextMenu(PickJs),
    /// The first Block in view.
    ScrollAnchor(Option<String>),
    // Typing, as the text surface reports it (`events::SurfaceEvent`).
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
    /// The pointer is over an inline note (none: it left).
    NoteHover(Option<NoteJs>),
    /// Delete, Backspace, Alt+Up, Alt+Down or Escape on a picked insert, by
    /// name ("delete", "earlier", "later", "leave").
    InsertKey(String),
}

#[derive(Debug, Clone, PartialEq, Props)]
pub struct PrintSurfaceProps {
    /// 1: a spread fits the view.
    pub zoom: Prop<Option<f32>>,
    /// Show the trim line.
    pub guides: Prop<Option<bool>>,
    /// The insert marked as picked.
    pub insert: Prop<Option<SharedString>>,
    /// The side of the cover sheet marked as picked.
    pub cover: Prop<Option<SharedString>>,
}

/// One page's drawing; equal while its version is.
#[derive(Clone)]
struct Drawn {
    ops: Rc<Vec<CanvasOp>>,
    blocks: Vec<Spoken>,
    inserts: Vec<Shown>,
    version: u64,
}

/// A Block's lines on a page as screen readers (and tests) see them; the
/// canvas itself says nothing. In px from the sheet's corner.
#[derive(Clone, PartialEq)]
struct Spoken {
    id: String,
    language: String,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    text: Arc<str>,
}

impl PartialEq for Drawn {
    fn eq(&self, o: &Self) -> bool {
        self.version == o.version
    }
}

/// What a page's drawing depends on.
#[derive(Debug, Clone, PartialEq)]
struct Key {
    edit: u64,
    typed: u64,
    scale: u32,
    /// The picked and the hovered insert.
    insert: (Option<String>, Option<String>),
    guides: bool,
}

/// The cover sheet as drawn, in the content.
#[derive(Clone, PartialEq)]
struct SheetItem {
    at: Placed,
    drawn: Drawn,
    /// The sides' places, px from the sheet's corner: name, x, y, w, h.
    sides: [(&'static str, [f32; 4]); 3],
}

/// What the cover sheet's drawing depends on.
#[derive(Debug, Clone, PartialEq)]
struct SheetKey {
    edit: u64,
    typed: u64,
    scale: u32,
    picked: Option<String>,
    hovered: Option<String>,
}

#[derive(Clone, PartialEq)]
struct PageItem {
    index: usize,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    drawn: Drawn,
}

/// What is held in place over a change: lines of a Block, and where they were.
struct Anchor {
    row: String,
    column: usize,
    /// The first character on those lines (UTF-16).
    start: u32,
    below: f32,
}

pub(super) struct Pages {
    pub typing: Typing,
    pub state: RefCell<State>,
    cache: RefCell<HashMap<usize, (Key, Drawn)>>,
    sheet_cache: RefCell<Option<(SheetKey, SheetItem)>>,
    /// The side of the cover sheet under the pointer.
    pub over_side: Signal<Option<String>>,
    cover: Prop<Option<SharedString>>,
    versions: Cell<u64>,
    /// Bumped by every change of the book from the app.
    pub tick: Signal<u64>,
    pub scroll: Signal<f32>,
    pub side: Signal<f32>,
    pub viewport: Signal<(f32, f32)>,
    /// The pointer is over a printed speaker label, which opens the choice.
    pub on_label: Signal<bool>,
    /// The pointer is over text that takes the caret.
    pub on_text: Signal<bool>,
    pub over_insert: Signal<Option<String>>,
    pub insert: Prop<Option<SharedString>>,
    zoom: Prop<Option<f32>>,
    guides: Prop<Option<bool>>,
    scroller: ElementRef,
    sideways: ElementRef,
    /// Takes the keys that scroll, after a press beside the text.
    pub keys: ElementRef,
    /// The layout the last frame stood on.
    pub shown: Cell<Spreads>,
    /// A Block to bring into view once the viewport is known.
    wanted: RefCell<Option<String>>,
    /// Times the view was sent to the top; holds scheduled before are void.
    jumps: Cell<u64>,
    /// The change being taken asked for the caret: it beats holding the place.
    pub(super) caret_asked: Cell<bool>,
    /// A picked insert to bring into view once it is on a page.
    wanted_insert: RefCell<Option<String>>,
    anchor_sent: RefCell<Option<String>>,
    /// The page count the app was last told.
    pub counted: Cell<u32>,
    /// Where a drag started: the viewport's top left on the window.
    pub origin: Cell<(f32, f32)>,
    pub autoscroll: RefCell<Option<Spawned<()>>>,
    pub cx: Scope<PrintEvent>,
}

impl Pages {
    /// The book's sheet and page count.
    pub fn book<R>(&self, f: impl FnOnce(&mut prayer_pdf::Book) -> R) -> R {
        f(book(&mut self.typing.editor.borrow_mut()))
    }

    pub fn spreads(&self, view_width: f32) -> Spreads {
        let (sheet, pages) = self.book(|b| (b.sheet(), b.page_count()));
        let around = 2.0 * sheet.origin();
        let zoom = self.zoom.get().unwrap_or(1.0);
        let spreads = Spreads::new(
            (sheet.width + around, sheet.height + around),
            pages,
            view_width,
            zoom,
        );
        match self.book(|b| b.cover_frame()) {
            Some((cover, _)) => {
                let around = 2.0 * cover.origin();
                let size = (cover.width + around, cover.height + around);
                spreads.under(size, view_width, zoom)
            }
            None => spreads,
        }
    }

    /// The cover sheet, drawn.
    fn sheet(&self, spreads: &Spreads, edit: u64, typed: u64) -> Option<SheetItem> {
        let at = spreads.sheet?;
        let key = SheetKey {
            edit,
            typed,
            scale: at.scale.to_bits(),
            picked: self.cover.get().map(|s| s.to_string()),
            hovered: self.over_side.get(),
        };
        if let Some((known, item)) = self.sheet_cache.borrow().as_ref()
            && *known == key
            && item.at == at
        {
            return Some(item.clone());
        }
        let state = self.state.borrow();
        let mut editor = self.typing.editor.borrow_mut();
        let (frame, spine) = book(&mut editor).cover_frame()?;
        let origin = frame.origin();
        let ops = paint::cover(
            &state,
            &mut editor,
            at.scale,
            key.picked.as_deref(),
            key.hovered.as_deref(),
        );
        self.versions.set(self.versions.get() + 1);
        let item = SheetItem {
            at,
            drawn: Drawn {
                ops: Rc::new(ops),
                blocks: Vec::new(),
                inserts: Vec::new(),
                version: self.versions.get(),
            },
            sides: paint::sides(frame.width, spine).map(|(name, from, width)| {
                let place = [origin + from, origin, width, frame.height];
                (name, place.map(|v| v * at.scale))
            }),
        };
        *self.sheet_cache.borrow_mut() = Some((key, item.clone()));
        Some(item)
    }

    /// Where a row's first lines lie in the content, px.
    fn row_top(&self, spreads: &Spreads, row: &str) -> Option<f32> {
        let mut editor = self.typing.editor.borrow_mut();
        let book = book(&mut editor);
        let index = book.page_of(row)?;
        let origin = book.sheet().origin();
        let top = book
            .fragments(index)
            .into_iter()
            .filter(|f| f.row == row)
            .map(|f| f.rect.y)
            .reduce(f32::min)?;
        Some(spreads.position(index).1 + (origin + top) * spreads.scale)
    }

    /// The first lines in view and how far below the top edge they start.
    fn anchor(&self, spreads: &Spreads) -> Option<Anchor> {
        let at = self.scroll.get_untracked();
        let height = self.viewport.get_untracked().1;
        let mut editor = self.typing.editor.borrow_mut();
        let book = book(&mut editor);
        let origin = book.sheet().origin();
        spreads.visible(at, at + height).find_map(|index| {
            let top = spreads.position(index).1;
            book.fragments(index)
                .into_iter()
                .filter_map(|f| {
                    let y = top + (origin + f.rect.y) * spreads.scale;
                    let end = y + f.rect.height * spreads.scale;
                    // Past the room above a Block brought into view, so that
                    // the one before it is not named.
                    (end > at + REVEAL_ROOM && f.row != "@title").then_some(Anchor {
                        row: f.row,
                        column: f.column,
                        start: f.start,
                        below: y - at,
                    })
                })
                .min_by(|a, b| a.below.total_cmp(&b.below))
        })
    }

    pub fn scroll_to(&self, spreads: &Spreads, target: f32) {
        let height = self.viewport.get_untracked().1;
        let target = target.clamp(0.0, (spreads.height - height).max(0.0));
        let side = self.side.get_untracked();
        self.scroller.scroll_to(point(px(0.0), px(target)), false);
        self.sideways.scroll_to(
            point(
                px(side.min((spreads.width - self.viewport.get_untracked().0).max(0.0))),
                px(0.0),
            ),
            false,
        );
        self.scroll.set(target);
    }

    /// The keys a browser scrolls a page with.
    fn key(&self, key: &str, shift: bool, alt: bool) {
        if self.insert.get_untracked().is_some() {
            let name = match (key, alt) {
                ("Delete" | "Backspace", false) => Some("delete"),
                ("ArrowUp", true) => Some("earlier"),
                ("ArrowDown", true) => Some("later"),
                ("Escape", false) => Some("leave"),
                _ => None,
            };
            if let Some(name) = name {
                self.cx.emit(PrintEvent::InsertKey(name.to_owned()));
                return;
            }
        }
        let height = self.viewport.get_untracked().1;
        let spreads = self.shown.get();
        let at = self.scroll.get_untracked();
        let page = height * 0.875;
        let target = match key {
            "ArrowUp" => at - 40.0,
            "ArrowDown" => at + 40.0,
            "PageUp" => at - page,
            "PageDown" => at + page,
            " " => at + if shift { -page } else { page },
            "Home" => 0.0,
            "End" => spreads.height,
            _ => return,
        };
        self.scroll_to(&spreads, target);
    }

    /// Where the anchor's text is now. A Block that runs over pages has lines
    /// on several: those that hold the anchor's first character count.
    fn anchor_top(&self, spreads: &Spreads, anchor: &Anchor) -> Option<f32> {
        let mut editor = self.typing.editor.borrow_mut();
        let book = book(&mut editor);
        let origin = book.sheet().origin();
        let first = book.page_of(&anchor.row)?;
        let mut top = None;
        for index in first.. {
            let on_page: Vec<_> = book.fragments(index).into_iter().filter(|f| f.row == anchor.row).collect();
            if on_page.is_empty() {
                break;
            }
            for f in on_page.iter().filter(|f| f.column == anchor.column) {
                // The last lines that start at or before it; else the first ones.
                if f.start <= anchor.start || top.is_none() {
                    top = Some(spreads.position(index).1 + (origin + f.rect.y) * spreads.scale);
                }
            }
        }
        top
    }

    fn hold(&self, anchor: Option<Anchor>) {
        let spreads = self.spreads(self.viewport.get_untracked().0);
        self.shown.set(spreads);
        if let Some(anchor) = anchor
            && let Some(top) = self.anchor_top(&spreads, &anchor).or_else(|| self.row_top(&spreads, &anchor.row))
        {
            self.scroll_to(&spreads, top - anchor.below);
        }
    }

    fn reveal(&self, row: &str) {
        let width = self.viewport.get_untracked().0;
        if width <= 0.0 {
            *self.wanted.borrow_mut() = Some(row.to_owned());
            return;
        }
        let spreads = self.spreads(width);
        self.shown.set(spreads);
        if let Some(top) = self.row_top(&spreads, row) {
            self.scroll_to(&spreads, top - REVEAL_ROOM);
        }
    }

    /// Brings a find hit to the middle of the view, unless it is in view: its
    /// own line, on whatever page the Block runs to.
    fn reveal_hit(&self, row: &str, column: &str, start: u32, end: u32) {
        let (width, height) = self.viewport.get_untracked();
        let hit = self.typing.editor.borrow_mut().hit_area(row, column, start, end);
        let Some((page, area)) = hit.filter(|_| width > 0.0) else {
            return self.reveal(row);
        };
        let spreads = self.spreads(width);
        self.shown.set(spreads);
        let index = page + self.book(|b| b.front());
        let (_, top) = self.on_content(index, area.x, area.y);
        let tall = area.height * spreads.scale;
        let at = self.scroll.get_untracked();
        if top < at || top + tall > at + height {
            self.scroll_to(&spreads, top + (tall - height) / 2.0);
        }
    }

    /// Brings the wanted insert to the middle of the view, unless it is in view.
    /// It stays wanted while no page has it: the pick may come before the change.
    fn reveal_insert(&self) {
        let Some(id) = self.wanted_insert.borrow().clone() else {
            return;
        };
        let (width, height) = self.viewport.get_untracked();
        if width <= 0.0 {
            return;
        }
        let spreads = self.spreads(width);
        let found = self.book(|b| b.insert_place(&id).map(|(i, r)| (i, r, b.sheet().origin())));
        let Some((index, rect, origin)) = found else {
            return;
        };
        self.wanted_insert.borrow_mut().take();
        let top = spreads.position(index).1 + (origin + rect.y) * spreads.scale;
        let tall = rect.height * spreads.scale;
        let at = self.scroll.get_untracked();
        if top < at || top + tall.min(height / 2.0) > at + height {
            self.shown.set(spreads);
            self.scroll_to(&spreads, top - (height - tall).max(0.0) / 2.0);
        }
    }

    /// The pages near the viewport, drawn.
    fn frame(self: &Rc<Self>) -> (Spreads, Vec<PageItem>, Option<SheetItem>) {
        let edit = self.tick.get();
        let typed = self.typing.tick.get();
        let (width, height) = self.viewport.get();
        let at = self.scroll.get();
        let guides = self.guides.get().unwrap_or(false);
        let insert = self.insert.get().map(|p| p.to_string());
        let over_insert = self.over_insert.get();
        let spreads = self.spreads(width);
        // A zoom or a new width keeps the text in view where it was.
        let before = self.shown.replace(spreads);
        if before.scale > 0.0 && before != spreads {
            let anchor = self.anchor(&before);
            let this = self.clone();
            let jumps = self.jumps.get();
            self.typing.owner.run(|| {
                set_timeout(Duration::ZERO, move || {
                    if this.jumps.get() == jumps {
                        this.hold(anchor);
                    }
                });
            });
        }
        if spreads.scale <= 0.0 {
            return (spreads, Vec::new(), None);
        }
        let started = timing().then(Instant::now);
        let mut cache = self.cache.borrow_mut();
        let visible = spreads.visible(at - OVERSCAN, at + height + OVERSCAN);
        cache.retain(|index, _| visible.contains(index));
        let mut drawn_now = 0;
        let items = visible
            .map(|index| {
                let mut state = self.state.borrow_mut();
                let mut editor = self.typing.editor.borrow_mut();
                let key = Key {
                    edit,
                    typed,
                    scale: spreads.scale.to_bits(),
                    insert: (insert.clone(), over_insert.clone()),
                    guides,
                };
                let drawn = match cache.get(&index) {
                    Some((known, drawn)) if *known == key => drawn.clone(),
                    _ => {
                        let look = Look {
                            scale: spreads.scale,
                            guides,
                        };
                        self.versions.set(self.versions.get() + 1);
                        drawn_now += 1;
                        let drawn = Drawn {
                            ops: Rc::new(paint::page(&mut state, &mut editor, index, look)),
                            blocks: spoken(&state, &mut editor, index, spreads.scale),
                            inserts: inserts::shown(
                                &state,
                                &mut editor,
                                index,
                                spreads.scale,
                                key.insert.0.as_deref(),
                                key.insert.1.as_deref(),
                            ),
                            version: self.versions.get(),
                        };
                        cache.insert(index, (key, drawn.clone()));
                        drawn
                    }
                };
                let (x, y) = spreads.position(index);
                PageItem {
                    index,
                    x,
                    y,
                    width: spreads.page_width,
                    height: spreads.page_height,
                    drawn,
                }
            })
            .collect();
        if let Some(started) = started {
            eprintln!(
                "TIMING pages-frame {:.2} drawn {drawn_now} t {:.1}",
                started.elapsed().as_secs_f64() * 1e3,
                epoch_ms()
            );
        }
        (spreads, items, self.sheet(&spreads, edit, typed))
    }

    fn report_anchor(&self, spreads: &Spreads) {
        let anchor = self.anchor(spreads).map(|a| a.row);
        if anchor != *self.anchor_sent.borrow() {
            self.anchor_sent.borrow_mut().clone_from(&anchor);
            self.cx.emit(PrintEvent::ScrollAnchor(anchor));
        }
    }

    pub fn laid_out(&self, error: Option<String>) {
        let missing = self.book(|b| b.missing_chars().into_iter().take(3).collect());
        let pages = self.book(|b| b.page_count()) as u32;
        let spine = self.book(|b| b.cover_frame()).map(|(_, spine)| spine / MM);
        let unread = self.book(|b| b.unread().iter().map(|(id, _)| id.clone()).collect());
        self.counted.set(pages);
        self.cx.emit(PrintEvent::LaidOut(LaidOutJs {
            pages,
            missing,
            error,
            spine,
            unread,
        }));
    }
}

fn spoken(state: &State, editor: &mut Editor, index: usize, scale: f32) -> Vec<Spoken> {
    let book = book(editor);
    let origin = book.sheet().origin();
    book.fragments(index)
        .into_iter()
        .map(|f| Spoken {
            id: format!("block:{}:{}", f.row, f.column),
            language: state.language(&f.row, f.column),
            x: (origin + f.rect.x) * scale,
            y: (origin + f.rect.y) * scale,
            width: f.rect.width * scale,
            height: f.rect.height * scale,
            text: state::text(book, &f),
        })
        .collect()
}

/// The keys that scroll, and those of a picked insert.
fn page_keys() -> KeyCapture {
    KeyCapture::keys(
        [
            "up",
            "down",
            "pageup",
            "pagedown",
            "home",
            "end",
            "space",
            "shift+space",
            "delete",
            "backspace",
            "alt+up",
            "alt+down",
            "escape",
        ]
        .iter()
        .filter_map(|t| Keystroke::parse_with(t, cfg!(target_os = "macos")).ok()),
    )
}

/// The canvas draws with the print's files (once each).
fn register(fonts: &Arc<PrintFonts>) {
    thread_local! { static DONE: RefCell<HashSet<usize>> = RefCell::default(); }
    if DONE.with(|done| done.borrow_mut().insert(Arc::as_ptr(fonts) as usize)) {
        for data in fonts.files() {
            drop(register_font(data.clone()));
        }
    }
}

/// A single export. The surface may change or close while the worker runs.
#[class]
pub struct PdfSnapshot {
    book: Option<prayer_pdf::Book>,
}

#[class]
impl PdfSnapshot {
    /// Write the book or its separate cover off the UI thread.
    pub async fn pdf(this: Instance<Self>, cover: bool) -> Result<Vec<u8>, String> {
        let mut book = this.with_mut(|s| s.book.take()).ok_or("already exported")?;
        blocking(move || {
            let start = timing().then(Instant::now);
            let options = Options::default();
            let printed = if cover {
                book.cover_pdf(&options)
            } else {
                book.pdf(&options)
            }
            .map_err(|e| e.to_string())?;
            if let Some(start) = start {
                eprintln!(
                    "TIMING pdf-kernel {:?} {} bytes",
                    start.elapsed(),
                    printed.pdf.len()
                );
            }
            for problem in &printed.problems {
                log::warn!("print: {problem}");
            }
            Ok(printed.pdf)
        })
        .await
        .map_err(|e| e.to_string())?
    }
}

/// The methods of the pages' ref.
pub struct PrintApi {
    pages: Rc<Pages>,
}

#[methods]
impl PrintApi {
    /// A change of the print input (`state::Update` as JSON).
    pub fn update(&self, json: String) {
        let started = timing().then(Instant::now);
        let update: Update = match serde_json::from_str(&json) {
            Ok(update) => update,
            Err(error) => return log::error!("print: bad update: {error}"),
        };
        let parsed = started.map(|s| s.elapsed().as_secs_f64() * 1e3);
        let pages = &self.pages;
        let anchor = pages.anchor(&pages.shown.get());
        let covered = pages.book(|b| b.input().cover.as_ref().map(|c| c.mode));
        pages.caret_asked.set(false);
        let result = act(pages, |e| pages.state.borrow_mut().update(update, e));
        let cover = pages.book(|b| b.input().cover.as_ref().map(|c| c.mode));
        register(&pages.state.borrow().fonts);
        let other = matches!(result, Ok(true));
        pages.cache.borrow_mut().clear();
        pages.tick.update(|t| *t += 1);
        // A cover just chosen shows: it is the first thing in the view.
        if other || (cover.is_some() && cover != covered) {
            // A frame made while the change was taken may still want the old place.
            pages.jumps.set(pages.jumps.get() + 1);
            let spreads = pages.spreads(pages.viewport.get_untracked().0);
            pages.shown.set(spreads);
            pages.scroll_to(&spreads, 0.0);
        } else {
            pages.hold(anchor);
            // An Undo far away: the view goes to what it changed.
            if pages.caret_asked.get() {
                pages.show_caret();
            }
        }
        pages.laid_out(result.err());
        if let Some(started) = started {
            eprintln!(
                "TIMING pages-update {:.2} parse {:.2} t {:.1}",
                started.elapsed().as_secs_f64() * 1e3,
                parsed.unwrap_or_default(),
                epoch_ms()
            );
        }
    }

    /// The Block a picture dropped at a point of the surface goes after; none:
    /// before the first one.
    pub fn block_before(&self, x: f32, y: f32) -> Option<String> {
        self.pages.block_before(x, y)
    }

    /// Scrolls to a Block's first lines.
    pub fn reveal(&self, block_id: String) {
        self.pages.reveal(&block_id);
    }

    /// Scrolls to a find hit when it is not in view (offsets are UTF-16).
    pub fn reveal_hit(&self, block_id: String, column: String, start: f64, end: f64) {
        self.pages.reveal_hit(&block_id, &column, start as u32, end as u32);
    }

    /// Freeze the settled pages, including text still under the caret.
    pub fn snapshot(&self) -> Result<Instance<PdfSnapshot>, String> {
        self.pages
            .typing
            .editor
            .borrow_mut()
            .printed(|book| {
                Instance::new(PdfSnapshot {
                    book: Some(book.clone()),
                })
            })
            .ok_or_else(|| "no pages".into())
    }

    /// The find hits (`protocol::Match[]` as JSON).
    pub fn set_matches(&self, json: String) {
        let matches: Vec<Match> = serde_json::from_str(&json).unwrap_or_default();
        self.pages.typing.editor.borrow_mut().matches = matches;
        self.pages.tick.update(|t| *t += 1);
    }

    /// Commits pending text (the app learns it by an event, after this call).
    pub fn flush(&self) {
        command(&self.pages, Command::Flush);
    }

    /// The app committed the pending text of `generation` itself.
    pub fn committed(&self, generation: f64) {
        command(&self.pages, Command::Committed(generation as u64));
    }

    /// Caret or selection into a cell; -1 is the end of its text.
    pub fn focus(&self, block_id: String, column: String, start: f64, end: f64) {
        let focus = Command::Focus(block_id, column, start as i64, end as i64);
        command(&self.pages, focus);
    }

    /// Commits and gives up the keyboard.
    pub fn blur(&self) {
        command(&self.pages, Command::Blur);
    }

    /// Copies the selection.
    pub fn copy(&self) {
        command(&self.pages, Command::Copy);
    }

    /// Cuts the selection.
    pub fn cut(&self) {
        command(&self.pages, Command::Cut);
    }

    /// Pastes the clipboard over the selection, taking the keyboard back.
    pub fn paste(&self) {
        command(&self.pages, Command::Paste);
    }

    /// Selects the whole cell.
    pub fn select_all(&self) {
        command(&self.pages, Command::SelectAll);
    }

    /// The cell's own typing first, then the app's history.
    pub fn undo(&self) {
        command(&self.pages, Command::Undo);
    }

    /// Redoes what `undo` took back.
    pub fn redo(&self) {
        command(&self.pages, Command::Redo);
    }

    /// The app is about to undo or redo: what changes is brought into view.
    pub fn follow(&self) {
        self.pages.typing.editor.borrow_mut().follow_step();
    }

    /// The app's Undo or Redo brought no text.
    pub fn unfollow(&self) {
        self.pages.typing.editor.borrow_mut().unfollow();
    }

    /// Puts `text` over the selection (a spelling proposal).
    pub fn replace(&self, text: String) {
        command(&self.pages, Command::Replace(text));
    }

    /// Adds a word to the user's dictionary.
    pub fn learn(&self, word: String) {
        command(&self.pages, Command::Learn(word));
    }

    /// Toggles the selection as an inline note.
    pub fn toggle_note(&self) {
        command(&self.pages, Command::ToggleNote);
    }
}

/// Font families a layout can name: bundled, installed and the Library's.
#[module]
pub struct PrintTypefaces;

#[module]
impl PrintTypefaces {
    /// Sorted; `root` is the Library.
    pub async fn families(root: Option<String>) -> Vec<String> {
        let fonts = PrintFonts::of(root.as_deref().map(std::path::Path::new));
        fonts.store.families()
    }
}

fn shadow(y: f32, blur: f32, alpha: u8) -> BoxShadow {
    BoxShadow {
        offset_y: Points(y),
        blur: Points(blur),
        color: Color(u32::from(alpha)),
        ..BoxShadow::default()
    }
}

fn block_node(block: ReadSignal<Spoken>) -> impl IntoElement {
    view()
        .absolute()
        .left(move || px(block.get().x))
        .top(move || px(block.get().y))
        .w(move || px(block.get().width))
        .h(move || px(block.get().height))
        .pointer_events(PointerEvents::None)
        .accessible(true)
        .role(AccessibilityRole::Text)
        .label(move || format!("{}: {}", block.get().language, block.get().text))
        .test_id(&block.get_untracked().id)
}

fn page_node(item: ReadSignal<PageItem>) -> impl IntoElement {
    let drawn = computed(move || item.get().drawn);
    let index = item.get_untracked().index;
    view()
        .absolute()
        .left(move || px(item.get().x))
        .top(move || px(item.get().y))
        .w(move || px(item.get().width))
        .h(move || px(item.get().height))
        .bg(Color(0xffff_ffff))
        .shadow([shadow(1.0, 2.0, 0x14), shadow(6.0, 24.0, 0x1a)])
        .accessible(true)
        .role(AccessibilityRole::Image)
        .label(move || format!("Page {}", index + 1))
        .test_id(&format!("page:{}", index + 1))
        .child(
            canvas(move || {
                drawn
                    .get()
                    .ops
                    .iter()
                    .fold(Painter::new(), |painter, op| painter.op(op.clone()))
            })
            .absolute()
            .inset_0()
            .pointer_events(PointerEvents::None),
        )
        .child(each(
            computed(move || item.get().drawn.blocks),
            |block: &Spoken| block.id.clone(),
            |block, _| block_node(block),
        ))
        .child(each(
            computed(move || item.get().drawn.inserts),
            |shown: &Shown| shown.id.clone(),
            |shown, _| inserts::node(shown),
        ))
}

fn sheet_node(item: ReadSignal<SheetItem>) -> impl IntoElement {
    let drawn = computed(move || item.get().drawn);
    let side = |name: &'static str, label: &'static str| {
        let place = move || {
            let sides = item.get().sides;
            sides.iter().find(|s| s.0 == name).map_or([0.0; 4], |s| s.1)
        };
        view()
            .absolute()
            .left(move || px(place()[0]))
            .top(move || px(place()[1]))
            .w(move || px(place()[2].max(4.0)))
            .h(move || px(place()[3]))
            .pointer_events(PointerEvents::None)
            .accessible(true)
            .role(AccessibilityRole::Button)
            .label(label)
            .test_id(&format!("cover:{name}"))
    };
    view()
        .absolute()
        .left(move || px(item.get().at.x))
        .top(move || px(item.get().at.y))
        .w(move || px(item.get().at.width))
        .h(move || px(item.get().at.height))
        .bg(Color(0xffff_ffff))
        .shadow([shadow(1.0, 2.0, 0x14), shadow(6.0, 24.0, 0x1a)])
        .test_id("cover-sheet")
        .child(
            canvas(move || {
                drawn
                    .get()
                    .ops
                    .iter()
                    .fold(Painter::new(), |painter, op| painter.op(op.clone()))
            })
            .absolute()
            .inset_0()
            .pointer_events(PointerEvents::None),
        )
        .child(side("back", "Back cover"))
        .child(side("spine", "Spine"))
        .child(side("front", "Front cover"))
}

/// The pages of a Prayer as printed.
#[component(methods = PrintApi)]
pub fn PrintSurface(props: PrintSurfaceProps, cx: Scope<PrintEvent>) -> impl IntoElement {
    let state = State::new();
    let editor = Editor::pages(state.fonts.store.clone(), cfg!(target_os = "macos"));
    let pages = Rc::new(Pages {
        typing: Typing::new(editor),
        state: RefCell::new(state),
        cache: RefCell::default(),
        sheet_cache: RefCell::default(),
        over_side: signal(None),
        cover: props.cover,
        versions: Cell::new(0),
        tick: signal(0),
        scroll: signal(0.0),
        side: signal(0.0),
        viewport: signal((0.0, 0.0)),
        on_label: signal(false),
        on_text: signal(false),
        over_insert: signal(None),
        insert: props.insert,
        zoom: props.zoom,
        guides: props.guides,
        scroller: element_ref(),
        sideways: element_ref(),
        keys: element_ref(),
        shown: Cell::default(),
        wanted: RefCell::default(),
        wanted_insert: RefCell::default(),
        jumps: Cell::new(0),
        caret_asked: Cell::new(false),
        anchor_sent: RefCell::default(),
        counted: Cell::new(0),
        origin: Cell::new((0.0, 0.0)),
        autoscroll: RefCell::default(),
        cx,
    });
    register(&pages.state.borrow().fonts);
    #[cfg(target_os = "macos")]
    Typing::watch_dead_keys(&pages);
    cx.methods(PrintApi {
        pages: pages.clone(),
    });

    let frame = {
        let pages = pages.clone();
        computed(move || pages.frame())
    };
    let items = computed(move || frame.get().1);
    let sheets = computed(move || frame.get().2.into_iter().collect::<Vec<_>>());
    {
        let pages = pages.clone();
        effect(move || {
            let spreads = frame.get().0;
            pages.report_anchor(&spreads);
            typing::arm_spelling(&pages);
            if pages.wanted_insert.borrow().is_some() {
                let this = pages.clone();
                pages
                    .typing
                    .owner
                    .run(|| set_timeout(Duration::ZERO, move || this.reveal_insert()));
            }
            let wanted = pages.wanted.borrow_mut().take();
            if let Some(row) = wanted {
                let this = pages.clone();
                pages.typing.owner.run(|| {
                    set_timeout(Duration::ZERO, move || this.reveal(&row));
                });
            }
        });
    }
    // A newly picked insert takes the keyboard: Delete and the arrows act on it.
    {
        let insert = pages.insert;
        let chosen = computed(move || insert.get().map(|p| p.to_string()));
        let pages_of = Rc::downgrade(&pages);
        effect(move || {
            let chosen = chosen.get();
            let Some(pages) = pages_of.upgrade() else {
                return;
            };
            pages.wanted_insert.borrow_mut().clone_from(&chosen);
            if chosen.is_none() {
                return;
            }
            let this = pages.clone();
            pages.typing.owner.run(|| {
                set_timeout(Duration::ZERO, move || {
                    this.keys.focus_in_place();
                    this.reveal_insert();
                });
            });
        });
    }
    let width = computed(move || frame.get().0.width);
    let height = computed(move || frame.get().0.height);

    let caret = {
        let pages = pages.clone();
        computed(move || {
            let spreads = frame.get().0;
            pages.caret(&spreads)
        })
    };

    let content = {
        let (down, moved, up, ended, over, out, menu) = (
            pages.clone(),
            pages.clone(),
            pages.clone(),
            pages.clone(),
            pages.clone(),
            pages.clone(),
            pages.clone(),
        );
        let (on_label, on_text) = (pages.on_label, pages.on_text);
        view()
            // Else a press would take the keyboard from the text typed in.
            .focusable(false)
            .relative()
            .w(move || px(width.get()))
            .h(move || px(height.get()))
            .min_h(relative(1.0))
            .test_id("print-pages")
            .role(AccessibilityRole::Group)
            .label("Pages")
            .style_when(move || on_text.get(), |s| s.cursor(Cursor::Text))
            .style_when(move || on_label.get(), |s| s.cursor(Cursor::Pointer))
            .on_press(|_: &PressEvent| {})
            .on_press_down(move |e: &PressEvent| {
                let at = (e.position.x.0, e.position.y.0);
                let origin = (e.page_position.x.0 - at.0, e.page_position.y.0 - at.1);
                down.press(at, origin, e.clicks.max(1), e.modifiers.shift);
            })
            .claim_touches(TouchClaim::on_start().ask(|request: &ClaimRequest| request.claim()))
            .keep_touches(true)
            .on_responder_move(move |e: &ResponderEvent| moved.drag((e.page.x.0, e.page.y.0)))
            .on_responder_release(move |_: &ResponderEvent| up.release())
            .on_responder_terminate(move |_: &ResponderEvent| ended.release())
            .on_mouse_move(move |e: &MouseEvent| over.hover((e.position.x.0, e.position.y.0)))
            .on_mouse_leave(move |_: &MouseEvent| out.leave())
            .on_context_menu(move |e: &ContextMenuEvent| {
                let at = (e.position.x.0, e.position.y.0);
                menu.context(at, (e.page_position.x.0, e.page_position.y.0));
            })
            .child(each(
                sheets,
                |_: &SheetItem| (),
                move |item, _| sheet_node(item),
            ))
            .child(each(
                items,
                |page: &PageItem| page.index,
                move |item, _| page_node(item),
            ))
            .child(edit::caret_view(&pages, caret))
    };

    // At the caret, in the viewport: the input method opens there.
    let sink = {
        let at = {
            let pages = pages.clone();
            computed(move || {
                let (scroll, side) = (pages.scroll.get(), pages.side.get());
                caret
                    .get()
                    .map_or((0.0, 0.0, 16.0), |c| (c.x - side, c.y - scroll, c.height))
            })
        };
        typing::sink(
            &pages,
            "print-input",
            move || at.get(),
            edit::cell_name,
            "Pages text",
        )
    };

    let keys = {
        let pages = pages.clone();
        view()
            .element_ref(&pages.keys.clone())
            .focusable(true)
            .absolute()
            .top_0()
            .left_0()
            .w(px(1.0))
            .h(px(1.0))
            .test_id("print-keys")
            .capture_keys(page_keys())
            .on_key_down(move |e: &KeyEvent| pages.key(&e.key, e.modifiers.shift, e.modifiers.alt))
    };

    let sideways = {
        let pages = pages.clone();
        scroll()
            .horizontal()
            .element_ref(&pages.sideways)
            .w_full()
            .h(move || px(height.get()))
            .min_h(relative(1.0))
            .on_scroll(move |e: &ScrollEvent| {
                pages.side.set(e.offset.x.0);
                typing::act(&pages, Editor::selection_moved);
            })
            .child(content)
    };
    let scroller = {
        let pages = pages.clone();
        scroll()
            .element_ref(&pages.scroller)
            .absolute()
            .inset_0()
            .on_scroll(move |e: &ScrollEvent| {
                pages.scroll.set(e.offset.y.0);
                typing::act(&pages, Editor::selection_moved);
            })
            .child(sideways)
    };

    let viewport = pages.viewport;
    view()
        .relative()
        .flex_1()
        .min_h_0()
        .overflow_hidden()
        .on_layout(move |b: &Bounds<Points>| viewport.set((b.size.width.0, b.size.height.0)))
        .child(scroller)
        .child(keys)
        .child(sink)
}
