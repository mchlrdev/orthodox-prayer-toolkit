//! Watching one Library folder for changes of what it lists.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use notify::event::ModifyKind;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use nsh_core::prelude::*;

use crate::files::{left_out, relative_posix};

/// Events closer together than this arrive as one batch.
const QUIET: Duration = Duration::from_millis(250);

/// Read everything again: the system lost events, or the root itself went.
const ALL: &str = "/";

/// What a change means for the listing: a `.json` file by its relative path, a
/// folder that came or went as `name/`, else nothing. A gone path that is no
/// `.json` may have been a folder: it is named, and the reader knows.
fn listed(root: &Path, path: &Path, kind: &EventKind) -> Option<String> {
    let relative = relative_posix(root, path)?;
    if relative.split('/').any(left_out) {
        return None;
    }
    let folder = path.is_dir();
    if relative.ends_with(".json") && !folder {
        return Some(relative);
    }
    let came_or_went = matches!(kind, EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_)));
    if !came_or_went || (!folder && path.exists()) {
        return None;
    }
    if relative.is_empty() {
        return (!folder).then(|| ALL.to_string());
    }
    // The app makes this one itself, with its first file in it.
    if relative == ".orthodox-prayer-toolkit" && matches!(kind, EventKind::Create(_)) {
        return None;
    }
    Some(format!("{relative}/"))
}

/// A recursive watch on one Library folder. `next()` resolves with the next
/// batch of changes (see `listed`), and with `[]` once stopped.
#[class]
pub struct LibraryWatch {
    watcher: Option<RecommendedWatcher>,
    changes: Arc<Mutex<Receiver<String>>>,
}

#[class]
impl LibraryWatch {
    /// Starts watching `root`; watches nothing when the folder cannot be
    /// watched (`next()` then resolves `[]` at once).
    pub fn new(root: String) -> Self {
        let root = std::fs::canonicalize(&root).unwrap_or_else(|_| PathBuf::from(&root));
        let (send, receive) = channel();
        let under = root.clone();
        let watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            let Ok(event) = event else { return };
            if matches!(event.kind, EventKind::Access(_)) {
                return;
            }
            if event.need_rescan() {
                let _ = send.send(ALL.to_string());
            }
            for path in &event.paths {
                if let Some(changed) = listed(&under, path, &event.kind) {
                    let _ = send.send(changed);
                }
            }
        })
        .and_then(|mut watcher| {
            watcher.watch(&root, RecursiveMode::Recursive)?;
            Ok(watcher)
        })
        .ok();
        LibraryWatch {
            watcher,
            changes: Arc::new(Mutex::new(receive)),
        }
    }

    /// False when the folder could not be watched.
    pub fn watching(&self) -> bool {
        self.watcher.is_some()
    }

    /// The next batch of changes.
    pub async fn next(this: Instance<Self>) -> Vec<String> {
        let changes = this.with(|watch| watch.changes.clone());
        blocking(move || {
            let Ok(changes) = changes.lock() else { return Vec::new() };
            let mut found = BTreeSet::new();
            loop {
                let next = if found.is_empty() {
                    changes.recv().ok()
                } else {
                    changes.recv_timeout(QUIET).ok()
                };
                let Some(changed) = next else { break };
                found.insert(changed);
            }
            found.into_iter().collect()
        })
        .await
        .unwrap_or_default()
    }

    /// Stops watching; a waiting `next()` resolves `[]`.
    pub fn stop(&mut self) {
        self.watcher = None;
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use notify::event::{CreateKind, DataChange, MetadataKind, RemoveKind, RenameMode};

    use super::*;

    #[test]
    fn a_folder_that_comes_or_goes_is_told_and_system_files_are_not() {
        let root = std::env::temp_dir().join(format!("toolkit-native-watch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("a.json"), "{}").unwrap();
        fs::write(root.join("notes.txt"), "").unwrap();
        let renamed = EventKind::Modify(ModifyKind::Name(RenameMode::Any));
        let written = EventKind::Modify(ModifyKind::Data(DataChange::Content));
        let told = |path: &str, kind: EventKind| listed(&root, &root.join(path), &kind);

        assert_eq!(told("a.json", written).as_deref(), Some("a.json"));
        assert_eq!(told("gone.json", EventKind::Remove(RemoveKind::File)).as_deref(), Some("gone.json"));
        // Moved in, made, and moved out: the reader looks again.
        assert_eq!(told("sub", renamed).as_deref(), Some("sub/"));
        assert_eq!(told("sub", EventKind::Create(CreateKind::Folder)).as_deref(), Some("sub/"));
        assert_eq!(told("out", renamed).as_deref(), Some("out/"));
        // A folder's own dates, and files that are no Prayers.
        assert_eq!(told("sub", EventKind::Modify(ModifyKind::Metadata(MetadataKind::Any))), None);
        assert_eq!(told("notes.txt", renamed), None);
        for path in ["._a.json", ".Trashes/a.json", "System Volume Information", ".a.json.1.tmp", "node_modules/x.json"] {
            assert_eq!(told(path, renamed), None, "{path}");
        }
        assert_eq!(told(".orthodox-prayer-toolkit/styles.json", written).as_deref(), Some(".orthodox-prayer-toolkit/styles.json"));
        assert_eq!(listed(&root, &root, &renamed), None, "the root is there");
        fs::remove_dir_all(&root).unwrap();
        assert_eq!(listed(&root, &root, &EventKind::Remove(RemoveKind::Folder)).as_deref(), Some(ALL));
    }
}
