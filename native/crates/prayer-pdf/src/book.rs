//! The book of one Prayer: title page, contents, the rows on their pages, blank
//! pages up to a multiple, and around them running head and page numbers. This
//! module says what stands where, page by page; the PDF writer and the screen
//! both draw that. The places match the Typst print (`printBook.ts`).
//!
//! Points are pt from the top left corner of the trimmed page.

use std::collections::HashSet;
use std::sync::Arc;

use prayer_typeset::{
    Align, CellView, Column, Document, DocumentInput, FontStore, Fragment, INPUT_VERSION,
    MAX_PAGES, PageSpec, Rect,
};

use crate::block::{Block, Contents};
use crate::cover::{self, Cover, CoverMode, CoverSheet, Side};
use crate::fit::Sizes;
use crate::input::{Folio, PrintInput};

pub(crate) const MM: f32 = 72.0 / 25.4;
/// Where Typst puts head and folio: this share of the margin from the text.
const HEAD_ASCENT: f32 = 0.3;
const FOLIO_DESCENT: f32 = 0.3;

/// Crop mark geometry in mm (Core's `CROP_MARK`): from the trim, length, edge.
const MARK_OFFSET: f32 = 3.0;
const MARK_LENGTH: f32 = 5.0;
const MARK_EDGE: f32 = 2.0;

/// Less room than this for a column or the text's height sets no book.
const LEAST_COLUMN: f32 = 12.0 * MM;
const LEAST_HEIGHT: f32 = 20.0 * MM;

#[derive(Debug)]
pub enum Error {
    Input(String),
    /// The page's size and margins leave no usable text area.
    NoRoom,
    /// The book would pass [`MAX_PAGES`].
    TooLong,
    Write(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Input(why) => write!(f, "print input: {why}"),
            Self::NoRoom => write!(f, "the page size and margins leave no room for the text"),
            Self::TooLong => write!(f, "the book would be longer than {MAX_PAGES} pages"),
            Self::Write(why) => write!(f, "writing the PDF: {why}"),
        }
    }
}

impl std::error::Error for Error {}

/// The size of every sheet of a book.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Sheet {
    /// Trimmed, pt.
    pub width: f32,
    pub height: f32,
    pub bleed: f32,
    pub marks: bool,
    /// Where a cover sheet folds, from the trim's left.
    pub folds: [Option<f32>; 2],
}

impl Sheet {
    /// Room for crop marks beyond the bleed.
    fn slug(&self) -> f32 {
        if self.marks {
            (MARK_OFFSET * MM - self.bleed).max(0.0) + (MARK_LENGTH + MARK_EDGE) * MM
        } else {
            0.0
        }
    }

    /// From the sheet's corner to the trimmed page's.
    pub fn origin(&self) -> f32 {
        self.bleed + self.slug()
    }

    /// Crop marks at the four corners of the trim and at the folds, as lines
    /// `[x1, y1, x2, y2]`.
    pub fn mark_lines(&self) -> Vec<[f32; 4]> {
        if !self.marks {
            return Vec::new();
        }
        let from = (MARK_OFFSET * MM).max(self.bleed);
        let to = from + MARK_LENGTH * MM;
        let mut out = Vec::with_capacity(12);
        for (x, side) in [(0.0, -1.0), (self.width, 1.0)] {
            for (y, down) in [(0.0, -1.0), (self.height, 1.0)] {
                out.push([x + side * from, y, x + side * to, y]);
                out.push([x, y + down * from, x, y + down * to]);
            }
        }
        for x in self.folds.into_iter().flatten() {
            out.push([x, -from, x, -to]);
            out.push([x, self.height + from, x, self.height + to]);
        }
        out
    }
}

/// Something to draw on a page.
#[derive(Debug, Clone)]
pub enum Item {
    /// Words and glyphs of a cell, its origin at `view.x`, `view.y`.
    Cell(CellView),
    Image {
        picture: Picture,
        rect: Rect,
        /// Cut to this.
        clip: Option<Rect>,
    },
    /// Leads to `to` (from its trim's corner) on page `page`; drawn by nobody.
    Link {
        rect: Rect,
        page: usize,
        to: (f32, f32),
    },
    /// A background, in a palette colour.
    Fill { rect: Rect, color: String },
    /// Text turned a quarter about `x`, `y`; its cells are placed around it.
    Turned {
        x: f32,
        y: f32,
        /// Reads from the top down.
        down: bool,
        cells: Vec<CellView>,
    },
}

/// Which image of the input.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Picture {
    /// The row at this index.
    Row(usize),
    Front,
    Back,
}

impl Item {
    /// Moved to the right.
    pub(crate) fn shifted(mut self, by: f32) -> Self {
        match &mut self {
            Self::Cell(cell) => cell.x += by,
            Self::Image { rect, clip, .. } => {
                rect.x += by;
                if let Some(clip) = clip {
                    clip.x += by;
                }
            }
            Self::Fill { rect, .. } | Self::Link { rect, .. } => rect.x += by,
            Self::Turned { x, .. } => *x += by,
        }
        self
    }
}

/// A bookmark: level, text, page (from 0) and the row's top on it.
#[derive(Debug, Clone)]
pub struct Heading {
    pub level: u8,
    pub text: String,
    pub page: usize,
    pub y: f32,
}

/// A book laid out. [`Book::set`] takes a new input and keeps what did not
/// change; a page is placed when asked for.
#[derive(Clone)]
pub struct Book {
    fonts: Arc<FontStore>,
    input: PrintInput,
    /// The body's pages; `spec.first` counts the front pages.
    body: Document,
    spec: PageSpec,
    title: Option<Block>,
    /// The running head of a right and of a left page.
    heads: Option<[Block; 2]>,
    /// The contents pages; none without them.
    contents: Contents,
    /// The input could not be set: one empty page stands for the book.
    unset: bool,
    /// Front cover, title and contents pages, then the body's, blank ones and
    /// the back cover.
    before: usize,
    body_pages: usize,
    total: usize,
    sizes: Sizes,
    unread: Vec<(String, String)>,
}

/// The cover that is pages of the book.
fn bound(input: &PrintInput) -> Option<&Cover> {
    input.cover.as_ref().filter(|c| c.mode == CoverMode::Pages)
}

/// Pages a bound cover takes at one end: the side and its inside.
fn cover_pages(input: &PrintInput) -> usize {
    bound(input).map_or(0, |c| 1 + usize::from(c.inside_blank))
}

/// Room for a few letters a line and a few lines a page, in every column.
fn has_room(spec: &PageSpec, columns: &[Column]) -> bool {
    // Half a point for rounding.
    let least = |room: f32, least: f32| room + 0.5 >= least;
    least(
        spec.width - spec.margin_inside - spec.margin_outside,
        LEAST_COLUMN,
    ) && least(
        spec.height - spec.margin_top - spec.margin_bottom,
        LEAST_HEIGHT,
    ) && columns.iter().all(|c| least(c.width, LEAST_COLUMN))
}

/// The pages of the whole book: `pages` up to the back cover, which ends it.
fn padded(pages: usize, input: &PrintInput) -> usize {
    let pages = pages + cover_pages(input);
    // A booklet's sheets are folded: four pages each.
    let to = match input.settings.pad_to.parse::<usize>() {
        Ok(n) if n > 0 => n,
        _ if bound(input).is_some() => 4,
        _ => return pages,
    };
    pages.div_ceil(to) * to
}

impl Book {
    pub fn new(fonts: Arc<FontStore>) -> Self {
        Self {
            body: Document::new(fonts.clone(), Vec::new()),
            fonts,
            input: PrintInput::default(),
            spec: PageSpec::default(),
            title: None,
            heads: None,
            contents: Contents::default(),
            unset: false,
            before: 0,
            body_pages: 0,
            total: 0,
            sizes: Sizes::default(),
            unread: Vec::new(),
        }
    }

    /// Lays out `input`. Cells that stayed the same are not set again. After
    /// [`Error::NoRoom`] or [`Error::TooLong`] the book is one empty page.
    pub fn set(&mut self, mut input: PrintInput) -> Result<(), Error> {
        self.unread = self.sizes.fit(&mut input);
        let settings = &input.settings;
        let mut spec = input.page;
        if spec.width <= 0.0 || spec.height <= 0.0 || input.columns.is_empty() {
            return Err(Error::Input("no page size or no columns".into()));
        }
        if !has_room(&spec, &input.columns) {
            self.leave_empty(input);
            return Err(Error::NoRoom);
        }
        let title = settings.title_page.then(|| {
            let lines = [(input.title.as_str(), Align::Center)];
            let look = &input.furniture.title_page;
            Block::new(&self.fonts, look, spec.text_width(), &lines)
        });
        if self.body.columns() != input.columns {
            self.body.set_columns(input.columns.clone());
        }
        self.body
            .set_input(DocumentInput {
                version: INPUT_VERSION,
                rows: input.rows.iter().map(|r| r.row.compose()).collect(),
            })
            .map_err(|e| Error::Input(e.to_string()))?;
        let contents = if settings.contents {
            let entries: Vec<String> = input
                .rows
                .iter()
                .filter(|r| r.heading.is_some_and(|level| level <= 1))
                .filter_map(|r| self.heading_text(&r.row.id, input.columns.len()))
                .collect();
            let look = &input.furniture.contents;
            let heading = (&input.furniture.contents_title, &*settings.contents_title);
            Contents::new(&self.fonts, look, heading, &entries, &spec)
        } else {
            Contents::default()
        };
        let before = cover_pages(&input) + usize::from(title.is_some()) + contents.pages();

        // The body counts on from the front pages: left and right stay true.
        spec.first = before as u32 + 1;
        self.body.set_pages(Some(spec));
        self.body_pages = self.body.page_count();
        if self.body_pages >= MAX_PAGES {
            self.leave_empty(input);
            return Err(Error::TooLong);
        }
        self.contents = contents;
        self.unset = false;
        self.total = padded(before + self.body_pages, &input);
        self.before = before;
        self.title = title;
        self.heads = settings.running_head.then(|| {
            [Align::End, Align::Start].map(|align| {
                let lines = [(input.title.as_str(), align)];
                let look = &input.furniture.head;
                Block::new(&self.fonts, look, spec.text_width(), &lines)
            })
        });
        self.spec = spec;
        self.input = input;
        Ok(())
    }

    /// The pages' text, for typing on them. After a change: [`Self::recount`].
    pub fn body(&self) -> &Document {
        &self.body
    }

    pub fn body_mut(&mut self) -> &mut Document {
        &mut self.body
    }

    /// Keeps the page's size and drops what would stand on it.
    fn leave_empty(&mut self, mut input: PrintInput) {
        input.rows.clear();
        input.cover = None;
        let _ = self.body.set_input(DocumentInput {
            version: INPUT_VERSION,
            rows: Vec::new(),
        });
        let spec = input.page;
        self.body.set_pages(Some(spec));
        self.spec = spec;
        self.input = input;
        self.title = None;
        self.heads = None;
        self.contents = Contents::default();
        self.unset = true;
        (self.before, self.body_pages, self.total) = (0, 0, 1);
    }

    /// The first text of a row, on one line.
    fn heading_text(&self, row: &str, columns: usize) -> Option<String> {
        let text = (0..columns)
            .filter_map(|c| self.body.cell_text(row, c))
            .find(|t| !t.trim().is_empty())?;
        Some(text.split_whitespace().collect::<Vec<_>>().join(" "))
    }

    /// Counts the pages again after the body changed.
    pub fn recount(&mut self) {
        if self.unset {
            return;
        }
        self.body_pages = self.body.page_count();
        self.total = padded(self.before + self.body_pages, &self.input);
    }

    /// The pages before the body's first: title and contents.
    pub fn front(&self) -> usize {
        self.before
    }

    /// Pictures that cannot be set: insert id or `cover:front` / `cover:back`,
    /// and why.
    pub fn unread(&self) -> &[(String, String)] {
        &self.unread
    }

    /// Characters of this book no font has; they show as boxes. The store
    /// remembers every one it ever missed, so those since removed are left out.
    pub fn missing_chars(&self) -> Vec<char> {
        let mut missing = self.fonts.missing_chars();
        if missing.is_empty() {
            return missing;
        }
        let cells = self
            .input
            .rows
            .iter()
            .flat_map(|r| r.row.cells.iter().flatten());
        let body = cells.flat_map(|c| {
            let spans = c.spans.iter().map(|s| s.text.as_str());
            spans.chain(c.speaker.as_deref())
        });
        let cover = self.input.cover.iter().flat_map(|c| {
            let texts = [Some(&c.title), c.subtitle.as_ref(), c.back_text.as_ref()];
            let texts = texts.into_iter().chain([c.spine.title.as_ref()]);
            texts.flatten().map(|t| t.text.as_str())
        });
        let own = [&*self.input.title, &*self.input.settings.contents_title];
        let used: HashSet<char> = body
            .chain(cover)
            .chain(own)
            .flat_map(str::chars)
            // Capitals are set from small letters.
            .flat_map(|c| [c].into_iter().chain(c.to_uppercase()))
            .collect();
        missing.retain(|c| used.contains(c));
        missing
    }

    pub fn input(&self) -> &PrintInput {
        &self.input
    }

    pub fn fonts(&self) -> &Arc<FontStore> {
        &self.fonts
    }

    pub fn page_count(&self) -> usize {
        self.total
    }

    pub fn sheet(&self) -> Sheet {
        Sheet {
            width: self.spec.width,
            height: self.spec.height,
            bleed: self.input.settings.bleed * MM,
            marks: self.input.settings.crop_marks,
            folds: [None; 2],
        }
    }

    fn loose_cover(&self) -> Option<&Cover> {
        let cover = self.input.cover.as_ref();
        cover.filter(|c| c.mode == CoverMode::Separate)
    }

    /// The size of the cover's own sheet and the spine's width, if it has one.
    pub fn cover_frame(&self) -> Option<(Sheet, f32)> {
        let cover = self.loose_cover()?;
        let page = (self.spec.width, self.spec.height);
        let bleed = self.input.settings.bleed * MM;
        Some(CoverSheet::frame(cover, page, bleed, self.total))
    }

    /// The cover on a sheet of its own, if it has one.
    pub fn cover_sheet(&self) -> Option<CoverSheet> {
        let cover = self.loose_cover()?;
        let page = (self.spec.width, self.spec.height);
        let bleed = self.input.settings.bleed * MM;
        Some(CoverSheet::new(&self.fonts, cover, page, bleed, self.total))
    }

    /// The data URL of an image.
    pub fn picture(&self, picture: Picture) -> Option<&str> {
        let cover = self.input.cover.as_ref();
        let data = match picture {
            Picture::Row(row) => &self.input.rows.get(row)?.image.as_ref()?.data,
            Picture::Front => &cover?.front_image.as_ref()?.data,
            Picture::Back => &cover?.back_image.as_ref()?.data,
        };
        Some(data)
    }

    /// The front or back cover, if page `index` is one.
    pub fn cover_side(&self, index: usize) -> Option<bool> {
        bound(&self.input)?;
        match index {
            0 => Some(true),
            _ if index + 1 == self.total => Some(false),
            _ => None,
        }
    }

    /// The same sizes as the body's, counting from the book's first page.
    fn whole(&self) -> PageSpec {
        PageSpec {
            first: 1,
            ..self.spec
        }
    }

    /// The left edge of the text area of page `index`.
    pub fn text_left(&self, index: usize) -> f32 {
        self.whole().text_left(index)
    }

    pub fn text_width(&self) -> f32 {
        self.spec.text_width()
    }

    /// Where the body's text lies on page `index` of the book.
    fn body_page(&self, index: usize) -> Option<usize> {
        index
            .checked_sub(self.before)
            .filter(|i| *i < self.body_pages)
    }

    /// The page of the book (from 0) on which a row begins.
    pub fn page_of(&mut self, row: &str) -> Option<usize> {
        self.body.page_of(row).map(|p| p + self.before)
    }

    /// The rows' lines shown on page `index`, in the page's coordinates.
    pub fn fragments(&mut self, index: usize) -> Vec<Fragment> {
        let Some(at) = self.body_page(index) else {
            return Vec::new();
        };
        self.body.page(at).map(|p| p.fragments).unwrap_or_default()
    }

    /// The headings as laid out: the first text of each and where it stands.
    pub fn headings(&mut self) -> Vec<Heading> {
        let mut out = Vec::new();
        for print in &self.input.rows {
            let (Some(level), id) = (print.heading, print.row.id.as_str()) else {
                continue;
            };
            let Some(page) = self.body.page_of(id) else {
                continue;
            };
            let Some(text) = self.heading_text(id, self.input.columns.len()) else {
                continue;
            };
            let fragments = self
                .body
                .page(page)
                .map(|p| p.fragments)
                .unwrap_or_default();
            let y = fragments
                .iter()
                .find(|f| f.row == id)
                .map_or(self.spec.margin_top, |f| f.rect.y);
            out.push(Heading {
                level,
                text,
                page: self.before + page,
                y,
            });
        }
        out
    }

    /// What stands on page `index` (from 0), images first: the text lies above.
    pub fn page(&mut self, index: usize) -> Vec<Item> {
        let mut out = Vec::new();
        if index >= self.total {
            return out;
        }
        if let (Some(front), Some(cover)) = (self.cover_side(index), bound(&self.input)) {
            let bleed = self.input.settings.bleed * MM;
            let side = Side {
                width: self.spec.width,
                height: self.spec.height,
                bleed,
                left: bleed,
                right: bleed,
            };
            if let Some(color) = &cover.background {
                out.push(Item::Fill {
                    rect: side.area(),
                    color: color.clone(),
                });
            }
            let place = if front { cover::front } else { cover::back };
            place(&self.fonts, cover, side, &mut out);
            return out;
        }
        let book = self.whole();
        let (spec, left) = (self.spec, book.text_left(index));
        let lead = cover_pages(&self.input);
        // A page with rows on it that is not a page of its own.
        let mut ordinary = false;
        if let Some(title) = self.title.as_mut().filter(|_| index == lead) {
            let y = spec.margin_top + (spec.text_height() - title.height) / 2.0;
            title.place(left, y, &mut out);
        } else if (lead..self.before).contains(&index) {
            let mut entries = self.headings();
            entries.retain(|h| h.level <= 1);
            let at = index - (self.before - self.contents.pages());
            let look = &self.input.furniture.contents;
            self.contents
                .place(&self.fonts, look, &entries, &book, (at, index), &mut out);
        } else if let Some(at) = self.body_page(index) {
            ordinary = self.place_body(at, &mut out);
        }

        let settings = &self.input.settings;
        let (folio, running) = (settings.folio, settings.running_head);
        if ordinary && running {
            // Not on the page the Prayer begins on: its title stands there.
            let first = self
                .input
                .rows
                .iter()
                .find(|r| r.heading.is_some())
                .and_then(|r| self.body.page_of(&r.row.id))
                .map_or(self.before, |p| p + self.before);
            if let Some(heads) = self.heads.as_mut().filter(|_| index > first) {
                let head = &mut heads[index % 2];
                let y = spec.margin_top * (1.0 - HEAD_ASCENT) - head.height;
                head.place(left, y, &mut out);
            }
        }
        if ordinary && folio != Folio::None {
            let align = match folio {
                Folio::Center => Align::Center,
                _ if index.is_multiple_of(2) => Align::End,
                _ => Align::Start,
            };
            let number = book.number(index).to_string();
            let lines = [(number.as_str(), align)];
            let look = &self.input.furniture.folio;
            let mut folio = Block::new(&self.fonts, look, spec.text_width(), &lines);
            let y = spec.height - spec.margin_bottom * (1.0 - FOLIO_DESCENT);
            folio.place(left, y, &mut out);
        }
        out
    }

    /// One page of the body. True unless it is blank or holds a page of its own.
    fn place_body(&mut self, at: usize, out: &mut Vec<Item>) -> bool {
        let info = self.body.page(at);
        let mut bare = false;
        for placed in info.iter().flat_map(|p| &p.boxes) {
            let Some(row) = self.input.rows.iter().position(|r| r.row.id == placed.row) else {
                continue;
            };
            let print = &self.input.rows[row];
            bare |= print.bare;
            if let Some(picture) = &print.image {
                out.push(self.image_item(row, picture, at, placed.rect));
            }
        }
        for (_, cell) in self.body.page_view(at) {
            out.push(Item::Cell(cell));
        }
        info.is_some_and(|p| !bare && (!p.fragments.is_empty() || !p.boxes.is_empty()))
    }

    /// An image where its box landed.
    pub(crate) fn image_item(
        &self,
        row: usize,
        print: &crate::input::PrintImage,
        page: usize,
        area: Rect,
    ) -> Item {
        let spec = &self.spec;
        let (left, text) = (spec.text_left(page), spec.text_width());
        let (w, h) = (print.width, print.height);
        let at = |x, y, width, height| Rect {
            x,
            y,
            width,
            height,
        };
        let (rect, clip) = match print.placement.as_str() {
            "bleed" => {
                let bleed = self.sheet().bleed;
                let (wide, tall) = (spec.width + 2.0 * bleed, spec.height + 2.0 * bleed);
                let scale = (wide / w).max(tall / h);
                let (w, h) = (w * scale, h * scale);
                let (x, y) = ((spec.width - w) / 2.0, (spec.height - h) / 2.0);
                (at(x, y, w, h), Some(at(-bleed, -bleed, wide, tall)))
            }
            "page" => {
                let (x, y) = (left + (text - w) / 2.0, area.y + (area.height - h) / 2.0);
                (at(x, y, w, h), None)
            }
            _ => {
                let column = match print.column.as_str() {
                    "first" => self.input.columns.first(),
                    "second" => self.input.columns.get(1),
                    _ => None,
                };
                let (from, room) = column.map_or((0.0, text), |c| (c.x, c.width));
                let inset = match print.align.as_str() {
                    "start" => 0.0,
                    "end" => room - w,
                    _ => (room - w) / 2.0,
                };
                (at(left + from + inset, area.y, w, h), None)
            }
        };
        let picture = Picture::Row(row);
        Item::Image {
            picture,
            rect,
            clip,
        }
    }
}
