//! Fonts: the faces the kernel shapes and measures with.
//!
//! Font files are read once per process and kept: faces borrow their bytes, and
//! the shell keeps drawing with them for as long as it runs.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use rustybuzz::ttf_parser::{self, Tag};
use rustybuzz::{Face, Variation};

/// A face of a [`FontStore`], valid for that store only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct FaceId(pub u32);

pub struct FontFace {
    /// The whole font file; the shell draws glyphs from it.
    pub data: &'static [u8],
    pub index: u32,
    /// Variation axis values applied (variable fonts only).
    pub variations: Vec<(Tag, f32)>,
    pub family: String,
    /// Weight and style of the face itself (a shell must not embolden it).
    pub weight: u16,
    pub italic: bool,
    pub face: Face<'static>,
    pub units_per_em: f32,
    /// Ascender and descender in em (the descender is negative).
    pub ascender: f32,
    pub descender: f32,
    pub small_caps: bool,
}

impl FontFace {
    /// Has a glyph for the character, or for the parts shaping puts together
    /// (a letter and its accent).
    pub fn covers(&self, ch: char) -> bool {
        covered(&self.face, ch)
    }

    /// `text` with each character the face has only in parts (a letter and its
    /// accent) written as these parts.
    pub fn spelled(&self, text: String) -> String {
        let whole = |c: char| (c as u32) < 0xc0 || self.face.glyph_index(c).is_some();
        if text.chars().all(whole) {
            return text;
        }
        let mut out = String::with_capacity(text.len() + 4);
        for c in text.chars() {
            if !whole(c) && self.covers(c) {
                unicode_normalization::char::decompose_canonical(c, |part| out.push(part));
            } else {
                out.push(c);
            }
        }
        out
    }
}

fn covered(face: &ttf_parser::Face, ch: char) -> bool {
    if face.glyph_index(ch).is_some() {
        return true;
    }
    let mut parts = 0;
    let mut all = true;
    unicode_normalization::char::decompose_canonical(ch, |part| {
        parts += 1;
        all &= face.glyph_index(part).is_some();
    });
    parts > 1 && all
}

/// Families tried, in this order, before any other installed font.
const PREFERRED_FALLBACKS: [&str; 13] = [
    "Noto Serif",
    "Noto Sans",
    "Noto Naskh Arabic",
    "Noto Serif Hebrew",
    "Times New Roman",
    "Geeza Pro",
    "Hiragino Mincho ProN",
    "Yu Mincho",
    "PingFang SC",
    "Arial Hebrew",
    "Segoe UI",
    "DejaVu Serif",
    "Arial Unicode MS",
];

#[derive(Default)]
struct Loaded {
    faces: Vec<Arc<FontFace>>,
    /// By weight and style, then family: looked up without building a key.
    by_query: HashMap<(u16, bool), HashMap<String, Option<FaceId>>>,
    /// By file face, and the weight set on a variable font (else 0).
    by_id: HashMap<(fontdb::ID, u16), FaceId>,
    fallbacks: HashMap<(char, u16, bool), Option<FaceId>>,
    /// The same for letters with marks.
    clusters: HashMap<(String, u16, bool), Option<FaceId>>,
}

pub struct FontStore {
    db: fontdb::Database,
    /// Faces of the font folders given to the store (not the system's).
    own: Vec<fontdb::ID>,
    loaded: RwLock<Loaded>,
    missing_chars: Mutex<HashSet<char>>,
    missing_families: Mutex<HashSet<String>>,
}

impl Default for FontStore {
    fn default() -> Self {
        Self::new()
    }
}

impl FontStore {
    pub fn new() -> Self {
        Self {
            db: fontdb::Database::new(),
            own: Vec::new(),
            loaded: RwLock::default(),
            missing_chars: Mutex::default(),
            missing_families: Mutex::default(),
        }
    }

    /// A folder of fonts (the bundled ones, a Library's `fonts/`). Add these
    /// before the system fonts, so they win for a family both have.
    pub fn add_dir(&mut self, dir: impl AsRef<Path>) {
        let before: HashSet<fontdb::ID> = self.db.faces().map(|f| f.id).collect();
        self.db.load_fonts_dir(dir);
        let added: Vec<fontdb::ID> = self
            .db
            .faces()
            .map(|f| f.id)
            .filter(|id| !before.contains(id))
            .collect();
        self.own.extend(added);
        self.reset();
    }

    /// A font from its bytes (one an app carries in its binary). Like
    /// [`Self::add_dir`], before the system fonts.
    pub fn add_font(&mut self, data: &'static [u8]) {
        let ids = self
            .db
            .load_font_source(fontdb::Source::Binary(Arc::new(data)));
        self.own.extend(ids);
        self.reset();
    }

    pub fn add_system_fonts(&mut self) {
        self.db.load_system_fonts();
        self.reset();
    }

    fn reset(&mut self) {
        let loaded = self.loaded.get_mut().expect("font lock");
        loaded.by_query.clear();
        loaded.fallbacks.clear();
        loaded.clusters.clear();
    }

    /// Every family a text can name, sorted.
    pub fn families(&self) -> Vec<String> {
        let names: std::collections::BTreeSet<&str> = self
            .db
            .faces()
            .filter_map(|face| face.families.first().map(|(name, _)| name.as_str()))
            // Hidden system faces start with a dot.
            .filter(|name| !name.starts_with('.'))
            .collect();
        names.into_iter().map(str::to_owned).collect()
    }

    pub fn face(&self, id: FaceId) -> Arc<FontFace> {
        self.loaded.read().expect("font lock").faces[id.0 as usize].clone()
    }

    /// Characters no font had since the store was made; they show as boxes.
    pub fn missing_chars(&self) -> Vec<char> {
        let mut out: Vec<char> = self
            .missing_chars
            .lock()
            .expect("font lock")
            .iter()
            .copied()
            .collect();
        out.sort_unstable();
        out
    }

    /// Named families that are not there; their text uses a fallback.
    pub fn missing_families(&self) -> Vec<String> {
        let mut out: Vec<String> = self
            .missing_families
            .lock()
            .expect("font lock")
            .iter()
            .cloned()
            .collect();
        out.sort();
        out
    }

    /// The face of `family` closest to the weight and style.
    pub fn query(&self, family: &str, weight: u16, italic: bool) -> Option<FaceId> {
        let cached = self.loaded.read().expect("font lock");
        if let Some(found) = cached
            .by_query
            .get(&(weight, italic))
            .and_then(|by| by.get(family))
        {
            return *found;
        }
        drop(cached);
        let style = if italic {
            fontdb::Style::Italic
        } else {
            fontdb::Style::Normal
        };
        // Among the families of this name, the store's own folders first.
        let found = self
            .db
            .query(&fontdb::Query {
                families: &[fontdb::Family::Name(family)],
                weight: fontdb::Weight(weight),
                stretch: fontdb::Stretch::Normal,
                style,
            })
            .and_then(|id| self.load(id, weight));
        if found.is_none() {
            self.missing_families
                .lock()
                .expect("font lock")
                .insert(family.to_owned());
        }
        let mut loaded = self.loaded.write().expect("font lock");
        loaded
            .by_query
            .entry((weight, italic))
            .or_default()
            .insert(family.to_owned(), found);
        found
    }

    /// A face for a character the paragraph's fonts lack.
    pub fn fallback(&self, ch: char, weight: u16, italic: bool) -> Option<FaceId> {
        let key = (ch, weight, italic);
        if let Some(found) = self.loaded.read().expect("font lock").fallbacks.get(&key) {
            return *found;
        }
        let found = self
            .candidates(weight, italic)
            .find(|id| self.has_char(*id, ch))
            .and_then(|id| self.load(id, weight));
        if found.is_none() {
            self.missing(ch);
        }
        self.loaded
            .write()
            .expect("font lock")
            .fallbacks
            .insert(key, found);
        found
    }

    /// A face for a letter with its marks: one that has all of `chars`.
    pub fn fallback_all(&self, chars: &[char], weight: u16, italic: bool) -> Option<FaceId> {
        let key = (chars.iter().collect::<String>(), weight, italic);
        if let Some(found) = self.loaded.read().expect("font lock").clusters.get(&key) {
            return *found;
        }
        let found = self
            .candidates(weight, italic)
            .find(|id| chars.iter().all(|c| self.has_char(*id, *c)))
            .and_then(|id| self.load(id, weight));
        self.loaded
            .write()
            .expect("font lock")
            .clusters
            .insert(key, found);
        found
    }

    /// Notes a character that shows as a box.
    pub(crate) fn missing(&self, ch: char) {
        self.missing_chars.lock().expect("font lock").insert(ch);
    }

    /// The faces to fall back on: the store's own, the preferred families,
    /// then any installed font: the plainest first, by family name, so the
    /// choice is the same on every start. Last resort fonts draw boxes for
    /// everything and are left out.
    fn candidates(&self, weight: u16, italic: bool) -> impl Iterator<Item = fontdb::ID> {
        let own = self.own.iter().copied();
        let preferred = PREFERRED_FALLBACKS.iter().filter_map(move |family| {
            self.db.query(&fontdb::Query {
                families: &[fontdb::Family::Name(family)],
                weight: fontdb::Weight(weight),
                stretch: fontdb::Stretch::Normal,
                style: if italic {
                    fontdb::Style::Italic
                } else {
                    fontdb::Style::Normal
                },
            })
        });
        let mut rest: Vec<&fontdb::FaceInfo> = Vec::new();
        let mut sorted = false;
        // Sorted only once the first two ran out.
        let rest = std::iter::from_fn({
            let mut at = 0;
            move || {
                if !sorted {
                    rest = self.db.faces().collect();
                    rest.sort_by_key(|f| {
                        (
                            f.stretch != fontdb::Stretch::Normal,
                            (f.style != fontdb::Style::Normal) != italic,
                            f.weight.0.abs_diff(weight),
                            f.families.first().map(|n| n.0.clone()).unwrap_or_default(),
                            f.index,
                        )
                    });
                    sorted = true;
                }
                let next = rest.get(at).map(|f| f.id);
                at += 1;
                next
            }
        });
        own.chain(preferred)
            .chain(rest)
            .filter(|id| !self.is_last_resort(*id))
    }

    fn is_last_resort(&self, id: fontdb::ID) -> bool {
        self.db.face(id).is_none_or(|f| {
            f.families
                .iter()
                .any(|(name, _)| name.contains("LastResort") || name.starts_with('.'))
        })
    }

    fn has_char(&self, id: fontdb::ID, ch: char) -> bool {
        self.db
            .with_face_data(id, |data, index| {
                ttf_parser::Face::parse(data, index).is_ok_and(|face| covered(&face, ch))
            })
            .unwrap_or(false)
    }

    fn load(&self, id: fontdb::ID, weight: u16) -> Option<FaceId> {
        let info = self.db.face(id)?;
        let variable = self
            .db
            .with_face_data(id, |data, index| {
                ttf_parser::Face::parse(data, index).is_ok_and(|f| {
                    f.variation_axes()
                        .into_iter()
                        .any(|a| a.tag == Tag::from_bytes(b"wght"))
                })
            })
            .unwrap_or(false);
        let key = (id, if variable { weight } else { 0 });
        if let Some(found) = self.loaded.read().expect("font lock").by_id.get(&key) {
            return Some(*found);
        }
        let data = match &info.source {
            fontdb::Source::Binary(data) => intern_binary(data.as_ref().as_ref()),
            fontdb::Source::File(path) | fontdb::Source::SharedFile(path, _) => intern_file(path)?,
        };
        let mut face = Face::from_slice(data, info.index)?;
        let mut variations = Vec::new();
        if variable {
            variations.push((Tag::from_bytes(b"wght"), f32::from(weight)));
            face.set_variations(&[Variation {
                tag: Tag::from_bytes(b"wght"),
                value: f32::from(weight),
            }]);
        }
        let units = face.units_per_em() as f32;
        let small_caps = face.tables().gsub.is_some_and(|gsub| {
            gsub.features
                .into_iter()
                .any(|f| f.tag == Tag::from_bytes(b"smcp"))
        });
        let entry = Arc::new(FontFace {
            data,
            index: info.index,
            variations,
            family: info
                .families
                .first()
                .map(|n| n.0.clone())
                .unwrap_or_default(),
            weight: if variable { weight } else { info.weight.0 },
            italic: info.style != fontdb::Style::Normal,
            units_per_em: units,
            ascender: f32::from(face.ascender()) / units,
            descender: f32::from(face.descender()) / units,
            small_caps,
            face,
        });
        let mut loaded = self.loaded.write().expect("font lock");
        // Another thread may have loaded it meanwhile; a font has one id.
        if let Some(found) = loaded.by_id.get(&key) {
            return Some(*found);
        }
        let face_id = FaceId(loaded.faces.len() as u32);
        loaded.faces.push(entry);
        loaded.by_id.insert(key, face_id);
        Some(face_id)
    }
}

/// The bytes of a font file, read once per process.
fn intern_file(path: &Path) -> Option<&'static [u8]> {
    static FILES: OnceLock<Mutex<HashMap<PathBuf, &'static [u8]>>> = OnceLock::new();
    let mut files = FILES.get_or_init(Mutex::default).lock().expect("font lock");
    if let Some(data) = files.get(path) {
        return Some(data);
    }
    let data: &'static [u8] = Box::leak(std::fs::read(path).ok()?.into_boxed_slice());
    files.insert(path.to_path_buf(), data);
    Some(data)
}

fn intern_binary(data: &[u8]) -> &'static [u8] {
    static BLOBS: OnceLock<Mutex<Vec<&'static [u8]>>> = OnceLock::new();
    let mut blobs = BLOBS.get_or_init(Mutex::default).lock().expect("font lock");
    if let Some(found) = blobs.iter().find(|b| **b == data) {
        return found;
    }
    let leaked: &'static [u8] = Box::leak(data.to_vec().into_boxed_slice());
    blobs.push(leaked);
    leaked
}
