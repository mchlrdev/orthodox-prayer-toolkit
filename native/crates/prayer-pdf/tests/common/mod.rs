//! What the tests share.
#![allow(dead_code)]

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use prayer_typeset::FontStore;

pub fn manifest() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

pub fn fonts() -> Arc<FontStore> {
    static FONTS: OnceLock<Arc<FontStore>> = OnceLock::new();
    FONTS
        .get_or_init(|| {
            let mut store = FontStore::new();
            store.add_dir(manifest().join("../../../packages/typeset/fonts"));
            Arc::new(store)
        })
        .clone()
}

/// How often `what` stands in the file outside its compressed streams.
pub fn count(pdf: &[u8], what: &str) -> usize {
    pdf.windows(what.len())
        .filter(|w| *w == what.as_bytes())
        .count()
}

/// The text of Core's print input fixture.
pub fn fixture_text() -> String {
    std::fs::read_to_string(manifest().join("tests/fixtures/ostergebete.print.json")).expect("fixture")
}
