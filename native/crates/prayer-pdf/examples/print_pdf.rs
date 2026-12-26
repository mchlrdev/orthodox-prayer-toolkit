//! A PDF from Core's print input, for looking and comparing:
//! `cargo run --release -p prayer-pdf --example print_pdf -- input.json out.pdf [screen]`
//!
//! Fonts: the bundled print fonts and the installed ones. Prints the pages and
//! how long it took, then what could not be set.

use std::path::Path;
use std::sync::Arc;
use std::time::Instant;

use prayer_pdf::{ColorMode, Options, PrintInput, print_pdf};
use prayer_typeset::FontStore;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [input, out, rest @ ..] = args.as_slice() else {
        return Err("usage: print_pdf input.json out.pdf [screen]".into());
    };
    let input: PrintInput = serde_json::from_str(&std::fs::read_to_string(input)?)?;
    let mut fonts = FontStore::new();
    fonts.add_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../packages/typeset/fonts"));
    fonts.add_system_fonts();
    let options = Options {
        color: if rest.first().is_some_and(|a| a == "screen") {
            ColorMode::Screen
        } else {
            ColorMode::Print
        },
        ..Options::default()
    };
    let start = Instant::now();
    let printed = print_pdf(&input, Arc::new(fonts), &options)?;
    println!(
        "{} pages, {} KB, {:.1} ms",
        printed.pages,
        printed.pdf.len() / 1024,
        start.elapsed().as_secs_f64() * 1e3
    );
    for problem in &printed.problems {
        println!("problem: {problem}");
    }
    std::fs::write(out, printed.pdf)?;
    Ok(())
}
