//! Keeps one entry of a catalog on disk (the Built-in model, an OCR language
//! pack), as `modelStore.ts` does in Electron, with the same layout:
//! `<root>/<id>/<version>/<file>` and `installed.json` once every file is in.
//! Downloads resume with a Range request and are checked against the SHA-256
//! of the catalog. The catalog stays in the shared TypeScript
//! (`modelCatalog.ts`, `ocrCatalog.ts`), which hands entries in as JSON.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const MARKER: &str = "installed.json";
const PROGRESS_EVERY: Duration = Duration::from_millis(250);
const NETWORK_RETRIES: u32 = 3;
/// A connection that sends nothing for this long is taken for dead.
const IDLE: Duration = Duration::from_secs(300);
/// Kept free beside the download.
const SPARE: u64 = 200_000_000;

#[derive(Deserialize, Debug, Clone)]
pub struct CatalogFile {
    pub name: String,
    pub url: String,
    pub sha256: String,
    pub size: u64,
}

/// `ModelEntry` of `modelCatalog.ts`.
#[derive(Deserialize, Debug, Clone)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub version: String,
    pub files: Vec<CatalogFile>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct About {
    pub name: String,
    pub version: String,
    pub size: u64,
}

/// `ModelStatus` of the app.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub model: About,
    /// absent, paused, downloading, verifying, installed or error.
    pub state: &'static str,
    /// Bytes of this version on disk (complete files plus partial downloads).
    pub received: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes_per_second: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// The files are (or came from) a copy that was already on this computer.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub local: bool,
}

mod page;
pub use page::{Page, PageError, fetch_page};

/// What a running (or failed) download says instead of the disk.
#[derive(Default)]
struct Live {
    state: Option<&'static str>,
    bytes_per_second: Option<f64>,
    message: Option<String>,
    received: u64,
    running: Option<Arc<AtomicBool>>,
}

enum Failure {
    /// Retrying will not fix it (checksum, HTTP status, disk space).
    Final(String),
    /// The connection or the disk; a resume may get further.
    Broken(String),
    Cancelled,
}

impl From<io::Error> for Failure {
    fn from(error: io::Error) -> Self {
        Failure::Broken(error.to_string())
    }
}

type FreeSpace = Arc<dyn Fn(&Path) -> u64 + Send + Sync>;
type Changed<'a> = &'a mut dyn FnMut(Status);

#[derive(Clone)]
pub struct Store {
    root: PathBuf,
    entry: Entry,
    live: Arc<Mutex<Live>>,
    free_space: FreeSpace,
    retry_delay: Duration,
    /// Another app's store of the same layout, only ever read.
    seed: Option<PathBuf>,
    copied: Arc<AtomicBool>,
}

/// A name that stays inside the folder it is joined to.
fn plain(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', ':'])
}

fn size_of(path: &Path) -> u64 {
    fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

fn sha256_of(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 1 << 20];
    loop {
        match file.read(&mut buffer)? {
            0 => return Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect()),
            n => hash.update(&buffer[..n]),
        }
    }
}

#[cfg(unix)]
fn same_disk(seed: Option<&Path>, dir: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let device = |p: &Path| fs::metadata(p).map(|m| m.dev()).ok();
    seed.is_some_and(|seed| device(seed).is_some() && device(seed) == device(dir))
}

#[cfg(not(unix))]
fn same_disk(_: Option<&Path>, _: &Path) -> bool {
    false
}

fn agent() -> ureq::Agent {
    agent_builder().build().new_agent()
}

fn agent_builder() -> ureq::config::ConfigBuilder<ureq::typestate::AgentScope> {
    use ureq::tls::{RootCerts, TlsConfig};
    // ring builds faster and smaller than aws-lc; its missing post-quantum key
    // exchange does not matter for public files checked against their hash.
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    let tls = TlsConfig::builder()
        // The system's certificates, so that a company's proxy works.
        .root_certs(RootCerts::PlatformVerifier)
        .unversioned_rustls_crypto_provider(Arc::new(provider))
        .build();
    ureq::Agent::config_builder()
        .tls_config(tls)
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(30)))
        .timeout_recv_response(Some(Duration::from_secs(60)))
}

/// One download that was taken on; see `Store::begin`.
pub struct Download {
    store: Store,
    stop: Arc<AtomicBool>,
}

impl Download {
    pub fn run(self, changed: Changed<'_>) {
        self.store.finish(self.stop, changed);
    }
}

impl Store {
    pub fn new(root: PathBuf, entry: Entry) -> Result<Store, String> {
        let names = [&entry.id, &entry.version]
            .into_iter()
            .chain(entry.files.iter().map(|f| &f.name));
        if let Some(bad) = names.into_iter().find(|n| !plain(n)) {
            return Err(format!("“{bad}” is not a file name"));
        }
        let store = Store {
            root,
            entry,
            live: Arc::default(),
            free_space: Arc::new(|dir| fs4::available_space(dir).unwrap_or(u64::MAX)),
            retry_delay: Duration::from_secs(2),
            seed: None,
            copied: Arc::default(),
        };
        store.prune();
        Ok(store)
    }

    /// For tests: the disk's free space and the pause before a resume.
    pub fn with(mut self, free_space: impl Fn(&Path) -> u64 + Send + Sync + 'static, retry_delay: Duration) -> Store {
        self.free_space = Arc::new(free_space);
        self.retry_delay = retry_delay;
        self
    }

    /// Take files from the store another app keeps at `root` instead of
    /// downloading them again: a copy-on-write clone on the same disk, checked
    /// against the catalog's SHA-256 like a download. Nothing there changes.
    pub fn with_seed(mut self, root: PathBuf) -> Store {
        self.seed = Some(root);
        self
    }

    /// The other store's copy of a file, when it holds this very version.
    fn seed_of(&self, file: &CatalogFile) -> Option<PathBuf> {
        let dir = self.seed.as_ref()?.join(&self.entry.id).join(&self.entry.version);
        let path = dir.join(&file.name);
        (dir.join(MARKER).exists() && size_of(&path) == file.size).then_some(path)
    }

    fn seeded(&self) -> bool {
        self.entry.files.iter().all(|f| self.seed_of(f).is_some())
    }

    fn model_dir(&self) -> PathBuf {
        self.root.join(&self.entry.id)
    }

    fn version_dir(&self) -> PathBuf {
        self.model_dir().join(&self.entry.version)
    }

    fn total(&self) -> u64 {
        self.entry.files.iter().map(|f| f.size).sum()
    }

    fn installed(&self) -> bool {
        self.version_dir().join(MARKER).exists()
    }

    /// Files an earlier app listed for this version free their space.
    fn prune(&self) {
        if !self.installed() {
            return;
        }
        let Ok(found) = fs::read_dir(self.version_dir()) else {
            return;
        };
        for item in found.flatten() {
            let name = item.file_name();
            if name != MARKER && !self.entry.files.iter().any(|f| name == f.name.as_str()) {
                let _ = fs::remove_file(item.path()).or_else(|_| fs::remove_dir_all(item.path()));
            }
        }
    }

    fn on_disk(&self) -> u64 {
        let dir = self.version_dir();
        self.entry
            .files
            .iter()
            .map(|f| match size_of(&dir.join(&f.name)) {
                0 => size_of(&dir.join(format!("{}.part", f.name))),
                done => done,
            })
            .sum()
    }

    fn previous_version(&self) -> Option<String> {
        fs::read_dir(self.model_dir()).ok()?.flatten().find_map(|item| {
            let name = item.file_name().to_string_lossy().into_owned();
            (name != self.entry.version && item.path().join(MARKER).exists()).then_some(name)
        })
    }

    pub fn status(&self) -> Status {
        let installed = self.installed();
        let about = About {
            name: self.entry.name.clone(),
            version: self.entry.version.clone(),
            size: self.total(),
        };
        let previous_version = if installed { None } else { self.previous_version() };
        let local = self.copied.load(Ordering::Relaxed) || (!installed && self.seeded());
        let live = self.live.lock().unwrap();
        let (state, received) = match live.state {
            Some(state) => (state, live.received),
            None if installed => ("installed", about.size),
            None => {
                let received = self.on_disk();
                (if received > 0 { "paused" } else { "absent" }, received)
            }
        };
        Status {
            model: about,
            state,
            received,
            bytes_per_second: live.state.and(live.bytes_per_second),
            previous_version,
            message: live.message.clone(),
            local,
        }
    }

    /// The installed files, or `None`.
    pub fn installed_files(&self) -> Option<Vec<PathBuf>> {
        let dir = self.version_dir();
        self.installed()
            .then(|| self.entry.files.iter().map(|f| dir.join(&f.name)).collect())
    }

    /// Stop the download; the partial files stay for resuming.
    pub fn cancel(&self) {
        if let Some(stop) = &self.live.lock().unwrap().running {
            stop.store(true, Ordering::Relaxed);
        }
    }

    /// Delete every version and partial download.
    pub fn remove(&self) {
        self.cancel();
        self.copied.store(false, Ordering::Relaxed);
        *self.live.lock().unwrap() = Live::default();
        let _ = fs::remove_dir_all(self.model_dir());
    }

    /// Download (or resume); returns when done, cancelled or failed. Call it
    /// on a thread of its own; a second call while one runs does nothing.
    pub fn download(&self, changed: Changed<'_>) {
        if let Some(download) = self.begin() {
            download.run(changed);
        }
    }

    /// Takes the download on, so that `cancel` counts before `run` has begun
    /// on its thread. `None` while one runs, or with everything there.
    pub fn begin(&self) -> Option<Download> {
        let stop = Arc::new(AtomicBool::new(false));
        let mut live = self.live.lock().unwrap();
        if live.running.is_some() || self.installed() {
            return None;
        }
        *live = Live {
            running: Some(stop.clone()),
            ..Live::default()
        };
        drop(live);
        Some(Download {
            store: self.clone(),
            stop,
        })
    }

    fn finish(&self, stop: Arc<AtomicBool>, changed: Changed<'_>) {
        let outcome = self.run(&stop, changed);
        let received = self.on_disk();
        {
            let mut live = self.live.lock().unwrap();
            // Removed (or started anew) meanwhile: nothing to say.
            if !live.running.as_ref().is_some_and(|s| Arc::ptr_eq(s, &stop)) {
                return;
            }
            *live = match outcome {
                Ok(()) | Err(Failure::Cancelled) => Live::default(),
                Err(failure) => Live {
                    state: Some("error"),
                    message: Some(match failure {
                        Failure::Final(message) => message,
                        Failure::Broken(why) => {
                            format!("The connection was interrupted ({why}). Try again to continue where it stopped.")
                        }
                        Failure::Cancelled => unreachable!("handled above"),
                    }),
                    received,
                    ..Live::default()
                },
            };
        }
        changed(self.status());
    }

    fn set(&self, stop: &Arc<AtomicBool>, change: impl FnOnce(&mut Live)) {
        let mut live = self.live.lock().unwrap();
        if live.running.as_ref().is_some_and(|s| Arc::ptr_eq(s, stop)) {
            change(&mut live);
        }
    }

    fn run(&self, stop: &Arc<AtomicBool>, changed: Changed<'_>) -> Result<(), Failure> {
        if stop.load(Ordering::Relaxed) {
            return Err(Failure::Cancelled);
        }
        let dir = self.version_dir();
        fs::create_dir_all(&dir)?;
        let received = self.on_disk();
        let needed = if self.seeded() && same_disk(self.seed.as_deref(), &dir) {
            0
        } else {
            self.total().saturating_sub(received)
        };
        if needed > 0 && (self.free_space)(&dir) < needed + SPARE {
            let gb = needed as f64 / 1e9;
            return Err(Failure::Final(format!(
                "Not enough disk space: the model needs {gb:.1} GB more."
            )));
        }
        self.set(stop, |live| {
            live.state = Some("downloading");
            live.bytes_per_second = Some(0.0);
            live.received = received;
        });
        changed(self.status());

        let agent = agent();
        for file in &self.entry.files {
            self.set(stop, |live| live.state = Some("downloading"));
            let mut attempt = 0;
            loop {
                let before = self.on_disk();
                match self.fetch(&agent, file, stop, changed) {
                    Ok(()) => break,
                    Err(Failure::Broken(why)) => {
                        let now = self.on_disk();
                        self.set(stop, |live| live.received = now);
                        // Only failures in a row without progress count.
                        if now > before {
                            attempt = 0;
                        }
                        if attempt >= NETWORK_RETRIES {
                            return Err(Failure::Broken(why));
                        }
                        attempt += 1;
                        let resume = Instant::now() + self.retry_delay * attempt;
                        while Instant::now() < resume && !stop.load(Ordering::Relaxed) {
                            std::thread::sleep(Duration::from_millis(10).min(self.retry_delay));
                        }
                        if stop.load(Ordering::Relaxed) {
                            return Err(Failure::Cancelled);
                        }
                    }
                    Err(failure) => return Err(failure),
                }
            }
        }
        let names: Vec<&str> = self.entry.files.iter().map(|f| f.name.as_str()).collect();
        let marker = serde_json::json!({ "id": self.entry.id, "version": self.entry.version, "files": names });
        fs::write(dir.join(MARKER), format!("{marker:#}\n"))?;
        for item in fs::read_dir(self.model_dir())?.flatten() {
            if item.file_name() != self.entry.version.as_str() {
                let _ = fs::remove_dir_all(item.path());
            }
        }
        Ok(())
    }

    fn fetch(
        &self,
        agent: &ureq::Agent,
        file: &CatalogFile,
        stop: &Arc<AtomicBool>,
        changed: Changed<'_>,
    ) -> Result<(), Failure> {
        let done = self.version_dir().join(&file.name);
        if done.exists() {
            return Ok(());
        }
        let part = self.version_dir().join(format!("{}.part", file.name));
        if let Some(found) = self.seed_of(file) {
            self.set(stop, |live| {
                live.state = Some("verifying");
                live.bytes_per_second = None;
            });
            changed(self.status());
            let _ = fs::remove_file(&part);
            // A clone where the file system can (APFS), else a copy.
            if fs::copy(&found, &part).is_ok() && sha256_of(&part)? == file.sha256 {
                self.copied.store(true, Ordering::Relaxed);
                fs::rename(&part, &done)?;
                let now = self.on_disk();
                self.set(stop, |live| live.received = now);
                return Ok(());
            }
            // Damaged over there: download it after all.
            let _ = fs::remove_file(&part);
            self.set(stop, |live| live.state = Some("downloading"));
        }
        let mut offset = size_of(&part);
        if offset > file.size {
            fs::remove_file(&part)?;
            offset = 0;
        }
        if offset < file.size {
            self.receive(agent, file, &part, offset, stop, changed)?;
        }
        self.set(stop, |live| {
            live.state = Some("verifying");
            live.bytes_per_second = None;
        });
        changed(self.status());
        if size_of(&part) != file.size || sha256_of(&part)? != file.sha256 {
            let _ = fs::remove_file(&part);
            return Err(Failure::Final(
                "The download was damaged (checksum mismatch) and was discarded. Download it again.".into(),
            ));
        }
        fs::rename(&part, &done)?;
        Ok(())
    }

    /// The rest of a file from `offset` into `part`. The connection is read on
    /// its own thread, so that cancelling works even when it stalls.
    fn receive(
        &self,
        agent: &ureq::Agent,
        file: &CatalogFile,
        part: &Path,
        mut offset: u64,
        stop: &Arc<AtomicBool>,
        changed: Changed<'_>,
    ) -> Result<(), Failure> {
        let mut request = agent.get(&file.url);
        if offset > 0 {
            request = request.header("Range", format!("bytes={offset}-"));
        }
        // Asked on a thread of its own too: a server that says nothing must
        // not hold up a cancel.
        let (answer, answered) = sync_channel(1);
        std::thread::spawn(move || {
            let _ = answer.send(request.call());
        });
        let response = loop {
            if stop.load(Ordering::Relaxed) {
                return Err(Failure::Cancelled);
            }
            match answered.recv_timeout(Duration::from_millis(100)) {
                Ok(response) => break response.map_err(|e| Failure::Broken(e.to_string()))?,
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Err(Failure::Broken("the connection closed".into())),
            }
        };
        let status = response.status().as_u16();
        if status == 200 {
            // The server ignored the Range: start this file again.
            self.set(stop, |live| live.received = live.received.saturating_sub(offset));
            offset = 0;
        } else if status != 206 {
            return Err(Failure::Final(format!(
                "The download failed (HTTP {status}). Try again later."
            )));
        }
        let mut out = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(offset > 0)
            .truncate(offset == 0)
            .open(part)?;

        let (send, chunks) = sync_channel::<io::Result<Vec<u8>>>(4);
        std::thread::spawn(move || {
            let mut body = response.into_body().into_reader();
            loop {
                let mut chunk = vec![0; 64 * 1024];
                let read = body.read(&mut chunk).map(|n| {
                    chunk.truncate(n);
                    chunk
                });
                let last = !matches!(&read, Ok(c) if !c.is_empty());
                if send.send(read).is_err() || last {
                    break;
                }
            }
        });

        let mut heard = Instant::now();
        let mut told = Instant::now();
        let (mut window, mut in_window) = (Instant::now(), 0u64);
        let mut written = offset;
        loop {
            if stop.load(Ordering::Relaxed) {
                return Err(Failure::Cancelled);
            }
            let chunk = match chunks.recv_timeout(Duration::from_millis(100)) {
                Ok(chunk) => chunk?,
                Err(RecvTimeoutError::Timeout) if heard.elapsed() < IDLE => continue,
                Err(RecvTimeoutError::Timeout) => return Err(Failure::Broken("no answer".into())),
                Err(RecvTimeoutError::Disconnected) => return Err(Failure::Broken("the connection closed".into())),
            };
            if chunk.is_empty() {
                out.flush()?;
                return if written < file.size {
                    Err(Failure::Broken("the answer ended early".into()))
                } else {
                    Ok(())
                };
            }
            heard = Instant::now();
            written += chunk.len() as u64;
            if written > file.size {
                return Err(Failure::Final(
                    "The download failed (the file is larger than expected).".into(),
                ));
            }
            out.write_all(&chunk)?;
            in_window += chunk.len() as u64;
            self.set(stop, |live| live.received += chunk.len() as u64);
            if told.elapsed() >= PROGRESS_EVERY {
                let elapsed = window.elapsed().as_secs_f64();
                if elapsed >= 1.0 {
                    let speed = in_window as f64 / elapsed;
                    self.set(stop, |live| live.bytes_per_second = Some(speed));
                    (window, in_window) = (Instant::now(), 0);
                }
                told = Instant::now();
                changed(self.status());
            }
        }
    }
}
