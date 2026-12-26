//! The words handed to a shell that draws text itself: drawn on their own,
//! with their own font, they must give the glyphs the kernel set.

mod common;

use prayer_typeset::{
    CellView, Column, Composition, Document, DocumentInput, INPUT_VERSION, Piece,
};
use rustybuzz::{Direction, UnicodeBuffer};
use unicode_normalization::UnicodeNormalization;

/// Glyph ids and offsets from the piece's left edge, as a platform would shape
/// the piece.
fn drawn(doc: &Document, piece: &Piece) -> Vec<(u16, f32)> {
    let face = doc.fonts().face(piece.face);
    let mut buffer = UnicodeBuffer::new();
    buffer.push_str(&piece.text);
    buffer.guess_segment_properties();
    buffer.set_direction(if piece.rtl {
        Direction::RightToLeft
    } else {
        Direction::LeftToRight
    });
    let out = rustybuzz::shape(&face.face, &[], buffer);
    let scale = piece.size / face.units_per_em;
    // A joiner comes out as an empty glyph of no width.
    let space = face.face.glyph_index(' ').map(|g| g.0);
    let mut x = 0.0;
    let mut glyphs = Vec::new();
    for (info, pos) in out.glyph_infos().iter().zip(out.glyph_positions()) {
        if Some(info.glyph_id as u16) != space || pos.x_advance != 0 {
            glyphs.push((info.glyph_id as u16, x + pos.x_offset as f32 * scale));
        }
        x += pos.x_advance as f32 * scale;
    }
    glyphs
}

/// The kernel's glyphs for the piece's text.
fn set(cell: &CellView, piece: &Piece) -> Vec<(u16, f32)> {
    let hyphen = piece.start == piece.end;
    cell.runs
        .iter()
        .filter(|r| r.face == piece.face && r.color == piece.color)
        .flat_map(|r| &r.glyphs)
        .filter(|g| (g.y - piece.baseline).abs() < piece.size * 0.7)
        .filter(|g| {
            if hyphen {
                g.start == piece.start && g.end == piece.end
            } else {
                g.start >= piece.start && g.end <= piece.end && g.end > g.start
            }
        })
        .map(|g| (g.id, g.x - piece.x))
        .collect()
}

fn check(doc: &mut Document, input: &DocumentInput, name: &str) -> usize {
    let mut pieces = 0;
    for row in &input.rows {
        for column in 0..row.cells.len() {
            let Some(cell) = doc.cell_view(&row.id, column) else {
                continue;
            };
            let text = doc.cell_text(&row.id, column).unwrap();
            // Decomposed: a piece may spell a letter and its accent apart.
            let letters = |s: &str| {
                let mut chars: Vec<char> = s
                    .nfd()
                    .filter(|c| !c.is_whitespace() && *c != '\u{200d}')
                    .collect();
                chars.sort_unstable();
                chars
            };
            let all: String = cell.pieces.iter().map(|p| p.text.as_str()).collect();
            assert_eq!(letters(&all), letters(text), "{name} {}", row.id);
            for piece in &cell.pieces {
                let (drawn, set) = (drawn(doc, piece), set(&cell, piece));
                let ids = |g: &[(u16, f32)]| {
                    let mut ids: Vec<u16> = g.iter().map(|g| g.0).collect();
                    ids.sort_unstable();
                    ids
                };
                assert_eq!(ids(&drawn), ids(&set), "{name} {} {piece:?}", row.id);
                for (id, x) in &drawn {
                    assert!(
                        set.iter().any(|(i, at)| i == id && (at - x).abs() < 0.05),
                        "{name} {} {piece:?}: {drawn:?} {set:?}",
                        row.id
                    );
                }
                pieces += 1;
            }
        }
    }
    pieces
}

const FIXTURES: [(&str, bool); 4] = [
    ("ostergebete", false),
    ("dankgebete", false),
    ("church-slavonic", false),
    ("arabic", true),
];

#[test]
fn words_drawn_alone_give_the_kernels_glyphs() {
    for (name, system) in FIXTURES {
        let mut input = common::fixture(name);
        // Without letter spacing a piece is a word.
        for run in input
            .rows
            .iter_mut()
            .flat_map(|r| r.cells.iter_mut().flatten())
        {
            run.runs.iter_mut().for_each(|r| r.tracking = 0.0);
        }
        for width in [420.0, 900.0] {
            let mut doc = common::document(input.clone(), width, system);
            let pieces = check(&mut doc, &input, name);
            let words: usize = input
                .rows
                .iter()
                .flat_map(|r| r.cells.iter().flatten())
                .map(|c| c.source_text().split_whitespace().count())
                .sum();
            // Words, and a few cut at a colour or direction.
            assert!(
                pieces >= words && pieces < words * 2,
                "{name}: {pieces} {words}"
            );
        }
    }
}

#[test]
fn letter_spaced_text_comes_letter_by_letter() {
    for (name, system) in FIXTURES {
        let input = common::fixture(name);
        let mut doc = common::document(input.clone(), 640.0, system);
        check(&mut doc, &input, name);
    }
}

fn one(text: &[(&str, &str)], font: &str) -> (Document, DocumentInput) {
    let runs: Vec<_> = text
        .iter()
        .map(|(t, color)| serde_json::json!({ "text": t, "weight": 400, "color": color }))
        .collect();
    let input: DocumentInput = serde_json::from_value(serde_json::json!({
        "version": INPUT_VERSION,
        "rows": [{ "id": "a", "cells": [{ "font": font, "size": 20, "pitch": 30, "runs": runs }] }]
    }))
    .unwrap();
    let mut doc = Document::new(
        common::fonts(true),
        vec![Column {
            x: 0.0,
            width: 400.0,
        }],
    );
    doc.set_input(input.clone()).unwrap();
    (doc, input)
}

#[test]
fn a_colour_change_breaks_ligatures_and_moves_nothing() {
    // One ligature glyph in one colour, two letters in two.
    let (mut whole, _) = one(&[("fi", "base")], "Source Serif 4");
    assert_eq!(whole.cell_view("a", 0).unwrap().runs[0].glyphs.len(), 1);
    let (mut doc, input) = one(&[("f", "accent"), ("in", "base")], "Source Serif 4");
    let cell = doc.cell_view("a", 0).unwrap();
    let texts: Vec<_> = cell.pieces.iter().map(|p| p.text.as_str()).collect();
    assert_eq!(texts, ["f", "in"]);
    assert!((cell.pieces[1].x - cell.pieces[0].width).abs() < 0.001);
    check(&mut doc, &input, "fi");
}

#[test]
fn a_letter_the_face_has_in_parts_is_drawn_in_parts() {
    // Source Serif has no eta with varia, but eta and the accent.
    let (mut doc, input) = one(&[("ζω\u{1f74}ν", "base")], "Source Serif 4");
    let cell = doc.cell_view("a", 0).unwrap();
    assert_eq!(&*cell.pieces[0].family, "Source Serif 4");
    assert_eq!(cell.pieces[0].text, "ζωη\u{300}ν");
    assert_eq!((cell.pieces[0].start, cell.pieces[0].end), (0, 4));
    check(&mut doc, &input, "eta with varia");
}

#[test]
fn a_coloured_arabic_initial_stays_joined() {
    let (mut doc, input) = one(&[("ق", "accent"), ("دوس الله", "base")], "Source Serif 4");
    let cell = doc.cell_view("a", 0).unwrap();
    let texts: Vec<_> = cell.pieces.iter().map(|p| p.text.as_str()).collect();
    // Right to left on screen: the initial is the rightmost piece.
    assert!(
        texts.contains(&"ق\u{200d}") && texts.contains(&"\u{200d}دوس"),
        "{texts:?}"
    );
    check(&mut doc, &input, "arabic initial");
}

#[test]
fn pieces_carry_composition_hyphens_and_the_face() {
    let (mut doc, _) = one(&[("Amen und Amen", "base")], "Source Serif 4");
    let composition = Composition {
        row: "a".into(),
        column: 0,
        range: 4..4,
        text: "so".into(),
    };
    doc.set_composition(Some(composition)).unwrap();
    let cell = doc.cell_view("a", 0).unwrap();
    let marked: Vec<_> = cell
        .pieces
        .iter()
        .filter(|p| p.composing)
        .map(|p| p.text.as_str())
        .collect();
    assert_eq!(marked, ["so"]);
    let first = &cell.pieces[0];
    assert_eq!(
        (&*first.family, first.weight, first.italic),
        ("Source Serif 4", 400, false)
    );

    // Ponomar has one weight: asking for bold must not embolden it.
    let (mut doc, mut input) = one(&[("слава", "base")], "Ponomar");
    let cell = input.rows[0].cells[0].as_mut().unwrap();
    cell.runs[0].weight = 700;
    cell.hyphenate = true;
    cell.lang = "ru".into();
    cell.runs[0].text = "милосердие милосердие".into();
    doc.set_input(input).unwrap();
    doc.set_columns(vec![Column {
        x: 0.0,
        width: 80.0,
    }]);
    let cell = doc.cell_view("a", 0).unwrap();
    assert!(
        cell.pieces.iter().all(|p| p.weight == 400),
        "{:?}",
        cell.pieces
    );
    let texts: Vec<_> = cell.pieces.iter().map(|p| p.text.as_str()).collect();
    assert!(texts.contains(&"-"), "{texts:?}");
}

#[test]
fn a_cell_lays_out_its_row_only() {
    let input = common::long(10);
    let mut doc = common::document(input.clone(), 800.0, false);
    let before = doc.row_boxes();
    assert!(before.iter().all(|r| !r.exact));
    let row = &input.rows[60].id;
    let cell = doc.cell_view(row, 1).unwrap();
    let after = doc.row_boxes();
    assert_eq!(after.iter().filter(|r| r.exact).count(), 1);
    assert_eq!(cell.y, after[60].top + input.rows[60].before);
    assert_eq!(cell.x, doc.columns()[1].x);
    assert!(cell.height <= after[60].height && !cell.pieces.is_empty());
}
