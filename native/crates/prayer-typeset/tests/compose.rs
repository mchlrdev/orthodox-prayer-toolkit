//! The text rules: styled runs to cells.

mod common;

use prayer_typeset::{Around, Cell, Look, RunStyle, Span, compose, leading_initial};

const FIXTURES: [&str; 5] = [
    "tropar-prokopios",
    "ostergebete",
    "dankgebete",
    "church-slavonic",
    "arabic",
];

/// The documents the other tests set. `UPDATE_FIXTURES=1 cargo test` rewrites
/// them after a wanted change.
#[test]
fn the_fixtures_are_what_compose_makes_of_the_prayers() {
    for name in FIXTURES {
        let made = common::prayer_document(&common::looks(name));
        if std::env::var_os("UPDATE_FIXTURES").is_some() {
            let path = common::manifest().join(format!("tests/fixtures/{name}.doc.json"));
            let json = serde_json::to_string(&made).expect("json");
            std::fs::write(path, json + "\n").expect("write");
        }
        let kept = common::fixture(name);
        assert_eq!(made.rows.len(), kept.rows.len(), "{name}");
        for (made, kept) in made.rows.iter().zip(&kept.rows) {
            assert_eq!(made, kept, "{name} {}", made.id);
        }
    }
}

fn look() -> Look {
    Look {
        run: RunStyle {
            weight: 400,
            color: "base".into(),
            ..RunStyle::default()
        },
        note_color: "accent".into(),
        initial_color: Some("accent".into()),
        ..Look::default()
    }
}

fn span(text: &str) -> Span<'_> {
    Span {
        text,
        ..Span::default()
    }
}

fn note(text: &str) -> Span<'_> {
    Span {
        note: true,
        ..span(text)
    }
}

fn parts(cell: &Cell) -> Vec<(&str, &str)> {
    cell.runs
        .iter()
        .map(|r| (r.text.as_str(), r.color.as_str()))
        .collect()
}

#[test]
fn the_initial_is_the_first_letter_of_the_first_line() {
    let made = |spans: &[Span]| compose(&look(), spans.iter().copied(), Around::default());
    let after_note = made(&[note("(leise) "), span("Amen")]);
    assert_eq!(
        parts(&after_note),
        [("(leise) ", "accent"), ("A", "accent"), ("men", "base")]
    );
    // A quotation mark, a digit, or a letter only on the next line: none.
    for spans in [
        &[span("„Amen“")][..],
        &[span("3 mal"), span("\n"), span("Amen")],
        &[span(""), note("(still)\n"), span("Amen")],
    ] {
        assert!(
            made(spans)
                .runs
                .iter()
                .all(|r| r.color == "base" || r.text.starts_with('('))
        );
    }
    assert_eq!(leading_initial("а\u{300}\u{483}м"), "а\u{300}\u{483}");
    assert_eq!(leading_initial("\u{300}a"), "");
}

#[test]
fn an_empty_cell_keeps_the_style_of_typed_text() {
    let cell = compose(&look(), [], Around::default());
    assert_eq!(parts(&cell), [("", "base")]);
}

#[test]
fn a_printed_speaker_and_the_note_style_are_their_own() {
    let style = |color: &str, italic| RunStyle {
        weight: 600,
        color: color.into(),
        italic,
        ..RunStyle::default()
    };
    let look = Look {
        speaker: Some(style("accent", false)),
        note: Some(style("grey", true)),
        ..look()
    };
    let around = Around {
        speaker: Some("Priester:"),
        ..Around::default()
    };
    let cell = compose(&look, [span("Friede"), note(" (leise)")], around);
    assert_eq!(cell.source_text(), "Friede (leise)");
    assert_eq!(cell.runs[0].text, "Priester: ");
    assert!(cell.runs[0].decoration);
    assert_eq!(cell.runs[1].text, "F");
    let last = cell.runs.last().unwrap();
    assert_eq!((last.italic, last.color.as_str()), (true, "grey"));
    // The label alone still leaves a run for typed text.
    let empty = compose(&look, [], around);
    assert_eq!(parts(&empty), [("Priester: ", "accent"), ("", "base")]);
}

#[test]
fn hyphenation_points_follow_their_text_past_the_initial() {
    let spans = [Span {
        breaks: &[1, 3, 5],
        ..span("милости")
    }];
    let cell = compose(&look(), spans, Around::default());
    assert_eq!(cell.runs[0].breaks, Vec::<u32>::new());
    assert_eq!(cell.runs[1].breaks, [2, 4]);
}
