//! Typst embedded as a Node addon (napi-rs).
//!
//! One `TypesetEngine` keeps one Typst world alive, so a recompile after a
//! small edit reuses Typst's memoized work (comemo). The app hands in the
//! whole `.typ` source; Core builds that source from the book.
//!
//! The world holds one source per **slot**: `main` (the book) and `cover`
//! (the separate cover sheet). Each slot keeps its own source and last
//! document, so setting the cover neither replaces the book's pages nor
//! throws away the book's memoized work.

mod pdfx;

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use napi::bindgen_prelude::*;
use napi::{Env, Task};
use napi_derive::napi;
use typst::diag::{FileError, FileResult};
use typst::foundations::{Bytes, Datetime, Duration, Element, Selector, Value};
use typst::introspection::MetadataElem;
use typst::syntax::{FileId, RootedPath, Source, VirtualPath, VirtualRoot};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World};
use typst_kit::fonts::FontStore;
use typst::layout::{Frame, FrameItem, Transform};
use typst_layout::PagedDocument;

/// The slots a source can be set in.
const SLOTS: [&str; 2] = ["main", "cover"];

fn slot_name(slot: Option<String>) -> Result<&'static str> {
    match slot.as_deref() {
        None | Some("main") => Ok("main"),
        Some("cover") => Ok("cover"),
        Some(other) => Err(Error::from_reason(format!("Unknown slot: {other}"))),
    }
}

fn slot_file(slot: &str) -> FileId {
    project_file(&format!("{slot}.typ")).expect("valid path")
}

struct BookWorld {
    library: LazyHash<Library>,
    fonts: FontStore,
    /// One source per slot (`main.typ`, `cover.typ`).
    sources: HashMap<FileId, Source>,
    /// The slot being compiled: Typst's main file.
    main: FileId,
    /// Files the source may read (images), set by the app. Nothing else on
    /// disk is reachable.
    files: HashMap<FileId, Bytes>,
}

impl World for BookWorld {
    fn library(&self) -> &LazyHash<Library> {
        &self.library
    }
    fn book(&self) -> &LazyHash<FontBook> {
        self.fonts.book()
    }
    fn main(&self) -> FileId {
        self.main
    }
    fn source(&self, id: FileId) -> FileResult<Source> {
        self.sources.get(&id).cloned().ok_or(FileError::AccessDenied)
    }
    fn file(&self, id: FileId) -> FileResult<Bytes> {
        if let Some(source) = self.sources.get(&id) {
            Ok(Bytes::from_string(source.clone()))
        } else if let Some(bytes) = self.files.get(&id) {
            Ok(bytes.clone())
        } else {
            Err(FileError::NotFound(id.vpath().get_without_slash().into()))
        }
    }
    fn font(&self, index: usize) -> Option<Font> {
        self.fonts.font(index)
    }
    fn today(&self, _offset: Option<Duration>) -> Option<Datetime> {
        None
    }
}

struct Inner {
    world: BookWorld,
    /// The last good document of each slot.
    documents: HashMap<&'static str, PagedDocument>,
    /// Memo entries unused for this many compiles are dropped.
    cache_age: usize,
    /// Files or fonts changed since the last compile of `main`.
    inputs_changed: bool,
    /// Font folders added after start (`addFontDir`), so none is scanned twice.
    font_dirs: std::collections::HashSet<std::path::PathBuf>,
}

#[napi(object)]
pub struct PageInfo {
    /// Trim size in pt (bleed not included).
    pub width: f64,
    pub height: f64,
    /// Bleed on each side in pt (0 when the page has none).
    pub bleed: f64,
    /// Changes when the page looks different; the renderer reuses SVGs by it.
    pub hash: String,
    /// Start of each text run as `[x, baseline y, x, baseline y, …]` in pt
    /// (distinct points only). The print view counts the lines of a Block
    /// piece from them.
    pub lines: Vec<f64>,
}

/// A `#metadata("…")` marker the template places around each Block cell.
#[napi(object)]
pub struct Anchor {
    pub value: String,
    /// 0-based page index.
    pub page: u32,
    /// pt from the top-left of the trim box.
    pub x: f64,
    pub y: f64,
}

#[napi(object)]
#[derive(Default)]
pub struct PdfOptions {
    /// CMYK ICC profile from the printer: makes the file PDF/X-4.
    pub output_profile: Option<Buffer>,
    /// Registered output condition, e.g. "FOGRA39". Without it the file names
    /// the profile itself ("Custom" + the profile's description).
    pub output_condition: Option<String>,
    /// Room for crop marks outside the bleed, pt: the BleedBox leaves it out.
    pub slug: Option<f64>,
}

/// What `inspectOutputProfile` found in an ICC file.
#[napi(object)]
pub struct OutputProfileInfo {
    /// The profile's own description (its `desc` tag), else "".
    pub description: String,
}

#[napi(object)]
pub struct CompileResult {
    pub ok: bool,
    /// Wall time of `typst::compile` alone.
    pub compile_ms: f64,
    /// Compile + anchor query + page hashes.
    pub total_ms: f64,
    pub pages: Vec<PageInfo>,
    pub anchors: Vec<Anchor>,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

fn project_file(path: &str) -> Option<FileId> {
    Some(FileId::new(RootedPath::new(VirtualRoot::Project, VirtualPath::new(path).ok()?)))
}

fn empty_sources() -> HashMap<FileId, Source> {
    SLOTS.iter().map(|slot| (slot_file(slot), Source::new(slot_file(slot), String::new()))).collect()
}

fn diag_text(world: &BookWorld, d: &typst::diag::SourceDiagnostic) -> String {
    use typst::WorldExt;
    let mut msg = d.message.to_string();
    // The line in the source the diagnostic is in (the slot compiled).
    let source = d.span.id().and_then(|id| world.sources.get(&id));
    if let (Some(range), Some(source)) = (world.range(d.span), source) {
        let text = source.text();
        let line = text[..range.start.min(text.len())].lines().count().max(1);
        msg = format!("line {line}: {msg}");
    }
    for hint in &d.hints {
        msg.push_str(&format!(" (hint: {})", hint.v));
    }
    msg
}

/// The engine lock. A panic while it was held must not stop the engine for
/// good: Typst state is rebuilt on the next compile anyway.
fn lock(inner: &Mutex<Inner>) -> MutexGuard<'_, Inner> {
    inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Now as a Typst datetime (UTC), for the PDF's creation date.
fn now_utc() -> Option<Datetime> {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs() as i64;
    let (days, rest) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u8;
    let month = (if mp < 10 { mp + 3 } else { mp - 9 }) as u8;
    let year = (yoe + era * 400 + i64::from(month <= 2)) as i32;
    Datetime::from_ymd_hms(
        year,
        month,
        day,
        (rest / 3600) as u8,
        (rest % 3600 / 60) as u8,
        (rest % 60) as u8,
    )
}

fn run_compile(inner: &mut Inner, source: &str, slot: &'static str) -> CompileResult {
    let started = Instant::now();
    let id = slot_file(slot);
    inner.world.main = id;
    let current = inner.world.sources.get_mut(&id).expect("every slot has a source");
    let source_changed = current.text() != source;
    if source_changed {
        // Incremental reparse: only the changed span of the syntax tree is new.
        current.replace(source);
    }
    let warned = typst::compile::<PagedDocument>(&inner.world);
    let compile_ms = started.elapsed().as_secs_f64() * 1000.0;
    let warnings: Vec<String> = warned
        .warnings
        .iter()
        .map(|d| diag_text(&inner.world, d))
        .collect();
    let mut missing = std::collections::BTreeSet::new();
    let result = match warned.output {
        Ok(document) => {
            let pages = document
                .pages()
                .iter()
                .map(|page| {
                    let size = page.frame.size();
                    let mut points = Vec::new();
                    walk_text(&page.frame, Transform::identity(), &mut points, &mut missing);
                    points.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.total_cmp(&b.0)));
                    points.dedup();
                    PageInfo {
                        lines: points.into_iter().flat_map(|(x, y)| [x, y]).collect(),
                        width: size.x.to_pt(),
                        height: size.y.to_pt(),
                        bleed: page.bleed.left.to_pt(),
                        hash: format!("{:032x}", typst::utils::hash128(&page.frame)),
                    }
                })
                .collect();
            let anchors = query_anchors(&document);
            inner.documents.insert(slot, document);
            let mut warnings = warnings;
            if !missing.is_empty() {
                warnings.push(missing_glyphs_warning(&missing));
            }
            CompileResult {
                ok: true,
                compile_ms,
                total_ms: 0.0,
                pages,
                anchors,
                errors: vec![],
                warnings,
            }
        }
        Err(errors) => CompileResult {
            ok: false,
            compile_ms,
            total_ms: 0.0,
            pages: vec![],
            anchors: vec![],
            errors: errors.iter().map(|d| diag_text(&inner.world, d)).collect(),
            warnings,
        },
    };
    // Keep the memo cache from growing without bound across many edits. Not
    // after the cover (one page): that would count as a compile the book's
    // entries went unused in, and the book's next compile would start cold.
    // Nor after the same book again (a PDF of what is shown, the view opened
    // again): Typst answers that from the top-level entry alone, the entries
    // under it count as unused, and the next edit would start cold.
    if slot == "main" && (source_changed || inner.inputs_changed) {
        typst::comemo::evict(inner.cache_age);
        inner.inputs_changed = false;
    }
    CompileResult {
        total_ms: started.elapsed().as_secs_f64() * 1000.0,
        ..result
    }
}

/// Collects the start of every text run (rounded to 0.01 pt) and characters
/// no font could set (glyph 0, ".notdef": they print blank or as a box).
fn walk_text(
    frame: &Frame,
    ts: Transform,
    points: &mut Vec<(f64, f64)>,
    missing: &mut std::collections::BTreeSet<char>,
) {
    for (pos, item) in frame.items() {
        match item {
            FrameItem::Group(group) => {
                let inner = ts.pre_concat(Transform::translate(pos.x, pos.y)).pre_concat(group.transform);
                walk_text(&group.frame, inner, points, missing);
            }
            FrameItem::Text(text) => {
                let at = pos.transform(ts);
                let round = |v: f64| (v * 100.0).round() / 100.0;
                points.push((round(at.x.to_pt()), round(at.y.to_pt())));
                for glyph in &text.glyphs {
                    if glyph.id != 0 {
                        continue;
                    }
                    if let Some(part) = text.text.get(glyph.range()) {
                        missing.extend(part.chars().filter(|c| !c.is_whitespace() && !c.is_control()));
                    }
                }
            }
            _ => {}
        }
    }
}

fn missing_glyphs_warning(missing: &std::collections::BTreeSet<char>) -> String {
    let shown: Vec<String> = missing.iter().take(8).map(|c| format!("{c} (U+{:04X})", *c as u32)).collect();
    let more = if missing.len() > 8 { format!(" and {} more", missing.len() - 8) } else { String::new() };
    format!("No print font has these characters, so they print blank: {}{more}", shown.join(", "))
}

fn query_anchors(document: &PagedDocument) -> Vec<Anchor> {
    use typst::introspection::Introspector;
    let introspector = document.introspector();
    let selector = Selector::Elem(Element::of::<MetadataElem>(), None);
    let mut anchors = Vec::new();
    for content in introspector.query(&selector).iter() {
        let Some(meta) = content.to_packed::<MetadataElem>() else { continue };
        let Value::Str(value) = &meta.value else { continue };
        let Some(location) = content.location() else { continue };
        let Some(position) = introspector.position(location) else {
            continue;
        };
        anchors.push(Anchor {
            value: value.to_string(),
            page: (position.page.get() - 1) as u32,
            x: position.point.x.to_pt(),
            y: position.point.y.to_pt(),
        });
    }
    anchors
}

#[napi]
pub struct TypesetEngine {
    inner: Arc<Mutex<Inner>>,
}

pub struct CompileTask {
    inner: Arc<Mutex<Inner>>,
    source: String,
    slot: &'static str,
}

impl Task for CompileTask {
    type Output = CompileResult;
    type JsValue = CompileResult;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut inner = lock(&self.inner);
        Ok(run_compile(&mut inner, &self.source, self.slot))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
impl TypesetEngine {
    /// `fontDirs` are scanned recursively. Typst's own fonts are not built in:
    /// the print fonts ship in `fonts/` (OFL), so the engine sets the same everywhere.
    /// System fonts only when `systemFonts` is true (slow first scan).
    #[napi(constructor)]
    pub fn new(font_dirs: Vec<String>, system_fonts: bool) -> Self {
        let mut fonts = FontStore::new();
        for dir in &font_dirs {
            fonts.extend(typst_kit::fonts::scan(std::path::Path::new(dir)));
        }
        if system_fonts {
            fonts.extend(typst_kit::fonts::system());
        }
        let world = BookWorld {
            library: LazyHash::new(Library::default()),
            fonts,
            sources: empty_sources(),
            main: slot_file("main"),
            files: HashMap::new(),
        };
        Self { inner: Arc::new(Mutex::new(Inner { world, documents: HashMap::new(), cache_age: 1, inputs_changed: false, font_dirs: Default::default() })) }
    }

    /// How many compiles an unused memo entry survives (default 1). Lower =
    /// less memory, higher = faster undo of a big change.
    #[napi]
    pub fn set_cache_age(&self, age: u32) {
        lock(&self.inner).cache_age = age as usize;
    }

    /// Drops the last document and the memo cache (print view closed). The
    /// next compile starts cold.
    #[napi]
    pub fn release(&self) {
        let mut inner = lock(&self.inner);
        inner.documents.clear();
        inner.world.sources = empty_sources();
        inner.world.files.clear();
        typst::comemo::evict(0);
    }

    /// Replaces the files the source may read, by path from the project root
    /// (`img/x.png` is `image("/img/x.png")` in the source).
    #[napi]
    pub fn set_files(&self, files: HashMap<String, Buffer>) -> Result<()> {
        let mut map = HashMap::new();
        for (path, bytes) in files {
            if path.split('/').any(|part| part.is_empty() || part == "." || part == "..")
                || SLOTS.iter().any(|slot| path == format!("{slot}.typ"))
            {
                return Err(Error::from_reason(format!("Invalid file path: {path}")));
            }
            let id = project_file(&path).ok_or_else(|| Error::from_reason(format!("Invalid file path: {path}")))?;
            map.insert(id, Bytes::new(bytes.to_vec()));
        }
        let mut inner = lock(&self.inner);
        inner.world.files = map;
        inner.inputs_changed = true;
        Ok(())
    }

    /// Adds the fonts in `dir` (scanned recursively; a missing folder has
    /// none) to those the engine knows. A folder already added is skipped.
    /// Fonts stay until the engine ends. Returns how many fonts were added.
    #[napi]
    pub fn add_font_dir(&self, dir: String) -> u32 {
        let path = std::path::PathBuf::from(&dir);
        let mut inner = lock(&self.inner);
        if !inner.font_dirs.insert(path.clone()) {
            return 0;
        }
        let found: Vec<_> = typst_kit::fonts::scan(&path).collect();
        let count = found.len() as u32;
        inner.world.fonts.extend(found);
        inner.inputs_changed = true;
        count
    }

    /// Font families the engine knows (for checking a template's fonts).
    #[napi]
    pub fn families(&self) -> Vec<String> {
        let inner = lock(&self.inner);
        inner.world.fonts.book().families().map(|(name, _)| name.to_string()).collect()
    }

    /// Sets `source` in `slot` (`"main"`, the default, or `"cover"`).
    #[napi]
    pub fn compile(&self, source: String, slot: Option<String>) -> Result<CompileResult> {
        let slot = slot_name(slot)?;
        let mut inner = lock(&self.inner);
        Ok(run_compile(&mut inner, &source, slot))
    }

    /// Same as `compile`, off the JS thread.
    #[napi(ts_return_type = "Promise<CompileResult>")]
    pub fn compile_async(&self, source: String, slot: Option<String>) -> Result<AsyncTask<CompileTask>> {
        let slot = slot_name(slot)?;
        Ok(AsyncTask::new(CompileTask { inner: self.inner.clone(), source, slot }))
    }

    /// SVG of one page of the slot's last successful compile, bleed
    /// included. With `expectedHash`, fails with "stale page" when the page
    /// has changed since (the caller asked about an older compile).
    #[napi]
    pub fn page_svg(&self, index: u32, expected_hash: Option<String>, slot: Option<String>) -> Result<String> {
        let slot = slot_name(slot)?;
        let inner = lock(&self.inner);
        let document = inner.documents.get(slot).ok_or_else(|| Error::from_reason("nothing compiled"))?;
        let page = document
            .pages()
            .get(index as usize)
            .ok_or_else(|| Error::from_reason("no such page"))?;
        if let Some(expected) = expected_hash {
            if format!("{:032x}", typst::utils::hash128(&page.frame)) != expected {
                return Err(Error::from_reason("stale page"));
            }
        }
        Ok(typst_svg::svg(page, &typst_svg::SvgOptions { render_bleed: true, pretty: false }))
    }

    /// Sets `source` and makes its PDF in one step, so the file is exactly
    /// this source. Fails when the source has errors. TrimBox and BleedBox
    /// come from the page bleed; with an output profile the file is PDF/X-4.
    #[napi]
    pub fn pdf(&self, source: String, options: Option<PdfOptions>, slot: Option<String>) -> Result<Buffer> {
        let slot = slot_name(slot)?;
        let mut inner = lock(&self.inner);
        let compiled = run_compile(&mut inner, &source, slot);
        if !compiled.ok {
            return Err(Error::from_reason(format!(
                "The book has errors: {}",
                compiled.errors.join("; ")
            )));
        }
        let document = inner.documents.get(slot).ok_or_else(|| Error::from_reason("nothing compiled"))?;
        let options = options.unwrap_or_default();
        let pdf_options = typst_pdf::PdfOptions {
            timestamp: now_utc().map(typst_pdf::Timestamp::new_utc),
            // PDF/X-4 is based on PDF 1.6.
            standards: typst_pdf::PdfStandards::new(&[typst_pdf::PdfStandard::V_1_6])
                .map_err(|e| Error::from_reason(e.message().to_string()))?,
            ..typst_pdf::PdfOptions::default()
        };
        let bytes = typst_pdf::pdf(document, &pdf_options).map_err(|errors| {
            Error::from_reason(
                errors.iter().map(|d| d.message.to_string()).collect::<Vec<_>>().join("; "),
            )
        })?;
        drop(inner);
        let intent = options.output_profile.as_ref().map(|icc| pdfx::OutputIntent {
            icc: icc.as_ref(),
            condition: options.output_condition.as_deref(),
        });
        let slug = options.slug.filter(|s| s.is_finite() && *s > 0.0).unwrap_or(0.0);
        let finished = pdfx::finish(bytes, intent, slug).map_err(Error::from_reason)?;
        Ok(finished.into())
    }
}

/// Checks that `bytes` is a CMYK output (printer) ICC profile and returns
/// its description. The same check runs again when a PDF/X file is made.
#[napi]
pub fn inspect_output_profile(bytes: Buffer) -> Result<OutputProfileInfo> {
    let profile = pdfx::check_profile(bytes.as_ref()).map_err(Error::from_reason)?;
    Ok(OutputProfileInfo { description: profile.description })
}
