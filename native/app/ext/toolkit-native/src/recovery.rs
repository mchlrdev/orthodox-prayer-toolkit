//! Recovery copies: unsaved work, kept in the app's data folder for after a
//! crash. What a copy holds is the app's business; here are the files.
//!
//! Every running app owns its copies: their names start with its owner id, and
//! it holds a lock on `{owner}.lock` while it runs. A copy whose owner's lock
//! can be taken is a leftover. It is claimed by renaming it to one's own name,
//! so that no two apps offer it, and nothing of one's own is ever written over
//! it. All writing happens on one thread, in order.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::thread::JoinHandle;

use nsh_core::prelude::*;

const COPY: &str = ".json";
static OWNERS: AtomicU64 = AtomicU64::new(0);

enum Job {
    /// The file is `texts[0]`, the pieces of `runs[0]` joined by commas,
    /// `texts[1]`, … The pieces in `fresh` are new; the others are remembered
    /// from the last write of this name.
    Write {
        name: String,
        texts: Vec<String>,
        runs: Vec<Vec<u32>>,
        ids: Vec<u32>,
        fresh: Vec<String>,
    },
    Remove(String),
    Settle(Sender<()>),
}

/// Only the user reads them.
fn private(options: &mut OpenOptions) -> &mut OpenOptions {
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options
}

fn make_folder(dir: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)
}

/// Temp file, then rename: never half a copy in place of the last one.
fn write_private(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    make_folder(dir)?;
    let tmp = dir.join(format!("{name}.tmp"));
    let written = private(OpenOptions::new().write(true).create(true).truncate(true))
        .open(&tmp)
        .and_then(|mut file| {
            file.write_all(bytes)?;
            crate::files::sync(&file)
        })
        .and_then(|()| fs::rename(&tmp, dir.join(name)));
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written
}

fn assemble(
    cache: &mut HashMap<u32, String>,
    texts: &[String],
    runs: &[Vec<u32>],
) -> Option<String> {
    let mut out = String::new();
    for (i, text) in texts.iter().enumerate() {
        out.push_str(text);
        let Some(run) = runs.get(i) else { continue };
        for (at, id) in run.iter().enumerate() {
            if at > 0 {
                out.push(',');
            }
            out.push_str(cache.get(id)?);
        }
    }
    let used: HashSet<&u32> = runs.iter().flatten().collect();
    cache.retain(|id, _| used.contains(id));
    Some(out)
}

/// Tests stop the writer after so many writes (`PRAYER_TOOLKIT_WRITES`, debug
/// builds only), to kill the app between two of them.
fn writes_allowed() -> Option<u32> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var("PRAYER_TOOLKIT_WRITES").ok()?.parse().ok()
}

fn writer(dir: PathBuf, jobs: Receiver<Job>, failed: Arc<AtomicBool>) {
    let mut pieces: HashMap<String, HashMap<u32, String>> = HashMap::new();
    let mut allowed = writes_allowed();
    for job in jobs {
        if matches!(job, Job::Write { .. })
            && let Some(left) = allowed.as_mut()
        {
            if *left == 0 {
                loop {
                    std::thread::park();
                }
            }
            *left -= 1;
        }
        match job {
            Job::Write {
                name,
                texts,
                runs,
                ids,
                fresh,
            } => {
                let cache = pieces.entry(name.clone()).or_default();
                cache.extend(ids.into_iter().zip(fresh));
                let written = assemble(cache, &texts, &runs)
                    .ok_or_else(|| io::Error::other("a piece is missing"))
                    .and_then(|text| write_private(&dir, &name, text.as_bytes()));
                if written.is_err() {
                    failed.store(true, Ordering::SeqCst);
                }
            }
            Job::Remove(name) => {
                pieces.remove(&name);
                if let Err(error) = fs::remove_file(dir.join(&name))
                    && error.kind() != io::ErrorKind::NotFound
                {
                    failed.store(true, Ordering::SeqCst);
                }
            }
            Job::Settle(done) => {
                let _ = done.send(());
            }
        }
    }
}

/// The lock of an owner that is gone, taken; `None` while it runs. An owner
/// without a lock file is gone too.
fn take_over(dir: &Path, owner: &str) -> Option<Option<File>> {
    match OpenOptions::new()
        .read(true)
        .write(true)
        .open(dir.join(format!("{owner}.lock")))
    {
        Ok(file) => file.try_lock().ok().map(|()| Some(file)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Some(None),
        Err(_) => None,
    }
}

/// A file name of the recovery folder, nothing that leads out of it.
fn plain(name: &str) -> bool {
    !name.is_empty() && !name.contains(['/', '\\']) && name != "." && name != ".."
}

pub(crate) struct Store {
    dir: PathBuf,
    owner: String,
    /// Held while the app runs.
    _lock: File,
    jobs: Option<Sender<Job>>,
    writer: Option<JoinHandle<()>>,
    failed: Arc<AtomicBool>,
    /// Leftovers of others, now this one's.
    claimed: HashSet<String>,
}

impl Store {
    pub(crate) fn open(data: &Path) -> io::Result<Self> {
        let dir = data.join("recovery");
        make_folder(&dir)?;
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        let owner = format!(
            "{}-{nanos:x}-{}",
            std::process::id(),
            OWNERS.fetch_add(1, Ordering::Relaxed)
        );
        // Locked before it has its name: never seen as a dead owner's.
        let new = dir.join(format!("{owner}.lock.new"));
        let lock =
            private(OpenOptions::new().read(true).write(true).create_new(true)).open(&new)?;
        lock.try_lock().map_err(io::Error::from)?;
        fs::rename(&new, dir.join(format!("{owner}.lock")))?;
        let (jobs, receive) = channel();
        let failed = Arc::new(AtomicBool::new(false));
        let thread = {
            let (dir, failed) = (dir.clone(), failed.clone());
            std::thread::Builder::new()
                .name("recovery".into())
                .spawn(move || writer(dir, receive, failed))?
        };
        Ok(Store {
            dir,
            owner,
            _lock: lock,
            jobs: Some(jobs),
            writer: Some(thread),
            failed,
            claimed: HashSet::new(),
        })
    }

    fn send(&self, job: Job) {
        if let Some(jobs) = &self.jobs {
            let _ = jobs.send(job);
        }
    }

    /// The names of the files in the folder.
    fn names(&self) -> Vec<String> {
        let Ok(entries) = fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        entries
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .collect()
    }

    /// Claims the copies of apps that are gone and lists all claimed ones.
    fn leftovers(&mut self) -> Vec<String> {
        let names = self.names();
        let owners: HashSet<&str> = names
            .iter()
            .filter_map(|name| {
                if let Some(owner) = name.strip_suffix(".lock") {
                    Some(owner)
                } else {
                    name.ends_with(COPY)
                        .then(|| name.split_once('~').map(|(owner, _)| owner))
                        .flatten()
                }
            })
            .filter(|owner| *owner != self.owner)
            .collect();
        for owner in owners {
            // Looked at now, after the listing: a new app has its lock first.
            let Some(lock) = take_over(&self.dir, owner) else {
                continue;
            };
            let prefix = format!("{owner}~");
            // Listed again: what that app wrote before it went.
            for name in self.names() {
                let Some(rest) = name.strip_prefix(&prefix) else {
                    continue;
                };
                if !rest.ends_with(COPY) {
                    // Only a write it did not finish goes; what was set aside stays.
                    if rest.ends_with(".tmp") {
                        let _ = fs::remove_file(self.dir.join(&name));
                    }
                    continue;
                }
                // Two owners may have used one name: a rename would write over.
                let mut ours = format!("{}~{rest}", self.owner);
                let mut also = 1;
                while self.dir.join(&ours).exists() {
                    also += 1;
                    ours = format!("{}~{also}-{rest}", self.owner);
                }
                if fs::rename(self.dir.join(&name), self.dir.join(&ours)).is_ok() {
                    self.claimed.insert(ours);
                }
            }
            if lock.is_some() {
                let _ = fs::remove_file(self.dir.join(format!("{owner}.lock")));
            }
        }
        self.claimed.retain(|name| self.dir.join(name).exists());
        let mut claimed: Vec<String> = self.claimed.iter().cloned().collect();
        claimed.sort();
        claimed
    }

    /// Keeps the file under another name, never offered; where it is now.
    fn set_aside(&mut self, name: &str, why: &str) -> Option<PathBuf> {
        if !plain(name) || !plain(why) {
            return None;
        }
        let to = self.dir.join(format!("{name}.{why}"));
        fs::rename(self.dir.join(name), &to).ok()?;
        self.claimed.remove(name);
        Some(to)
    }

    fn settle(&self) {
        let (done, wait) = channel();
        self.send(Job::Settle(done));
        let _ = wait.recv();
    }
}

impl Drop for Store {
    fn drop(&mut self) {
        // The writer ends with the last sender, after what is queued.
        self.jobs = None;
        if let Some(writer) = self.writer.take() {
            let _ = writer.join();
        }
        let prefix = format!("{}~", self.owner);
        if !self.names().iter().any(|name| name.starts_with(&prefix)) {
            let _ = fs::remove_file(self.dir.join(format!("{}.lock", self.owner)));
        }
    }
}

/// The app's recovery folder: `recovery` in `process.dataDir`.
/// `PRAYER_TOOLKIT_DATA` moves it (tests).
#[class]
pub struct Recovery {
    store: Store,
}

#[class]
impl Recovery {
    /// Takes a place among the owners; an error when the folder cannot be used.
    pub fn new(app: String) -> Result<Self, String> {
        let data = match prayer_env::var("PRAYER_TOOLKIT_DATA") {
            Some(dir) => PathBuf::from(dir),
            None if app.is_empty() => return Err("no data folder".into()),
            None => PathBuf::from(app),
        };
        Store::open(&data)
            .map(|store| Recovery { store })
            .map_err(|e| e.kind().to_string())
    }

    /// What this app's file names start with.
    pub fn owner(&self) -> String {
        self.store.owner.clone()
    }

    /// Writes `name` later, on the writer's thread (see `Job::Write`).
    pub fn write(
        &self,
        name: String,
        texts: Vec<String>,
        runs: Vec<Vec<u32>>,
        ids: Vec<u32>,
        fresh: Vec<String>,
    ) {
        if plain(&name) {
            self.store.send(Job::Write {
                name,
                texts,
                runs,
                ids,
                fresh,
            });
        }
    }

    /// Removes a copy, after what was asked for before.
    pub fn remove(&self, name: String) {
        if plain(&name) {
            self.store.send(Job::Remove(name));
        }
    }

    /// Waits until everything asked for is on the disk.
    pub fn settle(&self) {
        self.store.settle();
    }

    /// Whether a write or removal failed since the last ask.
    pub fn failed(&self) -> bool {
        self.store.failed.swap(false, Ordering::SeqCst)
    }

    /// The names of the copies of apps that are gone, now this one's.
    pub fn leftovers(&mut self) -> Vec<String> {
        self.store.leftovers()
    }

    /// Lists a copy of one's own among the leftovers: it waits for the user.
    pub fn claim(&mut self, name: String) {
        if plain(&name) {
            self.store.claimed.insert(name);
        }
    }

    /// The text of a copy, or null.
    pub fn read(&self, name: String) -> Option<String> {
        plain(&name)
            .then(|| fs::read(self.store.dir.join(&name)).ok())
            .flatten()
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
    }

    /// Keeps a copy that cannot be used, under a name that is not offered.
    /// The path of the file, or an empty string: it could not be renamed.
    pub fn set_aside(&mut self, name: String, why: String) -> String {
        self.store
            .set_aside(&name, &why)
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_default()
    }

    /// A mark of a text that stays the same from one run of the app to another
    /// (FNV-1a and the length): how a copy knows the file it was made from.
    pub fn mark(text: String) -> String {
        let hash = text.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
            (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
        });
        format!("{hash:016x}-{}", text.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("recovery-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write(store: &Store, name: &str, texts: &[&str], runs: &[&[u32]], fresh: &[(u32, &str)]) {
        store.send(Job::Write {
            name: format!("{}~{name}", store.owner),
            texts: texts.iter().map(|t| (*t).into()).collect(),
            runs: runs.iter().map(|r| r.to_vec()).collect(),
            ids: fresh.iter().map(|(id, _)| *id).collect(),
            fresh: fresh.iter().map(|(_, text)| (*text).into()).collect(),
        });
        store.settle();
    }

    fn text(store: &Store, name: &str) -> String {
        fs::read_to_string(store.dir.join(format!("{}~{name}", store.owner))).unwrap()
    }

    #[test]
    fn only_what_changed_is_sent_again() {
        let dir = folder("pieces");
        let store = Store::open(&dir).unwrap();
        write(
            &store,
            "a.json",
            &["[", "]"],
            &[&[1, 2]],
            &[(1, "one"), (2, "two")],
        );
        assert_eq!(text(&store, "a.json"), "[one,two]");
        write(&store, "a.json", &["[", "]"], &[&[1, 3]], &[(3, "three")]);
        assert_eq!(text(&store, "a.json"), "[one,three]");
        assert!(!store.failed.load(Ordering::SeqCst));
        // A piece that was dropped is not there any more: said, the copy stays.
        write(&store, "a.json", &["[", "]"], &[&[2]], &[]);
        assert!(store.failed.load(Ordering::SeqCst));
        assert_eq!(text(&store, "a.json"), "[one,three]");
        drop(store);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn only_the_user_reads_them() {
        use std::os::unix::fs::PermissionsExt;
        let dir = folder("private");
        let store = Store::open(&dir).unwrap();
        write(&store, "a.json", &["x"], &[], &[]);
        let mode = |p: PathBuf| fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(store.dir.clone()), 0o700);
        assert_eq!(
            mode(store.dir.join(format!("{}~a.json", store.owner))),
            0o600
        );
        drop(store);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_copy_has_one_owner() {
        let dir = folder("owner");
        let first = Store::open(&dir).unwrap();
        write(&first, "a.json", &["mine"], &[], &[]);
        let mut second = Store::open(&dir).unwrap();
        assert!(second.leftovers().is_empty(), "the first one runs");
        drop(first);
        let claimed = second.leftovers();
        assert_eq!(claimed, [format!("{}~a.json", second.owner)]);
        // Its own copy of the same thing does not touch the claimed one.
        write(&second, "b.json", &["new"], &[], &[]);
        let mut third = Store::open(&dir).unwrap();
        assert!(third.leftovers().is_empty(), "the second one has them");
        assert_eq!(second.leftovers(), claimed, "asked again, the same");
        drop(second);
        assert_eq!(third.leftovers().len(), 2);
        drop(third);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn two_gone_owners_with_one_file_name_both_stay() {
        let dir = folder("same-name");
        let mut store = Store::open(&dir).unwrap();
        fs::write(store.dir.join("gone1~a.json"), "one").unwrap();
        fs::write(store.dir.join("gone2~a.json"), "two").unwrap();
        let claimed = store.leftovers();
        let mut texts: Vec<String> = claimed
            .iter()
            .map(|name| fs::read_to_string(store.dir.join(name)).unwrap())
            .collect();
        texts.sort();
        assert_eq!(texts, ["one", "two"]);
        drop(store);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_copy_set_aside_is_kept_and_not_offered() {
        let dir = folder("aside");
        let mut store = Store::open(&dir).unwrap();
        fs::write(store.dir.join("gone~a.json"), "{").unwrap();
        fs::write(store.dir.join("gone~b.json.tmp"), "half").unwrap();
        let claimed = store.leftovers();
        let aside = store.set_aside(&claimed[0], "damaged").unwrap();
        assert!(store.leftovers().is_empty());
        assert!(aside.ends_with(format!("{}.damaged", claimed[0])));
        // Through two more starts; only the unfinished write went.
        for _ in 0..2 {
            drop(store);
            store = Store::open(&dir).unwrap();
            assert!(store.leftovers().is_empty());
            assert_eq!(fs::read_to_string(&aside).unwrap(), "{");
        }
        assert!(!store.names().iter().any(|name| name.ends_with(".tmp")));
        drop(store);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn nothing_of_a_run_without_copies_stays() {
        let dir = folder("empty");
        let store = Store::open(&dir).unwrap();
        write(&store, "a.json", &["x"], &[], &[]);
        store.send(Job::Remove(format!("{}~a.json", store.owner)));
        drop(store);
        assert_eq!(fs::read_dir(dir.join("recovery")).unwrap().count(), 0);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_folder_that_takes_nothing_is_said() {
        let dir = folder("blocked");
        fs::write(dir.join("recovery"), "a file in the way").unwrap();
        assert!(Store::open(&dir).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_mark_is_of_the_text() {
        assert_eq!(Recovery::mark("a".into()), Recovery::mark("a".into()));
        assert_ne!(Recovery::mark("a".into()), Recovery::mark("b".into()));
    }
}
