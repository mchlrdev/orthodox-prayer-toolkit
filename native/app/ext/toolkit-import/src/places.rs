//! Where the helpers and the downloaded files are.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use nsh_core::prelude::module;

/// The app's own folder for downloads: TSX passes `process.dataDir` (Rust can
/// read it only at some moments). `PRAYER_TOOLKIT_DATA` moves it (tests).
pub fn data(app: &str) -> Result<PathBuf, String> {
    if let Some(dir) = prayer_env::var("PRAYER_TOOLKIT_DATA") {
        return Ok(PathBuf::from(dir));
    }
    // Only the headless test host has none: nothing there is meant to stay.
    if app.is_empty() {
        return Ok(std::env::temp_dir().join("orthodox-prayer-toolkit-no-data"));
    }
    Ok(PathBuf::from(app))
}

/// The folder the Electron app keeps its downloads in, only ever read, so
/// that nobody downloads the same 2.7 GB twice. `PRAYER_TOOLKIT_SEED` moves
/// it (tests). An app running on another data folder than this computer's own
/// (a test) does not look for it.
pub fn other_app(app: &str) -> Option<PathBuf> {
    if let Some(dir) = prayer_env::var("PRAYER_TOOLKIT_SEED") {
        return Some(PathBuf::from(dir));
    }
    // Only APFS clones files for free.
    if !cfg!(target_os = "macos") || prayer_env::var("PRAYER_TOOLKIT_DATA").is_some() {
        return None;
    }
    let support = Path::new(&std::env::var_os("HOME")?).join("Library/Application Support");
    if !Path::new(app).starts_with(&support) {
        return None;
    }
    Some(support.join("Orthodox Prayer Toolkit"))
}

/// A helper program: beside the app's own program, as in a package.
pub fn helper(name: &str) -> PathBuf {
    let name = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    if let Some(dir) = prayer_env::var("PRAYER_TOOLKIT_HELPERS") {
        return PathBuf::from(dir).join(name);
    }
    let own = std::env::current_exe().ok();
    let beside = own.as_deref().and_then(Path::parent).map(|dir| dir.join(&name));
    // Debug builds also look where `cargo build --release` in `native/import`
    // leaves it. A release build names no folder of its maker's, and a package
    // has its helpers or it has none.
    #[cfg(debug_assertions)]
    if !beside.as_ref().is_some_and(|path| path.exists() || prayer_env::packaged(path)) {
        return Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../target-import/release")
            .join(name);
    }
    beside.unwrap_or_else(|| name.into())
}

#[cfg(target_os = "macos")]
mod clipboard {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeHTML, NSPasteboardTypeString};

    const MOST: usize = 20 * 1024 * 1024;

    pub fn html_beside(plain: &str) -> Option<String> {
        let board = NSPasteboard::generalPasteboard();
        // SAFETY: AppKit's constants.
        let (text, html) = unsafe { (NSPasteboardTypeString, NSPasteboardTypeHTML) };
        let same = |s: &str| s.replace("\r\n", "\n").replace('\r', "\n");
        if same(&board.stringForType(text)?.to_string()) != same(plain) {
            return None;
        }
        let html = board.stringForType(html)?.to_string();
        (html.len() <= MOST).then_some(html)
    }
}

/// Windows and Linux: text pastes without its formatting (open point).
#[cfg(not(target_os = "macos"))]
mod clipboard {
    pub fn html_beside(_: &str) -> Option<String> {
        None
    }
}

static FOLDERS: AtomicU64 = AtomicU64::new(0);
const PREFIX: &str = "prayer-import-";

#[module]
pub struct Places;

#[module]
impl Places {
    /// The HTML beside `plain` on the clipboard, when `plain` is what is on it
    /// (so a paste can keep its formatting). nsh reads text and pictures only.
    pub fn clipboard_html(plain: String) -> Option<String> {
        clipboard::html_beside(&plain)
    }

    /// A new folder for page pictures of one Import.
    pub fn temp_folder() -> Result<String, String> {
        let number = FOLDERS.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("{PREFIX}{}-{number}", std::process::id()));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // The reader's sandbox allows the real path only.
        let real = std::fs::canonicalize(&dir).unwrap_or(dir);
        Ok(real.to_string_lossy().into_owned())
    }

    /// Removes a folder `temp_folder` made, and nothing else.
    pub fn remove_temp_folder(path: String) {
        let path = PathBuf::from(path);
        let ours = path.file_name().is_some_and(|name| {
            name.to_string_lossy()
                .starts_with(&format!("{PREFIX}{}-", std::process::id()))
        });
        if ours {
            let _ = std::fs::remove_dir_all(path);
        }
    }
}
