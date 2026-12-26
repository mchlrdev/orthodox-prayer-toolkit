//! The cover as pages of the book and as a sheet of its own.

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use prayer_pdf::{Book, Item, Options, Picture, PrintInput, Spine};
use prayer_typeset::FontStore;
use serde_json::{Value, json};

const MM: f32 = 72.0 / 25.4;
/// A 1 × 2 px PNG.
const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAAAAAC86un7AAAADElEQVR4nGNoYGgAAAIEAQHNMi3gAAAAAElFTkSuQmCC";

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

/// The fixture's book with a cover of `mode` and every part of it.
fn input(mode: &str) -> PrintInput {
    let path = manifest().join("tests/fixtures/ostergebete.print.json");
    let text = std::fs::read_to_string(path).expect("fixture");
    let mut input: Value = serde_json::from_str(&text).expect("json");
    let look = |size: f32, align: &str| {
        json!({ "lang": "de", "font": "Source Serif 4", "size": size, "pitch": size * 1.2,
                "align": align, "run": { "weight": 400, "color": "base" } })
    };
    input["cover"] = json!({
        "mode": mode,
        "insideBlank": true,
        "margin": 34.0,
        "background": "accent",
        "title": { "text": "Ostergebete", "look": look(26.0, "center") },
        "subtitle": { "text": "Auswahl", "look": look(13.0, "center") },
        "subtitleGap": 5.0,
        "titlePosition": "top",
        "frontImage": { "data": PNG, "ratio": 2.0, "share": 0.7, "bleed": false },
        "backText": { "text": "Kloster\n\n2026", "look": look(10.0, "justify") },
        "backImage": { "data": PNG, "ratio": 2.0, "share": 0.2, "bleed": false },
        "spine": { "perLeaf": 2.0 * MM, "title": { "text": "Ostergebete", "look": look(12.0, "center") }, "down": true },
        "cropMarks": true,
    });
    serde_json::from_value(input).expect("print input")
}

fn book(input: PrintInput) -> Book {
    let mut book = Book::new(fonts());
    book.set(input).expect("laid out");
    book
}

fn pictures(items: &[Item]) -> Vec<Picture> {
    items
        .iter()
        .filter_map(|item| match item {
            Item::Image { picture, .. } => Some(*picture),
            _ => None,
        })
        .collect()
}

#[test]
fn a_bound_cover_is_the_first_and_last_page() {
    let plain = {
        let mut input = input("pages");
        input.cover = None;
        input.settings.pad_to = "none".into();
        book(input).page_count()
    };
    let mut input = input("pages");
    input.settings.pad_to = "none".into();
    let mut book = book(input);
    let pages = book.page_count();
    assert_eq!(pages % 4, 0);
    assert!(pages >= plain + 4);
    let front = book.page(0);
    assert!(matches!(front[0], Item::Fill { .. }));
    assert_eq!(pictures(&front), [Picture::Front]);
    assert_eq!(pictures(&book.page(pages - 1)), [Picture::Back]);
    // The inside covers are blank; neither has a page number.
    assert!(book.page(1).is_empty());
    assert!(book.page(pages - 2).is_empty());
    assert_eq!(book.cover_side(0), Some(true));
    assert_eq!(book.cover_side(pages - 1), Some(false));
    assert!(book.cover_sheet().is_none());
    let printed = book.pdf(&Options::default()).expect("pdf");
    assert_eq!(printed.pages, pages);
}

#[test]
fn a_sheet_is_back_spine_and_front() {
    let mut book = book(input("separate"));
    let cover = book.cover_sheet().expect("a sheet");
    let page = book.sheet();
    let spine = book.page_count().div_ceil(2) as f32 * 2.0 * MM;
    assert!((cover.spine - spine).abs() < 0.2, "{} {spine}", cover.spine);
    assert!((cover.sheet.width - (2.0 * page.width + cover.spine)).abs() < 0.01);
    // Corner marks and two folds at top and bottom.
    assert_eq!(cover.sheet.mark_lines().len(), 12);
    assert_eq!(pictures(&cover.items), [Picture::Back, Picture::Front]);
    let turned = cover.items.iter().find_map(|item| match item {
        Item::Turned { x, down, cells, .. } => Some((*x, *down, cells.len())),
        _ => None,
    });
    let (x, down, cells) = turned.expect("a spine title");
    assert!((x - (page.width + cover.spine / 2.0)).abs() < 0.01);
    assert!(down && cells == 1);
    // The book has no cover pages; the sheet has a file of its own.
    assert_eq!(book.cover_side(0), None);
    let printed = book.cover_pdf(&Options::default()).expect("pdf");
    assert_eq!(printed.pages, 1);
    assert!(printed.problems.is_empty(), "{:?}", printed.problems);
    assert!(printed.pdf.starts_with(b"%PDF"));
}

#[test]
fn back_text_lines_stand_a_pitch_apart() {
    let book = book(input("separate"));
    let cover = book.cover_sheet().expect("a sheet");
    let half = book.sheet().width;
    let mut tops: Vec<f32> = cover
        .items
        .iter()
        .filter_map(|item| match item {
            Item::Cell(cell) if cell.x < half => Some(cell.y),
            _ => None,
        })
        .collect();
    tops.sort_by(f32::total_cmp);
    // "Kloster", an empty line, "2026" at 10 pt with a pitch of 12.
    assert_eq!(tops.len(), 2);
    assert!((tops[1] - tops[0] - 24.0).abs() < 0.01, "{tops:?}");
}

#[test]
fn a_narrow_spine_has_no_title() {
    assert!(!Spine::fits(4.9 * MM));
    assert!(Spine::fits(5.0 * MM));
    let mut input = input("separate");
    input.cover.as_mut().expect("cover").spine.per_leaf = 0.1 * MM;
    let cover = book(input).cover_sheet().expect("a sheet");
    assert!(!cover.items.iter().any(|i| matches!(i, Item::Turned { .. })));
}
