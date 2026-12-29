//! File operations behind the Library.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use nsh_core::prelude::*;

static NONCE: AtomicU64 = AtomicU64::new(0);

fn temp_path(full: &Path) -> PathBuf {
    let name = full.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let nonce = NONCE.fetch_add(1, Ordering::Relaxed);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    full.with_file_name(format!(".{name}.{}-{now}-{nonce}.tmp", std::process::id()))
}

fn parent_of(full: &Path) -> io::Result<()> {
    match full.parent() {
        Some(parent) => fs::create_dir_all(parent),
        None => Ok(()),
    }
}

/// Has the file on the disk.
pub(crate) fn sync(file: &File) -> io::Result<()> {
    synced(file.sync_all(), file)
}

/// `sync_all` is F_FULLFSYNC on macOS, which many network shares do not know:
/// an ordinary fsync then. Every other failure stays one.
#[cfg(unix)]
fn synced(full: io::Result<()>, file: &File) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    match full {
        Err(e) if matches!(e.raw_os_error(), Some(libc::ENOTSUP | libc::EINVAL | libc::ENOTTY)) => {
            // SAFETY: an open descriptor.
            match unsafe { libc::fsync(file.as_raw_fd()) } {
                0 => Ok(()),
                _ => Err(io::Error::last_os_error()),
            }
        }
        other => other,
    }
}

#[cfg(not(unix))]
fn synced(full: io::Result<()>, _file: &File) -> io::Result<()> {
    full
}

/// The new file takes the rights of the one it replaces (a shared folder's
/// group may write) and, on macOS, its extended attributes (Finder tags). A
/// disk that has neither keeps its defaults.
#[cfg(unix)]
fn keep_rights(full: &Path, new: &File) {
    let Ok(old) = File::open(full) else { return };
    // First: the rights may take away writing.
    #[cfg(target_os = "macos")]
    {
        use std::os::fd::AsRawFd;
        // SAFETY: two open descriptors, no state.
        unsafe { libc::fcopyfile(old.as_raw_fd(), new.as_raw_fd(), std::ptr::null_mut(), libc::COPYFILE_XATTR) };
    }
    if let Ok(meta) = old.metadata() {
        let _ = new.set_permissions(meta.permissions());
    }
}

/// Windows: a new file takes its folder's rights; a read-only mark copied here
/// would stop the rename.
#[cfg(not(unix))]
fn keep_rights(_full: &Path, _new: &File) {}

/// The bytes in a new file beside `full`, on the disk and with the rights of
/// what is there; no file when that fails.
fn write_temp(full: &Path, bytes: &[u8]) -> io::Result<PathBuf> {
    parent_of(full)?;
    let tmp = temp_path(full);
    let written = File::create_new(&tmp).and_then(|mut file| {
        file.write_all(bytes)?;
        keep_rights(full, &file);
        sync(&file)
    });
    match written {
        Ok(()) => Ok(tmp),
        Err(error) => {
            let _ = fs::remove_file(&tmp);
            Err(error)
        }
    }
}

/// A temp file in the same folder, then a rename: a crash or a full disk
/// never leaves a half-written file in place of the old one.
fn write_atomic(full: &Path, bytes: &[u8]) -> io::Result<()> {
    let tmp = write_temp(full, bytes)?;
    fs::rename(&tmp, full).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

/// `from` takes the name `to` only if nothing has it (`false` then), for
/// filesystems without hard links (exFAT, some network shares): an empty file
/// reserves the name and `from` is renamed over it.
fn claim(from: &Path, to: &Path) -> io::Result<bool> {
    match File::create_new(to) {
        Ok(_) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => return Ok(false),
        Err(e) => return Err(e),
    }
    fs::rename(from, to).map(|()| true).inspect_err(|_| {
        let _ = fs::remove_file(to);
    })
}

/// Creates `full` only if nothing is there (`false` then): `hard_link` fails
/// atomically on an existing target and never shows a partial file.
fn create_exclusive(full: &Path, bytes: &[u8]) -> io::Result<bool> {
    let tmp = write_temp(full, bytes)?;
    let result = match fs::hard_link(&tmp, full) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(false),
        Err(_) => claim(&tmp, full),
    };
    // Gone already when `claim` moved it.
    let _ = fs::remove_file(&tmp);
    result
}

/// Whether the file holds `expected` now (`false` when it is gone).
fn holds(full: &Path, expected: &str) -> io::Result<bool> {
    match fs::read(full) {
        // Read as the app reads it (bad UTF-8 replaced).
        Ok(current) => Ok(String::from_utf8_lossy(&current) == expected),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

/// Renames `tmp` over `full` only while `full` holds `expected`; `tmp` is gone
/// either way. Only the rename lies between the look and the write.
fn swap_if_holds(tmp: &Path, full: &Path, expected: &str) -> io::Result<bool> {
    let swapped = holds(full, expected).and_then(|same| {
        if same {
            fs::rename(tmp, full)?;
        }
        Ok(same)
    });
    // Gone already when it was renamed.
    let _ = fs::remove_file(tmp);
    swapped
}

/// Writes only while the file holds `expected` (`None`: does not exist).
/// `false` and nothing written otherwise. Compare and replace in one call.
fn replace(full: &Path, expected: Option<&str>, bytes: &[u8]) -> io::Result<bool> {
    let Some(expected) = expected else {
        return create_exclusive(full, bytes);
    };
    // A deleted file is not recreated, nor the folder it was in.
    if !full.exists() {
        return Ok(false);
    }
    let tmp = write_temp(full, bytes)?;
    swap_if_holds(&tmp, full, expected)
}

/// Removes the file only while it holds `expected`; `false` when it changed or
/// is gone.
fn remove_holding(full: &Path, expected: &str) -> io::Result<bool> {
    let same = holds(full, expected)?;
    if same {
        fs::remove_file(full)?;
    }
    Ok(same)
}

/// The system's Trash (Recycle Bin). `folder` stands in for it: tests name one,
/// so that nothing of theirs ever lands in the user's.
fn move_to_trash(full: &Path, folder: Option<&Path>) -> io::Result<()> {
    if let Some(folder) = folder {
        fs::create_dir_all(folder)?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        let name = full.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        return fs::rename(full, folder.join(format!("{now}-{name}")));
    }
    #[allow(unused_mut)]
    let mut context = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        // The default asks the Finder by script, which needs a permission of its own.
        context.set_delete_method(DeleteMethod::NsFileManager);
    }
    context.delete(full).map_err(|e| io::Error::other(e.to_string()))
}

/// Moves the file to the Trash only while it holds `expected`: "trashed",
/// "changed" (kept: it holds something else, or is gone) or "no-trash" (kept:
/// this disk has none). An error when the folder cannot be written to at all.
fn trash_holding(full: &Path, expected: &str, folder: Option<&Path>) -> io::Result<&'static str> {
    if !holds(full, expected)? {
        return Ok("changed");
    }
    match move_to_trash(full, folder) {
        Ok(()) => Ok("trashed"),
        // A disk that takes a new file only lacks a Trash.
        Err(_) => write_temp(full, b"").and_then(fs::remove_file).map(|()| "no-trash"),
    }
}

/// Renames a file; fails when `to` exists, whatever puts it there meanwhile.
fn rename_no_replace(from: &Path, to: &Path) -> io::Result<()> {
    let taken = || io::Error::new(io::ErrorKind::AlreadyExists, "Target already exists");
    parent_of(to)?;
    match fs::hard_link(from, to) {
        Ok(()) => fs::remove_file(from).inspect_err(|_| {
            let _ = fs::remove_file(to);
        }),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Err(taken()),
        Err(_) => claim(from, to).and_then(|moved| if moved { Ok(()) } else { Err(taken()) }),
    }
}

/// A system's or a tool's file or folder, never the Library's (the twin of
/// Core's `isSystemName`).
pub(crate) fn left_out(name: &str) -> bool {
    (name.starts_with('.') && name != ".orthodox-prayer-toolkit")
        || ["node_modules", "system volume information", "$recycle.bin"].iter().any(|n| name.eq_ignore_ascii_case(n))
}

/// A folder that cannot be read is listed as `name/`, so that nobody takes the
/// rest for the whole Library.
fn walk(root: &Path, dir: &Path, out: &mut Vec<String>) {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) => {
            if error.kind() != std::io::ErrorKind::NotFound {
                out.push(format!("{}/", relative_posix(root, dir).filter(|r| !r.is_empty()).unwrap_or_else(|| ".".into())));
            }
            return;
        }
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        let name = entry.file_name();
        if left_out(&name.to_string_lossy()) {
            continue;
        }
        if kind.is_dir() {
            walk(root, &entry.path(), out);
        } else if kind.is_file()
            && name.to_string_lossy().ends_with(".json")
            && let Some(relative) = relative_posix(root, &entry.path())
        {
            out.push(relative);
        }
    }
}

pub(crate) fn relative_posix(root: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    Some(
        relative
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/"),
    )
}

/// File operations behind the Library.
#[module]
pub struct Files;

#[module]
impl Files {
    /// The path with every symlink resolved, or null when it does not exist.
    pub fn real_path(path: String) -> Option<String> {
        fs::canonicalize(path).ok().map(|p| p.to_string_lossy().into_owned())
    }

    /// The Electron app's data folder, for the takeover of its settings; `app`
    /// is this app's (`process.dataDir`). Null on a test's data folder, unless
    /// `PRAYER_TOOLKIT_OLD_DATA` names one.
    pub fn old_app_dir(app: String) -> Option<String> {
        if let Some(dir) = prayer_env::var("PRAYER_TOOLKIT_OLD_DATA") {
            return Some(PathBuf::from(dir).to_string_lossy().into_owned());
        }
        if app.is_empty() || prayer_env::var("PRAYER_TOOLKIT_DATA").is_some() {
            return None;
        }
        let var = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
        let base = if cfg!(target_os = "macos") {
            let support = var("HOME")?.join("Library/Application Support");
            Path::new(&app).starts_with(&support).then_some(support)?
        } else if cfg!(windows) {
            var("APPDATA")?
        } else {
            var("XDG_CONFIG_HOME").or_else(|| Some(var("HOME")?.join(".config")))?
        };
        Some(base.join("Orthodox Prayer Toolkit").to_string_lossy().into_owned())
    }

    /// Replaces a file's text atomically, creating missing folders.
    pub fn write_text(path: String, content: String) -> Result<(), String> {
        write_atomic(Path::new(&path), content.as_bytes()).map_err(|e| e.to_string())
    }

    /// Replaces a file's bytes atomically.
    pub fn write_bytes(path: String, bytes: Vec<u8>) -> Result<(), String> {
        write_atomic(Path::new(&path), &bytes).map_err(|e| e.to_string())
    }

    /// Replaces a file's text only while it holds `expected` (null: does not
    /// exist); false and nothing written when it was changed by someone else.
    pub fn replace_text(path: String, expected: Option<String>, content: String) -> Result<bool, String> {
        replace(Path::new(&path), expected.as_deref(), content.as_bytes()).map_err(|e| e.to_string())
    }

    /// Deletes a file only while it holds `expected`; false (kept) otherwise.
    pub fn remove_text(path: String, expected: String) -> Result<bool, String> {
        remove_holding(Path::new(&path), &expected).map_err(|e| e.to_string())
    }

    /// Moves a file to the Trash only while it holds `expected`: "trashed",
    /// "changed" or "no-trash". `PRAYER_TOOLKIT_TRASH` names a folder used in
    /// its place (the tests').
    pub fn trash_text(path: String, expected: String) -> Result<String, String> {
        let folder = prayer_env::var("PRAYER_TOOLKIT_TRASH").map(PathBuf::from);
        trash_holding(Path::new(&path), &expected, folder.as_deref())
            .map(str::to_string)
            .map_err(|e| e.to_string())
    }

    /// Renames a file without ever replacing another one.
    pub fn rename(from: String, to: String) -> Result<(), String> {
        rename_no_replace(Path::new(&from), Path::new(&to)).map_err(|e| e.to_string())
    }

    /// A short mark of a text, to know it again (this run of the app only).
    pub fn hash(content: String) -> String {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut hasher = DefaultHasher::new();
        content.hash(&mut hasher);
        format!("{:x}-{}", hasher.finish(), content.len())
    }

    /// Writes a new file; false (nothing written) when the path exists.
    pub fn create_text(path: String, content: String) -> Result<bool, String> {
        create_exclusive(Path::new(&path), content.as_bytes()).map_err(|e| e.to_string())
    }

    /// Every `.json` file under `root` as `/`-separated relative paths,
    /// without what systems and tools keep (`left_out`).
    pub fn list_json(root: String) -> Vec<String> {
        let root = PathBuf::from(root);
        let mut out = Vec::new();
        walk(&root, &root, &mut out);
        out
    }

    /// The installed font families, sorted (App settings → Language fonts).
    pub async fn font_families() -> Vec<String> {
        blocking(installed_families).await.unwrap_or_default()
    }
}

fn installed_families() -> Vec<String> {
    let mut fonts = fontdb::Database::new();
    fonts.load_system_fonts();
    let names: std::collections::BTreeSet<String> = fonts
        .faces()
        .filter_map(|face| face.families.first().map(|(name, _)| name.clone()))
        // Hidden system faces start with a dot.
        .filter(|name| !name.starts_with('.'))
        .collect();
    names.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("toolkit-native-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(unix)]
    #[test]
    fn a_share_without_a_full_sync_gets_an_ordinary_one() {
        let dir = folder("sync");
        let file = File::create(dir.join("a.json")).unwrap();
        for code in [libc::ENOTSUP, libc::EINVAL, libc::ENOTTY] {
            synced(Err(io::Error::from_raw_os_error(code)), &file).unwrap();
        }
        let full = synced(Err(io::Error::from_raw_os_error(libc::ENOSPC)), &file);
        assert_eq!(full.unwrap_err().raw_os_error(), Some(libc::ENOSPC));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn saving_keeps_who_may_write() {
        use std::os::unix::fs::PermissionsExt;
        let dir = folder("rights");
        let file = dir.join("a.json");
        fs::write(&file, "one").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o660)).unwrap();
        let mode = || fs::metadata(&file).unwrap().permissions().mode() & 0o777;
        write_atomic(&file, b"two").unwrap();
        assert_eq!(mode(), 0o660);
        assert!(replace(&file, Some("two"), b"three").unwrap());
        assert_eq!(mode(), 0o660);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn saving_keeps_extended_attributes() {
        let dir = folder("xattr");
        let file = dir.join("a.json");
        fs::write(&file, "one").unwrap();
        let xattr = |args: &[&str]| {
            let out = std::process::Command::new("/usr/bin/xattr").args(args).arg(&file).output().unwrap();
            String::from_utf8_lossy(&out.stdout).trim().to_string()
        };
        xattr(&["-w", "org.test.tag", "red"]);
        assert!(replace(&file, Some("one"), b"two").unwrap());
        assert_eq!(xattr(&["-p", "org.test.tag"]), "red");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn creating_never_overwrites() {
        let dir = folder("create");
        let file = dir.join("a.json");
        assert!(create_exclusive(&file, b"one").unwrap());
        assert!(!create_exclusive(&file, b"two").unwrap());
        assert_eq!(fs::read_to_string(&file).unwrap(), "one");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "no temp file left");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_folder_is_listed_as_one() {
        use std::os::unix::fs::PermissionsExt;
        let dir = folder("locked");
        fs::write(dir.join("a.json"), "{}").unwrap();
        let locked = dir.join("locked");
        fs::create_dir(&locked).unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        let mut out = Vec::new();
        walk(&dir, &dir, &mut out);
        out.sort();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(out, ["a.json", "locked/"]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn replacing_needs_the_expected_text() {
        let dir = folder("replace");
        let file = dir.join("a.json");
        fs::write(&file, "theirs").unwrap();
        assert!(!replace(&file, Some("read"), b"mine").unwrap());
        assert!(!replace(&file, None, b"mine").unwrap());
        assert_eq!(fs::read_to_string(&file).unwrap(), "theirs");
        assert!(replace(&file, Some("theirs"), b"mine").unwrap());
        assert_eq!(fs::read_to_string(&file).unwrap(), "mine");
        fs::remove_file(&file).unwrap();
        assert!(!replace(&file, Some("mine"), b"again").unwrap());
        assert!(!file.exists(), "a deleted file is not recreated unasked");
        assert!(replace(&file, None, b"again").unwrap());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "no temp file left");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_compare_comes_after_the_new_text_is_written() {
        let dir = folder("swap");
        let file = dir.join("a.json");
        fs::write(&file, "read").unwrap();
        let tmp = write_temp(&file, b"mine").unwrap();
        // Someone else writes while the new text goes to the disk.
        fs::write(&file, "theirs").unwrap();
        assert!(!swap_if_holds(&tmp, &file, "read").unwrap());
        assert_eq!(fs::read_to_string(&file).unwrap(), "theirs");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "no temp file left");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn removing_needs_the_expected_text() {
        let dir = folder("remove");
        let file = dir.join("a.json");
        fs::write(&file, "theirs").unwrap();
        assert!(!remove_holding(&file, "read").unwrap());
        assert!(file.exists());
        assert!(remove_holding(&file, "theirs").unwrap());
        assert!(!file.exists());
        assert!(!remove_holding(&file, "theirs").unwrap(), "already gone");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn trashing_needs_the_expected_text() {
        let dir = folder("trash");
        let (file, bin) = (dir.join("a.json"), dir.join("bin"));
        fs::write(&file, "theirs").unwrap();
        assert_eq!(trash_holding(&file, "read", Some(&bin)).unwrap(), "changed");
        assert!(file.exists());
        assert_eq!(trash_holding(&file, "theirs", Some(&bin)).unwrap(), "trashed");
        assert!(!file.exists());
        let kept = fs::read_dir(&bin).unwrap().next().unwrap().unwrap().path();
        assert_eq!(fs::read_to_string(kept).unwrap(), "theirs");
        assert_eq!(trash_holding(&file, "theirs", Some(&bin)).unwrap(), "changed", "already gone");
        // A Trash that cannot take it: the file stays and the caller hears so.
        fs::write(&file, "theirs").unwrap();
        fs::write(dir.join("full"), "not a folder").unwrap();
        assert_eq!(trash_holding(&file, "theirs", Some(&dir.join("full"))).unwrap(), "no-trash");
        assert!(file.exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn renaming_never_replaces() {
        let dir = folder("rename");
        let (a, b) = (dir.join("a.json"), dir.join("b.json"));
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        assert!(rename_no_replace(&a, &b).is_err());
        assert_eq!(fs::read_to_string(&b).unwrap(), "b");
        fs::remove_file(&b).unwrap();
        rename_no_replace(&a, &b).unwrap();
        assert_eq!(fs::read_to_string(&b).unwrap(), "a");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn without_hard_links_nothing_partial_stays() {
        let dir = folder("nolink");
        let file = dir.join("a.json");
        let from = dir.join("from");
        fs::write(&from, "new").unwrap();
        assert!(claim(&from, &file).unwrap());
        assert_eq!(fs::read_to_string(&file).unwrap(), "new");
        fs::write(&from, "other").unwrap();
        assert!(!claim(&from, &file).unwrap(), "taken");
        // The move itself fails: the reserved name is given back.
        let gone = dir.join("missing");
        assert!(claim(&gone, &dir.join("b.json")).is_err());
        assert!(!dir.join("b.json").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_failed_write_leaves_no_temp_file() {
        let dir = folder("failed");
        // The target is a folder: the last step of both writes fails.
        fs::create_dir(dir.join("taken")).unwrap();
        assert!(write_atomic(&dir.join("taken"), b"x").is_err());
        assert!(!create_exclusive(&dir.join("taken"), b"x").unwrap());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn listing_leaves_out_what_systems_keep() {
        let dir = folder("system");
        for path in [
            "a.json",
            "._a.json",
            ".Trashes/x.json",
            "System Volume Information/x.json",
            "$RECYCLE.BIN/x.json",
            ".orthodox-prayer-toolkit/styles.json",
            ".orthodox-prayer-toolkit/._styles.json",
        ] {
            write_atomic(&dir.join(path), b"{}").unwrap();
        }
        // A volume has such a folder that nobody may read.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(dir.join(".Trashes"), fs::Permissions::from_mode(0o000)).unwrap();
        }
        let mut found = Files::list_json(dir.to_string_lossy().into_owned());
        found.sort();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(dir.join(".Trashes"), fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert_eq!(found, [".orthodox-prayer-toolkit/styles.json", "a.json"]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn listing_skips_dependency_folders() {
        let dir = folder("list");
        for path in ["b.json", "a.json", "sub/c.json", "node_modules/x.json", ".git/y.json", "n.txt"] {
            write_atomic(&dir.join(path), b"{}").unwrap();
        }
        let mut found = Files::list_json(dir.to_string_lossy().into_owned());
        found.sort();
        assert_eq!(found, ["a.json", "b.json", "sub/c.json"]);
        fs::remove_dir_all(&dir).unwrap();
    }
}
