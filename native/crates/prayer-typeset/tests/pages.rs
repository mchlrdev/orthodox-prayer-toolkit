//! Pages: each rule on a small case, then properties over whole Prayers.
//!
//! The small cases use pages whose text area is ten units a line: a cell of
//! "1\n2\n3" is three lines high.

mod common;

use std::collections::HashMap;

use prayer_typeset::{
    BreakBefore, Cell, Column, Document, DocumentInput, Fragment, INPUT_VERSION, MAX_PAGES,
    PageSpec, Position, Row, Run,
};

fn numbered(lines: usize) -> Cell {
    let text = (1..=lines).map(|i| i.to_string()).collect::<Vec<_>>();
    Cell {
        lang: "de".into(),
        font: "Source Serif 4".into(),
        size: 8.0,
        pitch: 10.0,
        runs: vec![Run {
            text: text.join("\n"),
            weight: 400,
            color: "base".into(),
            ..Run::default()
        }],
        ..Cell::default()
    }
}

fn row(id: &str, lines: usize) -> Row {
    Row {
        id: id.into(),
        cells: vec![Some(numbered(lines))],
        ..Row::default()
    }
}

/// A page with room for `lines` lines and no other margins than these.
fn spec(lines: usize) -> PageSpec {
    PageSpec {
        width: 130.0,
        height: lines as f32 * 10.0 + 12.0,
        margin_top: 7.0,
        margin_bottom: 5.0,
        margin_inside: 20.0,
        margin_outside: 10.0,
        widows: 2,
        orphans: 2,
        first: 1,
    }
}

fn paged(rows: Vec<Row>, lines: usize) -> Document {
    // A box has no cells.
    let columns = rows.iter().map(|r| r.cells.len()).max().unwrap_or(1).max(1);
    let width = 100.0 / columns as f32;
    let columns = (0..columns)
        .map(|i| Column {
            x: i as f32 * width,
            width,
        })
        .collect();
    let mut doc = Document::new(common::fonts(false), columns);
    doc.set_input(DocumentInput {
        version: INPUT_VERSION,
        rows,
    })
    .unwrap();
    doc.set_pages(Some(spec(lines)));
    doc
}

fn fragments(doc: &mut Document) -> Vec<Vec<Fragment>> {
    (0..doc.page_count())
        .map(|i| doc.page(i).expect("page").fragments)
        .collect()
}

/// Per page "row:from-to" for its first column, lines counted from 0.
fn shape(doc: &mut Document) -> Vec<String> {
    fragments(doc)
        .iter()
        .map(|page| {
            page.iter()
                .filter(|f| f.column == 0)
                .map(|f| format!("{}:{}-{}", f.row, f.lines.start, f.lines.end))
                .collect::<Vec<_>>()
                .join(" ")
        })
        .collect()
}

#[test]
fn rows_fill_a_page_and_split_between_lines() {
    let mut doc = paged(vec![row("a", 3), row("b", 6)], 6);
    assert_eq!(shape(&mut doc), ["a:0-3 b:0-3", "b:3-6"]);
}

#[test]
fn a_paragraph_leaves_two_lines_and_takes_two() {
    // Room for one line of "b": it waits.
    let mut doc = paged(vec![row("a", 4), row("b", 4)], 5);
    assert_eq!(shape(&mut doc), ["a:0-4", "b:0-4"]);
    // Room for five of six: the last would be alone, so two go over.
    let mut doc = paged(vec![row("a", 6)], 5);
    assert_eq!(shape(&mut doc), ["a:0-4", "a:4-6"]);
    // Three lines cannot be two and two.
    let mut doc = paged(vec![row("a", 3), row("b", 3)], 5);
    assert_eq!(shape(&mut doc), ["a:0-3", "b:0-3"]);
}

#[test]
fn spacing_collapses_and_drops_at_the_top_of_a_page() {
    let spaced = |id, before, after| Row {
        before,
        after,
        ..row(id, 2)
    };
    let rows = vec![
        spaced("a", 30.0, 4.0),
        spaced("b", 6.0, 40.0),
        spaced("c", 25.0, 0.0),
    ];
    let mut doc = paged(rows, 6);
    let pages = fragments(&mut doc);
    let tops: Vec<Vec<f32>> = pages
        .iter()
        .map(|p| p.iter().map(|f| f.rect.y).collect())
        .collect();
    // Margin 7: "a" at the top despite its space, "b" six below it (the larger
    // of 4 and 6); "c" does not fit and starts at the top again.
    assert_eq!(tops, [vec![7.0, 33.0], vec![7.0]]);
}

#[test]
fn keep_together_moves_a_row_whole_unless_it_is_higher_than_a_page() {
    let whole = |lines| Row {
        keep_together: true,
        ..row("b", lines)
    };
    let mut doc = paged(vec![row("a", 2), whole(4)], 5);
    assert_eq!(shape(&mut doc), ["a:0-2", "b:0-4"]);
    // It moves first, then splits on the page of its own.
    let mut doc = paged(vec![row("a", 2), whole(8)], 5);
    assert_eq!(shape(&mut doc), ["a:0-2", "b:0-5", "b:5-8"]);
}

#[test]
fn keep_with_next_takes_headings_along() {
    let heading = |id| Row {
        keep_with_next: true,
        ..row(id, 1)
    };
    let mut doc = paged(
        vec![row("a", 2), heading("h"), heading("i"), row("b", 3)],
        5,
    );
    assert_eq!(shape(&mut doc), ["a:0-2", "h:0-1 i:0-1 b:0-3"]);
    // The next row starts on the page: nothing to take along.
    let mut doc = paged(vec![row("a", 2), heading("h"), row("b", 6)], 5);
    assert_eq!(shape(&mut doc), ["a:0-2 h:0-1 b:0-2", "b:2-6"]);
    // A chain that would leave its page empty stays.
    let whole = Row {
        keep_together: true,
        ..row("b", 4)
    };
    let mut doc = paged(vec![heading("h"), heading("i"), whole], 5);
    assert_eq!(shape(&mut doc), ["h:0-1 i:0-1", "b:0-4"]);
}

#[test]
fn a_break_before_starts_a_page_and_right_means_an_odd_one() {
    let at = |id, break_before| Row {
        break_before,
        ..row(id, 1)
    };
    let mut doc = paged(vec![row("a", 1), at("b", BreakBefore::Page)], 5);
    assert_eq!(shape(&mut doc), ["a:0-1", "b:0-1"]);
    // Where the page begins anyway, no empty one.
    let mut doc = paged(vec![row("a", 5), at("b", BreakBefore::Page)], 5);
    assert_eq!(shape(&mut doc), ["a:0-5", "b:0-1"]);
    // Page 2 is a left page: it stays blank.
    let mut doc = paged(vec![row("a", 1), at("b", BreakBefore::Right)], 5);
    assert_eq!(shape(&mut doc), ["a:0-1", "", "b:0-1"]);
    let mut doc = paged(vec![row("a", 5), at("b", BreakBefore::Right)], 5);
    assert_eq!(shape(&mut doc), ["a:0-5", "", "b:0-1"]);
    let mut doc = paged(vec![at("a", BreakBefore::Right), row("b", 1)], 5);
    assert_eq!(shape(&mut doc), ["a:0-1 b:0-1"]);
}

#[test]
fn a_line_higher_than_the_page_still_gets_one() {
    let tall = Row {
        cells: vec![Some(Cell {
            pitch: 90.0,
            ..numbered(2)
        })],
        ..row("a", 2)
    };
    let mut doc = paged(vec![tall, row("b", 1)], 5);
    assert_eq!(shape(&mut doc), ["a:0-1", "a:1-2", "b:0-1"]);
}

/// A last row higher than the page is set anyway; that page too must know it
/// was the end, so that a row appended later is placed after it.
#[test]
fn a_row_appended_after_an_oversized_end_goes_after_it() {
    let tall = |lines| Row {
        cells: vec![Some(Cell {
            pitch: 90.0,
            ..numbered(lines)
        })],
        ..row("t", lines)
    };
    for lines in [1, 3] {
        let mut kept = paged(vec![row("a", 1), tall(lines)], 5);
        kept.page_count();
        kept.insert_row(2, row("z", 1)).unwrap();
        let mut fresh = paged(vec![row("a", 1), tall(lines), row("z", 1)], 5);
        assert_eq!(fragments(&mut kept), fragments(&mut fresh), "{lines} lines");
        // And gone again: no empty page stays behind.
        kept.remove_row("z").unwrap();
        let mut fresh = paged(vec![row("a", 1), tall(lines)], 5);
        assert_eq!(fragments(&mut kept), fragments(&mut fresh), "{lines} lines");
    }
}

#[test]
fn both_columns_stay_in_step() {
    let two = |id: &str, left, right| Row {
        id: id.into(),
        cells: vec![Some(numbered(left)), Some(numbered(right))],
        ..Row::default()
    };
    let mut doc = paged(vec![two("a", 9, 3), two("b", 1, 1)], 5);
    let pages = fragments(&mut doc);
    let of = |page: &[Fragment]| -> Vec<(String, usize, usize, usize, f32)> {
        page.iter()
            .map(|f| {
                (
                    f.row.clone(),
                    f.column,
                    f.lines.start,
                    f.lines.end,
                    f.rect.y,
                )
            })
            .collect()
    };
    let a = |column, from, to| ("a".to_owned(), column, from, to, 7.0);
    let b = |column| ("b".to_owned(), column, 0, 1, 47.0);
    assert_eq!(of(&pages[0]), [a(0, 0, 5), a(1, 0, 3)]);
    // "b" starts under the longer remainder.
    assert_eq!(of(&pages[1]), [a(0, 5, 9), b(0), b(1)]);

    // The right column could not leave two lines: the row waits as a whole.
    let mut doc = paged(vec![two("a", 3, 3), two("b", 5, 3)], 5);
    assert_eq!(shape(&mut doc), ["a:0-3", "b:0-5"]);
    let pages = fragments(&mut doc);
    assert_eq!(pages[1].len(), 2);
}

fn boxed(id: &str, height: f32) -> Row {
    Row {
        id: id.into(),
        height: Some(height),
        ..Row::default()
    }
}

/// A box as (row, x, y, width, height).
type Placed = (String, f32, f32, f32, f32);

fn boxes(doc: &mut Document) -> Vec<Vec<Placed>> {
    (0..doc.page_count())
        .map(|i| {
            let page = doc.page(i).expect("page");
            page.boxes
                .iter()
                .map(|b| {
                    let r = b.rect;
                    (b.row.clone(), r.x, r.y, r.width, r.height)
                })
                .collect()
        })
        .collect()
}

#[test]
fn a_box_moves_on_when_it_does_not_fit() {
    let mut doc = paged(vec![row("a", 2), boxed("img", 40.0), row("b", 1)], 5);
    assert_eq!(shape(&mut doc), ["a:0-2", "b:0-1"]);
    let img = |x, y| ("img".to_owned(), x, y, 100.0, 40.0);
    assert_eq!(boxes(&mut doc), [vec![], vec![img(10.0, 7.0)]]);
    // Under the box.
    assert_eq!(doc.page(1).unwrap().fragments[0].rect.y, 47.0);
    assert_eq!((doc.page_of("a"), doc.page_of("img")), (Some(0), Some(1)));

    // Kept with the row after it, and a heading kept with the box.
    let heading = Row {
        keep_with_next: true,
        ..row("h", 1)
    };
    let image = Row {
        keep_with_next: true,
        ..boxed("img", 20.0)
    };
    let mut doc = paged(vec![row("a", 2), heading, image, row("b", 2)], 5);
    assert_eq!(shape(&mut doc), ["a:0-2", "h:0-1 b:0-2"]);
    assert_eq!(boxes(&mut doc)[1].len(), 1);
}

#[test]
fn a_box_fills_a_page_of_its_own_or_more() {
    // A blank page: a box as high as the text area that starts a page.
    let blank = Row {
        break_before: BreakBefore::Page,
        ..boxed("blank", 50.0)
    };
    let mut doc = paged(vec![row("a", 1), blank, row("b", 1)], 5);
    assert_eq!(shape(&mut doc), ["a:0-1", "", "b:0-1"]);
    assert_eq!(boxes(&mut doc)[1].len(), 1);
    // Higher than the page: it is set anyway and alone.
    let mut doc = paged(vec![row("a", 1), boxed("img", 90.0), row("b", 1)], 5);
    assert_eq!(shape(&mut doc), ["a:0-1", "", "b:0-1"]);
    assert_eq!(boxes(&mut doc)[1][0].4, 90.0);
    // On the endless page it takes its height in the galley.
    doc.set_pages(None);
    assert_eq!(doc.row_rect("img"), Some((10.0, 90.0)));
    assert_eq!(
        boxes(&mut doc),
        [[("img".to_owned(), 0.0, 10.0, 100.0, 90.0)]]
    );
    assert_eq!(doc.hit(5.0, 50.0), None);
}

#[test]
fn a_row_without_text_has_no_height_on_pages() {
    let spaced = |row: Row| Row {
        before: 4.0,
        after: 4.0,
        ..row
    };
    let empty = spaced(row("e", 0));
    let rows = vec![spaced(row("a", 1)), empty, spaced(row("b", 1))];
    let mut doc = paged(rows, 5);
    let tops: Vec<(f32, f32)> = fragments(&mut doc)[0]
        .iter()
        .map(|f| (f.rect.y, f.rect.height))
        .collect();
    // Its spacing stays: 4 before it and 4 after.
    assert_eq!(tops, [(7.0, 10.0), (21.0, 0.0), (25.0, 10.0)]);
    let (page, caret) = doc.caret_on_page(&Position::new("e", 0, 0)).unwrap();
    assert_eq!((page, caret.y), (0, 21.0));
    // The editor's endless page keeps a line to type on.
    doc.set_pages(None);
    assert_eq!(doc.row_rect("e").unwrap().1, 18.0);
    // Beside a filled cell it does not matter.
    let beside = Row {
        cells: vec![Some(numbered(0)), Some(numbered(2))],
        ..row("x", 0)
    };
    let mut doc = paged(vec![beside], 5);
    let heights: Vec<f32> = fragments(&mut doc)[0]
        .iter()
        .map(|f| f.rect.height)
        .collect();
    assert_eq!(heights, [10.0, 20.0]);
}

#[test]
fn the_first_page_can_have_another_number() {
    let mut doc = paged(vec![row("a", 6)], 5);
    doc.set_pages(Some(PageSpec {
        first: 2,
        ..spec(5)
    }));
    let numbers: Vec<usize> = (0..2).map(|i| doc.page(i).unwrap().number).collect();
    assert_eq!(numbers, [2, 3]);
    // Page 2 is a left page: the outside margin on its left.
    let pages = fragments(&mut doc);
    assert_eq!((pages[0][0].rect.x, pages[1][0].rect.x), (10.0, 20.0));
    // A right page is wanted and the first one is a left one.
    let right = Row {
        break_before: BreakBefore::Right,
        ..row("a", 1)
    };
    let mut doc = paged(vec![right], 5);
    doc.set_pages(Some(PageSpec {
        first: 2,
        ..spec(5)
    }));
    assert_eq!(shape(&mut doc), ["", "a:0-1"]);
    assert_eq!(doc.page_of("a"), Some(1));
}

#[test]
fn glyphs_say_what_they_stand_for() {
    let labelled = Cell {
        hyphenate: true,
        lang: "en".into(),
        runs: vec![
            Run {
                text: "Priest: ".into(),
                weight: 600,
                color: "accent".into(),
                decoration: true,
                ..Run::default()
            },
            Run {
                text: "incomprehensibility".into(),
                weight: 400,
                color: "base".into(),
                ..Run::default()
            },
        ],
        ..numbered(1)
    };
    let rows = vec![Row {
        id: "a".into(),
        cells: vec![Some(labelled)],
        ..Row::default()
    }];
    let mut doc = paged(rows, 20);
    doc.set_columns(vec![Column {
        x: 0.0,
        width: 40.0,
    }]);
    let (_, view) = doc.page_view(0).remove(0);
    assert!(view.lines.len() > 2, "breaks inside the word");
    let mut said = String::new();
    let mut last = None;
    for run in &view.runs {
        for glyph in &run.glyphs {
            let range = glyph.from as usize..glyph.to as usize;
            if last != Some(range.clone()) {
                said.push_str(&run.text[range.clone()]);
                last = Some(range);
            }
        }
    }
    assert!(said.starts_with("Priest: "), "{said}");
    // Added hyphens are soft ones: a reader joins the word again.
    let word = said.strip_prefix("Priest: ").unwrap();
    let joined = word.replace('\u{ad}', "");
    assert_eq!(joined, "incomprehensibility");
    assert!(word.contains('\u{ad}') && !word.contains('-'), "{said}");
}

#[test]
fn margins_mirror_and_pointer_and_caret_follow_the_pages() {
    let mut doc = paged(vec![row("a", 9)], 5);
    let pages = fragments(&mut doc);
    // Inside margin on the left of a right page, outside on a left one.
    assert_eq!((pages[0][0].rect.x, pages[1][0].rect.x), (20.0, 10.0));
    // "1\n…\n9": two units of text a line.
    // A line break at a line's end is not part of it.
    assert_eq!((pages[0][0].start, pages[0][0].end), (0, 9));
    assert_eq!((pages[1][0].start, pages[1][0].end), (10, 17));

    let at = Position::new("a", 0, 12);
    let (page, caret) = doc.caret_on_page(&at).unwrap();
    assert_eq!((page, caret.y, caret.height), (1, 17.0, 10.0));
    assert_eq!(
        doc.hit_page(1, caret.x + 0.1, caret.y + 5.0),
        Some(at.clone())
    );
    // Below the last line, and above the first: the nearest line of that page.
    assert_eq!(doc.hit_page(0, 0.0, 500.0).unwrap().offset, 8);
    assert_eq!(doc.hit_page(1, 0.0, 0.0).unwrap().offset, 10);
    assert_eq!(doc.hit_page(2, 0.0, 0.0), None);

    let marks = doc.selection_on_pages(&Position::new("a", 0, 6), &at);
    let pages_of: Vec<usize> = marks.iter().map(|(page, _)| *page).collect();
    assert_eq!(pages_of, [0, 0, 1], "lines 4, 5 and 6");

    // Drawn pieces lie where their fragment says.
    for page in 0..2 {
        let drawn = doc.page_view(page);
        assert_eq!(drawn.len(), 1);
        let (fragment, view) = &drawn[0];
        assert_eq!(view.lines.len(), fragment.lines.len());
        for piece in &view.pieces {
            let baseline = view.y + piece.baseline;
            assert!(
                baseline > fragment.rect.y && baseline <= fragment.rect.y + fragment.rect.height
            );
        }
    }
}

#[test]
fn one_endless_page_is_the_galley() {
    let mut doc = common::document(common::fixture("ostergebete"), 800.0, false);
    assert_eq!(doc.page_count(), 1);
    let page = doc.page(0).unwrap();
    let first = &page.fragments[0];
    let cell = doc.cell_view(&first.row, first.column).unwrap();
    assert_eq!((first.rect.x, first.rect.y), (cell.x, cell.y));
    assert_eq!(first.lines, 0..cell.lines.len());
}

/// What holds for any document on pages: every line once and in order, nothing
/// under the bottom margin, no page without content but the blank ones.
fn check(doc: &mut Document, spec: PageSpec, name: &str) {
    doc.layout_all();
    let pages = fragments(doc);
    let bottom = spec.height - spec.margin_bottom;
    let mut set: HashMap<(String, usize), usize> = HashMap::new();
    let mut last_row = 0;
    for (number, page) in pages.iter().enumerate() {
        for b in &doc.page(number).unwrap().boxes {
            let end = b.rect.y + b.rect.height;
            assert!(
                end <= bottom + 0.02 || b.rect.y <= spec.margin_top + 0.02,
                "{name}: box {} under the margin",
                b.row
            );
        }
        let mut floor: HashMap<usize, f32> = HashMap::new();
        for f in page {
            let index = doc.row_index(&f.row).unwrap();
            assert!(
                index >= last_row,
                "{name}: rows out of order on page {number}"
            );
            last_row = index;
            let next = set.entry((f.row.clone(), f.column)).or_default();
            assert_eq!(f.lines.start, *next, "{name}: {} lost or doubled", f.row);
            *next = f.lines.end;
            assert!(
                f.rect.y + f.rect.height <= bottom + 0.02 || f.lines.len() == 1,
                "{name}: page {number} {} ends at {} of {bottom}",
                f.row,
                f.rect.y + f.rect.height
            );
            assert!(
                f.rect.y >= spec.margin_top - 0.02,
                "{name}: above the margin"
            );
            let floor = floor.entry(f.column).or_insert(0.0);
            assert!(
                f.rect.y >= *floor - 0.02,
                "{name}: overlap on page {number}"
            );
            *floor = f.rect.y + f.rect.height;
        }
    }
    for index in 0..doc.row_count() {
        let id = doc.row_id(index).unwrap().to_owned();
        for column in 0..doc.columns().len() {
            if let Some(count) = doc.line_count(&id, column) {
                assert_eq!(set.get(&(id.clone(), column)), Some(&count), "{name}: {id}");
            }
        }
    }
}

/// A5 in pt; the fixtures are set in CSS px, which only makes the pages shorter.
fn a5() -> PageSpec {
    PageSpec::default()
}

fn on_a5(mut input: DocumentInput) -> Document {
    // Print-like rules on what the fixtures call headings.
    for row in &mut input.rows {
        row.keep_with_next = row.marker.is_some();
    }
    let count = input.rows[0].cells.len();
    let width = a5().text_width();
    let columns = common::columns(width, count);
    let mut doc = Document::new(common::fonts(false), columns);
    doc.set_input(input).unwrap();
    doc.set_pages(Some(a5()));
    doc
}

#[test]
fn whole_prayers_lose_no_line() {
    let fixtures = [
        "tropar-prokopios",
        "ostergebete",
        "dankgebete",
        "church-slavonic",
    ];
    for name in fixtures {
        check(&mut on_a5(common::fixture(name)), a5(), name);
    }
    check(&mut on_a5(common::long(78)), a5(), "1170 rows");
}

/// Numbers that repeat from run to run.
struct Random(u64);

impl Random {
    fn below(&mut self, n: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1);
        (self.0 >> 33) as usize % n.max(1)
    }
}

fn random_row(random: &mut Random, id: usize) -> Row {
    let flags = random.below(12);
    let mut row = Row {
        id: format!("r{id}"),
        before: random.below(3) as f32 * 4.0,
        after: random.below(3) as f32 * 5.0,
        keep_with_next: flags < 3,
        keep_together: flags == 3,
        break_before: match flags {
            4 => BreakBefore::Page,
            5 if random.below(2) == 0 => BreakBefore::Right,
            _ => BreakBefore::None,
        },
        cells: vec![
            Some(numbered(1 + random.below(9))),
            (random.below(5) > 0).then(|| numbered(1 + random.below(9))),
        ],
        ..Row::default()
    };
    // Now and then an empty cell, a box, or a line higher than a page.
    if random.below(6) == 0 {
        row.cells = vec![Some(numbered(0)), None];
    }
    if random.below(10) == 0 {
        row.height = Some(random.below(12) as f32 * 9.0);
        row.cells = Vec::new();
    }
    if random.below(10) == 0
        && let Some(Some(cell)) = row.cells.first_mut()
    {
        cell.pitch = 90.0;
    }
    row
}

#[test]
fn pages_after_an_edit_are_those_of_a_fresh_cut() {
    let mut random = Random(7);
    let mut rows: Vec<Row> = (0..60).map(|i| random_row(&mut random, i)).collect();
    let mut kept = paged(rows.clone(), 8);
    let mut next = rows.len();
    for step in 0..600 {
        let at = random.below(rows.len());
        match random.below(6) {
            0 if rows[at].height.is_none() => {
                let cell = numbered(1 + random.below(12));
                rows[at].cells[0] = Some(cell.clone());
                let id = rows[at].id.clone();
                kept.set_cell(&id, 0, Some(cell)).unwrap();
            }
            1 => {
                let row = random_row(&mut random, next);
                next += 1;
                rows.insert(at, row.clone());
                kept.insert_row(at, row).unwrap();
            }
            2 if rows.len() > 2 => {
                let gone = rows.remove(at);
                kept.remove_row(&gone.id).unwrap();
            }
            3 => {
                let mut row = random_row(&mut random, next);
                next += 1;
                row.id = rows[at].id.clone();
                rows[at] = row.clone();
                kept.replace_row(row).unwrap();
            }
            4 => {
                let row = random_row(&mut random, next);
                next += 1;
                rows.push(row.clone());
                kept.insert_row(kept.row_count(), row).unwrap();
            }
            _ => {
                let to = random.below(rows.len());
                let row = rows.remove(at);
                kept.move_row(&row.id, to).unwrap();
                rows.insert(to, row);
            }
        }
        // Sometimes several edits come before the pages are asked for.
        if random.below(4) == 0 {
            continue;
        }
        let mut fresh = paged(rows.clone(), 8);
        assert_eq!(fragments(&mut kept), fragments(&mut fresh), "step {step}");
        assert_eq!(boxes(&mut kept), boxes(&mut fresh), "step {step}");
        if step % 50 == 0 {
            check(&mut kept, spec(8), "random");
        }
    }
}

#[test]
fn a_letter_typed_cuts_one_page_again() {
    let mut rows: Vec<Row> = (0..200).map(|i| row(&format!("r{i}"), 3)).collect();
    let mut doc = paged(rows.clone(), 9);
    assert_eq!(doc.paginate(), 67);
    assert_eq!(doc.paginate(), 0);
    let mut cell = numbered(3);
    cell.runs[0].text.push('0');
    rows[0].cells[0] = Some(cell.clone());
    doc.set_cell("r0", 0, Some(cell)).unwrap();
    assert_eq!(doc.paginate(), 1);
    // A row more moves everything: all pages from there on are cut.
    doc.insert_row(0, row("new", 3)).unwrap();
    assert!(doc.paginate() > 60);
    // At the end only the last page.
    doc.insert_row(doc.row_count(), row("end", 3)).unwrap();
    assert!(doc.paginate() <= 2);
}

#[test]
fn the_row_typed_in_keeps_its_line_while_it_is_blank() {
    let empty = Row {
        cells: vec![Some(Cell {
            runs: vec![Run::default()],
            ..numbered(1)
        })],
        ..row("r1", 1)
    };
    let mut document = paged(vec![row("r0", 1), empty, row("r2", 1)], 5);
    let top =
        |d: &mut Document, id: &str| d.caret_on_page(&Position::new(id, 0, 0)).expect("caret").1;
    assert_eq!(top(&mut document, "r2").y, top(&mut document, "r1").y);
    document.hold_blank(Some("r1"));
    let held = top(&mut document, "r1");
    assert!(top(&mut document, "r2").y >= held.y + held.height - 0.1);
    document.hold_blank(None);
    assert_eq!(top(&mut document, "r2").y, top(&mut document, "r1").y);
}

#[test]
fn queries_of_one_cell_work_across_pages() {
    let mut document = paged(vec![row("r0", 8)], 5);
    let end = Position::new("r0", 0, document.cell_text("r0", 0).expect("text").len());
    assert_eq!(document.line_of(&end), Some((7, 8)));
    let x = document.goal_x(&end).expect("x");
    let third = document.hit_line("r0", 0, 2, x).expect("line");
    assert_eq!(third.offset, 5);
    // A point above the page's piece: that piece's first line, not the cell's start.
    let (page, rect) = document.caret_on_page(&end).expect("caret");
    assert_eq!(page, 1);
    let at = document.hit_cell(1, "r0", 0, rect.x, 0.0).expect("hit");
    assert!(at.offset > 0 && at.offset < end.offset);
    // Below the last piece: the end. A page without the cell before it: the start.
    assert_eq!(
        document
            .hit_cell(1, "r0", 0, 0.0, 999.0)
            .expect("hit")
            .offset,
        end.offset
    );
    assert_eq!(
        document.hit_cell(0, "r0", 0, 0.0, 0.0).expect("hit").offset,
        0
    );
}

#[test]
fn pages_stop_at_the_limit_and_come_back() {
    let rows: Vec<Row> = (0..MAX_PAGES + 50)
        .map(|i| row(&i.to_string(), 1))
        .collect();
    let mut doc = paged(rows, 1);
    assert_eq!(doc.page_count(), MAX_PAGES);
    // Few rows again: every one is paged.
    let rows: Vec<Row> = (MAX_PAGES..MAX_PAGES + 50)
        .map(|i| row(&i.to_string(), 1))
        .collect();
    doc.set_input(DocumentInput {
        version: INPUT_VERSION,
        rows,
    })
    .expect("input");
    assert_eq!(doc.page_count(), 50);
    assert!(doc.page_of(&(MAX_PAGES + 49).to_string()).is_some());
}
