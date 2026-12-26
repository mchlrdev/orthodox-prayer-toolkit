//! `prayer-reader`: reads one foreign file in a process of its own. A request
//! line on stdin; progress and one result on stdout. See `jobs.rs`.

use std::io::{BufRead, Write};
use std::process::ExitCode;

use prayer_confine as confine;
use prayer_reader::jobs;
use serde_json::{Value, json};

fn send(message: &Value) {
    let mut out = std::io::stdout().lock();
    let sent = serde_json::to_writer(&mut out, message)
        .map_err(std::io::Error::from)
        .and_then(|()| out.write_all(b"\n"))
        .and_then(|()| out.flush());
    if sent.is_err() {
        // Nobody listens any more.
        std::process::exit(0);
    }
}

/// The result line has a fixed start, so the app can hand the rest to its
/// JavaScript without reading it first.
fn send_done(result: &Value) {
    let mut out = std::io::stdout().lock();
    let _ = out
        .write_all(b"{\"type\":\"done\",\"result\":")
        .and_then(|()| serde_json::to_writer(&mut out, result).map_err(std::io::Error::from))
        .and_then(|()| out.write_all(b"}\n"))
        .and_then(|()| out.flush());
}

fn run() -> Result<Value, String> {
    let mut line = String::new();
    std::io::stdin()
        .lock()
        .read_line(&mut line)
        .map_err(|e| e.to_string())?;
    let request: jobs::Request = serde_json::from_str(&line).map_err(|e| format!("Unreadable request: {e}"))?;
    confine::exit_when_abandoned();
    confine::watch_memory(request.memory_limit());
    confine::sandbox(request.out().map_or(confine::Writes::Nothing, confine::Writes::Within))?;
    let mut shown = 0.0;
    jobs::run(&request, &mut |progress| {
        // A line per percent is plenty.
        if progress - shown >= 0.01 || (progress >= 1.0 && shown < 1.0) {
            shown = progress;
            send(&json!({ "type": "progress", "progress": progress }));
        }
    })
}

fn main() -> ExitCode {
    // A parser that panics on a broken file reports an error like any other.
    std::panic::set_hook(Box::new(|_| {}));
    let result = std::panic::catch_unwind(run).unwrap_or_else(|_| Err("This file cannot be read".into()));
    match result {
        Ok(result) => {
            send_done(&result);
            ExitCode::SUCCESS
        }
        Err(message) => {
            send(&json!({ "type": "error", "message": message }));
            ExitCode::FAILURE
        }
    }
}
