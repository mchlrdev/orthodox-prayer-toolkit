//! A book from Core's print input (`fixtures/ostergebete.print.json`: title
//! page, contents, an image, crop marks, padded to eight pages).


mod common;

use common::{count, fonts, fixture_text};
use prayer_pdf::{Book, Error, Item, PrintInput, Printed, print_pdf};

/// A 2 × 2 grey PNG with a wrong checksum over its pixels.
const DAMAGED_PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAAAAABX3VL4AAAADklEQVR4nGNoaGBoaAAABQQBgYTNIqgAAAAASUVORK5CYII=";

fn input() -> PrintInput {
    serde_json::from_str(&fixture_text()).expect("print input")
}

fn print(input: &PrintInput) -> Printed {
    print_pdf(input, fonts()).expect("printed")
}

#[test]
fn a_book_has_its_pages_boxes_and_colours() {
    let input = input();
    let out = print(&input);
    assert!(out.problems.is_empty(), "{:?}", out.problems);
    assert!(out.pdf.starts_with(b"%PDF-"));
    // Title, contents, the Prayer, padded.
    assert_eq!(out.pages, 8);
    assert_eq!(count(&out.pdf, "/TrimBox"), 8);
    assert_eq!(count(&out.pdf, "/BleedBox"), 8);
    // The rubric has its own plate.
    assert!(count(&out.pdf, "/Separation") > 0);
    assert!(count(&out.pdf, "Rubric#20Red") > 0);
    assert!(count(&out.pdf, "/Outlines") > 0);
    // The contents entry leads to its Prayer.
    assert!(count(&out.pdf, "/Link") > 0);
    assert!(count(&out.pdf, "Ostergebete") > 0, "title or bookmark");
}

#[test]
fn what_cannot_be_set_is_named() {
    let mut input = input();
    let mut with_image = |data: &str| {
        let row = input.rows.iter_mut().find(|r| r.image.is_some());
        row.expect("image row").image.as_mut().expect("image").data = data.into();
        print(&input)
    };
    // Not an image at all, and a PNG whose pixels are damaged.
    for data in ["data:x;base64,AAAA", DAMAGED_PNG] {
        let out = with_image(data);
        assert_eq!(out.pages, 8);
        assert_eq!(out.problems.len(), 1, "{:?}", out.problems);
        assert!(
            out.problems[0].starts_with("Image i1:"),
            "{:?}",
            out.problems
        );
    }

    input.columns.clear();
    assert!(print_pdf(&input, fonts()).is_err());
}

fn book(input: &PrintInput) -> (Book, Result<(), Error>) {
    let mut book = Book::new(fonts());
    let set = book.set(input.clone());
    (book, set)
}

/// The words on a page, in the order they are drawn.
fn words(book: &mut Book, page: usize) -> String {
    let items = book.page(page);
    let cells = items.iter().filter_map(|item| match item {
        Item::Cell(cell) => Some(cell),
        _ => None,
    });
    cells
        .flat_map(|cell| &cell.pieces)
        .map(|piece| piece.text.as_str())
        .collect::<Vec<_>>()
        .join(" ")
}

#[test]
fn the_running_head_stands_from_the_second_page_and_follows_the_switch() {
    let mut input = input();
    // Title page and contents off: the Prayer starts on page 1 and runs over two.
    input.settings.title_page = false;
    input.settings.contents = false;
    input.settings.pad_to = "none".into();
    // The head is the Prayer's title; the title row keeps its own words.
    input.title = "Kopfzeile".into();
    let title = input.rows[0].clone();
    let first = input
        .rows
        .iter()
        .find(|r| r.heading.is_none() && r.image.is_none())
        .expect("a body row")
        .clone();
    let mut second = first.clone();
    second.row.id = "second".into();
    second.row.break_before = prayer_typeset::BreakBefore::Page;
    input.rows = vec![title, first, second];

    let head = |book: &mut Book, page: usize| words(book, page).contains("Kopfzeile");
    let (mut book, set) = book(&input);
    set.expect("laid out");
    assert_eq!(book.page_count(), 2);
    // Not on the page the Prayer begins on.
    assert!(!head(&mut book, 0));
    assert!(head(&mut book, 1));

    // Off at run time: gone on the same pages; on again: back.
    let mut off = input.clone();
    off.settings.running_head = false;
    book.set(off).expect("laid out");
    assert_eq!(book.page_count(), 2);
    assert!(!head(&mut book, 0));
    assert!(!head(&mut book, 1));
    book.set(input).expect("laid out");
    assert!(!head(&mut book, 0));
    assert!(head(&mut book, 1));
}

#[test]
fn too_little_room_sets_no_book() {
    for change in [
        |i: &mut PrintInput| i.page.margin_inside = i.page.width,
        |i: &mut PrintInput| i.page.margin_top = i.page.height - i.page.margin_bottom - 30.0,
        |i: &mut PrintInput| i.columns[0].width = 20.0,
    ] {
        let mut small = input();
        change(&mut small);
        let (mut book, set) = book(&small);
        assert!(matches!(set, Err(Error::NoRoom)), "{set:?}");
        assert_eq!(book.page_count(), 1);
        assert!(book.page(0).is_empty());
        book.recount();
        assert_eq!(book.page_count(), 1);
        // Room again: the whole book.
        book.set(input()).expect("set");
        assert_eq!(book.page_count(), 8);
    }
}

#[test]
fn a_book_without_end_is_refused() {
    let mut long = input();
    let row = long
        .rows
        .iter()
        .find(|r| r.image.is_none())
        .unwrap()
        .clone();
    long.rows = (0..prayer_typeset::MAX_PAGES + 1)
        .map(|i| {
            let mut row = row.clone();
            row.row.id = i.to_string();
            row.row.break_before = prayer_typeset::BreakBefore::Page;
            row.heading = None;
            row
        })
        .collect();
    let (mut book, set) = book(&long);
    assert!(matches!(set, Err(Error::TooLong)), "{set:?}");
    assert_eq!(book.page_count(), 1);
    assert!(book.page(0).is_empty());
}

#[test]
fn contents_have_their_title_and_go_over_pages() {
    let mut long = input();
    long.settings.contents_title = "Inhalt".into();
    long.furniture.contents_title = long.furniture.title_page.clone();
    let title = long
        .rows
        .iter()
        .find(|r| r.heading == Some(1))
        .unwrap()
        .clone();
    long.rows = (0..90)
        .map(|i| {
            let mut row = title.clone();
            row.row.id = i.to_string();
            row
        })
        .collect();
    let (mut book, set) = book(&long);
    set.expect("set");
    let front = book.front();
    let title_pages = usize::from(long.settings.title_page);
    let contents = front - title_pages;
    assert!(contents >= 2, "{contents} contents pages");
    // The title on the first of them alone.
    assert!(words(&mut book, title_pages).starts_with("Inhalt"));
    assert!(!words(&mut book, title_pages + 1).contains("Inhalt"));
    // Every entry once, leading to its own page, and above the bottom margin.
    let mut targets = Vec::new();
    for page in title_pages..front {
        for item in book.page(page) {
            if let Item::Link { rect, page, .. } = item {
                let spec = book.input().page;
                assert!(rect.y + rect.height <= spec.height - spec.margin_bottom + 1.0);
                targets.push(page);
            }
        }
    }
    let expected: Vec<usize> = (0..90)
        .map(|i| book.page_of(&i.to_string()).expect("paged"))
        .collect();
    assert_eq!(targets, expected);
    assert!(targets[0] >= front);
}

#[test]
fn export_keeps_the_pages_and_text_at_the_press() {
    let (mut live, set) = book(&input());
    set.expect("laid out");
    let pages = |book: &mut Book| {
        (0..book.page_count())
            .map(|i| words(book, i))
            .collect::<Vec<_>>()
    };
    let expected = pages(&mut live);
    let mut snapshot = live.clone();
    let mut next = input();
    next.rows.truncate(1);
    live.set(next).expect("changed");
    assert_ne!(pages(&mut live), expected);
    std::thread::spawn(move || {
        assert_eq!(pages(&mut snapshot), expected);
        let pdf = snapshot.pdf().expect("exported");
        assert_eq!(pdf.pages, expected.len());
    })
    .join()
    .expect("worker");
}
