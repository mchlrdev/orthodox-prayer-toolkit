//! The app's side of `prayer-reader` and `prayer-model`. No crash, hang or
//! runaway of a helper reaches further than an error message here.

mod model;
mod reader;

pub use model::{Model, ModelEvent};
pub use reader::{Event, Job, Limits, Stop};

use std::path::Path;
use std::process::{Command, Stdio};

/// A helper with its pipes; its own messages on stderr are dropped.
fn command(program: &Path) -> Command {
    let mut command = Command::new(program);
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No console window.
        command.creation_flags(0x0800_0000);
    }
    command
}

/// How a helper whose output ended went: it gets a moment to exit, then it
/// is killed.
pub(crate) fn reap(mut child: std::process::Child) -> Option<std::process::ExitStatus> {
    let end = std::time::Instant::now() + std::time::Duration::from_secs(2);
    while std::time::Instant::now() < end {
        match child.try_wait() {
            Ok(Some(status)) => return Some(status),
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(5)),
            Err(_) => break,
        }
    }
    let _ = child.kill();
    child.wait().ok()
}
