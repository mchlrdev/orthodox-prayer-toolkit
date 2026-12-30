//! The nsh component: a native scroll view with one canvas per visible row, the
//! caret as a view of its own, and a focusable 1 pt view at the caret that
//! takes the keyboard and the input method. Everything it decides is in
//! [`crate::model`].

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use nsh_base::theme;
use nsh_core::canvas::CanvasOp;
use nsh_core::prelude::*;
use nsh_core::{AccessibilityActionDef, AccessibilityValue, Color};
use prayer_typeset::{FontStore, Rect};

use crate::aim::Aim;
use crate::events::*;
use crate::model::{Area, CellRange, Editor, Out, RevealMode};
use crate::paint::{self, Palette};
use crate::plate::{self, Plate, on_card};
use crate::protocol::{Match, Update};
use crate::typing::{self, Command, Shell, Typing, act, command, settle};

/// Source Serif 4 at optical size 16, as the Electron editor draws it
/// (`fonts/instance.py`), and Ponomar for Church Slavonic.
const FONTS: [&[u8]; 7] = [
    include_bytes!("../fonts/SourceSerif4-Regular.ttf"),
    include_bytes!("../fonts/SourceSerif4-It.ttf"),
    include_bytes!("../fonts/SourceSerif4-Semibold.ttf"),
    include_bytes!("../fonts/SourceSerif4-SemiboldIt.ttf"),
    include_bytes!("../fonts/SourceSerif4-Bold.ttf"),
    include_bytes!("../fonts/SourceSerif4-BoldIt.ttf"),
    include_bytes!("../../../../fonts/print/Ponomar-Regular.ttf"),
];

/// `PRAYER_EDITOR_TIMING=1` prints what updates and frames cost, and how long
/// after the last input a frame is ready.
pub(crate) fn timing() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var_os("PRAYER_EDITOR_TIMING").is_some())
}

/// Wall clock in ms, so a test driver can line its own steps up.
pub(crate) fn epoch_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64() * 1e3)
}

/// Room above the first row (the column labels take most of it when split).
const HEADER: f32 = 40.0;
const HEADER_SPLIT: f32 = 8.0;
const BOTTOM: f32 = 64.0;
/// Rows drawn beyond the viewport, above and below, with the frame itself.
const OVERSCAN: f32 = 300.0;
/// After it, this grows by [`OVERSCAN`] a step to a screen on either side, so
/// a scroll meets rows that are drawn already.
const AHEAD_STEP: Duration = Duration::from_millis(100);
/// A pointer still for this long on the way to a row's bar has arrived.
const AIM_REST: Duration = Duration::from_millis(300);
const AUTOSCROLL: Duration = Duration::from_millis(16);
const EDGE: f32 = 24.0;

/// The fonts of the typesetting, loaded once. Loading the system's fonts (for
/// Arabic, Hebrew, …) takes a moment, so it starts with the app.
pub(crate) fn fonts() -> Arc<FontStore> {
    static STORE: OnceLock<Arc<FontStore>> = OnceLock::new();
    STORE
        .get_or_init(|| {
            let mut store = FontStore::new();
            for data in FONTS {
                store.add_font(data);
            }
            store.add_system_fonts();
            Arc::new(store)
        })
        .clone()
}

/// The canvas draws with the same files.
fn register_fonts() {
    thread_local! { static DONE: Cell<bool> = const { Cell::new(false) }; }
    if !DONE.replace(true) {
        for data in FONTS {
            drop(register_font(data.to_vec()));
        }
    }
}

#[derive(Debug, Clone, PartialEq, Props)]
pub struct PrayerSurfaceProps {
    /// Row drawn as hovered although the pointer is elsewhere (its menu is
    /// open).
    pub active_row: Prop<Option<SharedString>>,
    /// The bar of buttons shown above a row, and which row's: on the way there
    /// the pointer hovers no other row.
    pub bar: Prop<Option<RowRectJs>>,
    /// Drawn after the last row, scrolling with the text.
    pub children: Prop<Children>,
    /// The children lie over the text instead, from the top of the first row
    /// (`RowRects`' `top`), and place themselves.
    pub layer: Prop<bool>,
}

/// A row's drawing; equal while its version is.
#[derive(Clone)]
struct Drawn {
    ops: Rc<Vec<CanvasOp>>,
    cells: Vec<Spoken>,
    version: u64,
}

impl PartialEq for Drawn {
    fn eq(&self, o: &Self) -> bool {
        self.version == o.version
    }
}

/// A cell as screen readers (and tests) see it: a text field with a name and
/// its text. The canvas itself says nothing.
#[derive(Clone, PartialEq)]
struct Spoken {
    column: usize,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    id: String,
    name: String,
    text: Arc<str>,
}

/// The ops as nsh paints them.
pub(crate) fn painted(ops: &[CanvasOp]) -> Painter {
    ops.iter().fold(Painter::new(), |painter, op| painter.op(op.clone()))
}

#[derive(Clone, PartialEq)]
struct RowItem {
    id: String,
    top: f32,
    height: f32,
    drawn: Drawn,
    /// The row of the caret, or of an open menu: a plate of its own.
    lit: bool,
    flashed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct CaretShown {
    x: f32,
    y: f32,
    height: f32,
    color: Color,
}

struct Surface {
    typing: Typing,
    cache: RefCell<HashMap<String, Drawn>>,
    versions: Cell<u64>,
    palette: Cell<Option<Palette>>,
    scroll: Signal<f32>,
    viewport: Signal<(f32, f32)>,
    /// How far beyond the viewport rows are drawn now ([`AHEAD_STEP`]).
    reach: Cell<f32>,
    /// Bumped when `reach` grew.
    grown: Signal<u64>,
    growing: Cell<bool>,
    /// Where the last frame was scrolled to.
    framed_at: Cell<f32>,
    footer: Signal<f32>,
    active_row: Prop<Option<SharedString>>,
    flashed: Signal<Option<String>>,
    hovered: Signal<Option<String>>,
    /// The pointer brought the hovered row, not scrolling under it.
    pointed: Cell<bool>,
    /// The hover plate as last worked out, and the row it lies under.
    plate: RefCell<(Option<String>, Plate)>,
    bar: Prop<Option<RowRectJs>>,
    aim: RefCell<Aim>,
    /// Counts the pointer's moves on the way to the bar.
    aim_moves: Cell<u64>,
    /// The pointer is over a speaker chip.
    on_chip: Signal<bool>,
    scroller: ElementRef,
    autoscroll: RefCell<Option<Spawned<()>>>,
    /// The viewport's top left on the page, taken at the last press.
    origin: Cell<(f32, f32)>,
    /// The pointer in the viewport.
    pointer: Cell<Option<(f32, f32)>>,
    anchor_sent: RefCell<Option<String>>,
    unclear_sent: RefCell<Option<RectJs>>,
    rects_sent: RefCell<Vec<RowRectJs>>,
    laying_out: Cell<bool>,
    cx: Scope<SurfaceEvent>,
}

impl Surface {
    fn header(&self, editor: &Editor) -> f32 {
        if editor.geometry.split {
            HEADER_SPLIT
        } else {
            HEADER
        }
    }

    /// Widens `reach` to a screen, a step at a time and after the frame that
    /// shows.
    fn reach_further(self: &Rc<Self>) {
        let (_, height) = self.viewport.get_untracked();
        if self.reach.get() >= height || self.growing.replace(true) {
            return;
        }
        let this = self.clone();
        self.typing.owner.run(|| {
            set_timeout(AHEAD_STEP, move || {
                this.growing.set(false);
                let wider = (this.reach.get() + OVERSCAN).min(height);
                this.reach.set(wider);
                this.grown.update(|t| *t += 1);
            })
        });
    }

    fn content_height(&self) -> f32 {
        let mut e = self.typing.editor.borrow_mut();
        let header = self.header(&e);
        header + e.doc.height() + self.footer.get_untracked() + BOTTOM
    }

    fn scroll_to(&self, target: f32, animated: bool) {
        let (_, height) = self.viewport.get_untracked();
        let target = target.clamp(0.0, (self.content_height() - height).max(0.0));
        if (target - self.scroll.get_untracked()).abs() < 0.5 {
            return;
        }
        self.scroller
            .scroll_to(point(px(0.0), px(target)), animated);
        if !animated {
            self.scroll.set(target);
        }
    }

    fn reveal(&self, top: f32, bottom: f32, mode: RevealMode) {
        let header = self.header(&self.typing.editor.borrow());
        let (_, height) = self.viewport.get_untracked();
        let (top, bottom) = (top + header, bottom + header);
        let at = self.scroll.get_untracked();
        match mode {
            RevealMode::Center => self.scroll_to((top + bottom) / 2.0 - height / 2.0, true),
            RevealMode::Start => self.scroll_to(top, false),
            RevealMode::Nearest if top < at => self.scroll_to(top, false),
            RevealMode::Nearest if bottom > at + height => {
                self.scroll_to((bottom - height).min(top), false)
            }
            RevealMode::Nearest => {}
            RevealMode::Unseen if top < at || bottom > at + height => {
                self.scroll_to((top + bottom) / 2.0 - height / 2.0, true)
            }
            RevealMode::Unseen => {}
        }
    }

    /// The first row in view and how far it is scrolled past.
    fn anchor(&self) -> Option<(String, f32)> {
        let mut e = self.typing.editor.borrow_mut();
        let header = self.header(&e);
        let at = self.scroll.get_untracked() - header;
        let (id, top, _) = e.row_at(at.max(0.0))?;
        Some((id, at - top))
    }

    /// Keeps the anchor where it was after heights above it changed.
    fn hold(&self, anchor: Option<(String, f32)>) {
        let Some((id, past)) = anchor else {
            return;
        };
        if self.scroll.get_untracked() <= 0.0 {
            return;
        }
        let target = {
            let mut e = self.typing.editor.borrow_mut();
            let header = self.header(&e);
            e.doc.row_rect(&id).map(|(top, _)| top + header + past)
        };
        if let Some(target) = target {
            self.scroll_to(target, false);
        }
    }

    /// Lays out the rows out of view, a few at a time, so heights and jumps
    /// become exact without delaying the first frame.
    fn lay_out_the_rest(self: &Rc<Self>) {
        if self.laying_out.replace(true) {
            return;
        }
        self.lay_out_step();
    }

    fn lay_out_step(self: &Rc<Self>) {
        let this = self.clone();
        self.typing.owner.run(|| {
            set_timeout(Duration::from_millis(1), move || {
                let anchor = this.anchor();
                let left = this.typing.editor.borrow_mut().doc.layout_some(48);
                this.hold(anchor);
                this.typing.tick.update(|t| *t += 1);
                if left > 0 {
                    this.lay_out_step();
                } else {
                    this.laying_out.set(false);
                }
            })
        });
    }

    fn palette(&self) -> Palette {
        let theme = theme();
        let dark = dark();
        let pick = |name: &str, light: u32, night: u32| -> Color {
            match theme.color(name) {
                Some(c) => Color::from(if dark { c.dark } else { c.light }),
                None => Color(if dark { night } else { light }),
            }
        };
        let accent = pick("brand", 0x8b2942ff, 0xe0849aff);
        let alpha = |c: Color, a: u32| Color((c.0 & 0xffff_ff00) | a);
        // Theme colors (theme.json) carry the contrast; row numbers take them whole.
        Palette {
            base: pick("base", 0x1a1a1aff, 0xf2f2f2ff),
            accent,
            muted: pick("muted-foreground", 0x626267ff, 0xa1a1a6ff),
            selection: Color(if dark { 0x3a5778ff } else { 0xb0d3faff }),
            matched: alpha(accent, 0x47),
            current: accent,
            // Over the brand color, which is light in the dark scheme.
            on_current: pick("primary-foreground", 0xffffffff, 0x1c1c1eff),
            chip: alpha(accent, 0x29),
            invalid: alpha(accent, 0xb3),
            misspelled: Color(if dark { 0xff453aff } else { 0xff3b30ff }),
            unclear: pick("warning", 0x8a5300ff, 0xe0a040ff),
            dot: alpha(accent, 0x80),
        }
    }

    /// The rows in view, drawn.
    fn frame(&self) -> Vec<RowItem> {
        let started = timing().then(Instant::now);
        let rows = self.frame_rows();
        if let Some(started) = started {
            let since = self
                .typing
                .input
                .get()
                .map_or(0.0, |at| at.elapsed().as_secs_f64() * 1e3);
            eprintln!(
                "TIMING frame {:.2} rows {} since-input {since:.2} t {:.1}",
                started.elapsed().as_secs_f64() * 1e3,
                rows.len(),
                epoch_ms()
            );
        }
        rows
    }

    fn frame_rows(&self) -> Vec<RowItem> {
        self.typing.tick.get();
        let (width, height) = self.viewport.get();
        let at = self.scroll.get();
        self.grown.get();
        // A jump draws the new place first, not three screens at once.
        if (at - self.framed_at.replace(at)).abs() > height {
            self.reach.set(OVERSCAN);
        }
        let flashed = self.flashed.get();
        let active_row = self.active_row.get();
        let palette = self.palette();
        if self.palette.replace(Some(palette)) != Some(palette) {
            self.cache.borrow_mut().clear();
        }
        if width <= 0.0 {
            return Vec::new();
        }
        let mut e = self.typing.editor.borrow_mut();
        if e.order().is_empty() {
            return Vec::new();
        }
        let header = self.header(&e);
        let reach = self.reach.get();
        let y0 = (at - header - reach).max(0.0);
        let y1 = (at - header + height + reach).max(y0 + 1.0);
        let range = e.doc.layout_range(y0, y1);
        let focused = e
            .focused
            .then(|| e.active.as_ref().map(|a| a.row.clone()))
            .flatten();
        let mut rows = Vec::with_capacity(range.len());
        let mut cache = self.cache.borrow_mut();
        for index in range {
            let Some(id) = e.doc.row_id(index).map(str::to_owned) else {
                continue;
            };
            let Some((top, row_height)) = e.doc.row_rect(&id) else {
                continue;
            };
            let drawn = match cache.get(&id) {
                Some(drawn) => drawn.clone(),
                None => {
                    let version = self.versions.get() + 1;
                    self.versions.set(version);
                    let drawn = Drawn {
                        ops: Rc::new(paint::row(&mut e, &id, top, &palette)),
                        cells: spoken(&mut e, &id, top),
                        version,
                    };
                    cache.insert(id.clone(), drawn.clone());
                    drawn
                }
            };
            let lit = active_row.as_deref() == Some(id.as_str())
                || focused.as_deref() == Some(id.as_str());
            rows.push(RowItem {
                lit,
                flashed: flashed.as_deref() == Some(id.as_str()),
                top: top + header,
                height: row_height,
                drawn,
                id,
            });
        }
        rows
    }

    fn caret(&self) -> Option<CaretShown> {
        self.typing.tick.get();
        let palette = self.palette();
        let mut e = self.typing.editor.borrow_mut();
        if !e.focused || e.active.as_ref().is_none_or(|a| !a.selection().is_empty()) {
            return None;
        }
        let color = {
            let a = e.active.as_ref()?;
            let kind = &e.rows.get(&a.row)?.kind;
            e.setup
                .styles
                .get(kind)
                .and_then(|s| s.get(a.column))
                .map_or(palette.base, |s| palette.key(&s.run.color))
        };
        let caret = e.caret()?;
        let header = self.header(&e);
        Some(CaretShown {
            x: caret.x,
            y: caret.y + header,
            height: caret.height,
            color,
        })
    }

    /// Tells the app which rows show and where.
    fn report_rows(&self, rows: &[RowItem]) {
        let at = self.scroll.get();
        let (_, height) = self.viewport.get_untracked();
        let e = self.typing.editor.borrow();
        let (left, width, header) = (e.geometry.row_left, e.geometry.row_width, self.header(&e));
        let rects: Vec<RowRectJs> = rows
            .iter()
            .filter(|r| r.top + r.height > at && r.top < at + height)
            .map(|r| {
                let (head, tail) = e.room(&r.id);
                RowRectJs {
                    block_id: r.id.clone(),
                    x: left,
                    y: r.top - at,
                    width,
                    height: r.height,
                    top: r.top - header,
                    head,
                    tail,
                }
            })
            .collect();
        drop(e);
        let anchor = rects.first().map(|r| r.block_id.clone());
        if anchor != *self.anchor_sent.borrow() {
            self.anchor_sent.borrow_mut().clone_from(&anchor);
            self.cx.emit(SurfaceEvent::ScrollAnchor(anchor));
        }
        if rects != *self.rects_sent.borrow() {
            self.rects_sent.borrow_mut().clone_from(&rects);
            self.cx.emit(SurfaceEvent::RowRects(rects));
        }
    }

    /// Where the hover plate goes. It travels only from one row to the next the
    /// pointer moved to; typing, scrolling and layout move it at once.
    fn plate(&self) -> Plate {
        self.typing.tick.get();
        self.viewport.get();
        let hovered = self.hovered.get();
        // While a menu holds a row, the pointer hovers no other.
        let held = self.active_row.get().is_some();
        let mut e = self.typing.editor.borrow_mut();
        let caret = e
            .focused
            .then(|| e.active.as_ref().map(|a| a.row.clone()))
            .flatten();
        let header = self.header(&e);
        let row = hovered
            .filter(|id| !held && caret.as_ref() != Some(id))
            .and_then(|id| e.doc.row_rect(&id).map(|rect| (id, rect)));
        let mut last = self.plate.borrow_mut();
        let Some((id, (top, height))) = row else {
            // Fades out where it is.
            last.1 = Plate {
                shown: false,
                travels: false,
                ..last.1
            };
            return last.1;
        };
        let mut next = Plate {
            left: e.geometry.row_left,
            width: e.geometry.row_width,
            top: top + header,
            height,
            shown: true,
            travels: false,
        };
        next.travels = if last.0.as_ref() == Some(&id) && last.1.shown {
            let still = Plate {
                travels: last.1.travels,
                ..next
            };
            still == last.1 && still.travels
        } else {
            last.1.shown && self.pointed.get()
        };
        *last = (Some(id), next);
        next
    }

    /// The row under the pointer, which may move by scrolling under it
    /// (`pointed`: the pointer itself moved).
    fn hover(self: &Rc<Self>, pointed: bool) {
        let target = self.pointer.get().and_then(|(x, y)| {
            let mut e = self.typing.editor.borrow_mut();
            let header = self.header(&e);
            let y = y + self.scroll.get_untracked() - header;
            let left = e.geometry.row_left;
            let inside = x >= left && x <= left + e.geometry.row_width;
            inside.then(|| e.row_at(y).map(|r| r.0)).flatten()
        });
        let target = self.aimed(target);
        if target != self.hovered.get_untracked() {
            self.pointed.set(pointed);
            self.hovered.set(target.clone());
            self.cx.emit(SurfaceEvent::HoverRow(target));
        }
    }

    /// The hovered row, given the one under the pointer: on the way to its bar
    /// the bar's row stays.
    fn aimed(self: &Rc<Self>, under: Option<String>) -> Option<String> {
        self.aim_moves.set(self.aim_moves.get() + 1);
        let Some(at) = self.pointer.get() else {
            self.aim.borrow_mut().leave();
            return under;
        };
        let Some(bar) = self.bar.get_untracked() else {
            return under;
        };
        if under.as_deref() == Some(bar.block_id.as_str()) {
            self.aim.borrow_mut().start(at);
            return under;
        }
        let place = Rect {
            x: bar.x,
            y: bar.y,
            width: bar.width,
            height: bar.height,
        };
        if !self.aim.borrow().holds(at, place) {
            self.aim.borrow_mut().stop();
            return under;
        }
        let (this, moves) = (self.clone(), self.aim_moves.get());
        self.typing.owner.run(|| {
            set_timeout(AIM_REST, move || {
                if this.aim_moves.get() == moves {
                    this.aim.borrow_mut().stop();
                    this.hover(true);
                }
            })
        });
        Some(bar.block_id)
    }

    /// A point of the viewport in document coordinates.
    fn in_document(&self, x: f32, y: f32) -> (f32, f32) {
        let header = self.header(&self.typing.editor.borrow());
        (x, y + self.scroll.get_untracked() - header)
    }

    fn drag(self: &Rc<Self>, page: (f32, f32)) {
        if !self.typing.editor.borrow().dragging() {
            return;
        }
        let (ox, oy) = self.origin.get();
        let (x, y) = (page.0 - ox, page.1 - oy);
        let (_, height) = self.viewport.get_untracked();
        self.stop_autoscroll();
        let speed = if y < EDGE {
            -((EDGE - y) / 2.0).clamp(4.0, 40.0)
        } else if y > height - EDGE {
            ((y - (height - EDGE)) / 2.0).clamp(4.0, 40.0)
        } else {
            0.0
        };
        if speed != 0.0 {
            let this = self.clone();
            let timer = self.typing.owner.run(|| {
                set_interval(AUTOSCROLL, move || {
                    this.scroll_to(this.scroll.get_untracked() + speed, false);
                    let (x, y) = this.in_document(x, y);
                    act(&this, |e| e.drag_to(x, y));
                })
            });
            *self.autoscroll.borrow_mut() = Some(timer);
        }
        let (x, y) = self.in_document(x, y);
        act(self, |e| e.drag_to(x, y));
    }

    fn stop_autoscroll(&self) {
        if let Some(timer) = self.autoscroll.borrow_mut().take() {
            timer.cancel();
        }
    }

    fn release(self: &Rc<Self>) {
        self.stop_autoscroll();
        act(self, Editor::release);
    }
}

/// The methods of the surface's ref.
pub struct SurfaceApi {
    surface: Rc<Surface>,
}

#[methods]
impl SurfaceApi {
    /// A change of the document (`protocol::Update` as JSON).
    pub fn update(&self, json: String) {
        let update: Update = match serde_json::from_str(&json) {
            Ok(update) => update,
            Err(error) => return log::error!("prayer-editor: bad update: {error}"),
        };
        let started = timing().then(Instant::now);
        let anchor = self.surface.anchor();
        let moved = update.order.is_some() || update.geometry.is_some() || update.setup.is_some();
        // Everything is drawn anew: what shows first.
        if update.prayer.is_some() || update.geometry.is_some() || update.setup.is_some() {
            self.surface.reach.set(OVERSCAN);
        }
        act(&self.surface, |e| {
            e.update(update);
            if let Some(start) = started {
                eprintln!(
                    "TIMING model {:.2} t {:.1}",
                    start.elapsed().as_secs_f64() * 1e3,
                    epoch_ms()
                );
            }
        });
        if moved {
            self.surface.hold(anchor);
        }
        self.surface.lay_out_the_rest();
        if let Some(started) = started {
            eprintln!(
                "TIMING update {:.2} t {:.1}",
                started.elapsed().as_secs_f64() * 1e3,
                epoch_ms()
            );
        }
    }

    /// The find hits (`protocol::Match[]` as JSON).
    pub fn set_matches(&self, json: String) {
        let matches: Vec<Match> = serde_json::from_str(&json).unwrap_or_default();
        {
            let mut e = self.surface.typing.editor.borrow_mut();
            let old = std::mem::replace(&mut e.matches, matches);
            let mut cache = self.surface.cache.borrow_mut();
            for found in old.iter().chain(&e.matches) {
                cache.remove(&found.block_id);
            }
        }
        self.surface.typing.tick.update(|t| *t += 1);
    }

    /// The unclear words of a scan (`protocol::Match[]` as JSON).
    pub fn set_unclear(&self, json: String) {
        let unclear: Vec<Match> = serde_json::from_str(&json).unwrap_or_default();
        {
            let mut e = self.surface.typing.editor.borrow_mut();
            let old = std::mem::replace(&mut e.unclear, unclear);
            let mut cache = self.surface.cache.borrow_mut();
            for found in old.iter().chain(&e.unclear) {
                cache.remove(&found.block_id);
            }
        }
        self.surface.typing.tick.update(|t| *t += 1);
    }

    /// Commits pending text (the app learns it by an event, after this call).
    pub fn flush(&self) {
        command(&self.surface, Command::Flush);
    }

    /// The app committed the pending text of `generation` itself.
    pub fn committed(&self, generation: f64) {
        command(&self.surface, Command::Committed(generation as u64));
    }

    /// Caret or selection into a cell; -1 is the end of its text.
    pub fn focus(&self, block_id: String, column: String, start: f64, end: f64) {
        let focus = Command::Focus(block_id, column, start as i64, end as i64);
        command(&self.surface, focus);
    }

    /// Commits and gives up the keyboard.
    pub fn blur(&self) {
        command(&self.surface, Command::Blur);
    }

    /// Scrolls to a Block: "center", "start" or "nearest".
    pub fn reveal(&self, block_id: String, mode: String) {
        let mode = match mode.as_str() {
            "start" => RevealMode::Start,
            "nearest" => RevealMode::Nearest,
            _ => RevealMode::Center,
        };
        // Exact heights above the target, however far it is.
        self.surface.typing.editor.borrow_mut().doc.layout_all();
        self.surface.typing.tick.update(|t| *t += 1);
        act(&self.surface, |e| e.reveal(&block_id, mode));
    }

    /// Brings a find hit into view when it is not (offsets are UTF-16).
    pub fn reveal_hit(&self, block_id: String, column: String, start: f64, end: f64) {
        // Exact heights above the hit, however far it is.
        self.surface.typing.editor.borrow_mut().doc.layout_all();
        self.surface.typing.tick.update(|t| *t += 1);
        act(&self.surface, |e| e.reveal_hit(&block_id, &column, start as u32, end as u32));
    }

    /// Marks a jump target for a moment.
    pub fn flash(&self, block_id: String) {
        let flashed = self.surface.flashed;
        flashed.set(Some(block_id.clone()));
        self.surface.typing.owner.run(|| {
            set_timeout(Duration::from_millis(900), move || {
                if flashed.get_untracked().as_deref() == Some(block_id.as_str()) {
                    flashed.set(None);
                }
            })
        });
    }

    /// Scrolls to an offset from the top.
    pub fn scroll_to(&self, y: f64) {
        self.surface.scroll_to(y as f32, false);
    }

    /// Copies the selection.
    pub fn copy(&self) {
        command(&self.surface, Command::Copy);
    }

    /// Cuts the selection.
    pub fn cut(&self) {
        command(&self.surface, Command::Cut);
    }

    /// Pastes the clipboard over the selection, taking the keyboard back.
    pub fn paste(&self) {
        command(&self.surface, Command::Paste);
    }

    /// Selects the whole cell.
    pub fn select_all(&self) {
        command(&self.surface, Command::SelectAll);
    }

    /// The cell's own typing first, then the app's history.
    pub fn undo(&self) {
        command(&self.surface, Command::Undo);
    }

    /// Redoes what `undo` took back.
    pub fn redo(&self) {
        command(&self.surface, Command::Redo);
    }

    /// The app is about to undo or redo: what changes is brought into view.
    pub fn follow(&self) {
        self.surface.typing.editor.borrow_mut().follow_step();
    }

    /// The app's Undo or Redo brought no text.
    pub fn unfollow(&self) {
        self.surface.typing.editor.borrow_mut().unfollow();
    }

    /// Puts `text` over the selection (a spelling proposal), taking the keyboard back.
    pub fn replace(&self, text: String) {
        command(&self.surface, Command::Replace(text));
    }

    /// Adds a word to the user's dictionary.
    pub fn learn(&self, word: String) {
        command(&self.surface, Command::Learn(word));
    }

    /// Toggles the selection as an inline note.
    pub fn toggle_note(&self) {
        command(&self.surface, Command::ToggleNote);
    }
}

impl Shell for Surface {
    fn typing(&self) -> &Typing {
        &self.typing
    }

    fn dirty(&self, rows: HashSet<String>) {
        let mut cache = self.cache.borrow_mut();
        for id in &rows {
            cache.remove(id);
        }
    }

    /// Document coordinates to the surface's.
    fn area(&self, _page: usize, area: Area) -> RectJs {
        let header = self.header(&self.typing.editor.borrow());
        RectJs {
            x: area.x,
            y: area.y + header - self.scroll.get_untracked(),
            width: area.width,
            height: area.height,
        }
    }

    fn note_area(&self, note: &CellRange) -> Option<RectJs> {
        let area = {
            let mut editor = self.typing.editor.borrow_mut();
            let (start, end) = editor.laid_out16(&note.row, note.column, note.start, note.end);
            editor
                .rects16(&note.row, note.column, start, end)
                .first()
                .copied()
        };
        area.map(|a| self.area(0, a))
    }

    fn scroll(&self, out: Out) {
        match out {
            Out::Reveal { top, bottom, mode } => self.reveal(top, bottom, mode),
            Out::RevealCaret => {
                let caret = self.typing.editor.borrow_mut().caret();
                if let Some(c) = caret {
                    self.reveal(c.y, c.y + c.height, RevealMode::Nearest);
                }
            }
            Out::ScrollPage(part) => {
                let (_, height) = self.viewport.get_untracked();
                self.scroll_to(self.scroll.get_untracked() + part * height, false);
            }
            Out::ScrollEnd(end) => self.scroll_to(if end { f32::MAX } else { 0.0 }, false),
            _ => {}
        }
    }

    fn emit(&self, event: SurfaceEvent) {
        self.cx.emit(event);
    }
}

fn spoken(editor: &mut Editor, row: &str, top: f32) -> Vec<Spoken> {
    (0..editor.setup.columns.len())
        .filter_map(|column| {
            let view = editor.doc.cell_view(row, column)?;
            Some(Spoken {
                column,
                x: view.x,
                y: view.y - top,
                width: view.width,
                height: view.height,
                id: format!("cell:{row}:{}", editor.setup.columns[column]),
                name: cell_name(editor, row, column),
                text: Arc::from(editor.doc.cell_text(row, column).unwrap_or_default()),
            })
        })
        .collect()
}

/// "German, Verse", with the speaker where the cell shows a chip.
fn cell_name(editor: &Editor, row: &str, column: usize) -> String {
    let language = editor.setup.names.get(column).map_or("", String::as_str);
    let Some(data) = editor.rows.get(row) else {
        return language.to_owned();
    };
    let chip = data.speakers.get(column).is_some_and(Option::is_some);
    match data.speaker_name.as_ref().filter(|_| chip) {
        Some(speaker) => format!("{language}, {}, Speaker: {speaker}", data.label),
        None => format!("{language}, {}", data.label),
    }
}

/// One cell as assistive technology sees it. Activating it puts the caret at
/// the end of its text, as focusing an editable element does in a browser.
fn cell_node(surface: Rc<Surface>, row: String, cell: ReadSignal<Spoken>) -> impl IntoElement {
    let column = cell.get_untracked().column;
    view()
        .accessibility_actions(vec![AccessibilityActionDef {
            name: "activate".into(),
            label: None,
        }])
        .on_accessibility_action(move |name: &str| {
            if name != "activate" {
                return;
            }
            let key = surface
                .typing
                .editor
                .borrow()
                .setup
                .columns
                .get(column)
                .cloned();
            if let Some(key) = key {
                act(&surface, |e| e.focus_cell(&row, &key, -1, -1));
            }
        })
        .absolute()
        .left(move || px(cell.get().x))
        .top(move || px(cell.get().y))
        .w(move || px(cell.get().width))
        .h(move || px(cell.get().height))
        .pointer_events(PointerEvents::None)
        .accessible(true)
        .role(AccessibilityRole::Textbox)
        .label(move || cell.get().name)
        .accessibility_value(move || {
            Some(AccessibilityValue {
                text: Some(cell.get().text),
                ..Default::default()
            })
        })
        .test_id(&cell.get_untracked().id)
}

fn row_view(surface: Rc<Surface>, item: ReadSignal<RowItem>) -> impl IntoElement {
    let spoken_in = surface.clone();
    let geometry = move |f: fn(&crate::protocol::Geometry) -> f32| {
        let surface = surface.clone();
        move || {
            item.get();
            px(f(&surface.typing.editor.borrow().geometry))
        }
    };
    let row = item.get_untracked().id;
    // A move alone leaves the canvas as it is.
    let drawn = computed(move || item.get().drawn);
    view()
        .absolute()
        .left_0()
        .right_0()
        .top(move || px(item.get().top))
        .h(move || px(item.get().height))
        .pointer_events(PointerEvents::None)
        .child(
            view()
                .absolute()
                .top_0()
                .bottom_0()
                .left(geometry(|g| g.row_left))
                .w(geometry(|g| g.row_width))
                .rounded(px(plate::RADIUS))
                .bg(move || {
                    let item = item.get();
                    if item.flashed {
                        on_card("brand-faint")
                    } else if item.lit {
                        on_card("hover")
                    } else {
                        AdaptiveColor::TRANSPARENT
                    }
                }),
        )
        .child(
            canvas(move || painted(&drawn.get().ops))
            .absolute()
            .inset_0()
            .pointer_events(PointerEvents::None)
            // The patched nsh draws `ahead:` views out of sight too
            // (native/patches).
            .test_id(&format!("ahead:{row}")),
        )
        .child(each(
            computed(move || item.get().drawn.cells),
            // A row view may show another Block: its cells are new ones.
            |cell: &Spoken| (cell.id.clone(), cell.column),
            move |cell, _| cell_node(spoken_in.clone(), row.clone(), cell),
        ))
}

/// The text surface: rows of cells set by the typesetting kernel.
#[component(methods = SurfaceApi)]
pub fn PrayerSurface(props: PrayerSurfaceProps, cx: Scope<SurfaceEvent>) -> impl IntoElement {
    register_fonts();
    let surface = Rc::new(Surface {
        typing: Typing::new(Editor::new(fonts(), cfg!(target_os = "macos"))),
        cache: RefCell::default(),
        versions: Cell::new(0),
        palette: Cell::new(None),
        scroll: signal(0.0),
        viewport: signal((0.0, 0.0)),
        reach: Cell::new(OVERSCAN),
        grown: signal(0),
        growing: Cell::new(false),
        framed_at: Cell::new(0.0),
        footer: signal(0.0),
        unclear_sent: RefCell::default(),
        active_row: props.active_row,
        flashed: signal(None),
        hovered: signal(None),
        pointed: Cell::new(false),
        plate: RefCell::default(),
        bar: props.bar,
        aim: RefCell::default(),
        aim_moves: Cell::new(0),
        on_chip: signal(false),
        scroller: element_ref(),
        autoscroll: RefCell::default(),
        origin: Cell::new((0.0, 0.0)),
        pointer: Cell::new(None),
        anchor_sent: RefCell::default(),
        rects_sent: RefCell::default(),
        laying_out: Cell::new(false),
        cx,
    });
    #[cfg(target_os = "macos")]
    Typing::watch_dead_keys(&surface);
    cx.methods(SurfaceApi {
        surface: surface.clone(),
    });

    let rows = {
        let surface = surface.clone();
        computed(move || surface.frame())
    };
    {
        let surface = surface.clone();
        effect(move || {
            rows.with(|_| ());
            typing::arm_spelling(&surface);
        });
    }
    {
        let surface = surface.clone();
        effect(move || {
            rows.with(|rows| surface.report_rows(rows));
            surface.reach_further();
        });
    }
    let height = {
        let surface = surface.clone();
        computed(move || {
            surface.typing.tick.get();
            surface.footer.get();
            surface.content_height()
        })
    };
    // As the rows: indented by the row's left edge, one column a little more.
    let footer_left = {
        let surface = surface.clone();
        computed(move || {
            surface.typing.tick.get();
            let e = surface.typing.editor.borrow();
            e.geometry.row_left + if e.geometry.split { 0.0 } else { 8.0 }
        })
    };
    let layer_top = {
        let surface = surface.clone();
        computed(move || {
            surface.typing.tick.get();
            surface.header(&surface.typing.editor.borrow())
        })
    };
    // Where the footer starts: under the last row.
    let footer_top = {
        let surface = surface.clone();
        computed(move || {
            surface.typing.tick.get();
            let mut e = surface.typing.editor.borrow_mut();
            surface.header(&e) + e.doc.height()
        })
    };
    let caret = {
        let surface = surface.clone();
        computed(move || surface.caret())
    };

    let plate = {
        let surface = surface.clone();
        computed(move || surface.plate())
    };

    let content = {
        let (down, moved, up, ended, over, out, menu, rows_surface) = (
            surface.clone(),
            surface.clone(),
            surface.clone(),
            surface.clone(),
            surface.clone(),
            surface.clone(),
            surface.clone(),
            surface.clone(),
        );
        let footer = surface.footer;
        let (layer, layered, measured) = (props.layer, props.layer, props.layer);
        let on_chip = surface.on_chip;
        view()
            .relative()
            .w_full()
            .h(move || px(height.get()))
            .min_h(relative(1.0))
            .cursor(Cursor::Text)
            .style_when(move || on_chip.get(), |s| s.cursor(Cursor::Pointer))
            .focusable(false)
            .test_id("prayer-text")
            // Else its press handler makes screen readers call it a button.
            .role(AccessibilityRole::Group)
            .label("Prayer text")
            // UI tests press only what listens for a press.
            .on_press(|_: &PressEvent| {})
            .on_press_down(move |e: &PressEvent| {
                let (x, y) = (e.position.x.0, e.position.y.0);
                let at = down.scroll.get_untracked();
                down.origin
                    .set((e.page_position.x.0 - x, e.page_position.y.0 - y + at));
                let header = down.header(&down.typing.editor.borrow());
                let clicks = e.clicks.max(1);
                let shift = e.modifiers.shift;
                down.typing.leaving.set(false);
                act(&down, |ed| {
                    // Below the rows is the footer's own ground.
                    if y - header < ed.doc.height() {
                        ed.press(x, y - header, clicks, shift);
                    } else {
                        ed.blur();
                    }
                });
            })
            .claim_touches(TouchClaim::on_start().ask(|request: &ClaimRequest| request.claim()))
            .keep_touches(true)
            .on_responder_move(move |e: &ResponderEvent| moved.drag((e.page.x.0, e.page.y.0)))
            .on_responder_release(move |_: &ResponderEvent| up.release())
            .on_responder_terminate(move |_: &ResponderEvent| ended.release())
            .on_mouse_move(move |e: &MouseEvent| {
                let (x, y) = (e.position.x.0, e.position.y.0);
                over.pointer.set(Some((x, y - over.scroll.get_untracked())));
                over.hover(true);
                let header = over.header(&over.typing.editor.borrow());
                over.typing.editor.borrow_mut().hover(x, y - header);
                let unclear = over.typing.editor.borrow_mut().unclear_at(x, y - header);
                let unclear = unclear.map(|a| over.area(0, a));
                if unclear != *over.unclear_sent.borrow() {
                    over.unclear_sent.borrow_mut().clone_from(&unclear);
                    over.cx.emit(SurfaceEvent::UnclearHover(unclear));
                }
                let chip = over.typing.editor.borrow_mut().over_chip(x, y - header);
                if chip != on_chip.get_untracked() {
                    on_chip.set(chip);
                }
                if over.typing.editor.borrow().dragging() {
                    return;
                }
                settle(&over);
            })
            .on_mouse_leave(move |_: &MouseEvent| {
                out.pointer.set(None);
                out.hover(true);
                if out.unclear_sent.borrow_mut().take().is_some() {
                    out.cx.emit(SurfaceEvent::UnclearHover(None));
                }
                act(&out, Editor::leave_hover);
            })
            .on_context_menu(move |e: &ContextMenuEvent| {
                let (x, y) = (e.position.x.0, e.position.y.0);
                let header = menu.header(&menu.typing.editor.borrow());
                let page = (e.page_position.x.0, e.page_position.y.0);
                menu.typing.leaving.set(false);
                let hit = act(&menu, |ed| ed.context(x, y - header));
                if let Some((cell, in_text, pointed)) = hit {
                    let text_start = pointed.as_ref().map(|p| p.start);
                    let text_end = pointed.as_ref().map(|p| p.end);
                    let misspelled = pointed.and_then(|p| p.word);
                    let suggestions = misspelled
                        .as_deref()
                        .map(|w| menu.typing.guesses(cell.column, w));
                    let event = ContextJs {
                        block_id: cell.row.clone(),
                        column: menu
                            .typing
                            .editor
                            .borrow()
                            .setup
                            .columns
                            .get(cell.column)
                            .cloned()
                            .unwrap_or_default(),
                        x: page.0,
                        y: page.1,
                        in_text,
                        text_start,
                        text_end,
                        misspelled,
                        suggestions: suggestions.unwrap_or_default(),
                    };
                    menu.cx.emit(SurfaceEvent::ContextMenu(event));
                }
            })
            .child(plate::view_of(plate))
            .child(each(
                rows,
                |row: &RowItem| row.id.clone(),
                move |item, _| row_view(rows_surface.clone(), item),
            ))
            .child(
                view()
                    .absolute()
                    .left_0()
                    .right_0()
                    .top(move || {
                        px(if layer.get() {
                            layer_top.get()
                        } else {
                            footer_top.get()
                        })
                    })
                    .pl(move || {
                        px(if layered.get() {
                            0.0
                        } else {
                            footer_left.get()
                        })
                    })
                    .on_layout(move |b: &Bounds<Points>| {
                        footer.set(if measured.get_untracked() {
                            0.0
                        } else {
                            b.size.height.0
                        })
                    })
                    .child(props.children),
            )
            .child(
                view()
                    .absolute()
                    .w(px(1.5))
                    .pointer_events(PointerEvents::None)
                    .left(move || px(caret.get().map_or(-10.0, |c| c.x - 0.5)))
                    .top(move || px(caret.get().map_or(0.0, |c| c.y)))
                    .h(move || px(caret.get().map_or(0.0, |c| c.height)))
                    .bg({
                        let blink = surface.typing.blink;
                        move || match caret.get() {
                            Some(c) if blink.get() => AdaptiveColor::from(c.color),
                            _ => AdaptiveColor::TRANSPARENT,
                        }
                    }),
            )
    };

    // At the caret, in the viewport: the input method opens there.
    let at = {
        let surface = surface.clone();
        computed(move || {
            let caret = caret.get();
            let scroll = surface.scroll.get();
            surface.typing.tick.get();
            let caret = caret.map(|c| (c.x, c.y - scroll, c.height)).or_else(|| {
                let mut e = surface.typing.editor.borrow_mut();
                let header = surface.header(&e);
                e.caret().map(|c| (c.x, c.y + header - scroll, c.height))
            });
            caret.unwrap_or((0.0, 0.0, 16.0))
        })
    };
    let sink = typing::sink(
        &surface,
        "prayer-input",
        move || at.get(),
        cell_name,
        "Prayer text",
    );

    let scroller = {
        let surface = surface.clone();
        scroll()
            .element_ref(&surface.scroller)
            .absolute()
            .inset_0()
            .on_scroll(move |e: &ScrollEvent| {
                surface.scroll.set(e.offset.y.0);
                // The rows moved, not the pointer: it aims at nothing.
                surface.aim.borrow_mut().stop();
                surface.hover(false);
            })
            .child(content)
    };

    // One continuous rule per gutter, over the rows.
    let rules = {
        let surface = surface.clone();
        let lines = computed(move || {
            surface.typing.tick.get();
            let e = surface.typing.editor.borrow();
            let g = &e.geometry;
            if !g.split {
                return Vec::new();
            }
            (1..e.setup.columns.len())
                .map(|i| g.row_left + g.column_width * i as f32 - 1.0)
                .collect::<Vec<_>>()
        });
        each(
            lines,
            |x: &f32| x.to_bits(),
            |x: ReadSignal<f32>, _| {
                view()
                    .absolute()
                    .top_0()
                    .bottom_0()
                    .w(px(1.0))
                    .pointer_events(PointerEvents::None)
                    .left(move || px(x.get()))
                    .bg(|| {
                        theme()
                            .color("border-strong")
                            .unwrap_or(AdaptiveColor::TRANSPARENT)
                    })
            },
        )
    };

    let viewport = surface.viewport;
    view()
        .relative()
        .flex_1()
        .min_h_0()
        .overflow_hidden()
        .on_layout(move |b: &Bounds<Points>| viewport.set((b.size.width.0, b.size.height.0)))
        .child(scroller)
        .child(rules)
        .child(sink)
}
