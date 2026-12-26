//! Typing, the same on both surfaces: the view that takes the keyboard and the
//! input method, the timers around the model (blink, idle commit, spelling) and
//! what the model asks for. A surface is a [`Shell`] around it: it draws, says
//! where areas are and scrolls.

use std::cell::{Cell, RefCell};
use std::collections::HashSet;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant};

use nsh_core::keymap::Keystroke;
use nsh_core::prelude::*;
use nsh_core::{AccessibilityValue, KeyCapture};

#[cfg(target_os = "macos")]
use crate::dead_keys::DeadKeys;
use crate::events::*;
use crate::model::{Area, CellRange, CellRef, Editor, Mods, Out};
use crate::spell::{Answers, Speller};
use crate::view::{epoch_ms, timing};

/// The user paused: what is typed goes to the app.
const IDLE: Duration = Duration::from_millis(400);
const BLINK: Duration = Duration::from_millis(530);
/// Spelling is checked once nothing was typed for this long.
const SPELL_IDLE: Duration = Duration::from_millis(300);
/// How soon answers are looked for.
const SPELL_POLL: Duration = Duration::from_millis(60);

fn system_speller() -> Option<Box<dyn Speller>> {
    #[cfg(target_os = "macos")]
    return Some(Box::new(crate::spell_mac::MacSpeller::new()));
    #[cfg(not(target_os = "macos"))]
    None
}

pub(crate) struct Typing {
    pub editor: RefCell<Editor>,
    /// Bumped after every change of the model.
    pub tick: Signal<u64>,
    /// The caret shows.
    pub blink: Signal<bool>,
    /// The view that has the keyboard.
    pub sink: ElementRef,
    idle_seen: Cell<u64>,
    idle_timer: Cell<bool>,
    /// None on a platform without one, or before the first check.
    speller: RefCell<Option<Box<dyn Speller>>>,
    answers: Answers,
    spell_timer: Cell<bool>,
    #[cfg(target_os = "macos")]
    dead_keys: RefCell<Option<DeadKeys>>,
    blinking: RefCell<Option<Spawned<()>>>,
    /// The sink lost the focus; a press on the text takes it back.
    pub leaving: Cell<bool>,
    /// When the last input came, while timing.
    pub input: Cell<Option<Instant>>,
    pub owner: Owner,
}

pub(crate) trait Shell: 'static {
    fn typing(&self) -> &Typing;
    /// Rows whose drawing is out of date.
    fn dirty(&self, rows: HashSet<String>);
    /// An area of page `page` of the model's document, on the surface.
    fn area(&self, page: usize, area: Area) -> RectJs;
    /// The first area of a note under the pointer, on the surface.
    fn note_area(&self, note: &CellRange) -> Option<RectJs>;
    /// The model asks to scroll.
    fn scroll(&self, out: Out);
    fn emit(&self, event: SurfaceEvent);
}

impl Typing {
    pub fn new(editor: Editor) -> Self {
        Self {
            editor: RefCell::new(editor),
            tick: signal(0),
            blink: signal(true),
            sink: element_ref(),
            idle_seen: Cell::new(0),
            idle_timer: Cell::new(false),
            speller: RefCell::default(),
            answers: Answers::default(),
            spell_timer: Cell::new(false),
            #[cfg(target_os = "macos")]
            dead_keys: RefCell::default(),
            blinking: RefCell::default(),
            leaving: Cell::new(false),
            input: Cell::new(None),
            owner: Owner::current(),
        }
    }

    /// A key, a press or typed text arrived.
    pub fn inputs(&self, name: &str) {
        if timing() {
            self.input.set(Some(Instant::now()));
            eprintln!("TIMING input {name} t {:.1}", epoch_ms());
        }
    }

    fn column_key(&self, column: usize) -> String {
        self.editor
            .borrow()
            .setup
            .columns
            .get(column)
            .cloned()
            .unwrap_or_default()
    }

    /// The dictionary's proposals for a marked word, five at most.
    pub fn guesses(&self, column: usize, word: &str) -> Vec<String> {
        let key = self.column_key(column);
        let speller = self.speller.borrow();
        let Some(speller) = speller.as_ref() else {
            return Vec::new();
        };
        let lang = key.split("::").next().unwrap_or(&key);
        let mut guesses = speller
            .dictionary(lang)
            .map_or_else(Vec::new, |d| speller.guesses(word, &d));
        guesses.truncate(5);
        guesses
    }

    /// Adds a word to the user's dictionary.
    pub fn learn(&self, word: &str) {
        if let Some(speller) = self.speller.borrow().as_ref() {
            speller.learn(word);
        }
    }

    /// Hands the dead keys nsh does not to the input method while `shell`
    /// types.
    #[cfg(target_os = "macos")]
    pub fn watch_dead_keys<S: Shell>(shell: &Rc<S>) {
        let weak = Rc::downgrade(shell);
        *shell.typing().dead_keys.borrow_mut() = DeadKeys::watch(move || {
            weak.upgrade().is_some_and(|s| {
                s.typing()
                    .editor
                    .try_borrow()
                    .is_ok_and(|e| e.focused && e.active.as_ref().is_some_and(|a| !a.composing()))
            })
        });
    }
}

/// Changes the model, then does what it asks for.
pub(crate) fn act<S: Shell, R>(shell: &Rc<S>, f: impl FnOnce(&mut Editor) -> R) -> R {
    let result = f(&mut shell.typing().editor.borrow_mut());
    settle(shell);
    result
}

pub(crate) fn settle<S: Shell>(shell: &Rc<S>) {
    let typing = shell.typing();
    let (outs, dirty, idle) = {
        let mut e = typing.editor.borrow_mut();
        (e.take(), e.take_dirty_rows(), e.idle_generation)
    };
    // A pointer moving over unchanged text redraws nothing.
    let changed = !outs.is_empty() || !dirty.is_empty();
    shell.dirty(dirty);
    if changed {
        restart_blink(typing);
        typing.tick.update(|t| *t += 1);
    }
    for out in outs {
        perform(shell, out);
    }
    if idle != typing.idle_seen.get() {
        typing.idle_seen.set(idle);
        if !typing.idle_timer.replace(true) {
            arm_idle(shell, idle);
        }
    }
}

/// Commits 400 ms after the last edit.
fn arm_idle<S: Shell>(shell: &Rc<S>, generation: u64) {
    let this = shell.clone();
    shell.typing().owner.run(|| {
        set_timeout(IDLE, move || {
            let now = this.typing().editor.borrow().idle_generation;
            if now != generation {
                // Typed since: wait again.
                return arm_idle(&this, now);
            }
            this.typing().idle_timer.set(false);
            act(&this, |e| e.idle(now));
        })
    });
}

fn restart_blink(typing: &Typing) {
    typing.blink.set(true);
    if let Some(old) = typing.blinking.borrow_mut().take() {
        old.cancel();
    }
    if !typing.editor.borrow().focused {
        return;
    }
    let blink = typing.blink;
    let timer = typing
        .owner
        .run(|| set_interval(BLINK, move || blink.update(|b| *b = !*b)));
    *typing.blinking.borrow_mut() = Some(timer);
}

/// Checks the spelling of the caret's cell, later and never while typing.
pub(crate) fn arm_spelling<S: Shell>(shell: &Rc<S>) {
    arm_spelling_after(shell, SPELL_IDLE);
}

fn arm_spelling_after<S: Shell>(shell: &Rc<S>, after: Duration) {
    let typing = shell.typing();
    if typing.spell_timer.replace(true) {
        return;
    }
    let this = shell.clone();
    let typed = typing.editor.borrow().idle_generation;
    typing.owner.run(|| {
        set_timeout(after, move || {
            this.typing().spell_timer.set(false);
            if this.typing().editor.borrow().idle_generation == typed {
                check_spelling(&this);
            } else {
                arm_spelling(&this);
            }
        })
    });
}

fn check_spelling<S: Shell>(shell: &Rc<S>) {
    let typing = shell.typing();
    let mut speller = typing.speller.borrow_mut();
    if speller.is_none() {
        *speller = system_speller();
    }
    let Some(speller) = speller.as_ref() else {
        return;
    };
    let started = timing().then(Instant::now);
    let answers = typing
        .answers
        .lock()
        .map(|mut a| std::mem::take(&mut *a))
        .unwrap_or_default();
    let answered = !answers.is_empty();
    let (job, waiting) = {
        let mut e = typing.editor.borrow_mut();
        for answer in answers {
            e.checked(answer);
        }
        let job = e.unchecked(|lang| speller.dictionary(lang));
        (job, e.spelling.waiting())
    };
    let asked = job.is_some();
    if let Some(job) = job {
        speller.check(job, typing.answers.clone());
    }
    if let Some(started) = started
        && (asked || answered)
    {
        eprintln!(
            "TIMING spell {:.2} asked {asked}",
            started.elapsed().as_secs_f64() * 1e3
        );
    }
    if answered {
        settle(shell);
    }
    if waiting {
        arm_spelling_after(shell, SPELL_POLL);
    }
}

fn cell_js(typing: &Typing, cell: &CellRef) -> CellJs {
    CellJs {
        prayer: typing.editor.borrow().prayer.clone(),
        block_id: cell.row.clone(),
        column: typing.column_key(cell.column),
    }
}

fn range_js(typing: &Typing, r: &CellRange) -> RangeJs {
    RangeJs {
        prayer: typing.editor.borrow().prayer.clone(),
        block_id: r.row.clone(),
        column: typing.column_key(r.column),
        start: r.start,
        end: r.end,
    }
}

fn commit_js(
    typing: &Typing,
    cell: &CellRef,
    runs: Vec<crate::protocol::Run>,
    focused: bool,
    generation: u64,
    (prayer, line_mode): (String, bool),
) -> CommitJs {
    CommitJs {
        prayer,
        line_mode,
        block_id: cell.row.clone(),
        column: typing.column_key(cell.column),
        runs: runs
            .into_iter()
            .map(|r| RunJs {
                t: match r.t {
                    crate::protocol::RunKind::Note => "note".into(),
                    crate::protocol::RunKind::Text => "text".into(),
                },
                v: r.v,
            })
            .collect(),
        focused,
        generation: generation as f64,
    }
}

fn perform<S: Shell>(shell: &Rc<S>, out: Out) {
    let typing = shell.typing();
    let event = match out {
        Out::Commit {
            cell,
            runs,
            focused,
            generation,
            prayer,
            line_mode,
        } => SurfaceEvent::Commit(commit_js(
            typing,
            &cell,
            runs,
            focused,
            generation,
            (prayer, line_mode),
        )),
        Out::Pending {
            cell,
            runs,
            generation,
            prayer,
            line_mode,
        } => SurfaceEvent::Pending(commit_js(
            typing,
            &cell,
            runs,
            true,
            generation,
            (prayer, line_mode),
        )),
        Out::Uncommitted(value) => SurfaceEvent::UncommittedChange(value),
        Out::Split(r) => SurfaceEvent::Split(range_js(typing, &r)),
        Out::Spill(r) => SurfaceEvent::SpillToNext(range_js(typing, &r)),
        Out::MergePrevious(c) => SurfaceEvent::MergePrevious(cell_js(typing, &c)),
        Out::MergeNext(c) => SurfaceEvent::MergeNext(cell_js(typing, &c)),
        Out::ToggleNote(r) => SurfaceEvent::ToggleNote(range_js(typing, &r)),
        Out::Undo => SurfaceEvent::UndoRequest,
        Out::Redo => SurfaceEvent::RedoRequest,
        Out::Focus(cell) => SurfaceEvent::FocusChange(cell.map(|c| cell_js(typing, &c))),
        Out::Selection(selected) => SurfaceEvent::SelectionChange(selected.map(|s| {
            let area = typing.editor.borrow_mut().selection_area();
            SelectionJs {
                block_id: s.range.row.clone(),
                column: typing.column_key(s.range.column),
                start: s.range.start,
                end: s.range.end,
                over_note: s.over_note,
                text: s.text,
                rect: area.map(|(page, a)| shell.area(page, a)),
                room: None,
            }
        })),
        Out::SpeakerClick { row, area } => SurfaceEvent::SpeakerClick(SpeakerJs {
            block_id: row,
            rect: shell.area(0, area),
        }),
        Out::NoteHover(note) => SurfaceEvent::NoteHover(note.map(|n| {
            let rect = shell.note_area(&n).unwrap_or_default();
            NoteJs {
                block_id: n.row.clone(),
                column: typing.column_key(n.column),
                start: n.start,
                end: n.end,
                rect,
                room: None,
            }
        })),
        Out::Copy(text) => {
            drop(set_clipboard_text(text));
            return;
        }
        Out::PasteRequest => {
            let this = shell.clone();
            typing.owner.run(|| {
                spawn(async move {
                    let text = clipboard_text().await;
                    act(&this, |e| e.paste(&text));
                })
            });
            return;
        }
        Out::Grab => {
            typing.sink.focus_in_place();
            return;
        }
        Out::Blur => {
            typing.sink.blur();
            return;
        }
        out @ (Out::Reveal { .. } | Out::RevealCaret | Out::ScrollPage(_) | Out::ScrollEnd(_)) => {
            shell.scroll(out);
            return;
        }
    };
    shell.emit(event);
}

/// One of the surface's own shortcuts, asked for by the app.
fn shortcut<S: Shell>(shell: &Rc<S>, key: &str, shift: bool) {
    act(shell, |e| {
        let mods = Mods {
            platform: e.mac,
            control: !e.mac,
            shift,
            ..Mods::default()
        };
        e.key(key, mods);
    });
}

/// The methods both surfaces' refs have, by name: `flush`, `copy`, ….
pub(crate) enum Command {
    Flush,
    Committed(u64),
    Focus(String, String, i64, i64),
    Blur,
    Copy,
    Cut,
    Paste,
    SelectAll,
    Undo,
    Redo,
    Replace(String),
    Learn(String),
    ToggleNote,
}

pub(crate) fn command<S: Shell>(shell: &Rc<S>, command: Command) {
    let typing = shell.typing();
    match command {
        Command::Flush => act(shell, Editor::flush),
        Command::Committed(generation) => act(shell, |e| e.committed(generation)),
        Command::Focus(row, column, start, end) => {
            act(shell, |e| e.focus_cell(&row, &column, start, end))
        }
        Command::Blur => act(shell, Editor::blur),
        Command::Copy => act(shell, Editor::copy),
        Command::Cut => act(shell, Editor::cut),
        Command::Paste => {
            // Taking the keyboard back.
            typing.sink.focus_in_place();
            act(shell, Editor::focus_gained);
            shortcut(shell, "v", false);
        }
        Command::SelectAll => shortcut(shell, "a", false),
        Command::Undo => shortcut(shell, "z", false),
        Command::Redo => shortcut(shell, "z", true),
        Command::Replace(text) => {
            typing.sink.focus_in_place();
            act(shell, |e| {
                e.focus_gained();
                e.paste(&text);
            });
        }
        Command::Learn(word) => {
            typing.learn(&word);
            act(shell, Editor::forget_spelling);
        }
        Command::ToggleNote => act(shell, Editor::toggle_note),
    }
}

/// A click on the text moves the focus off the input view for a moment, before
/// the press says where it went: only a lasting loss leaves the cell.
fn lose_focus<S: Shell>(shell: &Rc<S>) {
    shell.typing().leaving.set(true);
    let this = shell.clone();
    shell.typing().owner.run(|| {
        set_timeout(Duration::from_millis(16), move || {
            if this.typing().leaving.replace(false) {
                act(&this, Editor::focus_lost);
            }
        })
    });
}

/// The keys a surface answers itself; the rest stays the app's.
fn captured_keys() -> KeyCapture {
    let mut texts: Vec<String> = Vec::new();
    for key in [
        "enter",
        "backspace",
        "delete",
        "left",
        "right",
        "up",
        "down",
        "home",
        "end",
        "tab",
    ] {
        for modifiers in [
            "",
            "shift+",
            "alt+",
            "mod+",
            "ctrl+",
            "alt+shift+",
            "mod+shift+",
            "ctrl+shift+",
            "ctrl+alt+",
        ] {
            texts.push(format!("{modifiers}{key}"));
        }
    }
    for text in [
        "pageup",
        "pagedown",
        "mod+a",
        "mod+c",
        "mod+x",
        "mod+v",
        "mod+z",
        "mod+shift+z",
    ] {
        texts.push(text.to_owned());
    }
    if cfg!(target_os = "macos") {
        for letter in ["a", "e", "b", "f", "p", "n", "h", "d", "k"] {
            texts.push(format!("ctrl+{letter}"));
            texts.push(format!("ctrl+shift+{letter}"));
        }
    } else {
        texts.push("mod+y".to_owned());
    }
    KeyCapture::keys(
        texts
            .iter()
            .filter_map(|t| Keystroke::parse_with(t, cfg!(target_os = "macos")).ok()),
    )
}

/// The focusable 1 pt view under the caret that takes the keyboard and the
/// input method. `at`: the caret on the surface (x, top, height), where the
/// input method opens. `name`: what the screen reader calls the cell.
pub(crate) fn sink<S: Shell>(
    shell: &Rc<S>,
    test_id: &str,
    at: impl Fn() -> (f32, f32, f32) + Clone + 'static,
    name: impl Fn(&Editor, &str, usize) -> String + 'static,
    idle_name: &'static str,
) -> impl IntoElement {
    let (keys, typed, composed, gained, lost, named, value) = (
        shell.clone(),
        shell.clone(),
        shell.clone(),
        shell.clone(),
        shell.clone(),
        shell.clone(),
        shell.clone(),
    );
    let top = at.clone();
    view()
        .element_ref(&shell.typing().sink)
        .focusable(true)
        .absolute()
        .left(move || px(at().0))
        .top(move || {
            let (_, y, height) = top();
            px(y + height)
        })
        .w(px(1.0))
        .h(px(1.0))
        // No `pointer_events(None)`: a view the pointer cannot reach takes no
        // focus.
        .test_id(test_id)
        .capture_keys(captured_keys())
        .on_key_down(move |e: &KeyEvent| {
            let mods = Mods {
                shift: e.modifiers.shift,
                control: e.modifiers.ctrl,
                alt: e.modifiers.alt,
                platform: e.modifiers.cmd,
            };
            keys.typing().inputs(&e.key);
            act(&keys, |ed| ed.key(&e.key, mods));
        })
        .on_text_input(move |text: &str| {
            typed.typing().inputs("text");
            act(&typed, |ed| ed.text_input(text))
        })
        .on_composition_change(move |c: &Composition| {
            act(&composed, |ed| ed.composition(c.composing, &c.text))
        })
        .on_focus(move || {
            gained.typing().leaving.set(false);
            act(&gained, Editor::focus_gained);
        })
        .on_blur(move || lose_focus(&lost))
        .role(AccessibilityRole::Textbox)
        .label(move || {
            named.typing().tick.get();
            let e = named.typing().editor.borrow();
            let cell = e.active.as_ref().map(|a| name(&e, &a.row, a.column));
            cell.unwrap_or_else(|| idle_name.to_owned())
        })
        .accessibility_value(move || {
            value.typing().tick.get();
            let e = value.typing().editor.borrow();
            let text = e.active.as_ref().map(|a| Arc::from(a.buffer.text()));
            Some(AccessibilityValue {
                text,
                ..Default::default()
            })
        })
}
