//! The cover: front, back and spine, placed as `coverDefs` (Core's
//! `printCover.ts`) sets them for the Typst print. It is the book's first and
//! last page, or a sheet of its own (back · spine · front).
//!
//! A side's points are pt from the top left corner of its trim.

use std::sync::Arc;

use prayer_typeset::{Align, FontStore, LineBox, Look, Rect};
use serde::Deserialize;

use crate::block::Block;
use crate::book::{Item, MM, Picture, Sheet};

/// Between title and image, and between back text and image.
const GUTTER: f32 = 8.0 * MM;
/// The narrowest spine that takes a title.
const SPINE_TEXT_MIN: f32 = 5.0 * MM;
/// The spine title's share of the spine's width, at most.
const SPINE_TEXT_SHARE: f32 = 0.55;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoverMode {
    #[default]
    Separate,
    Pages,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TitlePosition {
    #[default]
    Top,
    Center,
    Bottom,
}

/// Core's `PrintCoverInput`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Cover {
    pub mode: CoverMode,
    /// `Pages`: the inside covers stay empty.
    pub inside_blank: bool,
    pub margin: f32,
    /// Palette key; none: paper.
    pub background: Option<String>,
    pub title: CoverText,
    pub subtitle: Option<CoverText>,
    pub subtitle_gap: f32,
    pub title_position: TitlePosition,
    pub front_image: Option<CoverPicture>,
    pub back_text: Option<CoverText>,
    pub back_image: Option<CoverPicture>,
    pub spine: Spine,
    pub crop_marks: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct CoverText {
    pub text: String,
    pub look: Look,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct CoverPicture {
    /// `data:<mime>;base64,…`
    pub data: String,
    /// Height by width.
    pub ratio: f32,
    /// Of the room inside the margin.
    pub share: f32,
    /// Fills the side and its bleed instead.
    pub bleed: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Spine {
    /// Set when the width is fixed.
    pub width: Option<f32>,
    /// Thickness of one leaf (two pages).
    pub per_leaf: f32,
    pub title: Option<CoverText>,
    /// The title reads from the top down.
    pub down: bool,
}

impl Spine {
    /// For a book of `pages` pages, in steps of 0.1 mm.
    pub fn width_for(&self, pages: usize) -> f32 {
        let width = self
            .width
            .unwrap_or(pages.div_ceil(2) as f32 * self.per_leaf);
        (width / MM * 10.0).round() / 10.0 * MM
    }

    /// The spine takes its title at this width.
    pub fn fits(width: f32) -> bool {
        width >= SPINE_TEXT_MIN - 0.01
    }
}

/// One side: the trim and how far the bleed reaches around it.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Side {
    pub width: f32,
    pub height: f32,
    /// Above and below.
    pub bleed: f32,
    pub left: f32,
    pub right: f32,
}

impl Side {
    /// The whole side with its bleed.
    pub fn area(&self) -> Rect {
        rect(
            -self.left,
            -self.bleed,
            self.width + self.left + self.right,
            self.height + 2.0 * self.bleed,
        )
    }
}

fn rect(x: f32, y: f32, width: f32, height: f32) -> Rect {
    Rect {
        x,
        y,
        width,
        height,
    }
}

fn text_block(fonts: &Arc<FontStore>, text: &CoverText, width: f32) -> Block {
    let lines = [(text.text.as_str(), text.look.align)];
    Block::new(fonts, &text.look, width, &lines)
}

/// An image as wide as its share of `room`, never higher, in the middle of it.
fn framed(image: &CoverPicture, picture: Picture, room: Rect, out: &mut Vec<Item>) {
    let ratio = image.ratio.max(f32::EPSILON);
    let mut width = room.width * image.share;
    width = width.min(room.height.max(0.0) / ratio);
    if width <= 0.0 {
        return;
    }
    let height = width * ratio;
    let at = rect(
        room.x + (room.width - width) / 2.0,
        room.y + (room.height - height) / 2.0,
        width,
        height,
    );
    out.push(Item::Image {
        picture,
        rect: at,
        clip: None,
    });
}

pub(crate) fn front(fonts: &Arc<FontStore>, cover: &Cover, side: Side, out: &mut Vec<Item>) {
    if let Some(image) = cover.front_image.as_ref().filter(|i| i.bleed) {
        // Fills the area; what stands over is cut off.
        let area = side.area();
        let ratio = image.ratio.max(f32::EPSILON);
        let width = area.width.max(area.height / ratio);
        let height = width * ratio;
        let at = rect(
            area.x + (area.width - width) / 2.0,
            area.y + (area.height - height) / 2.0,
            width,
            height,
        );
        out.push(Item::Image {
            picture: Picture::Front,
            rect: at,
            clip: Some(area),
        });
    }
    let (left, top, width) = (cover.margin, cover.margin, side.width - 2.0 * cover.margin);
    let bottom = side.height - cover.margin;
    let mut title = text_block(fonts, &cover.title, width);
    let mut subtitle = cover.subtitle.as_ref().map(|s| text_block(fonts, s, width));
    let under = subtitle
        .as_ref()
        .map_or(0.0, |s| cover.subtitle_gap + s.height);
    let tall = title.height + under;
    let image = cover.front_image.as_ref().filter(|i| !i.bleed);
    // Where the title begins and what is left for a framed image.
    let (at, room) = match cover.title_position {
        TitlePosition::Top => (top, (top + tall + GUTTER, bottom - top - tall - GUTTER)),
        TitlePosition::Bottom => (bottom - tall, (top, bottom - top - tall - GUTTER)),
        TitlePosition::Center if image.is_some() => {
            let row = (bottom - top - tall - 2.0 * GUTTER) / 2.0;
            (top + row + GUTTER, (top, row))
        }
        TitlePosition::Center => (top + (bottom - top - tall) / 2.0, (top, 0.0)),
    };
    title.place(left, at, out);
    if let Some(subtitle) = &mut subtitle {
        subtitle.place(left, at + title.height + cover.subtitle_gap, out);
    }
    if let Some(image) = image {
        framed(
            image,
            Picture::Front,
            rect(left, room.0, width, room.1),
            out,
        );
    }
}

pub(crate) fn back(fonts: &Arc<FontStore>, cover: &Cover, side: Side, out: &mut Vec<Item>) {
    let (left, width) = (cover.margin, side.width - 2.0 * cover.margin);
    // Where the next paragraph starts, and where the text ends.
    let (mut y, mut end) = (cover.margin, cover.margin);
    if let Some(text) = &cover.back_text {
        // The first baseline below a paragraph's top.
        let edge = match text.look.line_box {
            LineBox::Edge { top } => top * text.look.size,
            LineBox::Centered => text.look.pitch,
        };
        // Each line is a paragraph of its own; an empty one keeps its line.
        for line in text.text.split('\n') {
            let line = line.trim_end_matches('\r');
            let mut height = edge;
            if !line.is_empty() {
                let lines = [(line, text.look.align)];
                let mut block = Block::new(fonts, &text.look, width, &lines);
                block.place(left, y, out);
                height = block.height;
            }
            end = y + height;
            y = end + text.look.pitch - edge;
        }
    }
    if let Some(image) = &cover.back_image {
        let room = side.height - cover.margin - end - GUTTER;
        framed(
            image,
            Picture::Back,
            rect(left, end + GUTTER, width, room),
            out,
        );
    }
}

fn spine(fonts: &Arc<FontStore>, cover: &Cover, side: Side, out: &mut Vec<Item>) {
    let Some(title) = cover
        .spine
        .title
        .as_ref()
        .filter(|_| Spine::fits(side.width))
    else {
        return;
    };
    let mut look: Look = title.look.clone();
    let size = look.size.min(side.width * SPINE_TEXT_SHARE);
    look.pitch *= size / look.size.max(f32::EPSILON);
    look.size = size;
    let length = side.height - 2.0 * cover.margin;
    let lines = [(title.text.as_str(), Align::Center)];
    let mut block = Block::new(fonts, &look, length, &lines);
    // Placed around the point it turns about.
    let mut cells = Vec::new();
    block.place(-length / 2.0, -block.height / 2.0, &mut cells);
    out.push(Item::Turned {
        x: side.width / 2.0,
        y: side.height / 2.0,
        down: cover.spine.down,
        cells: cells
            .into_iter()
            .filter_map(|item| match item {
                Item::Cell(cell) => Some(cell),
                _ => None,
            })
            .collect(),
    });
}

/// The cover as a sheet of its own.
#[derive(Debug, Clone)]
pub struct CoverSheet {
    /// Back, spine and front together.
    pub sheet: Sheet,
    pub spine: f32,
    pub items: Vec<Item>,
}

impl CoverSheet {
    /// The sheet and the spine's width, for a book of `pages` pages.
    pub(crate) fn frame(cover: &Cover, page: (f32, f32), bleed: f32, pages: usize) -> (Sheet, f32) {
        let (width, height) = page;
        let spine = cover.spine.width_for(pages);
        let sheet = Sheet {
            width: 2.0 * width + spine,
            height,
            bleed,
            marks: cover.crop_marks,
            folds: [Some(width), (spine > 0.0).then_some(width + spine)],
        };
        (sheet, spine)
    }

    pub(crate) fn new(
        fonts: &Arc<FontStore>,
        cover: &Cover,
        page: (f32, f32),
        bleed: f32,
        pages: usize,
    ) -> Self {
        let (width, height) = page;
        let (sheet, spine_width) = Self::frame(cover, page, bleed, pages);
        let mut items = Vec::new();
        if let Some(color) = &cover.background {
            items.push(Item::Fill {
                rect: rect(
                    -bleed,
                    -bleed,
                    sheet.width + 2.0 * bleed,
                    height + 2.0 * bleed,
                ),
                color: color.clone(),
            });
        }
        let side = |width, left, right| Side {
            width,
            height,
            bleed,
            left,
            right,
        };
        let mut place = |from: f32, part: Vec<Item>| {
            items.extend(part.into_iter().map(|item| item.shifted(from)));
        };
        let mut part = Vec::new();
        back(fonts, cover, side(width, bleed, 0.0), &mut part);
        place(0.0, std::mem::take(&mut part));
        spine(fonts, cover, side(spine_width, 0.0, 0.0), &mut part);
        place(width, std::mem::take(&mut part));
        front(fonts, cover, side(width, 0.0, bleed), &mut part);
        place(width + spine_width, part);
        Self {
            sheet,
            spine: spine_width,
            items,
        }
    }
}
