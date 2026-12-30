//! Typing on the pages: where a pointer lies for the editing model, the caret,
//! and the pages as the model's [`Shell`].

use std::collections::HashSet;
use std::rc::Rc;
use std::time::Duration;

use nsh_core::Color;
use nsh_core::prelude::*;

use prayer_pdf::Shape;

use super::color::screen_color;
use super::inserts::BREAK_REACH;
use super::paint;
use super::state::{self, book};
use super::view::{Pages, PickJs, PrintEvent};
use crate::events::*;
use crate::model::{Area, At, CellRange, Editor, Out};
use crate::typing::{Shell, Typing, act};

const AUTOSCROLL: Duration = Duration::from_millis(16);
/// Dragging this close to the viewport's top or bottom scrolls.
const EDGE: f32 = 24.0;
/// Room kept around a caret brought into view.
const CARET_ROOM: f32 = 24.0;
/// The page's ink where the layout names no colour.
const INK: Color = Color(0x1a1a_1aff);

/// The caret in the scrolled content, px.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Caret {
    pub x: f32,
    pub y: f32,
    pub height: f32,
    /// It shows only without a selection.
    pub shown: bool,
    color: Color,
}

pub(super) fn cell_name(editor: &Editor, _row: &str, column: usize) -> String {
    let name = editor.setup.names.get(column);
    format!("{}, on the page", name.map_or("Text", String::as_str))
}

pub(super) fn caret_view(pages: &Rc<Pages>, caret: Memo<Option<Caret>>) -> impl IntoElement {
    let blink = pages.typing.blink;
    view()
        .absolute()
        .w(px(1.5))
        .pointer_events(PointerEvents::None)
        .left(move || px(caret.get().map_or(-10.0, |c| c.x - 0.5)))
        .top(move || px(caret.get().map_or(0.0, |c| c.y)))
        .h(move || px(caret.get().map_or(0.0, |c| c.height)))
        .bg(move || match caret.get() {
            Some(c) if c.shown && blink.get() => AdaptiveColor::from(c.color),
            _ => AdaptiveColor::TRANSPARENT,
        })
}

impl Pages {
    /// Where the content shows page coordinates of page `index` of the book.
    pub(super) fn on_content(&self, index: usize, x: f32, y: f32) -> (f32, f32) {
        let spreads = self.shown.get();
        let trim = self.book(|b| b.sheet().origin());
        let (left, top) = spreads.position(index);
        (
            left + (trim + x) * spreads.scale,
            top + (trim + y) * spreads.scale,
        )
    }

    /// The pointer for the model: a page of the text and a point on it, pt.
    /// Between and beside the pages the nearest one counts.
    fn at(&self, (x, y): (f32, f32)) -> Option<At> {
        let spreads = self.shown.get();
        let reach = spreads.page_height;
        let away = |index: &usize| {
            let (left, top) = spreads.position(*index);
            let dx = (left - x).max(x - left - spreads.page_width).max(0.0);
            let dy = (top - y).max(y - top - spreads.page_height).max(0.0);
            dx * dx + dy * dy
        };
        let index = spreads
            .visible(y - reach, y + reach)
            .min_by(|a, b| away(a).total_cmp(&away(b)))?;
        let (left, top) = spreads.position(index);
        let (trim, front) = self.book(|b| (b.sheet().origin(), b.front()));
        Some(At {
            page: index.checked_sub(front)?,
            x: (x - left) / spreads.scale - trim,
            y: (y - top) / spreads.scale - trim,
        })
    }

    /// The Block's lines at a point of the content, and the pick they make;
    /// `origin` is the content's place on the window.
    fn pick(&self, (x, y): (f32, f32), origin: (f32, f32)) -> Option<PickJs> {
        let spreads = self.shown.get();
        if let Some(side) = self.side_at((x, y)) {
            return Some(PickJs {
                cover: Some(side.to_owned()),
                x: origin.0 + x,
                y: origin.1 + y,
                ..PickJs::default()
            });
        }
        let (index, on_x, on_y) = spreads.page_at(x, y)?;
        let mut editor = self.typing.editor.borrow_mut();
        let book = book(&mut editor);
        let trim = book.sheet().origin();
        let (px_x, px_y) = (on_x / spreads.scale - trim, on_y / spreads.scale - trim);
        let reach = BREAK_REACH / spreads.scale;
        let insert = book.inserts(index).into_iter().find(|b| {
            let r = b.rect;
            let below = if b.shape == Shape::Break { reach } else { 0.0 };
            px_x >= r.x && px_x <= r.x + r.width && px_y >= r.y && px_y <= r.y + r.height + below
        });
        if let Some(insert) = insert {
            return Some(PickJs {
                insert: Some(insert.id),
                x: origin.0 + x,
                y: origin.1 + y,
                ..PickJs::default()
            });
        }
        // A cover on the first and last page: those pages are its sides.
        if let Some(front) = book.cover_side(index) {
            return Some(PickJs {
                cover: Some(if front { "front" } else { "back" }.to_owned()),
                x: origin.0 + x,
                y: origin.1 + y,
                ..PickJs::default()
            });
        }
        let hit = state::hit(book, index, px_x, px_y)?;
        let mut pick = PickJs {
            block_id: hit.row.clone(),
            column: hit.column as u32,
            x: origin.0 + x,
            y: origin.1 + y,
            ..PickJs::default()
        };
        if self.state.borrow().speaks(&hit.row, hit.column) {
            // The label stands before the text: its pieces are no part of it.
            let (left, top) = spreads.position(index);
            let label = book.page(index).into_iter().find_map(|item| {
                let prayer_pdf::Item::Cell(cell) = item else {
                    return None;
                };
                let found = cell.pieces.iter().find(|p| {
                    let (x, base) = (cell.x + p.x, cell.y + p.baseline);
                    p.end == 0
                        && px_x >= x - 2.0
                        && px_x <= x + p.width + 2.0
                        && px_y >= base - p.size
                        && px_y <= base + 0.3 * p.size
                })?;
                Some((
                    cell.x + found.x,
                    cell.y + found.baseline - found.size,
                    found.size * 1.3,
                ))
            });
            if let Some((label_x, label_y, high)) = label {
                pick.speaker = true;
                pick.x = origin.0 + left + (trim + label_x) * spreads.scale;
                pick.y = origin.1 + top + (trim + label_y) * spreads.scale;
                pick.height = high * spreads.scale;
            }
        }
        Some(pick)
    }

    /// The side of the cover sheet at a point of the content.
    fn side_at(&self, (x, y): (f32, f32)) -> Option<&'static str> {
        let at = self.shown.get().sheet?;
        let (on_x, _) = at.point(x, y)?;
        let (frame, spine) = self.book(|b| b.cover_frame())?;
        let trim = on_x / at.scale - frame.origin();
        // A spine narrower than the pointer's aim still takes it.
        let slack = |width: f32| (4.0 / at.scale - width).max(0.0) / 2.0;
        let sides = paint::sides(frame.width, spine);
        let [_, middle, _] = sides;
        std::iter::once(middle)
            .chain(sides)
            .find(|(_, from, width)| {
                trim >= from - slack(*width) && trim <= from + width + slack(*width)
            })
            .map(|(name, _, _)| name)
    }

    /// Whether the pick is on text the model types into (not the title or an
    /// insert).
    fn typable(&self, pick: &PickJs) -> bool {
        !pick.speaker
            && pick.insert.is_none()
            && self
                .typing
                .editor
                .borrow()
                .rows
                .contains_key(&pick.block_id)
    }

    pub(super) fn press(
        self: &Rc<Self>,
        at: (f32, f32),
        origin: (f32, f32),
        clicks: u32,
        shift: bool,
    ) {
        let (scroll, side) = (self.scroll.get_untracked(), self.side.get_untracked());
        self.origin.set((origin.0 + side, origin.1 + scroll));
        self.typing.leaving.set(false);
        let pick = self.pick(at, origin);
        match pick.as_ref().filter(|p| self.typable(p)).zip(self.at(at)) {
            Some((pick, pointer)) => {
                let (row, column) = (pick.block_id.clone(), pick.column as usize);
                act(self, |e| {
                    e.press_in(&row, column, pointer, clicks, shift);
                });
            }
            None => {
                self.keys.focus_in_place();
                act(self, Editor::blur);
            }
        }
        self.cx.emit(PrintEvent::Pick(pick));
    }

    pub(super) fn drag(self: &Rc<Self>, page: (f32, f32)) {
        if !self.typing.editor.borrow().dragging() {
            return;
        }
        let (ox, oy) = self.origin.get();
        // In the viewport.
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
                    let spreads = this.shown.get();
                    this.scroll_to(&spreads, this.scroll.get_untracked() + speed);
                    this.drag_to(x, y);
                })
            });
            *self.autoscroll.borrow_mut() = Some(timer);
        }
        self.drag_to(x, y);
    }

    /// Drags to a point of the viewport.
    fn drag_to(self: &Rc<Self>, x: f32, y: f32) {
        let at = (
            x + self.side.get_untracked(),
            y + self.scroll.get_untracked(),
        );
        if let Some(pointer) = self.at(at) {
            act(self, |e| e.drag_at(pointer));
        }
    }

    fn stop_autoscroll(&self) {
        if let Some(timer) = self.autoscroll.borrow_mut().take() {
            timer.cancel();
        }
    }

    pub(super) fn release(self: &Rc<Self>) {
        self.stop_autoscroll();
        act(self, Editor::release);
    }

    pub(super) fn hover(self: &Rc<Self>, at: (f32, f32)) {
        let pick = self.pick(at, (0.0, 0.0));
        let insert = pick.as_ref().and_then(|p| p.insert.clone());
        if insert != self.over_insert.get_untracked() {
            self.over_insert.set(insert.clone());
        }
        let side = pick.as_ref().and_then(|p| p.cover.clone());
        if side != self.over_side.get_untracked() {
            self.over_side.set(side.clone());
        }
        let label = insert.is_some() || side.is_some() || pick.as_ref().is_some_and(|p| p.speaker);
        if label != self.on_label.get_untracked() {
            self.on_label.set(label);
        }
        let text = pick.filter(|p| self.typable(p));
        if text.is_some() != self.on_text.get_untracked() {
            self.on_text.set(text.is_some());
        }
        if self.typing.editor.borrow().dragging() {
            return;
        }
        let over = text.zip(self.at(at));
        act(self, |e| {
            e.hover_in(
                over.as_ref()
                    .map(|(p, at)| (p.block_id.as_str(), p.column as usize, *at)),
            );
        });
    }

    pub(super) fn leave(self: &Rc<Self>) {
        self.over_insert.set(None);
        self.over_side.set(None);
        act(self, Editor::leave_hover);
    }

    pub(super) fn context(self: &Rc<Self>, at: (f32, f32), window: (f32, f32)) {
        let origin = (window.0 - at.0, window.1 - at.1);
        let Some(mut pick) = self.pick(at, origin) else {
            return;
        };
        // Inserts and the cover have no menu.
        if pick.insert.is_some() || pick.cover.is_some() {
            return;
        }
        (pick.x, pick.y) = window;
        self.typing.leaving.set(false);
        if self.typable(&pick)
            && let Some(pointer) = self.at(at)
        {
            let (row, column) = (pick.block_id.clone(), pick.column as usize);
            pick.in_text = true;
            if let Some(pointed) = act(self, |e| e.context_in(&row, column, pointer)) {
                pick.text_start = Some(pointed.start);
                pick.text_end = Some(pointed.end);
                pick.misspelled = pointed.word;
            }
            if let Some(word) = &pick.misspelled {
                pick.suggestions = self.typing.guesses(column, word);
            }
        }
        self.cx.emit(PrintEvent::ContextMenu(pick));
    }

    /// The last Block that starts above a point of the surface, on that page
    /// or an earlier one: where a picture dropped there goes.
    pub(super) fn block_before(&self, x: f32, y: f32) -> Option<String> {
        let at = (
            x + self.side.get_untracked(),
            y + self.scroll.get_untracked(),
        );
        let pointer = self.at(at)?;
        let mut editor = self.typing.editor.borrow_mut();
        let rows: HashSet<String> = editor.order().iter().cloned().collect();
        let book = book(&mut editor);
        let front = book.front();
        (front..=pointer.page + front).rev().find_map(|index| {
            let above = if index == pointer.page + front {
                pointer.y
            } else {
                f32::MAX
            };
            book.fragments(index)
                .into_iter()
                .filter(|f| f.start == 0 && f.rect.y <= above && rows.contains(&f.row))
                .max_by(|a, b| a.rect.y.total_cmp(&b.rect.y))
                .map(|f| f.row)
        })
    }

    /// The caret for this layout; none without a focused cell.
    pub(super) fn caret(&self, spreads: &super::geometry::Spreads) -> Option<Caret> {
        self.typing.tick.get();
        self.tick.get();
        if spreads.scale <= 0.0 {
            return None;
        }
        let (page, area, shown, color, front) = {
            let mut editor = self.typing.editor.borrow_mut();
            if !editor.focused {
                return None;
            }
            let shown = editor.active.as_ref()?.selection().is_empty();
            let (row, column) = editor.active.as_ref().map(|a| (a.row.clone(), a.column))?;
            let (page, area) = editor.caret_on_page()?;
            let book = book(&mut editor);
            let input = book.input();
            let key = crate::paper::print_row(input, &row)
                .and_then(|r| r.row.cells.get(column)?.as_ref())
                .map_or("base", |c| c.look.run.color.as_str());
            let color = input.colors.get(key).map_or(INK, screen_color);
            (page, area, shown, color, book.front())
        };
        let (x, y) = self.on_content(page + front, area.x, area.y);
        Some(Caret {
            x,
            y,
            height: area.height * spreads.scale,
            shown,
            color,
        })
    }

    /// Scrolls, if need be, so that the caret shows.
    pub(super) fn show_caret(&self) {
        let caret = self.typing.editor.borrow_mut().caret_on_page();
        let Some((page, area)) = caret else {
            return;
        };
        let width = self.viewport.get_untracked().0;
        // A change may have added a page since the last frame.
        let spreads = self.spreads(width);
        self.shown.set(spreads);
        let index = page + self.book(|b| b.front());
        let (_, top) = self.on_content(index, area.x, area.y);
        let bottom = top + area.height * spreads.scale;
        let (at, height) = (self.scroll.get_untracked(), self.viewport.get_untracked().1);
        if top < at {
            self.scroll_to(&spreads, top - CARET_ROOM);
        } else if bottom > at + height {
            self.scroll_to(&spreads, bottom + CARET_ROOM - height);
        }
    }
}

impl Pages {
    /// The space between a Prayer title on the pages and a box below it (the
    /// nearest one, in surface pixels); none without a title above.
    fn below_title(&self, of: &RectJs) -> Option<f32> {
        let spreads = self.shown.get();
        let front = self.book(|b| b.front());
        let at = self.scroll.get_untracked();
        let height = self.viewport.get_untracked().1;
        let mut least: Option<f32> = None;
        for index in spreads.visible(at, at + height) {
            let Some(page) = index.checked_sub(front) else {
                continue;
            };
            let fragments = self.book(|b| b.fragments(index));
            for f in fragments.into_iter().filter(|f| f.row == "@title") {
                let title = self.area(page, f.rect);
                let space = of.y - (title.y + title.height);
                if space > -1.0 && least.is_none_or(|l| space < l) {
                    least = Some(space);
                }
            }
        }
        least
    }
}

impl Shell for Pages {
    fn typing(&self) -> &Typing {
        &self.typing
    }

    /// The pages are drawn anew with every change of the model (their key holds
    /// its count); the app hears of a new page count.
    fn dirty(&self, rows: HashSet<String>) {
        if !rows.is_empty() && self.counted.get() != 0 {
            let pages = self.book(|b| b.page_count()) as u32;
            if pages != self.counted.get() {
                self.laid_out(None);
            }
        }
    }

    /// Page coordinates of a page of the text to the surface's.
    fn area(&self, page: usize, area: Area) -> RectJs {
        let front = self.book(|b| b.front());
        let (x, y) = self.on_content(page + front, area.x, area.y);
        let scale = self.shown.get().scale;
        RectJs {
            x: x - self.side.get_untracked(),
            y: y - self.scroll.get_untracked(),
            width: area.width * scale,
            height: area.height * scale,
        }
    }

    fn note_area(&self, note: &CellRange) -> Option<RectJs> {
        let spreads = self.shown.get();
        let front = self.book(|b| b.front());
        let at = self.scroll.get_untracked();
        let height = self.viewport.get_untracked().1;
        // On the first page in view that shows the note.
        spreads.visible(at, at + height).find_map(|index| {
            let page = index.checked_sub(front)?;
            let area = {
                let mut editor = self.typing.editor.borrow_mut();
                let (start, end) = editor.laid_out16(&note.row, note.column, note.start, note.end);
                editor
                    .areas(page, &note.row, note.column, start, end)
                    .first()
                    .copied()?
            };
            Some(self.area(page, area))
        })
    }

    fn scroll(&self, out: Out) {
        let spreads = self.shown.get();
        let height = self.viewport.get_untracked().1;
        match out {
            Out::RevealCaret => {
                self.caret_asked.set(true);
                self.show_caret()
            }
            Out::ScrollPage(part) => {
                self.scroll_to(&spreads, self.scroll.get_untracked() + part * height)
            }
            Out::ScrollEnd(end) => self.scroll_to(&spreads, if end { spreads.height } else { 0.0 }),
            _ => {}
        }
    }

    fn emit(&self, event: SurfaceEvent) {
        let event = match event {
            SurfaceEvent::Commit(e) => PrintEvent::Commit(e),
            SurfaceEvent::Pending(e) => PrintEvent::Pending(e),
            SurfaceEvent::UncommittedChange(e) => PrintEvent::UncommittedChange(e),
            SurfaceEvent::Split(e) => PrintEvent::Split(e),
            SurfaceEvent::SpillToNext(e) => PrintEvent::SpillToNext(e),
            SurfaceEvent::MergePrevious(e) => PrintEvent::MergePrevious(e),
            SurfaceEvent::MergeNext(e) => PrintEvent::MergeNext(e),
            SurfaceEvent::ToggleNote(e) => PrintEvent::ToggleNote(e),
            SurfaceEvent::UndoRequest => PrintEvent::UndoRequest,
            SurfaceEvent::RedoRequest => PrintEvent::RedoRequest,
            SurfaceEvent::SelectionChange(e) => PrintEvent::SelectionChange(e.map(|mut s| {
                s.room = s.rect.as_ref().and_then(|rect| self.below_title(rect));
                s
            })),
            SurfaceEvent::FocusChange(e) => PrintEvent::FocusChange(e),
            SurfaceEvent::NoteHover(e) => PrintEvent::NoteHover(e.map(|mut n| {
                n.room = self.below_title(&n.rect);
                n
            })),
            // The pages have no rows with bars or chips of their own.
            _ => return,
        };
        self.cx.emit(event);
    }
}
