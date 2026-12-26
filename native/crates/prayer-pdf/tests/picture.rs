//! SVG and PDF pictures: their own size, vector in the PDF, and nothing read
//! from outside the file.

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use prayer_pdf::{Book, Item, Options, PrintInput, print_pdf, vector_size};
use prayer_typeset::FontStore;
use serde_json::{Value, json};

fn manifest() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn fonts() -> Arc<FontStore> {
    static FONTS: OnceLock<Arc<FontStore>> = OnceLock::new();
    FONTS
        .get_or_init(|| {
            let mut store = FontStore::new();
            store.add_dir(manifest().join("../../../packages/typeset/fonts"));
            Arc::new(store)
        })
        .clone()
}

fn fixture() -> Value {
    let path = manifest().join("tests/fixtures/ostergebete.print.json");
    serde_json::from_str(&std::fs::read_to_string(path).expect("fixture")).expect("json")
}

fn data_url(mime: &str, bytes: &[u8]) -> String {
    const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = format!("data:{mime};base64,");
    for chunk in bytes.chunks(3) {
        let mut three = [0u8; 3];
        three[..chunk.len()].copy_from_slice(chunk);
        let bits = u32::from_be_bytes([0, three[0], three[1], three[2]]);
        for i in 0..4 {
            let used = i <= chunk.len();
            let six = (bits >> (18 - 6 * i)) & 63;
            out.push(if used { ABC[six as usize] as char } else { '=' });
        }
    }
    out
}

fn svg(body: &str) -> String {
    let text = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">{body}</svg>"#
    );
    data_url("image/svg+xml", text.as_bytes())
}

const DRAWING: &str = r##"<rect width="200" height="100" fill="#c33"/><text x="10" y="60" font-size="40">Amen</text>"##;

/// The fixture with its image row showing `data`, sized as Core leaves a
/// vector picture: 100 pt wide, the height open.
fn with_picture(data: &str) -> PrintInput {
    let mut input = fixture();
    let rows = input["rows"].as_array_mut().expect("rows");
    let row = rows
        .iter_mut()
        .find(|r| r["image"].is_object())
        .expect("an image row");
    row["image"] = json!({ "data": data, "placement": "flow", "column": "all", "align": "center",
                           "width": 100.0, "height": 0.0, "maxHeight": 400.0 });
    row["height"] = json!(0.0);
    serde_json::from_value(input).expect("print input")
}

fn book(input: PrintInput) -> Book {
    let mut book = Book::new(fonts());
    book.set(input).expect("laid out");
    book
}

/// Where the picture stands.
fn picture(book: &mut Book) -> (f32, f32) {
    for page in 0..book.page_count() {
        for item in book.page(page) {
            if let Item::Image { rect, .. } = item {
                return (rect.width, rect.height);
            }
        }
    }
    panic!("no picture")
}

fn count(pdf: &[u8], what: &str) -> usize {
    pdf.windows(what.len())
        .filter(|w| *w == what.as_bytes())
        .count()
}

#[test]
fn an_svg_takes_its_size_and_stays_vector() {
    let data = svg(DRAWING);
    assert_eq!(vector_size(&data), Some(Ok((200.0, 100.0))));
    let input = with_picture(&data);
    let mut book = book(input);
    assert!(book.unread().is_empty());
    assert_eq!(picture(&mut book), (100.0, 50.0));
    let printed = book.pdf(&Options::default()).expect("pdf");
    assert!(printed.problems.is_empty(), "{:?}", printed.problems);
    // Drawn, not as a bitmap.
    assert_eq!(count(&printed.pdf, "/Subtype/Image"), 0);
}

#[test]
fn a_pdf_takes_its_page_size_and_is_embedded() {
    let page = print_pdf(
        &serde_json::from_value(fixture()).expect("input"),
        fonts(),
        &Options::default(),
    )
    .expect("a PDF to show");
    let data = data_url("application/pdf", &page.pdf);
    let (width, height) = vector_size(&data).expect("vector").expect("read");
    assert!(width > 0.0 && height > width);
    let mut book = book(with_picture(&data));
    let (w, h) = picture(&mut book);
    assert!((h / w - height / width).abs() < 0.001);
    let printed = book.pdf(&Options::default()).expect("pdf");
    assert!(printed.problems.is_empty(), "{:?}", printed.problems);
    assert!(count(&printed.pdf, "/Subtype/Form") > 0);
}

#[test]
fn a_vector_cover_picture_takes_its_ratio() {
    let mut input = fixture();
    let look = json!({ "lang": "de", "font": "Source Serif 4", "size": 20.0, "pitch": 24.0,
                       "run": { "weight": 400, "color": "base" } });
    input["cover"] = json!({ "mode": "separate", "margin": 30.0,
        "title": { "text": "Titel", "look": look },
        "frontImage": { "data": svg(DRAWING), "ratio": 0.0, "share": 0.5, "bleed": false },
        "spine": { "perLeaf": 0.3 } });
    let book = book(serde_json::from_value(input).expect("input"));
    let sheet = book.cover_sheet().expect("a sheet");
    let found = sheet.items.iter().find_map(|item| match item {
        Item::Image { rect, .. } => Some((rect.width, rect.height)),
        _ => None,
    });
    let (w, h) = found.expect("the picture");
    assert!((h / w - 0.5).abs() < 0.001);
}

#[test]
fn what_cannot_be_read_is_named() {
    let data = data_url("application/pdf", b"%PDF-1.7 nothing here");
    let book = book(with_picture(&data));
    assert_eq!(book.unread().len(), 1);
}

#[test]
fn an_inline_bitmap_in_an_svg_is_drawn() {
    // 1 × 1 px, so that "no bitmap" below means something.
    let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
    let body = format!(r#"<image href="{png}" width="50" height="50"/>"#);
    let printed = book(with_picture(&svg(&body)))
        .pdf(&Options::default())
        .expect("pdf");
    assert!(
        count(&printed.pdf, "/Subtype/Image") > 0,
        "{:?}",
        printed.problems
    );
}

#[test]
fn an_svg_reads_nothing_from_outside() {
    // A file that exists, a URL and an SVG inside: none of them loads.
    let secret = manifest().join("tests/fixtures/ostergebete.print.json");
    let inner = svg(r#"<rect width="9" height="9"/>"#);
    let body = format!(
        r#"<image href="{}" width="50" height="50"/><image href="https://example.invalid/a.png" width="50" height="50"/><image href="{inner}" width="50" height="50"/>"#,
        secret.display()
    );
    let printed = book(with_picture(&svg(&body)))
        .pdf(&Options::default())
        .expect("pdf");
    assert_eq!(count(&printed.pdf, "/Subtype/Image"), 0);
    assert_eq!(count(&printed.pdf, "/Subtype/Form"), 0);
}

#[test]
fn an_svg_has_limits() {
    let huge = svg(
        r##"<defs><filter id="f" x="-50" y="-50" width="100" height="100"><feGaussianBlur stdDeviation="3"/></filter></defs><rect width="200" height="100" filter="url(#f)"/>"##,
    );
    assert!(vector_size(&huge).expect("vector").is_err());
    // Each level uses the one below ten times over.
    let mut defs = String::from(r#"<g id="a0"><rect width="1" height="1"/></g>"#);
    for level in 1..=6 {
        let below = format!(r##"<use href="#a{}"/>"##, level - 1).repeat(10);
        defs.push_str(&format!(r#"<g id="a{level}">{below}</g>"#));
    }
    let many = svg(&format!(r##"<defs>{defs}</defs><use href="#a6"/>"##));
    let start = std::time::Instant::now();
    assert!(vector_size(&many).expect("vector").is_err());
    assert!(start.elapsed().as_secs() < 5, "{:?}", start.elapsed());
}

#[test]
fn a_bitmap_that_cannot_be_read_is_named_and_takes_no_room() {
    // A PNG signature and then nothing a PNG holds; Core sized it from the header.
    let mut input = with_picture(&data_url(
        "image/png",
        b"\x89PNG\r\n\x1a\nnot a picture at all",
    ));
    for row in &mut input.rows {
        if let Some(image) = row.image.as_mut() {
            image.height = 80.0;
            row.row.height = Some(80.0);
        }
    }
    let mut book = book(input);
    assert_eq!(book.unread().len(), 1);
    let id = book.unread()[0].0.clone();
    let (_, place) = book.insert_place(&id).expect("still has a place");
    assert_eq!(place.height, 0.0);
}

#[test]
fn an_insert_is_found_on_its_page() {
    let input = with_picture(&svg(DRAWING));
    let row = input
        .rows
        .iter()
        .position(|r| r.image.is_some())
        .expect("a picture");
    let id = input.rows[row].row.id.clone();
    let mut book = book(input);
    let (page, place) = book.insert_place(&id).expect("placed");
    assert!(page < book.page_count() && place.height > 0.0);
    assert!(book.insert_place("no such insert").is_none());
}
