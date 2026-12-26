//! The downloaded files: the Built-in model and the language packs, one store
//! per catalog entry. The catalog is TypeScript; an entry comes in as JSON.

use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex};

use nsh_core::prelude::*;
use prayer_store::{Entry, Store};

use crate::places::{data, other_app};

#[class]
pub struct PackStore {
    store: Store,
    changes: Arc<Mutex<Option<Receiver<String>>>>,
}

fn json(status: &prayer_store::Status) -> String {
    serde_json::to_string(status).unwrap_or_default()
}

#[class]
impl PackStore {
    /// `app` is `process.dataDir`, `folder` is `models` or `ocr`; `entry` a
    /// `ModelEntry` as JSON.
    pub fn new(app: String, folder: String, entry: String) -> Result<Self, String> {
        if !matches!(folder.as_str(), "models" | "ocr") {
            return Err(format!("“{folder}” is not a download folder"));
        }
        let entry: Entry = serde_json::from_str(&entry).map_err(|e| e.to_string())?;
        let mut store = Store::new(data(&app)?.join(&folder), entry)?;
        if let Some(other) = other_app(&app) {
            store = store.with_seed(other.join(&folder));
        }
        Ok(PackStore {
            store,
            changes: Arc::default(),
        })
    }

    /// `ModelStatus` as JSON.
    pub fn status(&self) -> String {
        json(&self.store.status())
    }

    /// Downloads (or resumes) on a thread of its own; `next()` follows it.
    pub fn start(&self) {
        let (send, receive) = channel();
        if let Ok(mut changes) = self.changes.lock() {
            *changes = Some(receive);
        }
        // Taken on here, so that a cancel right after counts.
        let Some(download) = self.store.begin() else {
            return;
        };
        std::thread::spawn(move || {
            download.run(&mut |status| {
                let _ = send.send(json(&status));
            });
        });
    }

    /// The next status of the running download; `null` once it has ended.
    pub async fn next(this: Instance<Self>) -> Option<String> {
        let changes = this.with(|s| s.changes.clone());
        blocking(move || {
            let receive = changes.lock().ok()?.take()?;
            let status = receive.recv().ok()?;
            if let Ok(mut slot) = changes.lock() {
                slot.get_or_insert(receive);
            }
            Some(status)
        })
        .await
        .ok()?
    }

    /// Stops the download; what arrived stays for later.
    pub fn cancel(&self) {
        self.store.cancel();
    }

    /// Deletes the files.
    pub fn remove(&self) {
        self.store.remove();
    }

    /// The files' paths once all of them are there, else none.
    pub fn installed_files(&self) -> Vec<String> {
        self.store
            .installed_files()
            .unwrap_or_default()
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect()
    }
}
