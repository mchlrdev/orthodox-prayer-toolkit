//! Timings for pages of the long Prayer: Ostergebete × 78, two languages,
//! 1170 rows on A5.
//!
//! `cargo run --release --example page_bench`
//!
//! An edit is timed until the words of the page are there.

#[path = "../tests/common/mod.rs"]
mod common;

use std::time::Instant;

use prayer_typeset::{Cell, Column, Document, DocumentInput, PageSpec, Row};

/// The fixtures are in CSS px; a page 4/3 the size of A5 in pt holds what the
/// print would.
fn spec() -> PageSpec {
    let a5 = PageSpec::default();
    let px = 4.0 / 3.0;
    PageSpec {
        width: a5.width * px,
        height: a5.height * px,
        margin_top: a5.margin_top * px,
        margin_bottom: a5.margin_bottom * px,
        margin_inside: a5.margin_inside * px,
        margin_outside: a5.margin_outside * px,
        ..a5
    }
}

fn columns() -> Vec<Column> {
    let width = (spec().text_width() - 24.0) / 2.0;
    vec![
        Column { x: 0.0, width },
        Column {
            x: width + 24.0,
            width,
        },
    ]
}

fn fresh(input: DocumentInput) -> Document {
    let mut doc = Document::new(common::fonts(false), columns());
    doc.set_input(input).expect("input");
    doc.set_pages(Some(spec()));
    doc
}

fn report(name: &str, mut samples: Vec<f64>) {
    samples.sort_by(f64::total_cmp);
    let at = |q: f64| samples[((samples.len() - 1) as f64 * q) as usize];
    println!(
        "{name:<48} p50 {:>7.3} ms   max {:>7.3} ms   n={}",
        at(0.5),
        at(1.0),
        samples.len()
    );
}

fn ms(start: Instant) -> f64 {
    start.elapsed().as_secs_f64() * 1e3
}

fn typed(cell: &Cell, i: usize) -> Cell {
    let mut cell = cell.clone();
    let run = cell.runs.last_mut().expect("run");
    run.text.push(if i.is_multiple_of(5) { ' ' } else { 'e' });
    cell
}

fn main() {
    let input = common::long(78);
    common::fonts(false);

    let (mut cold, mut cut) = (Vec::new(), Vec::new());
    let mut pages = 0;
    for _ in 0..5 {
        let mut doc = fresh(input.clone());
        let start = Instant::now();
        pages = doc.page_count();
        cold.push(ms(start));

        let mut doc = fresh(input.clone());
        doc.layout_all();
        let start = Instant::now();
        doc.paginate();
        cut.push(ms(start));
    }
    println!("{} rows, {pages} pages", input.rows.len());
    report("first pagination, setting all text", cold);
    report("first pagination of set text", cut);

    let mut doc = fresh(input.clone());
    doc.page_count();
    let id = input.rows[1].id.clone();
    let mut cell = input.rows[1].cells[0].clone().expect("cell");
    let (mut times, mut most) = (Vec::new(), 0);
    for i in 0..60 {
        cell = typed(&cell, i);
        let start = Instant::now();
        doc.set_cell(&id, 0, Some(cell.clone())).expect("cell");
        most = most.max(doc.paginate());
        doc.page_view(0);
        times.push(ms(start));
    }
    report("a letter typed on page 1", times);
    println!("    pages cut anew at most: {most}");

    let block = |i: usize| Row {
        id: format!("new-{i}"),
        ..input.rows[2].clone()
    };
    let (mut times, mut all, mut most) = (Vec::new(), Vec::new(), 0);
    for i in 0..30 {
        for (at, times) in [(1, &mut times), (input.rows.len() / 2, &mut all)] {
            let start = Instant::now();
            doc.insert_row(at, block(i * 2 + (at > 1) as usize))
                .expect("row");
            most = most.max(doc.paginate());
            doc.page_view(0);
            times.push(ms(start));
        }
    }
    report("a Block inserted on page 1", times);
    report("a Block inserted in the middle", all);
    println!("    pages cut anew at most: {most}");
}
