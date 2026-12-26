//! Typing on the print view's pages: the same model on a book.

use std::collections::HashSet;
use std::sync::{Arc, OnceLock};

use prayer_editor::model::{Editor, Mods, Out};
use prayer_editor::paper::typed_cell;
use prayer_editor::protocol::{Run, RunKind};
use prayer_pdf::PrintInput;
use prayer_typeset::{FontStore, Look, StyledCell, StyledSpan};

fn fonts() -> Arc<FontStore> {
    static STORE: OnceLock<Arc<FontStore>> = OnceLock::new();
    STORE
        .get_or_init(|| {
            let mut store = FontStore::new();
            store.add_dir(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../../../packages/typeset/fonts"
            ));
            Arc::new(store)
        })
        .clone()
}

/// The crate's print fixture, and the ids of its Blocks that have text.
fn input() -> PrintInput {
    let text = include_str!("../../../../crates/prayer-pdf/tests/fixtures/ostergebete.print.json");
    serde_json::from_str(text).expect("json")
}

fn editor(input: PrintInput) -> Editor {
    let mut editor = Editor::pages(fonts(), true);
    let columns: Vec<String> = (0..input.columns.len())
        .map(|i| format!("de::{i}"))
        .collect();
    editor
        .update_pages("one", &columns, &columns, &HashSet::new(), input)
        .expect("laid out");
    editor
}

#[test]
fn the_pages_take_the_keys_of_the_text() {
    let mut editor = editor(input());
    let order: Vec<String> = editor.order().to_vec();
    assert!(!order.iter().any(|id| id == "@title"));
    let row = order[1].clone();
    let text = editor.doc.cell_text(&row, 0).expect("text").to_owned();
    editor.focus_cell(&row, "de::0", -1, -1);
    editor.text_input("!");
    assert_eq!(editor.doc.cell_text(&row, 0), Some(&*format!("{text}!")));
    // The input the app sends next still has the old text: what is typed stays.
    let same = input();
    editor
        .update_pages(
            "one",
            &["de::0".into(), "de::1".into()][..same.columns.len()],
            &[],
            &HashSet::new(),
            same,
        )
        .expect("laid out");
    assert_eq!(editor.doc.cell_text(&row, 0), Some(&*format!("{text}!")));
    editor.take();
    assert!(editor.key("Enter", Mods::default()));
    let out = editor.take();
    assert!(
        out.iter()
            .any(|o| matches!(o, Out::Split(r) if r.row == row))
    );
}

#[test]
fn down_crosses_a_page_break_and_the_blank_row_keeps_its_line() {
    let mut small = input();
    // Pages a few lines high.
    small.page.height = small.page.margin_top + small.page.margin_bottom + 60.0;
    let mut editor = editor(small);
    let order: Vec<String> = editor.order().to_vec();
    editor.focus_cell(&order[0], "de::0", 0, 0);
    let mut pages = vec![editor.caret_on_page().expect("caret").0];
    for _ in 0..40 {
        editor.key("ArrowDown", Mods::default());
        pages.push(editor.caret_on_page().expect("caret").0);
    }
    assert!(pages.windows(2).all(|w| w[1] >= w[0]));
    assert!(pages.last() > pages.first());

    let row = order[1].clone();
    editor.focus_cell(&row, "de::0", 0, -1);
    editor.key(
        "a",
        Mods {
            platform: true,
            ..Mods::default()
        },
    );
    editor.key(
        "Backspace",
        Mods {
            alt: true,
            ..Mods::default()
        },
    );
    assert_eq!(editor.doc.cell_text(&row, 0), Some(""));
    let (_, caret) = editor.caret_on_page().expect("a caret on a blank row");
    assert!(caret.height > 0.0);
}

fn run(v: &str) -> Run {
    Run {
        t: RunKind::Text,
        v: v.to_owned(),
    }
}

#[test]
fn typing_keeps_the_hyphenation_it_left_alone() {
    let look = Look {
        lang: "de".into(),
        font: "Source Serif 4".into(),
        size: 10.0,
        pitch: 14.0,
        hyphenate: true,
        ..Look::default()
    };
    let printed = StyledCell {
        look,
        spans: vec![StyledSpan {
            // "Auf-er-ste-hung und Le-ben"
            text: "Auferstehung und Leben".into(),
            note: false,
            breaks: vec![3, 5, 8, 19],
        }],
        speaker: None,
    };
    let breaks = |text: &str| typed_cell(&printed, &[run(text)]).runs[0].breaks.clone();
    assert_eq!(breaks("Auferstehung und Leben"), [3, 5, 8, 19]);
    // A letter typed in the middle: before it they stay, after it they move on.
    assert_eq!(breaks("Auferstehung uund Leben"), [3, 5, 8, 20]);
    assert_eq!(breaks("Die Auferstehung und Leben"), [7, 9, 12, 23]);
    // A break touching what changed is dropped until the next commit.
    assert_eq!(breaks("Aufstehung und Leben"), [6, 17]);
}

/// An input method, or a dead key, on the pages: its marked text shows where it
/// will go and is inserted once, or not at all.
#[test]
fn composition_is_shown_on_the_pages_and_then_inserted() {
    let mut editor = editor(input());
    let row = editor.order()[1].clone();
    let text = editor.doc.cell_text(&row, 0).expect("text").to_owned();
    editor.focus_cell(&row, "de::0", 0, 0);
    editor.take();
    editor.composition(true, "´");
    assert_eq!(editor.doc.cell_text(&row, 0), Some(&*format!("´{text}")));
    editor.composition(false, "");
    assert_eq!(editor.doc.cell_text(&row, 0), Some(&*text));
    editor.composition(true, "´");
    editor.text_input("é");
    editor.composition(false, "");
    assert_eq!(editor.doc.cell_text(&row, 0), Some(&*format!("é{text}")));
}
