//! The jobs of the reader process. One process does one job: a request line on
//! stdin, then progress lines and one result line on stdout.

use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::{docx, html, ocr, pdf, picture};

/// Largest files taken, by kind.
const PDF_BYTES: u64 = 300 * 1024 * 1024;
const IMAGE_BYTES: u64 = 100 * 1024 * 1024;
const DOCX_BYTES: u64 = 50 * 1024 * 1024;
const HTML_BYTES: u64 = 20 * 1024 * 1024;
const PDF_PAGES: usize = 3000;
/// Recognition takes seconds a page.
const SCAN_PAGES: usize = 500;
/// Characters of a whole PDF; more is not a prayer book.
const GLYPHS: usize = 8_000_000;
/// Page pictures are at most this wide (screen and thumbnail).
const PICTURE_WIDTH: u32 = 3000;

#[derive(Deserialize)]
#[serde(tag = "job", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Request {
    /// The text layer of every page (`pdfText.ts`).
    PdfText {
        file: PathBuf,
    },
    /// One page as a picture, `width` pixels wide: the scan view, the dialog's thumbnail.
    PdfPage {
        file: PathBuf,
        page: usize,
        width: u32,
        out: PathBuf,
    },
    /// Recognise an image file; also writes it as recognised, for the scan view.
    ScanImage {
        file: PathBuf,
        languages: Vec<String>,
        packs: BTreeMap<String, PathBuf>,
        out: PathBuf,
    },
    /// Recognise every page of a PDF without a text layer.
    ScanPdf {
        file: PathBuf,
        languages: Vec<String>,
        packs: BTreeMap<String, PathBuf>,
        out: PathBuf,
    },
    /// A page as a browser would show it: `text`, or the content of `file`.
    Html {
        file: Option<PathBuf>,
        text: Option<String>,
    },
    Docx {
        file: PathBuf,
    },
}

impl Request {
    /// The one folder a job may write into.
    pub fn out(&self) -> Option<&Path> {
        match self {
            Request::PdfPage { out, .. } | Request::ScanImage { out, .. } | Request::ScanPdf { out, .. } => Some(out),
            _ => None,
        }
    }

    pub fn memory_limit(&self) -> usize {
        match self {
            Request::ScanImage { .. } | Request::ScanPdf { .. } => 2048 << 20,
            _ => 1536 << 20,
        }
    }
}

fn load(file: &Path, most: u64) -> Result<Vec<u8>, String> {
    let open = fs::File::open(file).map_err(|e| format!("The file cannot be read: {e}"))?;
    // A pipe or device would never end.
    if !open.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("This is not a file".into());
    }
    let mut data = Vec::new();
    open.take(most + 1)
        .read_to_end(&mut data)
        .map_err(|e| format!("The file cannot be read: {e}"))?;
    if data.len() as u64 > most {
        return Err("This file is too large to import".into());
    }
    Ok(data)
}

fn pages_of(data: Vec<u8>, most: usize) -> Result<pdf::Document, String> {
    let document = pdf::open(data)?;
    if document.pages().len() > most {
        return Err(format!("This PDF has more than {most} pages"));
    }
    Ok(document)
}

fn save(out: &Path, name: &str, bytes: Vec<u8>) -> Result<String, String> {
    let path = out.join(name);
    fs::write(&path, bytes).map_err(|e| format!("Cannot write the picture: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

/// The packs of the chosen languages, unpacked into `out`.
fn prepare(languages: &[String], packs: &BTreeMap<String, PathBuf>, out: &Path) -> Result<PathBuf, String> {
    let chosen = languages
        .iter()
        .map(|code| {
            let pack = packs
                .get(code)
                .ok_or_else(|| format!("The language pack “{code}” is not downloaded"))?;
            // The code becomes a file name.
            if !code.chars().all(|c| c.is_ascii_alphabetic() || c == '_') {
                return Err(format!("“{code}” is not a language code"));
            }
            Ok((code.clone(), pack))
        })
        .collect::<Result<Vec<_>, String>>()?;
    let folder = out.join("tessdata");
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    ocr::unpack(&chosen, &folder)?;
    Ok(folder)
}

/// Runs a job; `progress` gets 0–1.
pub fn run(request: &Request, progress: &mut dyn FnMut(f64)) -> Result<Value, String> {
    let json = |value: &dyn erased::Json| value.to_value();
    match request {
        Request::PdfText { file } => {
            let document = pages_of(load(file, PDF_BYTES)?, PDF_PAGES)?;
            let count = document.pages().len();
            let mut reader = pdf::text::TextReader::new(GLYPHS);
            let mut pages = Vec::with_capacity(count);
            for (i, page) in document.pages().iter().enumerate() {
                let text = reader
                    .page(&document, page, i as u32 + 1)
                    .map_err(|_| "This PDF has too much text to import".to_string())?;
                pages.push(text);
                progress((i + 1) as f64 / count as f64);
            }
            Ok(json!({ "pages": json(&pages)? }))
        }
        Request::PdfPage { file, page, width, out } => {
            let document = pages_of(load(file, PDF_BYTES)?, PDF_PAGES)?;
            let count = document.pages().len();
            let at = page
                .checked_sub(1)
                .and_then(|i| document.pages().get(i))
                .ok_or("No such page")?;
            let (w, h) = at.render_dimensions();
            let scale = (*width).clamp(1, PICTURE_WIDTH) as f32 / w.max(1.0);
            let image = pdf::render::page(at, scale)?;
            let path = save(out, &format!("page-{page}-{width}.jpg"), picture::jpeg(&image, 80)?)?;
            Ok(json!({ "image": path, "width": w, "height": h, "pages": count }))
        }
        Request::ScanImage {
            file,
            languages,
            packs,
            out,
        } => {
            let folder = prepare(languages, packs, out)?;
            let image = picture::load(&load(file, IMAGE_BYTES)?)?;
            let shown = save(out, "scan.jpg", picture::jpeg(&image, 92)?)?;
            let lines = ocr::recognize(&image, &folder, languages, &mut |p| progress(f64::from(p)))?;
            Ok(json!({ "image": shown, "width": image.width(), "height": image.height(), "lines": json(&lines)? }))
        }
        Request::ScanPdf {
            file,
            languages,
            packs,
            out,
        } => {
            let folder = prepare(languages, packs, out)?;
            let document = pages_of(load(file, PDF_BYTES)?, SCAN_PAGES)?;
            let count = document.pages().len();
            let mut pages = Vec::with_capacity(count);
            for (i, page) in document.pages().iter().enumerate() {
                let (width, height) = page.render_dimensions();
                // As `readScannedPdf`: the longest side at recognition size.
                let scale = (picture::MAX_SIDE as f32 / width.max(height).max(1.0)).min(4.0);
                let image = pdf::render::page(page, scale)?;
                let lines = ocr::recognize(&image, &folder, languages, &mut |p| {
                    progress((i as f64 + f64::from(p)) / count as f64)
                })?;
                pages.push(
                    json!({ "page": i + 1, "width": width, "height": height, "scale": scale, "lines": json(&lines)? }),
                );
            }
            Ok(json!({ "pages": pages }))
        }
        Request::Html { file, text } => {
            let text = match (text, file) {
                (Some(text), _) => text.clone(),
                // As `File.text()`: UTF-8, bad bytes replaced.
                (None, Some(file)) => String::from_utf8_lossy(&load(file, HTML_BYTES)?).into_owned(),
                (None, None) => return Err("Nothing to read".into()),
            };
            json(&html::read(&text)?)
        }
        Request::Docx { file } => json(&docx::read(&load(file, DOCX_BYTES)?)?),
    }
}

/// `serde_json::to_value` behind one signature for the differing results.
mod erased {
    pub trait Json {
        fn to_value(&self) -> Result<serde_json::Value, String>;
    }
    impl<T: serde::Serialize> Json for T {
        fn to_value(&self) -> Result<serde_json::Value, String> {
            serde_json::to_value(self).map_err(|e| e.to_string())
        }
    }
}
