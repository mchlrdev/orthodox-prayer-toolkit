//! hayro names no font for a glyph; it only gives a key: a hash of the font
//! program. So the page's font dictionaries are walked and their programs
//! hashed the same way (`hayro-font`, `content_hash`), which yields the name.

use std::collections::{HashMap, HashSet};
use std::hash::Hash;

use hayro::hayro_interpret::font::StandardFont;
use hayro::hayro_syntax::object::{Array, Dict, Name, ObjectIdentifier, Stream, dict::keys};
use hayro::hayro_syntax::page::Page;
use siphasher::sip128::{Hasher128, SipHasher13};

/// What `pdfLayout.ts` asks about a font.
#[derive(Clone, Debug)]
pub struct FontFace {
    /// BaseFont without the subset prefix.
    pub name: String,
    pub bold: bool,
    pub italic: bool,
}

const ITALIC_FLAG: u32 = 1 << 6;
const FORCE_BOLD_FLAG: u32 = 1 << 18;
/// Forms inside forms are followed this deep.
const MAX_DEPTH: usize = 8;

fn program_key(data: &[u8]) -> u128 {
    let mut state = SipHasher13::new();
    (data, 0u32).hash(&mut state);
    state.finish128().as_u128()
}

fn strip_subset(name: &str) -> &str {
    match name.split_once('+') {
        Some((prefix, rest)) if prefix.len() == 6 && prefix.bytes().all(|b| b.is_ascii_uppercase()) => rest,
        _ => name,
    }
}

pub fn face_of(name: &str, flags: u32, weight: u32) -> FontFace {
    let name = strip_subset(name).to_string();
    let lower = name.to_ascii_lowercase();
    let bold = flags & FORCE_BOLD_FLAG != 0
        || weight >= 600
        || ["bold", "black", "heavy", "semibold", "demi"]
            .iter()
            .any(|w| lower.contains(w));
    let italic = flags & ITALIC_FLAG != 0 || ["italic", "oblique", "kursiv"].iter().any(|w| lower.contains(w));
    FontFace { name, bold, italic }
}

/// Font programs of a document by key, filled page by page.
#[derive(Default)]
pub struct Fonts {
    faces: HashMap<u128, FontFace>,
    seen: HashSet<ObjectIdentifier>,
}

impl Fonts {
    pub fn face(&self, key: u128) -> Option<&FontFace> {
        self.faces.get(&key)
    }

    /// Learn the fonts a page (and the forms it draws) can use.
    pub fn add_page(&mut self, page: &Page<'_>) {
        let resources = page.resources();
        self.add_fonts(&resources.fonts);
        self.add_forms(&resources.x_objects, 0);
        self.add_forms(&resources.patterns, 0);
    }

    fn add_forms(&mut self, objects: &Dict<'_>, depth: usize) {
        if depth >= MAX_DEPTH {
            return;
        }
        for key in objects.keys() {
            let Some(stream) = objects.get::<Stream<'_>>(key.as_ref()) else {
                continue;
            };
            let dict = stream.dict();
            if let Some(id) = dict.obj_id()
                && !self.seen.insert(id)
            {
                continue;
            }
            if let Some(resources) = dict.get::<Dict<'_>>(keys::RESOURCES) {
                if let Some(fonts) = resources.get::<Dict<'_>>(keys::FONT) {
                    self.add_fonts(&fonts);
                }
                if let Some(inner) = resources.get::<Dict<'_>>(keys::XOBJECT) {
                    self.add_forms(&inner, depth + 1);
                }
            }
        }
    }

    fn add_fonts(&mut self, fonts: &Dict<'_>) {
        for key in fonts.keys() {
            let Some(font) = fonts.get::<Dict<'_>>(key.as_ref()) else {
                continue;
            };
            if let Some(id) = font.obj_id()
                && !self.seen.insert(id)
            {
                continue;
            }
            self.add_font(&font);
        }
    }

    fn add_font(&mut self, font: &Dict<'_>) {
        let base = font
            .get::<Name<'_>>(keys::BASE_FONT)
            .map(|n| n.as_str().to_string())
            .unwrap_or_default();
        // A composite font keeps its descriptor in its descendant.
        let descendant = font
            .get::<Array<'_>>(keys::DESCENDANT_FONTS)
            .and_then(|a| a.iter::<Dict<'_>>().next());
        let descriptor = descendant
            .as_ref()
            .unwrap_or(font)
            .get::<Dict<'_>>(keys::FONT_DESC)
            .unwrap_or_default();
        let flags = descriptor.get::<u32>(keys::FLAGS).unwrap_or(0);
        let weight = descriptor.get::<f32>(keys::FONT_WEIGHT).unwrap_or(0.0) as u32;
        let face = face_of(&base, flags, weight);
        let mut embedded = false;
        for file in [keys::FONT_FILE, keys::FONT_FILE2, keys::FONT_FILE3] {
            let Some(stream) = descriptor.get::<Stream<'_>>(file) else {
                continue;
            };
            let Ok(data) = stream.decoded() else { continue };
            self.faces.entry(program_key(&data)).or_insert_with(|| face.clone());
            embedded = true;
        }
        if !embedded && !base.is_empty() {
            // Drawn with one of hayro's substitutes; the key is that substitute's.
            let (data, index) = standard_for(&face).get_font_data();
            let mut state = SipHasher13::new();
            (data.as_ref().as_ref(), index).hash(&mut state);
            self.faces.entry(state.finish128().as_u128()).or_insert(face);
        }
    }
}

fn standard_for(face: &FontFace) -> StandardFont {
    use StandardFont::*;
    let lower = face.name.to_ascii_lowercase();
    let (bold, italic) = (face.bold, face.italic);
    let pick = |r, b, i, bi| match (bold, italic) {
        (false, false) => r,
        (true, false) => b,
        (false, true) => i,
        (true, true) => bi,
    };
    if lower.contains("symbol") {
        Symbol
    } else if lower.contains("dingbat") {
        ZapfDingBats
    } else if lower.contains("courier") {
        pick(Courier, CourierBold, CourierOblique, CourierBoldOblique)
    } else if lower.contains("times") {
        pick(TimesRoman, TimesBold, TimesItalic, TimesBoldItalic)
    } else {
        pick(Helvetica, HelveticaBold, HelveticaOblique, HelveticaBoldOblique)
    }
}
