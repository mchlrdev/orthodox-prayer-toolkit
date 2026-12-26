//! The pictures of a layout: data URLs of PNG, JPEG, GIF, WebP, SVG or PDF.
//! SVG and PDF stay vector in the PDF. A layout file can come from anyone, so
//! what a picture may take is bounded: nothing is read from disk or the
//! network for it, and bytes, pixels, elements and filters have limits.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Arc, OnceLock};

use krilla::geom::{Size, Transform};
use krilla::image::Image;
use krilla::pdf::{Pdf, PdfDocument};
use krilla::surface::Surface;
use krilla_svg::{SurfaceExt, SvgSettings};
use prayer_typeset::Rect;

/// An SVG is a drawing, not a data dump.
const MAX_SVG_BYTES: usize = 5 << 20;
const MAX_SVG_NODES: usize = 100_000;
/// A filter is drawn as a bitmap: at most this many times the picture a side.
const MAX_FILTER: f32 = 2.0;
const MAX_FILTERS: usize = 50;
/// Of any bitmap, also one inside an SVG.
const MAX_PIXELS: usize = 100_000_000;

/// A picture ready to draw into a PDF.
pub(crate) enum Art {
    Raster(Image),
    Svg(Box<usvg::Tree>),
    Pdf(PdfDocument),
}

impl Art {
    /// Into `rect` of the surface.
    pub fn draw(&self, surface: &mut Surface, rect: Rect) {
        let Some(size) = Size::from_wh(rect.width, rect.height) else {
            return;
        };
        surface.push_transform(&Transform::from_translate(rect.x, rect.y));
        match self {
            Self::Raster(image) => surface.draw_image(image.clone(), size),
            Self::Svg(tree) => {
                let settings = SvgSettings {
                    filter_scale: 2.0,
                    ..SvgSettings::default()
                };
                surface.draw_svg(tree, size, settings);
            }
            Self::Pdf(document) => surface.draw_pdf_page(document, size, 0),
        }
        surface.pop();
    }
}

/// The bytes of a base64 text; white space is passed over.
fn base64(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut held, mut bits) = (0u32, 0);
    for byte in text.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            _ if byte.is_ascii_whitespace() => continue,
            _ => return None,
        };
        held = held << 6 | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((held >> bits) as u8);
        }
    }
    Some(out)
}

/// The bytes a base64 data URL holds.
pub fn data_url_bytes(url: &str) -> Result<Vec<u8>, String> {
    let (head, body) = url.split_once(',').ok_or("not a data URL")?;
    if !head.starts_with("data:") || !head.ends_with(";base64") {
        return Err("not a data URL".into());
    }
    base64(body).ok_or_else(|| "not base64".into())
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Png,
    Jpeg,
    Gif,
    Webp,
    Svg,
    Pdf,
}

/// The content says what it is, as Core's `sniffImageMime` reads it.
fn kind(bytes: &[u8]) -> Option<Kind> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some(Kind::Png),
        [0xff, 0xd8, ..] => Some(Kind::Jpeg),
        [b'G', b'I', b'F', ..] => Some(Kind::Gif),
        [
            b'R',
            b'I',
            b'F',
            b'F',
            _,
            _,
            _,
            _,
            b'W',
            b'E',
            b'B',
            b'P',
            ..,
        ] => Some(Kind::Webp),
        [b'%', b'P', b'D', b'F', ..] => Some(Kind::Pdf),
        _ => {
            let head = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes);
            let start = head.iter().position(|b| !b.is_ascii_whitespace())?;
            let head = &head[start..head.len().min(start + 1024)];
            let tag = head.windows(4).any(|w| w.eq_ignore_ascii_case(b"<svg"));
            (head.starts_with(b"<") && tag).then_some(Kind::Svg)
        }
    }
}

fn small_enough(bytes: &[u8]) -> bool {
    imagesize::blob_size(bytes).is_ok_and(|s| s.width.saturating_mul(s.height) <= MAX_PIXELS)
}

/// The fonts an SVG's text is set in: the computer's, as on screen.
fn system_fonts() -> Arc<usvg::fontdb::Database> {
    static FONTS: OnceLock<Arc<usvg::fontdb::Database>> = OnceLock::new();
    FONTS
        .get_or_init(|| {
            let mut fonts = usvg::fontdb::Database::new();
            fonts.load_system_fonts();
            Arc::new(fonts)
        })
        .clone()
}

/// Counts elements and filters; false once there is too much of either.
fn within(group: &usvg::Group, size: usvg::Size, nodes: &mut usize, filters: &mut usize) -> bool {
    if !group.filters().is_empty() {
        *filters += 1;
        let area = group.abs_layer_bounding_box();
        if area.width() > MAX_FILTER * size.width() || area.height() > MAX_FILTER * size.height() {
            return false;
        }
    }
    *nodes += group.children().len();
    *nodes <= MAX_SVG_NODES
        && *filters <= MAX_FILTERS
        && group.children().iter().all(|node| match node {
            usvg::Node::Group(group) => within(group, size, nodes, filters),
            _ => true,
        })
}

fn svg(bytes: &[u8]) -> Result<usvg::Tree, String> {
    if bytes.len() > MAX_SVG_BYTES {
        return Err(format!("the SVG is larger than {} MB", MAX_SVG_BYTES >> 20));
    }
    let mut options = usvg::Options {
        // Inline bitmaps only: no files, no URLs, no SVG inside.
        image_href_resolver: usvg::ImageHrefResolver {
            resolve_data: Box::new(|mime, data, _| match mime {
                _ if !small_enough(&data) => None,
                "image/png" => Some(usvg::ImageKind::PNG(data)),
                "image/jpeg" | "image/jpg" => Some(usvg::ImageKind::JPEG(data)),
                "image/gif" => Some(usvg::ImageKind::GIF(data)),
                "image/webp" => Some(usvg::ImageKind::WEBP(data)),
                _ => None,
            }),
            resolve_string: Box::new(|_, _| None),
        },
        ..usvg::Options::default()
    };
    if bytes.windows(5).any(|w| w == b"<text") {
        options.fontdb = system_fonts();
    }
    let tree = catch_unwind(AssertUnwindSafe(|| usvg::Tree::from_data(bytes, &options)))
        .map_err(|_| "the SVG cannot be read")?
        .map_err(|e| e.to_string())?;
    if !within(tree.root(), tree.size(), &mut 0, &mut 0) {
        return Err("the SVG has too many parts or too large filters".into());
    }
    Ok(tree)
}

/// The document and its first page's size in points.
fn pdf(bytes: Vec<u8>) -> Result<(PdfDocument, (f32, f32)), String> {
    let read = catch_unwind(move || {
        let pdf = Pdf::new(Arc::new(bytes)).ok()?;
        let size = pdf.pages().first()?.render_dimensions();
        (size.0 > 0.0 && size.1 > 0.0).then(|| (PdfDocument::new(Arc::new(pdf)), size))
    });
    let locked = "the PDF cannot be read (damaged or protected)";
    read.ok().flatten().ok_or_else(|| locked.into())
}

/// The natural size of a vector picture (SVG units or PDF points), or why it
/// cannot be set; none for a bitmap, whose size Core reads.
pub fn vector_size(url: &str) -> Option<Result<(f32, f32), String>> {
    let vector = url.starts_with("data:image/svg+xml") || url.starts_with("data:application/pdf");
    if !vector {
        return None;
    }
    Some(data_url_bytes(url).and_then(|bytes| match kind(&bytes) {
        Some(Kind::Svg) => svg(&bytes).map(|t| (t.size().width(), t.size().height())),
        Some(Kind::Pdf) => pdf(bytes).map(|(_, size)| size),
        _ => Err("not an SVG or PDF".into()),
    }))
}

/// Why a bitmap cannot be set, if it cannot; none for a vector picture.
pub(crate) fn bitmap_problem(url: &str) -> Option<Result<(), String>> {
    let vector = url.starts_with("data:image/svg+xml") || url.starts_with("data:application/pdf");
    (!vector).then(|| decode(url).map(drop))
}

pub(crate) fn decode(url: &str) -> Result<Art, String> {
    let bytes = data_url_bytes(url)?;
    let read = match kind(&bytes) {
        Some(Kind::Svg) => return svg(&bytes).map(|tree| Art::Svg(Box::new(tree))),
        Some(Kind::Pdf) => return pdf(bytes).map(|(document, _)| Art::Pdf(document)),
        Some(Kind::Png) => Image::from_png,
        Some(Kind::Jpeg) => Image::from_jpeg,
        Some(Kind::Gif) => Image::from_gif,
        Some(Kind::Webp) => Image::from_webp,
        None => return Err("not a PNG, JPEG, GIF, WebP, SVG or PDF picture".into()),
    };
    if !small_enough(&bytes) {
        return Err("the image has too many pixels".into());
    }
    read(bytes.into(), true).map(Art::Raster)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_as_the_browsers_write_it() {
        assert_eq!(base64("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(base64("aGVs\nbG8h").unwrap(), b"hello!");
        assert!(base64("a*").is_none());
    }
}
