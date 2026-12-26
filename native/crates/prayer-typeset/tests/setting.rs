//! Setting the fixtures: nothing lost, nothing outside its column.

mod common;

use prayer_typeset::{
    Align, Caps, Cell, Column, Dir, Document, DocumentInput, INPUT_VERSION, LineBox, Position, Row,
    Run,
};

const FIXTURES: [&str; 5] = [
    "tropar-prokopios",
    "ostergebete",
    "dankgebete",
    "church-slavonic",
    "arabic",
];

fn run(text: &str) -> Run {
    Run {
        text: text.into(),
        weight: 400,
        color: "base".into(),
        ..Run::default()
    }
}

fn cell(text: &str) -> Cell {
    Cell {
        lang: "de".into(),
        font: "Source Serif 4".into(),
        size: 16.0,
        pitch: 24.0,
        runs: vec![run(text)],
        ..Cell::default()
    }
}

fn one(cell: Cell, width: f32) -> Document {
    let mut doc = Document::new(common::fonts(false), vec![Column { x: 0.0, width }]);
    let row = Row {
        id: "a".into(),
        cells: vec![Some(cell)],
        ..Row::default()
    };
    doc.set_input(DocumentInput {
        version: INPUT_VERSION,
        rows: vec![row],
    })
    .unwrap();
    doc
}

#[test]
fn every_character_lands_on_a_line_inside_its_column() {
    for name in FIXTURES {
        // Arabic needs an installed font; the rest the bundled ones only.
        let system = name == "arabic";
        let input = common::fixture(name);
        for width in [360.0, 760.0, 1400.0] {
            let mut doc = common::document(input.clone(), width, system);
            doc.layout_all();
            for row in &input.rows {
                for column in 0..row.cells.len() {
                    let Some(lines) = doc.line_texts(&row.id, column) else {
                        continue;
                    };
                    let text = doc.cell_text(&row.id, column).unwrap();
                    // Lines keep their trailing space; only `\n` is left out.
                    assert_eq!(
                        lines.concat(),
                        text.replace('\n', ""),
                        "{name} {} {column}",
                        row.id
                    );
                }
            }
            let height = doc.height();
            let columns = doc.columns().to_vec();
            let view = doc.view(0.0, height);
            for run in &view.runs {
                let column = columns[run.column];
                let visible = run.glyphs.iter().filter(|g| {
                    let text = doc.cell_text(&view.rows[run.row].id, run.column).unwrap();
                    let at = prayer_typeset::utf8_offset(text, g.start as usize);
                    g.end > g.start && !text[at..].starts_with(' ')
                });
                for glyph in visible {
                    assert!(
                        glyph.x >= column.x - 1.0 && glyph.x <= column.x + column.width,
                        "{name} width {width}: glyph at {} outside {column:?}",
                        glyph.x
                    );
                }
            }
        }
    }
}

#[test]
fn bundled_fonts_cover_the_latin_greek_and_slavonic_fixtures() {
    let fonts = {
        let mut store = prayer_typeset::FontStore::new();
        store.add_dir(common::manifest().join("../../../packages/typeset/fonts"));
        std::sync::Arc::new(store)
    };
    for name in &FIXTURES[..4] {
        let input = common::fixture(name);
        let mut doc = Document::new(
            fonts.clone(),
            common::columns(800.0, input.rows[0].cells.len()),
        );
        doc.set_input(input).unwrap();
        doc.layout_all();
    }
    assert_eq!(fonts.missing_chars(), Vec::<char>::new());
    assert_eq!(fonts.missing_families(), Vec::<String>::new());
    let mut doc = Document::new(
        fonts.clone(),
        vec![Column {
            x: 0.0,
            width: 300.0,
        }],
    );
    let row = Row {
        id: "a".into(),
        cells: vec![Some(cell("क"))],
        ..Row::default()
    };
    doc.set_input(DocumentInput {
        version: INPUT_VERSION,
        rows: vec![row],
    })
    .unwrap();
    doc.layout_all();
    assert_eq!(fonts.missing_chars(), vec!['क']);
}

#[test]
fn justified_lines_fill_the_column_and_the_last_does_not() {
    let text = "Die Auferstehung Christi haben wir geschaut, so lasset uns anbeten den heiligen Herrn Jesus, den allein sündelosen.";
    let mut c = cell(text);
    c.align = Align::Justify;
    let mut doc = one(c, 220.0);
    let lines = doc.line_texts("a", 0).unwrap();
    assert!(lines.len() > 3);
    let view = doc.view(0.0, 1000.0);
    let rights: Vec<f32> = (0..lines.len())
        .map(|line| {
            let baseline = view.runs[0].glyphs[0].y + 24.0 * line as f32;
            view.runs
                .iter()
                .flat_map(|r| &r.glyphs)
                .filter(|g| (g.y - baseline).abs() < 0.1 && g.end > g.start)
                .filter(|g| {
                    !text[prayer_typeset::utf8_offset(text, g.start as usize)..].starts_with(' ')
                })
                .map(|g| g.x)
                .fold(0.0, f32::max)
        })
        .collect();
    // The last glyph starts within a character of the right edge.
    for right in &rights[..rights.len() - 1] {
        assert!(*right > 205.0, "{rights:?}");
    }
    assert!(*rights.last().unwrap() < 200.0, "{rights:?}");
}

#[test]
fn hyphenation_is_used_only_when_asked_for() {
    let text = "Barmherzigkeit Auferstehung Unvergänglichkeit Barmherzigkeit";
    let mut c = cell(text);
    let plain = one(c.clone(), 150.0).line_texts("a", 0).unwrap();
    assert!(
        plain
            .iter()
            .all(|l| l.ends_with(' ') || text.ends_with(l.as_str())),
        "{plain:?}"
    );
    c.hyphenate = true;
    let mut doc = one(c, 150.0);
    let split = doc.line_texts("a", 0).unwrap();
    assert!(
        split
            .iter()
            .any(|l| !l.ends_with(' ') && !text.ends_with(l.as_str())),
        "{split:?}"
    );
    let view = doc.view(0.0, 1000.0);
    let added = view
        .runs
        .iter()
        .flat_map(|r| &r.glyphs)
        .filter(|g| g.start == g.end)
        .count();
    assert!(added >= 1, "a hyphen is set");
}

#[test]
fn given_break_points_hyphenate_church_slavonic() {
    let word = "человѣколюбче";
    let mut c = cell(&format!("{word} {word} {word}"));
    c.lang = "cu".into();
    c.font = "Ponomar".into();
    c.hyphenate = true;
    c.runs[0].breaks = vec![2, 4, 7, 9];
    let lines = one(c, 130.0).line_texts("a", 0).unwrap();
    assert!(
        lines.iter().any(|l| ["че", "чело", "человѣ", "человѣко"]
            .iter()
            .any(|p| l.ends_with(p))),
        "{lines:?}"
    );
}

#[test]
fn a_word_wider_than_the_column_breaks_inside() {
    let url =
        "https://example.org/eine/sehr/lange/adresse/ohne/leerzeichen/abcdefghijklmnopqrstuvwxyz";
    let mut doc = one(cell(url), 90.0);
    let lines = doc.line_texts("a", 0).unwrap();
    assert!(lines.len() > 4, "{lines:?}");
    assert_eq!(lines.concat(), url);
}

#[test]
fn verse_lines_and_empty_lines_keep_their_height() {
    let mut doc = one(cell("eins\n\ndrei\n"), 300.0);
    assert_eq!(doc.line_texts("a", 0).unwrap(), ["eins", "", "drei", ""]);
    assert_eq!(doc.height(), 4.0 * 24.0);
    let mut empty = one(cell(""), 300.0);
    assert_eq!(empty.line_count("a", 0), Some(1));
    assert_eq!(empty.height(), 24.0);
}

#[test]
fn print_line_box_ends_at_the_last_baseline() {
    let mut c = cell("eins\nzwei");
    c.line_box = LineBox::Edge { top: 0.67 };
    let mut doc = one(c, 300.0);
    doc.layout_all();
    assert!((doc.height() - (0.67 * 16.0 + 24.0)).abs() < 0.001);
}

#[test]
fn capitals_keep_offsets_and_small_capitals_use_the_font() {
    let mut c = cell("Straße");
    c.runs[0].caps = Caps::Upper;
    let mut doc = one(c, 300.0);
    let view = doc.view(0.0, 100.0);
    let glyphs: Vec<_> = view.runs.iter().flat_map(|r| &r.glyphs).collect();
    // STRASSE: one glyph more than letters, both S for the ß.
    assert_eq!(glyphs.len(), 7);
    assert_eq!((glyphs[4].start, glyphs[5].start), (4, 4));
    let width = |doc: &mut Document| doc.caret(&Position::new("a", 0, 6)).unwrap().x;
    let upper = width(&mut doc);
    let mut small = cell("Straße");
    small.runs[0].caps = Caps::Small;
    let small = width(&mut one(small, 300.0));
    let plain = width(&mut one(cell("Straße"), 300.0));
    assert!(plain < small && small < upper, "{plain} {small} {upper}");
}

#[test]
fn letter_spacing_widens_but_leaves_arabic_joined() {
    let width = |text: &str, tracking: f32| {
        let mut c = cell(text);
        c.runs[0].tracking = tracking;
        c.font = "Source Serif 4".into();
        let mut doc = Document::new(
            common::fonts(true),
            vec![Column {
                x: 0.0,
                width: 400.0,
            }],
        );
        let row = Row {
            id: "a".into(),
            cells: vec![Some(c)],
            ..Row::default()
        };
        doc.set_input(DocumentInput {
            version: INPUT_VERSION,
            rows: vec![row],
        })
        .unwrap();
        let end = text.encode_utf16().count();
        (doc.caret(&Position::new("a", 0, end)).unwrap().x
            - doc.caret(&Position::new("a", 0, 0)).unwrap().x)
            .abs()
    };
    assert!(width("abcde", 2.0) > width("abcde", 0.0) + 7.9);
    assert_eq!(width("قدوس", 2.0), width("قدوس", 0.0));
}

#[test]
fn mixed_direction_reorders_per_line() {
    let mut c = cell("abc שלום def");
    c.font = "Source Serif 4".into();
    let mut doc = Document::new(
        common::fonts(true),
        vec![Column {
            x: 0.0,
            width: 400.0,
        }],
    );
    let row = Row {
        id: "a".into(),
        cells: vec![Some(c.clone())],
        ..Row::default()
    };
    doc.set_input(DocumentInput {
        version: INPUT_VERSION,
        rows: vec![row],
    })
    .unwrap();
    let x = |doc: &mut Document, at| doc.caret(&Position::new("a", 0, at)).unwrap().x;
    // Inside the Hebrew word the caret runs from right to left.
    assert!(x(&mut doc, 5) > x(&mut doc, 6) && x(&mut doc, 6) > x(&mut doc, 7));
    assert!(x(&mut doc, 1) < x(&mut doc, 2));

    c.dir = Dir::Rtl;
    c.runs[0].text = "שלום".into();
    doc.set_cell("a", 0, Some(c)).unwrap();
    // A right to left paragraph starts at the column's right edge.
    assert!((x(&mut doc, 0) - 400.0).abs() < 0.5);
    assert!(x(&mut doc, 4) < 400.0 - 20.0);
}

#[test]
fn input_version_and_duplicate_rows_are_refused() {
    let mut doc = Document::new(
        common::fonts(false),
        vec![Column {
            x: 0.0,
            width: 100.0,
        }],
    );
    assert!(
        doc.set_input(DocumentInput {
            version: 99,
            rows: vec![]
        })
        .is_err()
    );
    let row = Row {
        id: "a".into(),
        ..Row::default()
    };
    let twice = DocumentInput {
        version: INPUT_VERSION,
        rows: vec![row.clone(), row],
    };
    assert!(doc.set_input(twice).is_err());
}

#[test]
fn decoration_is_set_but_is_no_text() {
    let mut c = cell("Amen.");
    let mut label = run("Pr. ");
    label.decoration = true;
    label.color = "accent".into();
    c.runs.insert(0, label);
    let mut doc = one(c, 300.0);
    assert_eq!(doc.cell_text("a", 0), Some("Amen."));
    let view = doc.view(0.0, 100.0);
    let accent: Vec<_> = view
        .runs
        .iter()
        .filter(|r| &*r.color == "accent")
        .flat_map(|r| &r.glyphs)
        .collect();
    assert_eq!(accent.len(), 4);
    assert!(accent.iter().all(|g| g.start == 0 && g.end == 0));
    // The caret starts after the label, and a click on it goes there.
    let start = doc.caret(&Position::new("a", 0, 0)).unwrap();
    assert!(start.x > accent[2].x);
    assert_eq!(doc.hit(2.0, 10.0).unwrap().offset, 0);
}

#[test]
fn alignment_and_indents() {
    let x = |align: Align, dir: Dir, first: f32, indent: f32| {
        let mut c = cell("Amen");
        (c.align, c.dir, c.first_indent, c.indent) = (align, dir, first, indent);
        let mut doc = one(c, 300.0);
        let start = doc.caret(&Position::new("a", 0, 0)).unwrap().x;
        let end = doc.caret(&Position::new("a", 0, 4)).unwrap().x;
        (start.min(end), start.max(end))
    };
    let (left, right) = x(Align::Start, Dir::Ltr, 0.0, 0.0);
    let width = right - left;
    assert_eq!(left, 0.0);
    assert_eq!(x(Align::Justify, Dir::Ltr, 0.0, 0.0), (0.0, width));
    assert!((x(Align::Center, Dir::Ltr, 0.0, 0.0).0 - (300.0 - width) / 2.0).abs() < 0.01);
    assert!((x(Align::End, Dir::Ltr, 0.0, 0.0).1 - 300.0).abs() < 0.01);
    assert_eq!(x(Align::Start, Dir::Ltr, 20.0, 10.0).0, 30.0);
    // Indents are on the start side: the right one for right to left.
    assert!((x(Align::Start, Dir::Rtl, 20.0, 10.0).1 - 270.0).abs() < 0.01);
    assert!(x(Align::End, Dir::Rtl, 20.0, 10.0).0.abs() < 0.01);
}

/// The narrowest inner space of a justified setting, as a share of its width
/// in the ragged one.
fn narrowest_space(text: &str, width: f32, min_space: Option<f32>) -> f32 {
    let spaces = |align| {
        let mut c = cell(text);
        c.align = align;
        c.min_space = min_space;
        let mut doc = one(c, width);
        doc.layout_all();
        let mut at = move |offset| doc.caret(&Position::new("a", 0, offset)).unwrap();
        text.chars()
            .enumerate()
            .filter(|(_, c)| *c == ' ')
            .map(|(i, _)| {
                let (a, b) = (at(i), at(i + 1));
                // A space at a line's end hangs: the carets are on two lines.
                (a.y == b.y).then_some(b.x - a.x)
            })
            .collect::<Vec<_>>()
    };
    let natural = spaces(Align::Start)
        .into_iter()
        .flatten()
        .fold(0.0, f32::max);
    spaces(Align::Justify)
        .into_iter()
        .flatten()
        .fold(f32::MAX, f32::min)
        / natural
}

#[test]
fn a_justified_line_squeezes_spaces_no_further_than_the_cell_allows() {
    let text = "Come, all ye faithful, let us worship the holy Resurrection of Christ. \
                For behold, through the Cross joy has come into all the world. Ever \
                blessing the Lord, we hymn and praise His Resurrection.";
    let mut tightest_print = f32::MAX;
    for width in (200..600).step_by(7) {
        let screen = narrowest_space(text, width as f32, Some(0.88));
        assert!(screen > 0.879, "{width}: {screen}");
        tightest_print = tightest_print.min(narrowest_space(text, width as f32, None));
    }
    // Without the limit some width does squeeze further, so it takes effect.
    assert!(tightest_print < 0.85, "{tightest_print}");
    assert!(tightest_print > 0.66, "{tightest_print}");
}

#[test]
fn ragged_and_browser_lines_take_what_fits() {
    let text = "none other besides Thee. We call upon Thy name. Come, all ye faithful, \
                let us worship the holy Resurrection of Christ.";
    let width = 260.0;
    let lines = |align, first_fit| {
        let mut c = cell(text);
        c.align = align;
        c.first_fit = first_fit;
        one(c, width).line_texts("a", 0).unwrap()
    };
    // The next line's first word never fits behind the line before.
    let ragged = lines(Align::Start, false);
    for pair in ragged.windows(2) {
        let longer = format!("{}{}", pair[0], pair[1].split(' ').next().unwrap());
        assert!(
            one(cell(&longer), 10_000.0)
                .caret(&Position::new("a", 0, longer.len()))
                .unwrap()
                .x
                > width,
            "{ragged:?}"
        );
    }
    assert_eq!(lines(Align::Center, false), ragged);
    assert_eq!(lines(Align::Justify, true), ragged);
}

#[test]
fn a_browser_breaks_before_a_slash_after_a_space() {
    let lines = |first_fit| {
        let mut c = cell("rufen wir an. / Kommt");
        c.first_fit = first_fit;
        // Room for "rufen wir an." but not for the slash after it.
        let width = {
            let mut probe = one(cell("rufen wir an."), 1000.0);
            probe.caret(&Position::new("a", 0, 13)).unwrap().x + 1.0
        };
        one(c, width).line_texts("a", 0).unwrap()
    };
    assert_eq!(lines(true), ["rufen wir an. ", "/ Kommt"]);
    assert_eq!(lines(false)[0], "rufen wir ");
}

#[test]
fn any_number_of_columns() {
    let columns = common::columns(900.0, 3);
    assert_eq!(columns.len(), 3);
    assert_eq!((columns[0].x, columns[0].width), (12.0, 256.0));
    assert_eq!((columns[1].x, columns[1].width), (332.0, 236.0));
    assert_eq!((columns[2].x, columns[2].width), (632.0, 256.0));
    let mut doc = Document::new(common::fonts(false), columns);
    let row = Row {
        id: "a".into(),
        cells: vec![Some(cell("eins")), None, Some(cell("drei"))],
        ..Row::default()
    };
    doc.set_input(DocumentInput {
        version: INPUT_VERSION,
        rows: vec![row],
    })
    .unwrap();
    let view = doc.view(0.0, 100.0);
    assert_eq!(
        view.runs.iter().map(|r| r.column).collect::<Vec<_>>(),
        [0, 2]
    );
    assert_eq!(doc.hit(600.0, 5.0).unwrap().column, 2);
}

#[test]
fn the_caret_stands_inside_a_ligature() {
    // Source Serif 4 joins f and i.
    let mut doc = one(cell("fi"), 300.0);
    let view = doc.view(0.0, 100.0);
    assert_eq!(view.runs[0].glyphs.len(), 1, "a ligature");
    let x = |doc: &mut Document, at| doc.caret(&Position::new("a", 0, at)).unwrap().x;
    let (a, b, c) = (x(&mut doc, 0), x(&mut doc, 1), x(&mut doc, 2));
    assert!(a < b && b < c && ((b - a) - (c - b)).abs() < 0.01);
}

#[test]
fn tabs_are_spaces_and_pasted_separators_break() {
    let mut doc = one(cell("eins\tzwei\u{2028}drei"), 300.0);
    assert_eq!(doc.line_texts("a", 0).unwrap(), ["eins\tzwei", "drei"]);
    let view = doc.view(0.0, 100.0);
    assert!(view.runs.iter().flat_map(|r| &r.glyphs).all(|g| g.id != 0));
    // Offsets still count the text as it is.
    assert_eq!(doc.hit(0.0, 30.0).unwrap().offset, 10);
}

#[test]
fn a_short_last_line_does_not_stretch_the_lines_above() {
    let text = "Unser tägliches Brot gib uns heute und vergib uns unsere Schuld, \
                wie auch wir vergeben unseren Schuldigern.";
    let mut doc = one(
        Cell {
            align: Align::Justify,
            ..cell(text)
        },
        365.0,
    );
    let lines = doc.line_texts("a", 0).unwrap();
    assert_eq!(lines.len(), 3, "{lines:?}");
    // "und" fits on the first line; before, it moved down to lengthen the last.
    assert!(lines[0].contains(" und"), "{lines:?}");
}

#[test]
fn a_new_order_keeps_the_rows_it_does_not_replace() {
    let row = |id: &str, text: &str| Row {
        id: id.into(),
        before: 0.0,
        after: 0.0,
        cells: vec![Some(cell(text))],
        ..Row::default()
    };
    let mut doc = one(cell("first"), 300.0);
    let ids = |ids: &[&str]| ids.iter().map(|i| i.to_string()).collect::<Vec<_>>();
    doc.set_order(&ids(&["new", "a"]), vec![row("new", "second")])
        .unwrap();
    assert_eq!(
        (doc.row_index("new"), doc.row_index("a")),
        (Some(0), Some(1))
    );
    assert!(doc.set_order(&ids(&["gone"]), Vec::new()).is_err());
    assert!(doc.set_order(&ids(&["a", "a"]), Vec::new()).is_err());
    assert_eq!(doc.row_index("a"), Some(1));
}

/// Print breaks a paragraph as a whole: its last line too may be squeezed to
/// fit, as Typst does.
#[test]
fn a_justified_paragraph_that_fits_when_squeezed_stays_on_one_line() {
    let justified = Cell {
        align: Align::Justify,
        ..cell("eins zwei drei vier fünf sechs sieben acht neun zehn")
    };
    let mut wide = one(justified.clone(), 1000.0);
    let caret = wide.caret(&Position::new("a", 0, 52)).unwrap();
    // A little narrower than the text: the nine spaces give it.
    let mut doc = one(justified, caret.x - 4.0);
    assert_eq!(doc.line_count("a", 0), Some(1));
    let end = doc.caret(&Position::new("a", 0, 52)).unwrap();
    assert!((end.x - (caret.x - 4.0)).abs() < 0.1, "{}", end.x);
}

#[test]
fn an_accent_the_font_lacks_takes_a_fallback_or_is_reported() {
    // In capitals ῶ is Ω with U+0342, which Source Serif does not have; the same
    // holds for polytonic Greek typed in parts.
    for (system, text, caps) in [
        (false, "ῶ", Caps::Upper),
        (true, "ῶ", Caps::Upper),
        (true, "ω\u{342}", Caps::None),
    ] {
        let mut store = prayer_typeset::FontStore::new();
        store.add_dir(common::manifest().join("../../../packages/typeset/fonts"));
        if system {
            store.add_system_fonts();
        }
        let fonts = std::sync::Arc::new(store);
        let mut c = cell(text);
        c.runs[0].caps = caps;
        let column = Column {
            x: 0.0,
            width: 300.0,
        };
        let mut doc = Document::new(fonts.clone(), vec![column]);
        let row = Row {
            id: "a".into(),
            cells: vec![Some(c)],
            ..Row::default()
        };
        doc.set_input(DocumentInput {
            version: INPUT_VERSION,
            rows: vec![row],
        })
        .unwrap();
        doc.layout_all();
        let height = doc.height();
        let boxes = doc
            .view(0.0, height)
            .runs
            .iter()
            .flat_map(|r| &r.glyphs)
            .any(|g| g.id == 0);
        // A box is allowed only where no font has the mark, and then it is said.
        let said = fonts.missing_chars().contains(&'\u{342}');
        assert_eq!(boxes, said, "system fonts: {system}, {text}");
        if cfg!(target_os = "macos") && system {
            assert!(!boxes, "macOS has fonts with the mark: {text}");
        }
    }
}

#[test]
fn hyphenation_never_takes_a_mark_from_its_letter() {
    // Greek typed in parts: the patterns do not know the marks.
    let text = "νεκρω\u{342}ν ".repeat(6);
    let mut widths = 0;
    for width in (30..260).step_by(2) {
        let mut c = cell(&text);
        c.lang = "el".into();
        c.hyphenate = true;
        let lines = one(c, width as f32).line_texts("a", 0).expect("lines");
        widths += usize::from(lines.len() > 1);
        let split = lines.iter().find(|l| l.starts_with('\u{342}'));
        assert_eq!(split, None, "width {width}: {lines:?}");
    }
    assert!(widths > 0);
}
