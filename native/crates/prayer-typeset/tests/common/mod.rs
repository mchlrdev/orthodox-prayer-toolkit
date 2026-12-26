//! Shared by the tests and examples: the bundled fonts and the Core fixtures.
#![allow(dead_code)]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use prayer_typeset::{
    Around, Column, Document, DocumentInput, FontStore, INPUT_VERSION, Look, Row, Span, compose,
    leading_initial,
};
use serde_json::Value;

pub fn manifest() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// The bundled print fonts; `system` adds the installed ones.
pub fn fonts(system: bool) -> Arc<FontStore> {
    static BUNDLED: OnceLock<Arc<FontStore>> = OnceLock::new();
    static SYSTEM: OnceLock<Arc<FontStore>> = OnceLock::new();
    let cell = if system { &SYSTEM } else { &BUNDLED };
    cell.get_or_init(|| {
        let mut store = FontStore::new();
        store.add_dir(manifest().join("../../../packages/typeset/fonts"));
        if system {
            store.add_system_fonts();
        }
        Arc::new(store)
    })
    .clone()
}

pub fn read(path: &Path) -> DocumentInput {
    serde_json::from_str(&std::fs::read_to_string(path).expect("fixture")).expect("document")
}

/// A document Core made from an example or test Prayer (see `compose.rs`).
pub fn fixture(name: &str) -> DocumentInput {
    read(
        &manifest()
            .join("tests/fixtures")
            .join(format!("{name}.doc.json")),
    )
}

/// Columns as the editor has them: equal shares of `width`, 12 px of padding to
/// the outside and 32 px to a neighbouring column.
pub fn columns(width: f32, count: usize) -> Vec<Column> {
    let count = count.max(1);
    let share = width / count as f32;
    (0..count)
        .map(|i| {
            let start = if i == 0 { 12.0 } else { 32.0 };
            let end = if i + 1 == count { 12.0 } else { 32.0 };
            Column {
                x: i as f32 * share + start,
                width: (share - start - end).max(1.0),
            }
        })
        .collect()
}

pub fn document(input: DocumentInput, width: f32, system: bool) -> Document {
    let columns = input.rows.first().map_or(1, |r| r.cells.len());
    let mut doc = Document::new(fonts(system), self::columns(width, columns));
    doc.set_input(input).expect("input");
    doc
}

/// The long Prayer of the timings: `copies` of Ostergebete, every line its own.
pub fn long(copies: usize) -> DocumentInput {
    let base = fixture("ostergebete");
    let mut rows = Vec::new();
    for copy in 0..copies {
        for row in &base.rows {
            let mut row = row.clone();
            row.id = format!("{}-{copy}", row.id);
            for cell in row.cells.iter_mut().flatten() {
                if let Some(run) = cell.runs.iter_mut().find(|r| r.text.chars().count() > 3) {
                    run.text = format!("{} w{copy}", run.text);
                }
            }
            rows.push(row);
        }
    }
    DocumentInput {
        version: base.version,
        rows,
    }
}

/// Resolved styles for one Prayer fixture, as Core's `editorCellStyle` gave them
/// (`*.looks.json`).
#[derive(serde::Deserialize)]
pub struct Looks {
    /// The Prayer file, from the repository's root.
    pub prayer: String,
    /// `lang/variant`, left to right.
    pub columns: Vec<String>,
    /// Kind to one look per column; `None`: the Prayer lacks the Variant.
    pub styles: HashMap<String, Vec<Option<Look>>>,
    /// Per column the room each speaker's chip takes.
    pub speakers: Vec<HashMap<String, f32>>,
    /// Hyphenation points Core found, by text (of a run: without its initial).
    pub breaks: HashMap<String, Vec<u32>>,
}

/// A span takes its points as offsets into all of its text. The ones shifted
/// past an initial are leaked: a handful per test run.
fn breaks<'a>(text: &str, looks: &'a Looks) -> &'a [u32] {
    if let Some(found) = looks.breaks.get(text) {
        return found;
    }
    let skip = leading_initial(text).len();
    match looks.breaks.get(&text[skip..]) {
        Some(found) => {
            let units = text[..skip].encode_utf16().count() as u32;
            found.iter().map(|b| b + units).collect::<Vec<_>>().leak()
        }
        None => &[],
    }
}

pub fn looks(name: &str) -> Looks {
    let path = manifest().join(format!("tests/fixtures/{name}.looks.json"));
    serde_json::from_str(&std::fs::read_to_string(path).expect("looks")).expect("looks")
}

/// The texts of one line of a cell: a string, or runs of text and notes.
fn spans<'a>(line: &'a Value, looks: &'a Looks, out: &mut Vec<Span<'a>>) {
    let mut push = |text: &'a str, note: bool| {
        out.push(Span {
            text,
            note,
            breaks: breaks(text, looks),
        });
    };
    match line.as_str() {
        Some(text) => push(text, false),
        None => {
            for run in line.as_array().into_iter().flatten() {
                push(run["v"].as_str().expect("run"), run["t"] == "note");
            }
        }
    }
}

/// The document of a Prayer as the editor shows it: what the surface does with
/// the app's rows.
pub fn prayer_document(looks: &Looks) -> DocumentInput {
    let path = manifest().join("../../..").join(&looks.prayer);
    let prayer: Value =
        serde_json::from_str(&std::fs::read_to_string(path).expect("prayer")).expect("prayer");
    let rows = prayer["structure"].as_array().expect("structure");
    let rows = rows.iter().map(|block| {
        let kind = block["kind"].as_str().expect("kind");
        let styles = &looks.styles[kind];
        let cells = looks.columns.iter().zip(styles).enumerate();
        let cells = cells.map(|(column, (key, look))| {
            let look = look.as_ref()?;
            let (lang, variant) = key.split_once('/').expect("column");
            let translation = block["translations"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|t| t["lang"] == lang && t["variant"] == variant);
            let lines: Vec<&Value> = match translation {
                Some(t) => match t["lines"].as_array().filter(|l| !l.is_empty()) {
                    Some(lines) => lines.iter().collect(),
                    None => t.get("text").into_iter().collect(),
                },
                None => Vec::new(),
            };
            let mut all = Vec::new();
            for (i, line) in lines.into_iter().enumerate() {
                if i > 0 {
                    all.push(Span {
                        text: "\n",
                        ..Span::default()
                    });
                }
                spans(line, looks, &mut all);
            }
            let speaker = block["speaker"].as_str();
            let inset = speaker.and_then(|s| looks.speakers[column].get(s));
            let around = Around {
                first_indent: inset.copied().unwrap_or_default(),
                ..Around::default()
            };
            Some(compose(look, all, around))
        });
        Row {
            id: block["id"].as_str().expect("id").to_owned(),
            before: 8.0,
            after: 8.0,
            marker: styles
                .iter()
                .flatten()
                .next()
                .and_then(|l| l.marker.clone()),
            cells: cells.collect(),
            ..Row::default()
        }
    });
    DocumentInput {
        version: INPUT_VERSION,
        rows: rows.collect(),
    }
}
