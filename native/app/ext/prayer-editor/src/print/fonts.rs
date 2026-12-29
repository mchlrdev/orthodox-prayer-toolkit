//! The fonts of the pages: the bundled print cuts, the Library's `fonts/`
//! folder, then the installed ones, as the PDF takes them.
//!
//! The canvas draws with the same files, registered under alias names: the
//! editor's Source Serif is another cut of the same family name.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use prayer_typeset::FontStore;

const BUNDLED: [&[u8]; 7] = [
    include_bytes!("../../../../../../packages/typeset/fonts/SourceSerif4-Regular.ttf"),
    include_bytes!("../../../../../../packages/typeset/fonts/SourceSerif4-It.ttf"),
    include_bytes!("../../../../../../packages/typeset/fonts/SourceSerif4-Semibold.ttf"),
    include_bytes!("../../../../../../packages/typeset/fonts/SourceSerif4-SemiboldIt.ttf"),
    include_bytes!("../../../../../../packages/typeset/fonts/SourceSerif4-Bold.ttf"),
    include_bytes!("../../../../../../packages/typeset/fonts/SourceSerif4-BoldIt.ttf"),
    include_bytes!("../../../../../../packages/typeset/fonts/Ponomar-Regular.ttf"),
];

const PREFIX: &str = "Print ";

pub struct PrintFonts {
    pub store: Arc<FontStore>,
    /// Families drawn under their alias (bundled and Library).
    aliased: HashSet<String>,
    /// The files the canvas needs, under the alias names.
    files: Vec<Vec<u8>>,
}

impl PrintFonts {
    /// The fonts for the Library at `root`, read once per session.
    pub fn of(root: Option<&Path>) -> Arc<PrintFonts> {
        static STORES: OnceLock<Mutex<HashMap<Option<PathBuf>, Arc<PrintFonts>>>> = OnceLock::new();
        let folder = root.map(|r| r.join("fonts")).filter(|f| f.is_dir());
        let mut stores = STORES
            .get_or_init(Mutex::default)
            .lock()
            .expect("font lock");
        stores
            .entry(folder.clone())
            .or_insert_with(|| Arc::new(Self::load(folder.as_deref())))
            .clone()
    }

    fn load(folder: Option<&Path>) -> Self {
        let start = crate::view::timing().then(std::time::Instant::now);
        let mut store = FontStore::new();
        let mut aliased = HashSet::new();
        let mut files = Vec::new();
        let mut draw = |data: &[u8]| match renamed(data, PREFIX) {
            Some((font, families)) => {
                aliased.extend(families);
                files.push(font);
            }
            // A collection keeps its names.
            None => files.push(data.to_vec()),
        };
        for data in BUNDLED {
            store.add_font(data);
            draw(data);
        }
        if let Some(folder) = folder {
            store.add_dir(folder);
            let entries = std::fs::read_dir(folder).into_iter().flatten().flatten();
            for path in entries.map(|e| e.path()) {
                let kind = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(str::to_lowercase);
                if matches!(kind.as_deref(), Some("ttf" | "otf" | "ttc"))
                    && let Ok(data) = std::fs::read(&path)
                {
                    draw(&data);
                }
            }
        }
        store.add_system_fonts();
        if let Some(start) = start {
            eprintln!("TIMING print-fonts {:?} t {:.1}", start.elapsed(), crate::view::epoch_ms());
        }
        Self {
            store: Arc::new(store),
            aliased,
            files,
        }
    }

    /// The name the canvas knows `family` by.
    pub fn draw_family(&self, family: &str) -> String {
        if self.aliased.contains(family) {
            format!("{PREFIX}{family}")
        } else {
            family.to_owned()
        }
    }

    /// The files to register with the platform (on the UI thread).
    pub fn files(&self) -> &[Vec<u8>] {
        &self.files
    }
}

fn u16_at(data: &[u8], at: usize) -> Option<usize> {
    Some(u16::from_be_bytes(data.get(at..at + 2)?.try_into().ok()?) as usize)
}

fn u32_at(data: &[u8], at: usize) -> Option<usize> {
    Some(u32::from_be_bytes(data.get(at..at + 4)?.try_into().ok()?) as usize)
}

/// A copy of the font with `prefix` before its names (family, full and
/// PostScript name), and the family names it had. `None` for what is not one
/// plain font.
pub fn renamed(data: &[u8], prefix: &str) -> Option<(Vec<u8>, Vec<String>)> {
    let version = data.get(0..4)?;
    if version != [0, 1, 0, 0] && version != b"OTTO" && version != b"true" {
        return None;
    }
    let tables = u16_at(data, 4)?;
    let record = (0..tables)
        .map(|i| 12 + 16 * i)
        .find(|at| data.get(*at..*at + 4) == Some(b"name"))?;
    let at = u32_at(data, record + 8)?;
    let table = data.get(at..at + u32_at(data, record + 12)?)?;
    let (count, strings) = (u16_at(table, 2)?, u16_at(table, 4)?);

    let mut records = Vec::with_capacity(count * 12);
    let mut texts = Vec::new();
    let mut families = Vec::new();
    for i in 0..count {
        let r = 6 + 12 * i;
        let (platform, name) = (u16_at(table, r)?, u16_at(table, r + 6)?);
        let (length, offset) = (u16_at(table, r + 8)?, u16_at(table, r + 10)?);
        let mut text = table
            .get(strings + offset..strings + offset + length)?
            .to_vec();
        // Windows and Unicode names are UTF-16, the old Mac ones one byte.
        let wide = platform != 1;
        if matches!(name, 1 | 4 | 6 | 16) {
            if wide && matches!(name, 1 | 16) {
                let (pairs, _) = text.as_chunks::<2>();
                let units: Vec<u16> = pairs.iter().map(|c| u16::from_be_bytes(*c)).collect();
                families.push(String::from_utf16_lossy(&units));
            }
            // A PostScript name has no spaces.
            let prefix = if name == 6 {
                prefix.replace(' ', "-")
            } else {
                prefix.to_owned()
            };
            let mut longer: Vec<u8> = if wide {
                prefix.encode_utf16().flat_map(u16::to_be_bytes).collect()
            } else {
                prefix.into_bytes()
            };
            longer.append(&mut text);
            text = longer;
        }
        records.extend_from_slice(table.get(r..r + 8)?);
        records.extend_from_slice(&(text.len() as u16).to_be_bytes());
        records.extend_from_slice(&(texts.len() as u16).to_be_bytes());
        texts.append(&mut text);
    }

    let mut name_table = vec![0, 0];
    name_table.extend_from_slice(&(count as u16).to_be_bytes());
    name_table.extend_from_slice(&((6 + records.len()) as u16).to_be_bytes());
    name_table.append(&mut records);
    name_table.append(&mut texts);

    // The new table goes to the end; its record points there.
    let mut out = data.to_vec();
    while !out.len().is_multiple_of(4) {
        out.push(0);
    }
    let start = (out.len() as u32).to_be_bytes();
    let length = (name_table.len() as u32).to_be_bytes();
    out.append(&mut name_table);
    out[record + 8..record + 12].copy_from_slice(&start);
    out[record + 12..record + 16].copy_from_slice(&length);
    families.sort();
    families.dedup();
    Some((out, families))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_renamed_font_is_the_same_font_under_another_name() {
        let (font, families) = renamed(BUNDLED[2], PREFIX).expect("a plain font");
        assert!(families.contains(&"Source Serif 4".to_owned()));
        let mut store = FontStore::new();
        // The store keeps static bytes: a test may leak a copy.
        store.add_font(Vec::leak(font));
        let face = store
            .query("Print Source Serif 4", 600, false)
            .expect("found");
        assert_eq!(store.face(face).weight, 600);
        assert!(store.query("Source Serif 4", 600, false).is_none());
    }
}
