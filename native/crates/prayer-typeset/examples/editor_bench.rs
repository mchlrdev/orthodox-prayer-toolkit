//! Timings for the long Prayer: Ostergebete × 78, two languages, 1170 rows.
//!
//! `cargo run --release --example editor_bench`
//!
//! Every edit is timed up to the glyphs of the screen (`view`), line breaking
//! included.

#[path = "../tests/common/mod.rs"]
mod common;

use std::time::{Duration, Instant};

use prayer_typeset::{Composition, Document, DocumentInput, FontStore, Movement, Position};

const WIDTH: f32 = 900.0;
const SCREEN: f32 = 1000.0;

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1e3
}

fn report(name: &str, mut samples: Vec<Duration>) {
    samples.sort();
    let p = |q: f64| ms(samples[((samples.len() - 1) as f64 * q) as usize]);
    println!(
        "{name:<46} p50 {:>7.3} ms   p95 {:>7.3} ms   max {:>7.3} ms   n={}",
        p(0.5),
        p(0.95),
        p(1.0),
        samples.len()
    );
}

fn timed<T>(f: impl FnOnce() -> T) -> (T, Duration) {
    let start = Instant::now();
    let out = f();
    (out, start.elapsed())
}

fn rss_mb() -> f64 {
    let out = std::process::Command::new("ps")
        .args(["-o", "rss=", "-p", &std::process::id().to_string()])
        .output();
    out.ok()
        .and_then(|o| String::from_utf8(o.stdout).ok()?.trim().parse::<f64>().ok())
        .map_or(0.0, |kb| kb / 1024.0)
}

/// What a shell that draws words asks for after a change: every row's place,
/// then the cells of the rows on screen.
fn shell(doc: &mut Document, y0: f32, y1: f32) -> (usize, usize) {
    doc.layout_range(y0, y1);
    let rows = doc.row_boxes();
    let mut cells = 0;
    let mut pieces = 0;
    for row in rows.iter().filter(|r| r.top + r.height > y0 && r.top < y1) {
        for column in 0..doc.columns().len() {
            if let Some(cell) = doc.cell_view(&row.id, column) {
                cells += 1;
                pieces += cell.pieces.len();
            }
        }
    }
    (cells, pieces)
}

fn main() {
    let input = common::long(78);
    let json = serde_json::to_string(&input).expect("json");
    let rows = input.rows.len();
    let (fonts, took) = timed(|| {
        let mut store = FontStore::new();
        store.add_dir(common::manifest().join("../../../packages/typeset/fonts"));
        store.add_system_fonts();
        std::sync::Arc::new(store)
    });
    println!(
        "{rows} rows, {} threads, input {:.0} KB of JSON",
        rayon_threads(),
        json.len() as f64 / 1024.0
    );
    println!(
        "fonts: scan of bundled and system fonts          {:>7.1} ms (once per start)",
        ms(took)
    );
    let (parsed, took) = timed(|| serde_json::from_str::<DocumentInput>(&json).expect("parse"));
    println!(
        "reading the whole input from JSON                {:>7.1} ms",
        ms(took)
    );

    // Cold: a new document, everything laid out.
    let new = || Document::new(fonts.clone(), common::columns(WIDTH, 2));
    let mut doc = new();
    let (_, screen) = timed(|| {
        doc.set_input(parsed.clone()).expect("input");
        doc.view(0.0, SCREEN)
    });
    println!(
        "cold: first screen (first run, fonts loaded)     {:>7.1} ms",
        ms(screen)
    );
    let mut cold = Vec::new();
    let mut first = Vec::new();
    for _ in 0..7 {
        let mut doc = new();
        let input = input.clone();
        let (_, took) = timed(|| {
            doc.set_input(input).expect("input");
            doc.layout_all();
            shell(&mut doc, 0.0, SCREEN)
        });
        cold.push(took);
        let mut doc = new();
        let input = parsed.clone();
        first.push(
            timed(|| {
                doc.set_input(input).expect("input");
                doc.view(0.0, SCREEN)
            })
            .1,
        );
    }
    report("cold: first screen", first);
    report("cold: whole document", cold);

    let (_, rest) = timed(|| while doc.layout_some(64) > 0 {});
    println!(
        "  rest in slices of 64 rows after the screen     {:>7.1} ms",
        ms(rest)
    );
    println!("document height {:.0} px", doc.height());

    // A row in the middle of the document, on screen.
    let middle = input.rows[rows / 2 + 1].id.clone();
    let (top, _) = doc.row_rect(&middle).expect("row");
    let shown = (top - 300.0, top - 300.0 + SCREEN);
    let original = input.rows[rows / 2 + 1].cells[0].clone().expect("cell");

    let typed = |text: &str| {
        let mut cell = original.clone();
        cell.runs.last_mut().expect("run").text.push_str(text);
        cell
    };

    // Typing, one character at a time: the cell and the screen.
    let mut keys = Vec::new();
    let mut text = String::new();
    for i in 0..200 {
        text.push(if i % 6 == 5 { ' ' } else { 'a' });
        let cell = typed(&text);
        keys.push(
            timed(|| {
                doc.set_cell(&middle, 0, Some(cell)).expect("set");
                shell(&mut doc, shown.0, shown.1)
            })
            .1,
        );
    }
    report("typing a character", keys);

    // A new line: everything below moves down.
    doc.set_cell(&middle, 0, Some(original.clone()))
        .expect("set");
    doc.layout_all();
    let mut lines = Vec::new();
    let mut undo = Vec::new();
    let mut undo_fresh = Vec::new();
    for i in 0..100 {
        let cell = typed(&format!("\nZeile {i}"));
        let before = doc.height();
        lines.push(
            timed(|| {
                doc.set_cell(&middle, 0, Some(cell)).expect("set");
                shell(&mut doc, shown.0, shown.1)
            })
            .1,
        );
        assert!(doc.height() >= before);
        let back = original.clone();
        undo.push(
            timed(|| {
                doc.set_cell(&middle, 0, Some(back)).expect("set");
                shell(&mut doc, shown.0, shown.1)
            })
            .1,
        );
    }
    report("a line is added, everything below shifts", lines);
    report("undo", undo);
    for _ in 0..20 {
        let row = input.rows[0].clone();
        let mut changed = input.clone();
        changed.rows[0].cells[0].as_mut().expect("cell").runs[0]
            .text
            .push('x');
        doc.set_input(changed).expect("input");
        doc.layout_all();
        let all = input.clone();
        undo_fresh.push(
            timed(|| {
                doc.set_input(all).expect("input");
                doc.layout_all();
                doc.view(0.0, SCREEN)
            })
            .1,
        );
        let _ = row;
    }
    report("undo by handing over the whole document", undo_fresh);

    let mut structure = Vec::new();
    let mut row = input.rows[5].clone();
    row.id = "inserted".into();
    for i in 0..100 {
        let new = row.clone();
        structure.push(
            timed(|| {
                doc.insert_row(rows / 2, new).expect("insert");
                shell(&mut doc, shown.0, shown.1)
            })
            .1,
        );
        structure.push(
            timed(|| {
                doc.move_row("inserted", rows / 2 + 2 + i % 3)
                    .expect("move");
                shell(&mut doc, shown.0, shown.1)
            })
            .1,
        );
        structure.push(
            timed(|| {
                doc.remove_row("inserted").expect("remove");
                shell(&mut doc, shown.0, shown.1)
            })
            .1,
        );
    }
    report("insert, move or delete a row", structure);

    let mut ime = Vec::new();
    for i in 0..100 {
        let text = "にほんご".chars().take(1 + i % 4).collect::<String>();
        let composition = Composition {
            row: middle.clone(),
            column: 0,
            range: 3..3,
            text,
        };
        ime.push(
            timed(|| {
                doc.set_composition(Some(composition)).expect("compose");
                shell(&mut doc, shown.0, shown.1)
            })
            .1,
        );
    }
    doc.set_composition(None).expect("compose");
    report("a composition step (input method)", ime);

    // Dragging the window edge: the screen first, the rest later.
    let mut resize = Vec::new();
    let mut whole = Vec::new();
    for i in 0..30 {
        let columns = common::columns(700.0 + i as f32 * 7.3, 2);
        let (top, _) = doc.row_rect(&middle).expect("row");
        resize.push(
            timed(|| {
                doc.set_columns(columns);
                shell(&mut doc, top, top + SCREEN)
            })
            .1,
        );
        whole.push(timed(|| doc.layout_all()).1);
    }
    report("new width: the screen", resize);
    report("new width: all other rows", whole);

    doc.layout_all();
    let height = doc.height();
    let (count, took) = timed(|| shell(&mut doc, 0.0, height));
    println!(
        "words of every cell of the document              {:>7.1} ms ({} cells, {} pieces)",
        ms(took),
        count.0,
        count.1
    );
    let (top, _) = doc.row_rect(&middle).expect("row");
    let (count, _) = timed(|| shell(&mut doc, top, top + SCREEN));
    println!("one screen: {} cells, {} pieces", count.0, count.1);
    let at = Position::new(&middle, 0, 10);
    let (top, _) = doc.row_rect(&middle).expect("row");
    let mut pointer = Vec::new();
    for i in 0..300 {
        pointer.push(
            timed(|| {
                let hit = doc
                    .hit(100.0 + (i % 40) as f32 * 15.0, top + (i % 50) as f32 * 9.0)
                    .expect("hit");
                (doc.caret(&hit), doc.move_caret(&hit, Movement::Down, None))
            })
            .1,
        );
    }
    report("hit, caret and one line down", pointer);
    let last = input.rows.last().expect("row");
    let mut select = Vec::new();
    for _ in 0..50 {
        let end = Position::new(&last.id, 0, 5);
        select.push(timed(|| doc.selection_rects(&at, &end, Some((top, top + SCREEN)))).1);
    }
    report("selection to the end, what shows of it", select);
    println!("memory of the process: {:.0} MB", rss_mb());
}

fn rayon_threads() -> usize {
    std::thread::available_parallelism().map_or(1, std::num::NonZero::get)
}
