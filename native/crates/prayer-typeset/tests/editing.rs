//! Edits, undo, resizing and composition give what a fresh document would.

mod common;

use prayer_typeset::{Composition, Document, DocumentInput, Position, Row, View};

fn fresh(input: &DocumentInput, width: f32) -> (View, f32) {
    let mut doc = common::document(input.clone(), width, false);
    doc.layout_all();
    let height = doc.height();
    (doc.view(0.0, height), height)
}

fn shown(doc: &mut Document) -> (View, f32) {
    doc.layout_all();
    let height = doc.height();
    (doc.view(0.0, height), height)
}

/// A small linear congruential generator: the same edits on every run.
struct Random(u64);

impl Random {
    fn below(&mut self, n: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((self.0 >> 33) as usize) % n.max(1)
    }
}

#[test]
fn random_edits_match_a_fresh_document() {
    let mut input = common::long(3);
    let mut width = 800.0;
    let mut doc = common::document(input.clone(), width, false);
    let mut random = Random(7);
    let mut next_id = 0;
    for step in 0..300 {
        let index = random.below(input.rows.len());
        let id = input.rows[index].id.clone();
        match random.below(7) {
            // Type into a cell.
            0 | 1 => {
                let column = random.below(2);
                let Some(cell) = &mut input.rows[index].cells[column] else {
                    continue;
                };
                let run = random.below(cell.runs.len());
                cell.runs[run]
                    .text
                    .push_str([" Amen", "x", "\n", " und"][random.below(4)]);
                doc.set_cell(&id, column, Some(cell.clone())).unwrap();
            }
            // Delete from a cell.
            2 => {
                let column = random.below(2);
                let Some(cell) = &mut input.rows[index].cells[column] else {
                    continue;
                };
                let run = random.below(cell.runs.len());
                cell.runs[run].text.pop();
                doc.set_cell(&id, column, Some(cell.clone())).unwrap();
            }
            3 => {
                let mut row: Row = input.rows[random.below(input.rows.len())].clone();
                next_id += 1;
                row.id = format!("new-{next_id}");
                input.rows.insert(index, row.clone());
                doc.insert_row(index, row).unwrap();
            }
            4 if input.rows.len() > 5 => {
                input.rows.remove(index);
                doc.remove_row(&id).unwrap();
            }
            5 => {
                let to = random.below(input.rows.len());
                let row = input.rows.remove(index);
                input.rows.insert(to, row);
                doc.move_row(&id, to).unwrap();
            }
            _ => {
                width = 500.0 + random.below(6) as f32 * 100.0;
                doc.set_columns(common::columns(width, 2));
                // Only the screen first, as a shell would.
                let top = doc.height() * 0.3;
                doc.layout_range(top, top + 600.0);
            }
        }
        if step % 25 == 24 {
            assert_eq!(shown(&mut doc), fresh(&input, width), "after step {step}");
        }
    }
    assert_eq!(shown(&mut doc), fresh(&input, width));
}

#[test]
fn undo_returns_to_exactly_the_same_setting() {
    let input = common::fixture("ostergebete");
    let mut doc = common::document(input.clone(), 760.0, false);
    let before = shown(&mut doc);
    let row = &input.rows[7];
    let mut cell = row.cells[0].clone().unwrap();
    cell.runs
        .last_mut()
        .unwrap()
        .text
        .push_str(" und noch eine ganze Zeile mehr, damit alles verrutscht");
    doc.set_cell(&row.id, 0, Some(cell)).unwrap();
    assert_ne!(shown(&mut doc), before);
    doc.set_cell(&row.id, 0, row.cells[0].clone()).unwrap();
    assert_eq!(shown(&mut doc), before);
    // And the same for the whole input, as an editor's undo may hand it over.
    doc.set_input(input).unwrap();
    assert_eq!(shown(&mut doc), before);
}

#[test]
fn visible_rows_are_laid_out_first() {
    let input = common::long(20);
    let mut doc = common::document(input.clone(), 800.0, false);
    let view = doc.view(3000.0, 3600.0);
    assert!(
        !view.rows.is_empty() && view.rows.len() < 30,
        "{}",
        view.rows.len()
    );
    let first = view.rows[0].clone();
    assert!(first.top <= 3000.0 && first.top + first.height > 3000.0);
    let mut left = doc.layout_some(0);
    assert!(left > input.rows.len() - 30);
    while left > 0 {
        let next = doc.layout_some(50);
        assert!(next < left);
        left = next;
    }
    assert_eq!(doc.height(), fresh(&input, 800.0).1);
    // Narrower: estimates until laid out, then exact.
    let tall = doc.height();
    doc.set_columns(common::columns(500.0, 2));
    assert!(doc.height() > tall);
    doc.layout_all();
    assert_eq!(doc.height(), fresh(&input, 500.0).1);
}

#[test]
fn a_composition_shows_and_leaves_no_trace() {
    let input = common::fixture("ostergebete");
    let row = input.rows[0].id.clone();
    let mut doc = common::document(input, 760.0, false);
    let before = shown(&mut doc);
    let text = doc.cell_text(&row, 0).unwrap().to_owned();
    // Replace "die" by what the input method shows.
    let composition = |t: &str| Composition {
        row: row.clone(),
        column: 0,
        range: 4..7,
        text: t.into(),
    };
    doc.set_composition(Some(composition("にほ"))).unwrap();
    assert_eq!(
        doc.cell_text(&row, 0).unwrap(),
        text.replacen("die", "にほ", 1)
    );
    let (view, _) = shown(&mut doc);
    let marked: Vec<u32> = view
        .runs
        .iter()
        .filter(|r| r.composing)
        .flat_map(|r| &r.glyphs)
        .map(|g| g.start)
        .collect();
    assert_eq!(marked, [4, 5]);
    // Caret positions count the shown text.
    assert!(
        doc.caret(&Position::new(&row, 0, 6)).unwrap().x
            > doc.caret(&Position::new(&row, 0, 4)).unwrap().x
    );
    // The next step of the composition replaces the committed range again.
    doc.set_composition(Some(composition("日本"))).unwrap();
    assert_eq!(
        doc.cell_text(&row, 0).unwrap(),
        text.replacen("die", "日本", 1)
    );
    doc.set_composition(None).unwrap();
    assert_eq!(shown(&mut doc), before);
}

#[test]
fn composing_into_an_empty_cell_uses_its_style() {
    let input = common::fixture("arabic");
    let mut doc = common::document(input, 760.0, true);
    assert_eq!(doc.cell_text("a1", 0), Some(""));
    let composition = Composition {
        row: "a1".into(),
        column: 0,
        range: 0..0,
        text: "ثلاث".into(),
    };
    doc.set_composition(Some(composition)).unwrap();
    let (view, _) = shown(&mut doc);
    let run = view.runs.iter().find(|r| r.composing).unwrap();
    // The annotation Kind is set in the accent colour.
    assert_eq!(&*run.color, "accent");
}

#[test]
fn rows_and_cells_report_what_is_wrong() {
    let mut doc = common::document(common::fixture("tropar-prokopios"), 700.0, false);
    assert!(doc.set_cell("nope", 0, None).is_err());
    assert!(doc.set_cell("r1", 9, None).is_err());
    assert!(doc.remove_row("nope").is_err());
    assert!(
        doc.insert_row(
            0,
            Row {
                id: "r1".into(),
                ..Row::default()
            }
        )
        .is_err()
    );
    assert!(doc.caret(&Position::new("nope", 0, 0)).is_none());
    doc.set_cell("r1", 1, None).unwrap();
    assert!(doc.caret(&Position::new("r1", 1, 0)).is_none());
    assert!(
        doc.hit(600.0, 5.0).is_some(),
        "the nearest column with a cell"
    );
}

#[test]
fn typing_does_not_grow_the_cache_without_end() {
    let input = common::fixture("tropar-prokopios");
    let mut doc = common::document(input.clone(), 700.0, false);
    let mut cell = input.rows[0].cells[0].clone().unwrap();
    for i in 0..3000 {
        cell.runs[0].text = format!("Ton {i}");
        doc.set_cell("r1", 0, Some(cell.clone())).unwrap();
        doc.layout_all();
    }
    assert!(doc.cached_cells() < 1100, "{}", doc.cached_cells());
}
