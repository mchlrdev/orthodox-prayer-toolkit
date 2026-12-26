//! The behaviour of `modelStore.test.ts`, against a file host on this Mac that
//! honours Range requests and can stall or drop mid-file.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use prayer_store::{CatalogFile, Entry, Status, Store};
use sha2::{Digest, Sha256};

#[derive(Default, Clone, Copy)]
struct Host {
    ignore_range: bool,
    stall_after: Option<usize>,
    drop_after: Option<usize>,
}

/// Serves `files` until the test ends; returns the address and the Range headers seen.
fn serve(files: &[(&str, Vec<u8>)], host: Host) -> (String, Arc<Mutex<Vec<Option<String>>>>) {
    let files: HashMap<String, Vec<u8>> = files.iter().map(|(n, b)| (format!("/{n}"), b.clone())).collect();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let ranges = Arc::new(Mutex::new(Vec::new()));
    let seen = ranges.clone();
    std::thread::spawn(move || {
        let mut dropped = false;
        let mut stalled = Vec::new();
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
            let path = lines.next().unwrap().unwrap().split(' ').nth(1).unwrap().to_string();
            let range = lines
                .map(Result::unwrap)
                .take_while(|l| !l.is_empty())
                .find_map(|l| l.to_ascii_lowercase().strip_prefix("range: ").map(str::to_string));
            let Some(body) = files.get(&path) else {
                let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                continue;
            };
            seen.lock().unwrap().push(range.clone());
            let start = range
                .filter(|_| !host.ignore_range)
                .map(|r| r["bytes=".len()..r.len() - 1].parse::<usize>().unwrap());
            let status = if start.is_some() {
                "206 Partial Content"
            } else {
                "200 OK"
            };
            let start = start.unwrap_or(0);
            let head = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len() - start
            );
            let _ = stream.write_all(head.as_bytes());
            let rest = &body[start..];
            if let Some(n) = host.drop_after.filter(|_| start == 0 && !dropped) {
                dropped = true;
                let _ = stream.write_all(&rest[..n]);
                continue;
            }
            if let Some(n) = host.stall_after.filter(|_| start == 0) {
                let _ = stream.write_all(&rest[..n]);
                stalled.push(stream);
                continue;
            }
            let _ = stream.write_all(rest);
        }
    });
    (url, ranges)
}

fn weights() -> Vec<u8> {
    vec![7; 300_000]
}

fn vision() -> Vec<u8> {
    b"vision projector".to_vec()
}

fn file(url: &str, name: &str, body: &[u8]) -> CatalogFile {
    let sha256 = Sha256::digest(body).iter().map(|b| format!("{b:02x}")).collect();
    CatalogFile {
        name: name.into(),
        url: format!("{url}/{name}"),
        sha256,
        size: body.len() as u64,
    }
}

fn entry(url: &str, version: &str, weights: &[u8]) -> Entry {
    let files = vec![file(url, "weights.gguf", weights), file(url, "vision.gguf", &vision())];
    Entry {
        id: "test-model".into(),
        name: "Test model".into(),
        version: version.into(),
        files,
    }
}

fn store(root: &tempfile::TempDir, entry: Entry) -> Store {
    Store::new(root.path().to_path_buf(), entry)
        .unwrap()
        .with(|_| u64::MAX, Duration::from_millis(1))
}

fn both() -> [(&'static str, Vec<u8>); 2] {
    [("weights.gguf", weights()), ("vision.gguf", vision())]
}

#[test]
fn downloads_checks_keeps_and_deletes() {
    let root = tempfile::tempdir().unwrap();
    let (url, _) = serve(&both(), Host::default());
    let kept = store(&root, entry(&url, "1", &weights()));
    assert_eq!((kept.status().state, kept.status().received), ("absent", 0));
    let mut seen = Vec::new();
    kept.download(&mut |s: Status| seen.push(s.state));
    assert_eq!(kept.status().state, "installed");
    assert!(seen.contains(&"downloading") && seen.contains(&"verifying"));
    assert_eq!(kept.installed_files().unwrap().len(), 2);
    let marker = std::fs::read_to_string(root.path().join("test-model/1/installed.json")).unwrap();
    assert!(marker.contains("\"weights.gguf\"") && marker.contains("\"id\": \"test-model\""));
    // The app restarted.
    assert_eq!(store(&root, entry(&url, "1", &weights())).status().state, "installed");
    kept.remove();
    assert_eq!(kept.status().state, "absent");
    assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 0);
}

#[test]
fn cancel_keeps_the_part_and_the_next_download_resumes() {
    let root = tempfile::tempdir().unwrap();
    let (url, _) = serve(
        &both(),
        Host {
            stall_after: Some(100_000),
            ..Host::default()
        },
    );
    let first = store(&root, entry(&url, "1", &weights()));
    let part = root.path().join("test-model/1/weights.gguf.part");
    let watcher = {
        let (first, part) = (first.clone(), part.clone());
        std::thread::spawn(move || {
            while std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0) < 100_000 {
                std::thread::sleep(Duration::from_millis(5));
            }
            first.cancel();
        })
    };
    first.download(&mut |_| {});
    watcher.join().unwrap();
    assert_eq!((first.status().state, first.status().received), ("paused", 100_000));

    let (url, ranges) = serve(&both(), Host::default());
    let again = store(&root, entry(&url, "1", &weights()));
    assert_eq!(again.status().received, 100_000);
    again.download(&mut |_| {});
    assert_eq!(ranges.lock().unwrap()[0].as_deref(), Some("bytes=100000-"));
    assert_eq!(again.status().state, "installed");
}

#[test]
fn starts_again_when_the_range_is_ignored() {
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join("test-model/1");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("weights.gguf.part"), &weights()[..5000]).unwrap();
    let (url, _) = serve(
        &both(),
        Host {
            ignore_range: true,
            ..Host::default()
        },
    );
    let kept = store(&root, entry(&url, "1", &weights()));
    kept.download(&mut |_| {});
    assert_eq!(kept.status().state, "installed");
}

#[test]
fn a_damaged_download_is_discarded() {
    let root = tempfile::tempdir().unwrap();
    let mut damaged = weights();
    damaged[10] = 0;
    let (url, _) = serve(&[("weights.gguf", damaged), ("vision.gguf", vision())], Host::default());
    let kept = store(&root, entry(&url, "1", &weights()));
    kept.download(&mut |_| {});
    let status = kept.status();
    assert_eq!((status.state, status.received), ("error", 0));
    assert!(status.message.unwrap().contains("checksum"));
    assert!(!root.path().join("test-model/1/weights.gguf.part").exists());
}

#[test]
fn drops_files_an_installed_version_no_longer_lists() {
    let root = tempfile::tempdir().unwrap();
    let (url, _) = serve(&both(), Host::default());
    store(&root, entry(&url, "1", &weights())).download(&mut |_| {});
    let mut lean = entry(&url, "1", &weights());
    lean.files.pop();
    assert_eq!(store(&root, lean).status().state, "installed");
    assert!(!root.path().join("test-model/1/vision.gguf").exists());
}

#[test]
fn refuses_without_disk_space() {
    let root = tempfile::tempdir().unwrap();
    let (url, ranges) = serve(&both(), Host::default());
    let kept = store(&root, entry(&url, "1", &weights())).with(|_| 1000, Duration::from_millis(1));
    kept.download(&mut |_| {});
    assert!(kept.status().message.unwrap().contains("disk space"));
    assert!(ranges.lock().unwrap().is_empty());
}

#[test]
fn a_new_version_replaces_the_old() {
    let root = tempfile::tempdir().unwrap();
    let (url, _) = serve(&both(), Host::default());
    store(&root, entry(&url, "1", &weights())).download(&mut |_| {});
    let newer = vec![9; 200_000];
    let (url, _) = serve(
        &[("weights.gguf", newer.clone()), ("vision.gguf", vision())],
        Host::default(),
    );
    let kept = store(&root, entry(&url, "2", &newer));
    assert_eq!(kept.status().previous_version.as_deref(), Some("1"));
    kept.download(&mut |_| {});
    assert_eq!(
        (kept.status().state, kept.status().previous_version),
        ("installed", None)
    );
    assert_eq!(std::fs::read_dir(root.path().join("test-model")).unwrap().count(), 1);
}

#[test]
fn resumes_by_itself_after_a_dropped_connection() {
    let root = tempfile::tempdir().unwrap();
    let (url, ranges) = serve(
        &both(),
        Host {
            drop_after: Some(50_000),
            ..Host::default()
        },
    );
    let kept = store(&root, entry(&url, "1", &weights()));
    kept.download(&mut |_| {});
    assert_eq!(kept.status().state, "installed");
    assert_eq!(ranges.lock().unwrap().len(), 3);
}

#[test]
fn reports_a_missing_file_and_refuses_paths_as_names() {
    let root = tempfile::tempdir().unwrap();
    let (url, _) = serve(&[("vision.gguf", vision())], Host::default());
    let kept = store(&root, entry(&url, "1", &weights()));
    kept.download(&mut |_| {});
    assert!(kept.status().message.unwrap().contains("HTTP 404"));
    let mut outside = entry(&url, "1", &weights());
    outside.files[0].name = "../x".into();
    assert!(Store::new(root.path().to_path_buf(), outside).is_err());
}

/// Against the real hosts (TLS, redirects): `cargo test -p prayer-store -- --ignored`.
#[test]
#[ignore = "needs the network"]
fn real_language_packs() {
    let root = tempfile::tempdir().unwrap();
    for (id, version, url, sha256, size) in [
        (
            "tesseract-cu",
            "1.0",
            "https://github.com/mchlrdev/orthodox-prayer-toolkit/releases/download/ocr-cu-1.0/cu.traineddata.gz",
            "507080d93dc9821efbf595dd50e78206d516d3dd0af5ccc9dcf7d9a1506d782b",
            871_653,
        ),
        (
            "tesseract-deu",
            "1.0.0",
            "https://cdn.jsdelivr.net/npm/@tesseract.js-data/deu@1.0.0/4.0.0_best_int/deu.traineddata.gz",
            "306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b",
            1_333_102,
        ),
    ] {
        let file = CatalogFile {
            name: format!("{id}.gz"),
            url: url.into(),
            sha256: sha256.into(),
            size,
        };
        let entry = Entry {
            id: id.into(),
            name: id.into(),
            version: version.into(),
            files: vec![file],
        };
        let kept = store(&root, entry);
        kept.download(&mut |_| {});
        assert_eq!(kept.status().state, "installed", "{:?}", kept.status().message);
    }
}

#[test]
fn takes_a_copy_that_is_already_on_this_computer() {
    let other = tempfile::tempdir().unwrap();
    let (url, _) = serve(&both(), Host::default());
    store(&other, entry(&url, "1", &weights())).download(&mut |_| {});
    let before = std::fs::read(other.path().join("test-model/1/weights.gguf")).unwrap();

    // Nothing answers: the files can only come from the other store.
    let nowhere = "http://127.0.0.1:1";
    let root = tempfile::tempdir().unwrap();
    let kept = store(&root, entry(nowhere, "1", &weights())).with_seed(other.path().to_path_buf());
    let status = kept.status();
    assert_eq!((status.state, status.local), ("absent", true));
    kept.download(&mut |_| {});
    let status = kept.status();
    assert_eq!((status.state, status.local), ("installed", true));
    assert_eq!(
        std::fs::read(root.path().join("test-model/1/weights.gguf")).unwrap(),
        before
    );
    assert_eq!(
        std::fs::read(other.path().join("test-model/1/weights.gguf")).unwrap(),
        before
    );
    // Another version there is not the file of this app.
    let root = tempfile::tempdir().unwrap();
    let newer = store(&root, entry(nowhere, "2", &weights())).with_seed(other.path().to_path_buf());
    assert!(!newer.status().local);
}

#[test]
fn a_damaged_copy_is_downloaded_instead_and_left_alone() {
    let other = tempfile::tempdir().unwrap();
    let dir = other.path().join("test-model/1");
    std::fs::create_dir_all(&dir).unwrap();
    let mut damaged = weights();
    damaged[3] = 0;
    std::fs::write(dir.join("weights.gguf"), &damaged).unwrap();
    std::fs::write(dir.join("vision.gguf"), vision()).unwrap();
    std::fs::write(dir.join("installed.json"), "{}").unwrap();
    let (url, ranges) = serve(&both(), Host::default());
    let root = tempfile::tempdir().unwrap();
    let kept = store(&root, entry(&url, "1", &weights())).with_seed(other.path().to_path_buf());
    kept.download(&mut |_| {});
    assert_eq!(kept.status().state, "installed");
    assert_eq!(ranges.lock().unwrap().len(), 1);
    assert_eq!(
        std::fs::read(root.path().join("test-model/1/weights.gguf")).unwrap(),
        weights()
    );
    assert_eq!(std::fs::read(dir.join("weights.gguf")).unwrap(), damaged);
}

#[test]
fn a_cancel_before_the_download_has_begun_is_not_lost() {
    let root = tempfile::tempdir().unwrap();
    let (url, asked) = serve(&both(), Host::default());
    let kept = store(&root, entry(&url, "1", &weights()));
    let download = kept.begin().unwrap();
    kept.cancel();
    download.run(&mut |_| {});
    assert_eq!(kept.status().state, "absent");
    assert!(asked.lock().unwrap().is_empty());
}

#[test]
fn cancel_does_not_wait_for_a_server_that_says_nothing() {
    let root = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let kept = store(&root, entry(&url, "1", &weights()));
    let running = kept.clone();
    let download = std::thread::spawn(move || running.download(&mut |_| {}));
    // Connected, and no answer comes.
    let _held = listener.accept().unwrap();
    kept.cancel();
    let cancelled = Instant::now();
    download.join().unwrap();
    assert!(cancelled.elapsed() < Duration::from_secs(5));
    assert_eq!(kept.status().state, "absent");
}
