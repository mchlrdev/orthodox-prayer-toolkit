//! The inserts on the pages: a frame with its name over an image or a page of
//! its own, a dashed line where a page break is. Hovered and picked ones show
//! it, a break always.

use nsh_core::prelude::*;
use nsh_core::{Color, LineHeight};
use prayer_pdf::Shape;

use super::state::{State, book};
use crate::model::Editor;

/// The app's accent on white paper.
pub(super) const ACCENT: u32 = 0x8b29_42ff;
/// A break's line lies this far below the last line's end, px, as today; its
/// frame hangs from the line.
pub(super) const BREAK_DROP: f32 = 6.0;
const BREAK_HEIGHT: f32 = 12.0;
/// The press area of a break, px below the end of the page's text.
pub(super) const BREAK_REACH: f32 = BREAK_DROP + BREAK_HEIGHT;

/// An insert on a page, px from the sheet's corner.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Shown {
    pub id: String,
    pub shape: Shape,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    pub label: String,
    pub picked: bool,
    pub hovered: bool,
}

/// The inserts of page `index`, as they show at `scale`.
pub(super) fn shown(
    state: &State,
    editor: &mut Editor,
    index: usize,
    scale: f32,
    picked: Option<&str>,
    hovered: Option<&str>,
) -> Vec<Shown> {
    let book = book(editor);
    let origin = book.sheet().origin();
    book.inserts(index)
        .into_iter()
        .map(|b| {
            let (drop, below) = if b.shape == Shape::Break {
                (BREAK_DROP, BREAK_HEIGHT)
            } else {
                (0.0, 0.0)
            };
            Shown {
                picked: picked == Some(b.id.as_str()),
                hovered: hovered == Some(b.id.as_str()),
                label: state.label(&b.id),
                shape: b.shape,
                x: (origin + b.rect.x) * scale,
                y: (origin + b.rect.y) * scale + drop,
                width: b.rect.width * scale,
                height: b.rect.height * scale + below,
                id: b.id,
            }
        })
        .collect()
}

fn alpha(part: u32) -> Color {
    Color((ACCENT & 0xffff_ff00) | part)
}

/// Room in the margin for a break's name, px: it is as wide as its words.
const BREAK_LABEL_ROOM: f32 = 240.0;

fn label(shown: ReadSignal<Shown>) -> impl IntoElement {
    let is_break = shown.get_untracked().shape == Shape::Break;
    let seen = move || {
        let s = shown.get();
        is_break || s.picked || s.hovered
    };
    let name = text(move || shown.get().label)
        .text_size(px(if is_break { 10.0 } else { 11.0 }))
        .line_height(LineHeight::Points(Points(16.0)))
        .text_color(Color(0xffff_ffff))
        .truncate();
    let tag = view()
        .px(px(if is_break { 4.0 } else { 6.0 }))
        .rounded(px(4.0))
        .bg(Color(ACCENT))
        .opacity(move || if seen() { 1.0_f32 } else { 0.0 })
        .child(name);
    let place = view()
        .absolute()
        .flex_row()
        .pointer_events(PointerEvents::None);
    if is_break {
        // Left of the line, in the margin, centred on it.
        place
            .top(px(-9.0))
            .left(px(-BREAK_LABEL_ROOM - 4.0))
            .w(px(BREAK_LABEL_ROOM))
            .justify_end()
            .child(tag)
    } else {
        place.top(px(2.0)).left(px(2.0)).right(px(2.0)).child(tag)
    }
}

pub(super) fn node(shown: ReadSignal<Shown>) -> impl IntoElement {
    let is_break = shown.get_untracked().shape == Shape::Break;
    let frame = view()
        .absolute()
        .left(move || px(shown.get().x))
        .top(move || px(shown.get().y))
        .w(move || px(shown.get().width))
        .h(move || px(shown.get().height))
        .pointer_events(PointerEvents::None)
        .accessible(true)
        .role(AccessibilityRole::Button)
        .label(move || shown.get().label)
        .test_id(&format!("insert:{}", shown.get_untracked().id));
    let outline = view()
        .absolute()
        .inset_0()
        .border(move || px(if shown.get().picked { 2.0 } else { 1.0 }))
        .border_color(move || {
            let s = shown.get();
            AdaptiveColor::from(match (s.picked, s.hovered && !is_break) {
                (true, _) => Color(ACCENT),
                (false, true) => alpha(0x8c),
                _ => Color(0),
            })
        });
    frame.child(outline).child(label(shown))
}
