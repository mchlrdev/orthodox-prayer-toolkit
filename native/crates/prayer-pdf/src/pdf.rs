//! The PDF of a [`Book`]: every page as laid out, with outline and metadata.

use std::collections::HashMap;
use std::sync::Arc;

use krilla::annotation::{LinkAnnotation, Target};
use krilla::destination::XyzDestination;
use krilla::error::KrillaError;
use krilla::geom::{Point, Rect, Transform};
use krilla::metadata::Metadata;
use krilla::outline::{Outline, OutlineNode};
use krilla::surface::Surface;
use prayer_typeset::FontStore;

use crate::Options;
use crate::book::{Book, Error, Heading, Item, Picture, Sheet};
use crate::draw::{self, Inks};
use crate::input::PrintInput;
use crate::picture::{self, Art};

#[derive(Debug)]
pub struct Printed {
    pub pdf: Vec<u8>,
    pub pages: usize,
    /// What could not be set: from the input, and fonts and images found here.
    pub problems: Vec<String>,
}

fn outline(headings: &[Heading], origin: f32, left: impl Fn(usize) -> f32) -> Outline {
    fn nodes(
        headings: &[Heading],
        at: &mut usize,
        level: u8,
        origin: f32,
        left: &impl Fn(usize) -> f32,
    ) -> Vec<OutlineNode> {
        let mut out = Vec::new();
        while let Some(h) = headings.get(*at).filter(|h| h.level >= level) {
            *at += 1;
            let to = Point::from_xy(origin + left(h.page), origin + h.y);
            let mut node = OutlineNode::new(h.text.clone(), XyzDestination::new(h.page, to));
            for child in nodes(headings, at, h.level + 1, origin, left) {
                node.push_child(child);
            }
            out.push(node);
        }
        out
    }
    let mut out = Outline::new();
    for node in nodes(headings, &mut 0, 0, origin, &left) {
        out.push_child(node);
    }
    out
}

type Pictures = HashMap<Picture, Art>;

/// What a picture is called in a problem.
fn name(input: &PrintInput, picture: Picture) -> String {
    match picture {
        Picture::Row(row) => format!("Image {}", input.rows[row].row.id),
        Picture::Front => "Front cover image".into(),
        Picture::Back => "Back cover image".into(),
    }
}

/// The images these pictures show; what cannot be read is named.
fn images(book: &Book, wanted: &[Picture], problems: &mut Vec<String>) -> Pictures {
    let mut out = HashMap::new();
    for &picture in wanted {
        let Some(data) = book.picture(picture) else {
            continue;
        };
        match picture::decode(data) {
            Ok(decoded) => {
                out.insert(picture, decoded);
            }
            Err(why) => problems.push(format!("{}: {why}", name(book.input(), picture))),
        }
    }
    out
}

/// A page's items, `surface` at the corner of its trim. Its links are returned:
/// they belong to the page, not to what is drawn.
fn items(
    surface: &mut Surface,
    items: Vec<Item>,
    inks: &mut Inks,
    pictures: &Pictures,
) -> Vec<(prayer_typeset::Rect, usize, (f32, f32))> {
    let mut links = Vec::new();
    for item in items {
        match item {
            Item::Link { rect, page, to } => links.push((rect, page, to)),
            Item::Cell(cell) => inks.cell(surface, &cell, cell.x, cell.y),
            Item::Fill { rect, color } => {
                inks.area(surface, &color, rect.x, rect.y, rect.width, rect.height);
            }
            Item::Turned { x, y, down, cells } => {
                let turn = if down { 1.0 } else { -1.0 };
                surface.push_transform(&Transform::from_row(0.0, turn, -turn, 0.0, x, y));
                for cell in cells {
                    inks.cell(surface, &cell, cell.x, cell.y);
                }
                surface.pop();
            }
            Item::Image {
                picture,
                rect,
                clip,
            } => {
                let Some(art) = pictures.get(&picture) else {
                    continue;
                };
                let clipped =
                    clip.is_some_and(|c| draw::clip(surface, c.x, c.y, c.width, c.height));
                if clip.is_none() || clipped {
                    art.draw(surface, rect);
                }
                if clipped {
                    surface.pop();
                }
            }
        }
    }
    links
}

/// One sheet of the file: its boxes, crop marks and items.
fn sheet_page(
    pdf: &mut krilla::Document,
    sheet: &Sheet,
    content: Vec<Item>,
    inks: &mut Inks,
    pictures: &Pictures,
) {
    let origin = sheet.origin();
    let mut page = pdf.start_page_with(draw::page_settings(sheet));
    let mut surface = page.surface();
    if sheet.marks {
        draw::marks(&mut surface, sheet);
    }
    surface.push_transform(&Transform::from_translate(origin, origin));
    let links = items(&mut surface, content, inks, pictures);
    surface.pop();
    surface.finish();
    for (rect, to_page, (x, y)) in links {
        let area = Rect::from_xywh(origin + rect.x, origin + rect.y, rect.width, rect.height);
        let to = XyzDestination::new(to_page, Point::from_xy(origin + x, origin + y));
        if let Some(area) = area {
            let link = LinkAnnotation::new(area, Target::Destination(to.into()));
            page.add_annotation(link.into());
        }
    }
    page.finish();
}

fn metadata(input: &PrintInput, options: &Options) -> Metadata {
    let mut metadata = Metadata::new()
        .title(input.title.clone())
        .creator("Orthodox Prayer Toolkit".into())
        .authors(options.authors.clone());
    if !input.furniture.head.lang.is_empty() {
        metadata = metadata.language(input.furniture.head.lang.clone());
    }
    metadata
}

fn write_book(
    book: &mut Book,
    pictures: &Pictures,
    options: &Options,
) -> Result<Vec<u8>, KrillaError> {
    let colors = book.input().colors.clone();
    let mut inks = Inks::new(book.fonts().clone(), &colors, options.color);
    let mut pdf = krilla::Document::new();
    let sheet = book.sheet();
    for index in 0..book.page_count() {
        let content = book.page(index);
        sheet_page(&mut pdf, &sheet, content, &mut inks, pictures);
    }
    let headings = book.headings();
    let origin = sheet.origin();
    pdf.set_outline(outline(&headings, origin, |page| book.text_left(page)));
    pdf.set_metadata(metadata(book.input(), options));
    pdf.finish()
}

fn write_cover(
    book: &mut Book,
    pictures: &Pictures,
    options: &Options,
) -> Result<Vec<u8>, KrillaError> {
    let colors = book.input().colors.clone();
    let mut inks = Inks::new(book.fonts().clone(), &colors, options.color);
    let mut pdf = krilla::Document::new();
    if let Some(cover) = book.cover_sheet() {
        sheet_page(&mut pdf, &cover.sheet, cover.items, &mut inks, pictures);
    }
    pdf.set_metadata(metadata(book.input(), options));
    pdf.finish()
}

type Writer = fn(&mut Book, &Pictures, &Options) -> Result<Vec<u8>, KrillaError>;

/// The picture a write failed on.
enum Broken {
    Image(krilla::image::Image),
    Pdf(krilla::pdf::PdfDocument),
}

/// The file `write` makes of these pictures; a broken one is left out and
/// named, and the file written again.
fn written(
    book: &mut Book,
    wanted: &[Picture],
    options: &Options,
    write: Writer,
) -> Result<(Vec<u8>, Vec<String>), Error> {
    let mut problems = book.input().problems.clone();
    let mut pictures = images(book, wanted, &mut problems);
    let pdf = loop {
        let (broken, why) = match write(book, &pictures, options) {
            Ok(pdf) => break pdf,
            Err(KrillaError::Image(image, _, why)) => (Broken::Image(image), why),
            Err(KrillaError::Pdf(document, error, _)) => {
                (Broken::Pdf(document), format!("{error:?}"))
            }
            Err(e) => return Err(Error::Write(format!("{e:?}"))),
        };
        // A broken picture is left out and named; the rest is written again.
        let before = pictures.len();
        pictures.retain(|picture, art| {
            let keep = match (&broken, art) {
                (Broken::Image(a), Art::Raster(b)) => a != b,
                (Broken::Pdf(a), Art::Pdf(b)) => a != b,
                _ => true,
            };
            if !keep {
                problems.push(format!("{}: {why}", name(book.input(), *picture)));
            }
            keep
        });
        if pictures.len() == before {
            return Err(Error::Write(why));
        }
    };
    let missing = book.fonts().missing_chars();
    if !missing.is_empty() {
        let list: String = missing.iter().take(20).collect();
        problems.push(format!("No font has: {list}"));
    }
    for family in book.fonts().missing_families() {
        problems.push(format!("Font not installed: {family}"));
    }
    Ok((pdf, problems))
}

impl Book {
    /// The book as a PDF.
    pub fn pdf(&mut self, options: &Options) -> Result<Printed, Error> {
        let rows = self.input().rows.iter().enumerate();
        let mut wanted: Vec<Picture> = rows
            .filter(|(_, row)| row.image.is_some())
            .map(|(i, _)| Picture::Row(i))
            .collect();
        if self.cover_side(0).is_some() {
            wanted.extend([Picture::Front, Picture::Back]);
        }
        let (pdf, problems) = written(self, &wanted, options, write_book)?;
        Ok(Printed {
            pdf,
            pages: self.page_count(),
            problems,
        })
    }

    /// The cover sheet as a PDF of its own.
    pub fn cover_pdf(&mut self, options: &Options) -> Result<Printed, Error> {
        if self.cover_sheet().is_none() {
            return Err(Error::Input("no cover sheet".into()));
        }
        let wanted = [Picture::Front, Picture::Back];
        let (pdf, problems) = written(self, &wanted, options, write_cover)?;
        Ok(Printed {
            pdf,
            pages: 1,
            problems,
        })
    }
}

pub fn print_pdf(
    input: &PrintInput,
    fonts: Arc<FontStore>,
    options: &Options,
) -> Result<Printed, Error> {
    let mut book = Book::new(fonts);
    book.set(input.clone())?;
    book.pdf(options)
}
