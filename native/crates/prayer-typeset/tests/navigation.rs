//! Caret, hit testing and selection.

mod common;

use prayer_typeset::{
    Affinity, Column, Document, DocumentInput, INPUT_VERSION, Movement, Position,
};
use unicode_segmentation::UnicodeSegmentation;

/// Every grapheme boundary of a cell, in UTF-16.
fn boundaries(text: &str) -> Vec<usize> {
    let mut out: Vec<usize> = text
        .grapheme_indices(true)
        .map(|(i, _)| prayer_typeset::utf16_offset(text, i))
        .collect();
    out.push(text.encode_utf16().count());
    out
}

fn cells(doc: &Document, input: &DocumentInput) -> Vec<(String, usize, String)> {
    input
        .rows
        .iter()
        .flat_map(|r| {
            (0..r.cells.len())
                .filter_map(|c| Some((r.id.clone(), c, doc.cell_text(&r.id, c)?.to_owned())))
        })
        .collect()
}

#[test]
fn a_click_on_the_caret_finds_its_position_again() {
    for (name, system) in [
        ("ostergebete", false),
        ("church-slavonic", false),
        ("arabic", true),
    ] {
        let input = common::fixture(name);
        for width in [420.0, 900.0] {
            let mut doc = common::document(input.clone(), width, system);
            for (row, column, text) in cells(&doc, &input) {
                for offset in boundaries(&text) {
                    let position = Position::new(&row, column, offset);
                    let caret = doc.caret(&position).unwrap();
                    let found = doc.hit(caret.x, caret.y + caret.height / 2.0).unwrap();
                    // At a change of direction two offsets share one place.
                    let same = doc.caret(&found).unwrap();
                    assert!(
                        (same.x - caret.x).abs() < 0.6 && (same.y - caret.y).abs() < 0.6,
                        "{name} {width}: {position:?} {caret:?} found {found:?} {same:?}"
                    );
                    assert_eq!((found.row.as_str(), found.column), (row.as_str(), column));
                }
            }
        }
    }
}

/// Presses `movement` until the caret stays; all offsets on the way.
fn walk(doc: &mut Document, from: Position, movement: Movement) -> Vec<Position> {
    let mut seen = vec![from];
    for _ in 0..20_000 {
        let last = seen.last().unwrap().clone();
        let next = doc.move_caret(&last, movement, None).unwrap().position;
        if next == last {
            return seen;
        }
        seen.push(next);
    }
    panic!("the caret runs in circles: {:?}", &seen[seen.len() - 8..]);
}

#[test]
fn left_and_right_visit_every_position_of_a_column() {
    let input = common::fixture("church-slavonic");
    let mut doc = common::document(input.clone(), 640.0, false);
    for column in 0..2 {
        let expected: Vec<(String, usize)> = cells(&doc, &input)
            .into_iter()
            .filter(|(_, c, _)| *c == column)
            .flat_map(|(row, _, text)| boundaries(&text).into_iter().map(move |o| (row.clone(), o)))
            .collect();
        let start = Position::new("h1", column, 0);
        let right: Vec<(String, usize)> = walk(&mut doc, start, Movement::Right)
            .into_iter()
            .map(|p| (p.row, p.offset))
            .collect();
        assert_eq!(right, expected, "column {column}");
        let (row, offset) = expected.last().unwrap().clone();
        let mut left: Vec<(String, usize)> =
            walk(&mut doc, Position::new(row, column, offset), Movement::Left)
                .into_iter()
                .map(|p| (p.row, p.offset))
                .collect();
        left.reverse();
        assert_eq!(left, expected, "column {column} backwards");
    }
}

#[test]
fn right_to_left_moves_leftwards_in_reading_order() {
    let input = common::fixture("arabic");
    let mut doc = common::document(input, 900.0, true);
    let start = Position::new("h1", 0, 0);
    let x0 = doc.caret(&start).unwrap().x;
    let next = doc
        .move_caret(&start, Movement::Left, None)
        .unwrap()
        .position;
    assert_eq!(next.offset, 1);
    assert!(doc.caret(&next).unwrap().x < x0);
    // All of the first column, ending in the last row.
    let seen = walk(&mut doc, start, Movement::Left);
    assert_eq!(seen.last().unwrap().row, "v2");
}

#[test]
fn up_and_down_keep_the_goal_column() {
    let input = common::fixture("ostergebete");
    let mut doc = common::document(input.clone(), 700.0, false);
    let first = Position::new(&input.rows[2].id, 0, 20);
    let x = doc.caret(&first).unwrap().x;
    let mut at = first.clone();
    let mut goal = None;
    let mut ys = Vec::new();
    for _ in 0..6 {
        let moved = doc.move_caret(&at, Movement::Down, goal).unwrap();
        (at, goal) = (moved.position, moved.goal_x);
        ys.push(doc.caret(&at).unwrap().y);
    }
    assert!(ys.windows(2).all(|w| w[0] < w[1]), "{ys:?}");
    assert_eq!(goal, Some(x));
    for _ in 0..6 {
        let moved = doc.move_caret(&at, Movement::Up, goal).unwrap();
        (at, goal) = (moved.position, moved.goal_x);
    }
    assert_eq!(at, first);
    // Above the first line: the start of the text.
    let top = Position::new(&input.rows[0].id, 0, 5);
    assert_eq!(
        doc.move_caret(&top, Movement::Up, None)
            .unwrap()
            .position
            .offset,
        0
    );
}

#[test]
fn line_ends_word_ends_and_document_ends() {
    let input = common::fixture("ostergebete");
    let mut doc = common::document(input.clone(), 600.0, false);
    // The long hymn.
    let row = input.rows[6].id.clone();
    assert!(doc.line_count(&row, 0).unwrap() > 2);
    let lines = doc.line_texts(&row, 0).unwrap();
    let second = lines[0].encode_utf16().count() + 3;
    let inside = Position::new(&row, 0, second);
    let start = doc
        .move_caret(&inside, Movement::LineStart, None)
        .unwrap()
        .position;
    assert_eq!(start.offset, lines[0].encode_utf16().count());
    assert_eq!(start.affinity, Affinity::Downstream);
    let end = doc
        .move_caret(&inside, Movement::LineEnd, None)
        .unwrap()
        .position;
    assert_eq!(
        end.offset,
        (lines[0].clone() + &lines[1]).encode_utf16().count()
    );
    assert_eq!(end.affinity, Affinity::Upstream);
    // The same offset is at the end of this line or the start of the next.
    let upstream = doc.caret(&end).unwrap();
    let downstream = doc
        .caret(&Position {
            affinity: Affinity::Downstream,
            ..end.clone()
        })
        .unwrap();
    assert!(upstream.y < downstream.y && upstream.x > downstream.x);

    let word = doc
        .move_caret(&Position::new(&row, 0, 0), Movement::WordRight, None)
        .unwrap()
        .position;
    let text = doc.cell_text(&row, 0).unwrap().to_owned();
    assert_eq!(
        &text[..prayer_typeset::utf8_offset(&text, word.offset)],
        text.split(' ').next().unwrap()
    );
    assert_eq!(
        doc.move_caret(&word, Movement::WordLeft, None)
            .unwrap()
            .position
            .offset,
        0
    );
    let (from, to) = doc.word_at(&Position::new(&row, 0, 1)).unwrap();
    assert_eq!((from.offset, to.offset), (0, word.offset));

    let begin = doc
        .move_caret(&inside, Movement::DocumentStart, None)
        .unwrap()
        .position;
    assert_eq!(
        (begin.row.as_str(), begin.offset),
        (input.rows[0].id.as_str(), 0)
    );
    let finish = doc
        .move_caret(&inside, Movement::DocumentEnd, None)
        .unwrap()
        .position;
    assert_eq!(finish.row, input.rows.last().unwrap().id);
}

#[test]
fn a_selection_covers_its_lines_also_over_rows() {
    let input = common::fixture("ostergebete");
    let mut doc = common::document(input.clone(), 600.0, false);
    let a = Position::new(&input.rows[0].id, 0, 4);
    let end = doc
        .cell_text(&input.rows[2].id, 0)
        .unwrap()
        .encode_utf16()
        .count();
    let b = Position::new(&input.rows[2].id, 0, end);
    let rects = doc.selection_rects(&a, &b, None);
    let lines: usize = (0..3)
        .map(|i| doc.line_count(&input.rows[i].id, 0).unwrap())
        .sum();
    assert_eq!(rects.len(), lines);
    assert_eq!(rects, doc.selection_rects(&b, &a, None), "either direction");
    let caret = doc.caret(&a).unwrap();
    assert_eq!(
        (rects[0].x, rects[0].y, rects[0].height),
        (caret.x, caret.y, caret.height)
    );
    let column = doc.columns()[0];
    assert!(
        rects
            .iter()
            .all(|r| r.x >= column.x && r.x + r.width <= column.x + column.width + 8.0)
    );
    // Only what shows.
    assert!(doc.selection_rects(&a, &b, Some((0.0, 10.0))).len() < rects.len());
    assert!(doc.selection_rects(&a, &a, None).is_empty());
}

#[test]
fn a_selection_in_mixed_direction_is_two_pieces() {
    let mut doc = Document::new(
        common::fonts(true),
        vec![Column {
            x: 0.0,
            width: 400.0,
        }],
    );
    let input: DocumentInput = serde_json::from_value(serde_json::json!({
        "version": INPUT_VERSION,
        "rows": [{ "id": "a", "cells": [{
            "lang": "de", "font": "Source Serif 4", "size": 16, "pitch": 24,
            "runs": [{ "text": "abc שלום def", "weight": 400, "color": "base" }]
        }] }]
    }))
    .unwrap();
    doc.set_input(input).unwrap();
    // "abc " and the first two Hebrew letters, which stand at the word's right.
    let rects = doc.selection_rects(&Position::new("a", 0, 0), &Position::new("a", 0, 6), None);
    assert_eq!(rects.len(), 2, "{rects:?}");
}

#[test]
fn offsets_count_utf16_like_core() {
    let text = "a𝔸é\u{301} 🙏🏽 z";
    assert_eq!(
        prayer_typeset::utf16_offset(text, text.len()),
        text.encode_utf16().count()
    );
    for (byte, _) in text.char_indices() {
        let units = prayer_typeset::utf16_offset(text, byte);
        assert_eq!(prayer_typeset::utf8_offset(text, units), byte);
    }
    let mut doc = Document::new(
        common::fonts(true),
        vec![Column {
            x: 0.0,
            width: 400.0,
        }],
    );
    let input: DocumentInput = serde_json::from_value(serde_json::json!({
        "version": INPUT_VERSION,
        "rows": [{ "id": "a", "cells": [{
            "font": "Source Serif 4", "size": 16, "pitch": 24,
            "runs": [{ "text": text, "weight": 400, "color": "base" }]
        }] }]
    }))
    .unwrap();
    doc.set_input(input).unwrap();
    let seen: Vec<usize> = walk(&mut doc, Position::new("a", 0, 0), Movement::Right)
        .iter()
        .map(|p| p.offset)
        .collect();
    assert_eq!(seen, boundaries(text));
}

#[test]
fn mixed_direction_never_runs_in_circles() {
    // Words of the other direction at both ends and in the middle of lines.
    for (text, rtl) in [
        ("abc שלום", false),
        ("שלום abc", false),
        ("abc שלום def אמן ghi שלום", false),
        ("שלום abc אמן", true),
        ("abc אמן def", true),
    ] {
        for width in [60.0, 400.0] {
            let mut doc = Document::new(common::fonts(true), vec![Column { x: 0.0, width }]);
            let input: DocumentInput = serde_json::from_value(serde_json::json!({
                "version": INPUT_VERSION,
                "rows": [{ "id": "a", "cells": [{
                    "dir": if rtl { "rtl" } else { "ltr" },
                    "font": "Source Serif 4", "size": 16, "pitch": 24,
                    "runs": [{ "text": text, "weight": 400, "color": "base" }]
                }] }]
            }))
            .unwrap();
            doc.set_input(input).unwrap();
            let end = text.encode_utf16().count();
            // From one end of the paragraph to the other, without coming back.
            let (on, back) = if rtl {
                (Movement::Left, Movement::Right)
            } else {
                (Movement::Right, Movement::Left)
            };
            let forward = walk(&mut doc, Position::new("a", 0, 0), on);
            let last = forward.last().unwrap().clone();
            let backward = walk(&mut doc, last, back);
            for path in [&forward, &backward] {
                let mut offsets: Vec<usize> = path.iter().map(|p| p.offset).collect();
                offsets.sort_unstable();
                offsets.dedup();
                assert_eq!(offsets.len(), path.len(), "{text:?} {width}: {path:?}");
                // Only the place where the direction changes can be passed over.
                assert!(path.len() + 6 >= end, "{text:?} {width}: {path:?}");
            }
        }
    }
}
