//! What keys, pointer and input method do, without a screen.


mod common;

use common::fonts;
use prayer_editor::model::{Editor, Mods, Out};
use prayer_editor::protocol::{
    CellStyle, Geometry, Padding, RowData, Run, RunKind, RunStyle, Setup, Update,
};
use prayer_editor::spell::Answer;

fn text(v: &str) -> Vec<Run> {
    vec![Run {
        t: RunKind::Text,
        v: v.into(),
    }]
}

fn row(id: &str, left: &str, right: &str) -> RowData {
    RowData {
        id: id.into(),
        kind: "verse".into(),
        line_mode: true,
        label: "Verse".into(),
        cells: vec![text(left), text(right)],
        ..RowData::default()
    }
}

fn editor(rows: Vec<RowData>) -> Editor {
    let style = CellStyle {
        lang: "de".into(),
        font: "Source Serif 4".into(),
        size: 16.0,
        pitch: 24.0,
        run: RunStyle {
            weight: 400,
            color: "base".into(),
            ..RunStyle::default()
        },
        note_color: "accent".into(),
        ..CellStyle::default()
    };
    let mut editor = Editor::new(fonts(), true);
    let order = rows.iter().map(|r| r.id.clone()).collect();
    editor.update(Update {
        setup: Some(Setup {
            columns: vec!["de::a".into(), "en::a".into()],
            names: vec!["de a".into(), "en a".into()],
            styles: [("verse".to_owned(), vec![style.clone(), style])].into(),
        }),
        geometry: Some(Geometry {
            split: true,
            row_left: 36.0,
            row_width: 800.0,
            column_width: 400.0,
            cells: vec![
                Padding {
                    padding_left: 12.0,
                    padding_right: 32.0,
                },
                Padding {
                    padding_left: 32.0,
                    padding_right: 12.0,
                },
            ],
        }),
        order: Some(order),
        rows,
        ..Update::default()
    });
    editor.take();
    editor
}

fn sample() -> Editor {
    editor(vec![
        row("a", "Heiliger Gott, heiliger Starker", "Holy God"),
        row("b", "erbarme dich unser.", "have mercy"),
        row("c", "", ""),
    ])
}

fn key(e: &mut Editor, name: &str, m: Mods) -> Vec<Out> {
    e.key(name, m);
    e.take()
}

const NONE: Mods = Mods {
    shift: false,
    control: false,
    alt: false,
    platform: false,
};
const SHIFT: Mods = Mods {
    shift: true,
    ..NONE
};
const CMD: Mods = Mods {
    platform: true,
    ..NONE
};
const ALT: Mods = Mods { alt: true, ..NONE };

fn head(e: &Editor) -> (String, usize, usize) {
    let a = e.active.as_ref().expect("a cell");
    (a.row.clone(), a.column, a.head)
}

fn typed(e: &Editor) -> String {
    e.active.as_ref().expect("a cell").buffer.text().to_owned()
}

fn committed(out: &[Out]) -> Option<String> {
    out.iter().find_map(|o| match o {
        Out::Commit { runs, .. } => Some(runs.iter().map(|r| r.v.as_str()).collect()),
        _ => None,
    })
}

#[test]
fn typing_commits_after_the_pause_only() {
    let mut e = sample();
    e.focus_cell("b", "de::a", -1, -1);
    e.text_input(" Amen");
    let out = e.take();
    assert!(out.contains(&Out::Uncommitted(true)));
    assert!(committed(&out).is_none());
    let generation = e.idle_generation;
    e.text_input(".");
    e.idle(generation);
    assert!(committed(&e.take()).is_none(), "typed since: not yet");
    e.idle(e.idle_generation);
    assert_eq!(
        committed(&e.take()).as_deref(),
        Some("erbarme dich unser. Amen.")
    );
}

#[test]
fn pasted_control_characters_go_and_a_vertical_tab_breaks_the_line() {
    let mut e = sample();
    e.focus_cell("c", "de::a", -1, -1);
    e.paste("Uno\u{b}Due\u{1}\u{c}\u{1f}\tTre");
    assert_eq!(typed(&e), "Uno\nDue\tTre");
}

#[test]
fn leaving_a_cell_commits_without_empty_lines() {
    let mut e = sample();
    e.focus_cell("b", "de::a", -1, -1);
    e.text_input("\n\nAmen");
    e.take();
    e.focus_cell("a", "de::a", 0, 0);
    assert_eq!(
        committed(&e.take()).as_deref(),
        Some("erbarme dich unser.\nAmen")
    );
}

#[test]
fn enter_commits_and_splits_at_the_caret() {
    let mut e = sample();
    e.focus_cell("b", "de::a", 7, 7);
    e.text_input("!");
    e.take();
    let out = key(&mut e, "Enter", NONE);
    assert!(committed(&out).is_some());
    let split = out
        .iter()
        .position(|o| matches!(o, Out::Split(r) if r.start == 8 && r.end == 8));
    let commit = out.iter().position(|o| matches!(o, Out::Commit { .. }));
    assert!(commit < split);
}

#[test]
fn backspace_at_the_start_asks_to_merge_and_delete_at_the_end() {
    let mut e = sample();
    e.focus_cell("b", "de::a", 0, 0);
    let out = key(&mut e, "Backspace", NONE);
    assert!(
        out.iter()
            .any(|o| matches!(o, Out::MergePrevious(c) if c.row == "b"))
    );
    e.focus_cell("b", "de::a", -1, -1);
    let out = key(&mut e, "Delete", NONE);
    assert!(
        out.iter()
            .any(|o| matches!(o, Out::MergeNext(c) if c.row == "b"))
    );
}

#[test]
fn words_lines_and_edges() {
    let mut e = sample();
    e.focus_cell("a", "de::a", 0, 0);
    key(&mut e, "ArrowRight", ALT);
    assert_eq!(head(&e).2, "Heiliger".len());
    key(&mut e, "ArrowRight", CMD);
    assert_eq!(head(&e).2, "Heiliger Gott, heiliger Starker".len());
    key(&mut e, "ArrowLeft", ALT);
    assert_eq!(head(&e).2, "Heiliger Gott, heiliger ".len());
    key(&mut e, "Backspace", ALT);
    assert_eq!(typed(&e), "Heiliger Gott, Starker");
    key(&mut e, "Backspace", CMD);
    assert_eq!(typed(&e), "Starker");
    // Left at the start stays in the cell.
    key(&mut e, "ArrowLeft", NONE);
    assert_eq!(head(&e), ("a".into(), 0, 0));
}

#[test]
fn up_and_down_move_to_the_neighbouring_block_in_the_same_column() {
    let mut e = sample();
    e.focus_cell("a", "en::a", 4, 4);
    key(&mut e, "ArrowDown", NONE);
    let (row, column, at) = head(&e);
    assert_eq!((row.as_str(), column), ("b", 1));
    assert!(at > 0 && at < "have mercy".len(), "{at}");
    key(&mut e, "ArrowUp", NONE);
    assert_eq!(head(&e), ("a".into(), 1, 4));
    key(&mut e, "ArrowUp", NONE);
    assert_eq!(head(&e), ("a".into(), 1, 0), "no block above: to the start");
}

#[test]
fn tab_walks_the_cells() {
    let mut e = sample();
    e.focus_cell("a", "de::a", 0, 0);
    key(&mut e, "Tab", NONE);
    assert_eq!(head(&e), ("a".into(), 1, 0));
    key(&mut e, "Tab", NONE);
    assert_eq!(head(&e), ("b".into(), 0, 0));
    key(&mut e, "Tab", SHIFT);
    assert_eq!(head(&e), ("a".into(), 1, 0));
}

#[test]
fn undo_is_local_while_typing_and_the_sessions_after() {
    let mut e = sample();
    e.focus_cell("b", "de::a", -1, -1);
    e.text_input(" A");
    e.text_input("men");
    e.take();
    let out = key(&mut e, "z", CMD);
    assert_eq!(typed(&e), "erbarme dich unser.");
    assert!(!out.contains(&Out::Undo));
    e.idle(e.idle_generation);
    e.take();
    let out = key(&mut e, "z", CMD);
    assert!(out.contains(&Out::Undo));
}

#[test]
fn after_an_undo_the_caret_is_not_between_a_letter_and_its_accent() {
    let mut e = sample();
    rows_after(&mut e, vec![row("b", "a\u{301}men", "amen")], None);
    undo_from(&mut e, "b", "de::a");
    rows_after(&mut e, vec![row("b", "e\u{301}men", "amen")], None);
    assert_eq!(head(&e), ("b".into(), 0, "e\u{301}".len()));
}

#[test]
fn an_undo_that_brought_no_text_takes_no_later_change_for_its_own() {
    let mut e = sample();
    undo_from(&mut e, "b", "de::a");
    let caret = head(&e);
    // The app's word: nothing was there to take back, or only the layout's.
    e.unfollow();
    rows_after(&mut e, vec![row("a", "Heiliger Gott, heiliger Starker", "Holy Lord God")], None);
    assert_eq!(head(&e), caret);
}

#[test]
fn a_step_the_app_takes_with_the_keys_elsewhere_shows_its_place() {
    let mut e = sample();
    // Never a press into the text.
    e.follow_step();
    let out = rows_after(&mut e, vec![row("b", "erbarme dich unser, Herr.", "have mercy")], None);
    assert!(out.contains(&Out::RevealCaret));
    assert_eq!(head(&e), ("b".into(), 0, "erbarme dich unser, Herr".len()));
}

#[test]
fn composition_is_shown_and_then_inserted() {
    let mut e = sample();
    e.focus_cell("b", "de::a", 0, 0);
    e.composition(true, "´");
    assert_eq!(typed(&e), "erbarme dich unser.");
    assert_eq!(e.doc.cell_text("b", 0), Some("´erbarme dich unser."));
    e.text_input("é");
    e.composition(false, "");
    assert_eq!(typed(&e), "éerbarme dich unser.");
    assert_eq!(e.doc.cell_text("b", 0), Some("éerbarme dich unser."));
}

#[test]
fn clicks_select_character_word_and_line() {
    let mut e = sample();
    e.focused = false;
    let caret = {
        e.focus_cell("a", "de::a", 2, 2);
        e.caret().expect("caret")
    };
    let y = caret.y + caret.height / 2.0;
    e.press(caret.x, y, 1, false);
    assert_eq!(head(&e).2, 2);
    e.press(caret.x, y, 2, false);
    assert_eq!(e.selection_text(), "Heiliger");
    e.press(caret.x, y, 3, false);
    assert_eq!(e.selection_text(), "Heiliger Gott, heiliger Starker");
    e.press(caret.x, y, 1, false);
    e.drag_to(caret.x + 1000.0, y);
    assert!(e.selection_text().starts_with("iliger"));
}

#[test]
fn an_empty_cell_takes_the_caret_and_text() {
    let mut e = sample();
    e.focus_cell("c", "en::a", -1, -1);
    e.text_input("x");
    assert_eq!(typed(&e), "x");
}

#[test]
fn a_double_click_takes_the_word_under_the_pointer_at_its_edge_too() {
    let mut e = sample();
    e.focus_cell("a", "de::a", 8, 8);
    let caret = e.caret().expect("caret");
    let y = caret.y + caret.height / 2.0;
    // Just left of the boundary: still on the word's last letter.
    e.press(caret.x - 2.0, y, 2, false);
    assert_eq!(e.selection_text(), "Heiliger");
}

/// Marks every occurrence of `word` in the caret's cell, if it is checked.
fn spell(e: &mut Editor, word: &str) -> bool {
    // The English column has no dictionary here.
    let Some(job) = e.unchecked(|lang| (lang == "de").then(|| lang.to_owned())) else {
        return false;
    };
    let misspelled = job
        .text
        .match_indices(word)
        .map(|(at, _)| {
            let start = job.text[..at].encode_utf16().count();
            start..start + word.encode_utf16().count()
        })
        .collect();
    e.checked(Answer { job, misspelled });
    true
}

#[test]
fn only_the_cell_with_the_caret_is_checked_and_marked() {
    let mut e = sample();
    assert!(!spell(&mut e, "Gott"));
    e.focus_cell("a", "de::a", 0, 0);
    assert!(spell(&mut e, "Gott"));
    assert_eq!(e.marks("a", 0), vec![9..13]);
    assert!(e.take_dirty_rows().contains("a"));
    assert!(!spell(&mut e, "Gott"));
    // No dictionary for the column.
    e.focus_cell("a", "en::a", 0, 0);
    assert!(!spell(&mut e, "God"));
    assert!(e.marks("a", 0).is_empty());
    // Back: what was already checked shows at once; gone with the focus.
    e.focus_cell("a", "de::a", 0, 0);
    assert!(!spell(&mut e, "Gott"));
    assert_eq!(e.marks("a", 0), vec![9..13]);
    e.focus_lost();
    assert!(e.marks("a", 0).is_empty());
}

#[test]
fn the_word_being_typed_is_not_marked_until_the_caret_moves() {
    let mut e = sample();
    e.focus_cell("a", "de::a", -1, -1);
    e.text_input(" Wrot");
    spell(&mut e, "Wrot");
    assert!(e.marks("a", 0).is_empty());
    key(&mut e, "ArrowLeft", NONE);
    assert_eq!(e.marks("a", 0).len(), 1);
}

#[test]
fn a_right_click_on_a_marked_word_selects_it_and_names_it() {
    let mut e = sample();
    e.focus_cell("a", "de::a", 0, 0);
    spell(&mut e, "Gott");
    let area = e.rects("a", 0, 9..13)[0];
    let (_, in_text, word) = e.context(area.x + 2.0, area.y + area.height / 2.0).unwrap();
    assert!(in_text);
    assert_eq!(word.as_deref(), Some("Gott"));
    assert_eq!(e.selection_text(), "Gott");
}

#[test]
fn a_right_click_puts_the_caret_under_the_pointer_without_selecting_the_word() {
    let mut e = sample();
    e.focus_cell("a", "de::a", 0, 0);
    let area = e.rects("a", 0, 9..13)[0];
    let (_, in_text, word) = e.context(area.x + 2.0, area.y + area.height / 2.0).unwrap();
    assert!(in_text);
    assert_eq!(word, None);
    let a = e.active.as_ref().expect("a cell");
    assert!(a.selection().is_empty(), "the word is not selected");
    assert!((9..=13).contains(&a.head), "the caret is under the pointer: {}", a.head);
}

#[test]
fn a_right_click_inside_a_selection_keeps_it() {
    let mut e = sample();
    e.focus_cell("a", "de::a", 0, 5);
    let area = e.rects("a", 0, 0..5)[0];
    let (_, _, word) = e.context(area.x + 1.0, area.y + area.height / 2.0).unwrap();
    assert_eq!(word, None);
    assert_eq!(e.selection_text(), "Heili");
}

#[test]
fn a_note_toggle_names_the_selection_in_the_apps_content() {
    let mut e = sample();
    e.focus_cell("b", "de::a", -1, -1);
    e.text_input("\n\nAmen");
    // "Amen" after the empty line: bytes 21..25 in the cell, 20..24 in the
    // app's content; focus_cell takes the app's offsets.
    e.focus_cell("b", "de::a", 20, 24);
    assert_eq!(e.selection_text(), "Amen");
    let out = key(&mut e, "m", Mods { shift: true, ..CMD });
    let selection = out.iter().find_map(|o| match o {
        Out::Selection(Some(s)) => Some((s.range.start, s.range.end)),
        _ => None,
    });
    assert_eq!(selection, Some((20, 24)));
    let note = out
        .iter()
        .position(|o| matches!(o, Out::ToggleNote(r) if r.start == 20 && r.end == 24))
        .expect("the note range is in the app's content");
    let commit = out
        .iter()
        .position(|o| matches!(o, Out::Commit { .. }))
        .expect("typed text is committed first");
    assert!(commit < note);
    // The app's follow-up focus(range) lands on the same characters.
    e.focus_cell("b", "de::a", 20, 24);
    assert_eq!(e.selection_text(), "Amen");
}

#[test]
fn a_menu_copy_and_cut_after_empty_lines_take_the_selected_text() {
    let mut e = sample();
    e.focus_cell("b", "de::a", -1, -1);
    e.text_input("\n\nAmen");
    // The app's selection (20..24) is focused again before Copy or Cut.
    e.focus_cell("b", "de::a", 20, 24);
    e.copy();
    assert!(e.take().contains(&Out::Copy("Amen".into())));
    e.focus_cell("b", "de::a", 20, 24);
    e.cut();
    let out = e.take();
    assert!(out.contains(&Out::Copy("Amen".into())));
    assert_eq!(typed(&e), "erbarme dich unser.\n\n");
}

#[test]
fn another_prayer_takes_over_nothing_of_the_one_before() {
    let prayer = |name: &str, left: &str| Update {
        prayer: Some(name.into()),
        order: Some(vec!["a".into()]),
        rows: vec![row("a", left, "")],
        ..Update::default()
    };
    let mut e = sample();
    e.update(prayer("one.json", "Holy God"));
    e.focus_cell("a", "de::a", -1, -1);
    e.text_input("!");
    e.take();

    // The same Block and column ids, another Prayer.
    e.update(prayer("two.json", "Christ is risen"));
    let out = e.take();
    assert!(
        e.active.is_none(),
        "the caret does not stay in a cell of another Prayer"
    );
    let commit = out.iter().find_map(|o| match o {
        Out::Commit {
            prayer,
            runs,
            line_mode,
            ..
        } => Some((prayer.as_str(), runs[0].v.as_str(), *line_mode)),
        _ => None,
    });
    assert_eq!(commit, Some(("one.json", "Holy God!", true)));
    e.focus_cell("a", "de::a", -1, -1);
    assert_eq!(typed(&e), "Christ is risen");
}

/// The caret is at a row; the session's Undo is asked for with nothing typed.
fn undo_from(e: &mut Editor, row: &str, column: &str) {
    e.focus_cell(row, column, -1, -1);
    e.take();
    let out = key(e, "z", CMD);
    assert!(out.contains(&Out::Undo));
    assert!(!out.contains(&Out::Blur), "the cell keeps the keys");
}

fn rows_after(e: &mut Editor, rows: Vec<RowData>, order: Option<&[&str]>) -> Vec<Out> {
    e.update(Update {
        rows,
        order: order.map(|ids| ids.iter().map(|&id| id.to_owned()).collect()),
        ..Update::default()
    });
    e.take()
}

#[test]
fn after_the_sessions_undo_the_caret_goes_where_the_step_changed_the_text() {
    let mut e = sample();
    undo_from(&mut e, "b", "de::a");
    // Another Block and column than the caret was in.
    let out = rows_after(
        &mut e,
        vec![row("a", "Heiliger Gott, heiliger Starker", "Holy Lord God")],
        None,
    );
    assert_eq!(head(&e), ("a".into(), 1, 10));
    assert!(out.contains(&Out::RevealCaret));
    e.text_input("!");
    assert_eq!(e.doc.cell_text("a", 1), Some("Holy Lord !God"));
}

#[test]
fn after_an_undo_that_removes_the_block_the_caret_is_at_the_end_of_the_one_before() {
    let mut e = sample();
    undo_from(&mut e, "b", "de::a");
    rows_after(&mut e, vec![], Some(&["a", "c"]));
    assert_eq!(head(&e), ("a".into(), 0, 31));
}

#[test]
fn a_block_that_comes_back_takes_the_caret() {
    let mut e = sample();
    undo_from(&mut e, "a", "de::a");
    rows_after(&mut e, vec![row("d", "Herr", "Lord")], Some(&["a", "b", "d", "c"]));
    assert_eq!(head(&e), ("d".into(), 0, 4));
}

#[test]
fn typing_after_an_undo_that_changed_no_text_stays_where_it_is() {
    let mut e = sample();
    undo_from(&mut e, "b", "de::a");
    e.text_input("!");
    e.take();
    rows_after(
        &mut e,
        vec![row("a", "Heiliger Gott", "Holy God")],
        None,
    );
    assert_eq!(head(&e), ("b".into(), 0, 20));
}

#[test]
fn split_and_join_leave_other_drawings_alone() {
    let mut e = sample();
    e.take_dirty_rows();
    rows_after(
        &mut e,
        vec![row("a", "Heiliger", "Holy God"), row("d", "Gott", "")],
        Some(&["a", "d", "b", "c"]),
    );
    assert_eq!(e.take_dirty_rows(), ["a".to_owned(), "d".to_owned()].into());
    assert_eq!(e.doc.cell_text("d", 0), Some("Gott"));
    rows_after(
        &mut e,
        vec![row("a", "Heiliger Gott", "Holy God")],
        Some(&["a", "b", "c"]),
    );
    assert_eq!(e.take_dirty_rows(), ["a".to_owned(), "d".to_owned()].into());
    assert_eq!(e.doc.cell_text("d", 0), None);
    assert_eq!(e.doc.cell_text("b", 1), Some("have mercy"));
}
