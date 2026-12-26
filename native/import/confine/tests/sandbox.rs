//! What a confined helper cannot do (macOS): talk to the
//! network, start programs, write outside the job's folder. The test runs
//! itself again as a child, which confines itself and tries.

#![cfg(target_os = "macos")]

use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::Command;

use prayer_confine::Writes;

const CHILD: &str = "PRAYER_SANDBOX_CHILD";

#[test]
fn confined() {
    if let Ok(folders) = std::env::var(CHILD) {
        let (inside, rest) = folders.split_once('\n').unwrap();
        let (outside, address) = rest.split_once('\n').unwrap();
        prayer_confine::sandbox(Writes::Within(&PathBuf::from(inside))).unwrap();
        assert!(
            std::fs::write(PathBuf::from(inside).join("ok"), b"x").is_ok(),
            "the job's folder"
        );
        assert!(
            std::fs::write(PathBuf::from(outside).join("no"), b"x").is_err(),
            "writing elsewhere"
        );
        assert!(TcpStream::connect(address).is_err(), "network");
        assert!(Command::new("/bin/ls").output().is_err(), "programs");
        return;
    }
    let inside = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    // Without the sandbox all of this works.
    assert!(TcpStream::connect(address).is_ok());
    let child = Command::new(std::env::current_exe().unwrap())
        .args(["confined", "--exact", "--test-threads=1"])
        .env(
            CHILD,
            format!("{}\n{}\n{address}", inside.path().display(), outside.path().display()),
        )
        .output()
        .unwrap();
    assert!(child.status.success(), "{}", String::from_utf8_lossy(&child.stdout));
    assert!(inside.path().join("ok").exists());
}
