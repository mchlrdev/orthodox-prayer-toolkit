//! One reader job: a process of its own, ended by its result, an error, a
//! time limit or the app.

use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Debug, PartialEq)]
pub enum Event {
    /// 0–1.
    Progress(f64),
    /// The result as JSON text, for the app's JavaScript.
    Done(String),
    Failed(String),
    Cancelled,
}

#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub total: Duration,
    /// The longest a job may say nothing.
    pub silence: Duration,
}

impl Limits {
    /// Text layers, HTML, Word, one page picture.
    pub const READ: Limits = Limits {
        total: Duration::from_secs(120),
        silence: Duration::from_secs(120),
    };
    /// Recognition: hundreds of pages, a few seconds each.
    pub const SCAN: Limits = Limits {
        total: Duration::from_secs(3600),
        silence: Duration::from_secs(180),
    };
}

#[derive(Default)]
struct Process {
    child: Option<Child>,
    /// Held open while the result is wanted.
    stdin: Option<ChildStdin>,
    cancelled: bool,
}

impl Process {
    fn end(&mut self) {
        self.stdin = None;
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Stops a job from any thread.
#[derive(Clone)]
pub struct Stop(Arc<Mutex<Process>>);

impl Stop {
    pub fn cancel(&self) {
        let mut process = self.0.lock().unwrap();
        process.cancelled = true;
        process.end();
    }
}

pub struct Job {
    process: Arc<Mutex<Process>>,
    lines: Receiver<String>,
    limits: Limits,
    started: Instant,
    over: bool,
}

const DONE: &str = "{\"type\":\"done\",\"result\":";

impl Job {
    /// Starts `program` with `request` (one line of JSON).
    pub fn start(program: &Path, request: &str, limits: Limits) -> Result<Job, String> {
        let mut child = super::command(program)
            .spawn()
            .map_err(|e| format!("Cannot start the reader: {e}"))?;
        let mut stdin = child.stdin.take().expect("piped");
        let stdout = child.stdout.take().expect("piped");
        let (send, lines) = channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        let line = request.replace(['\n', '\r'], " ");
        // A helper that died at once is told about by its missing answer.
        let _ = writeln!(stdin, "{line}").and_then(|()| stdin.flush());
        let process = Process {
            child: Some(child),
            stdin: Some(stdin),
            cancelled: false,
        };
        Ok(Job {
            process: Arc::new(Mutex::new(process)),
            lines,
            limits,
            started: Instant::now(),
            over: false,
        })
    }

    pub fn stop(&self) -> Stop {
        Stop(self.process.clone())
    }

    fn finish(&mut self, event: Event) -> Event {
        self.over = true;
        let mut process = self.process.lock().unwrap();
        let cancelled = process.cancelled;
        process.end();
        if cancelled { Event::Cancelled } else { event }
    }

    /// Blocks until something happens; `None` after the last event.
    #[allow(clippy::should_implement_trait)]
    pub fn next(&mut self) -> Option<Event> {
        if self.over {
            return None;
        }
        let left = self.limits.total.saturating_sub(self.started.elapsed());
        match self.lines.recv_timeout(left.min(self.limits.silence)) {
            Ok(line) => {
                if let Some(result) = line.strip_prefix(DONE).and_then(|rest| rest.strip_suffix('}')) {
                    let result = result.to_string();
                    return Some(self.finish(Event::Done(result)));
                }
                let message: serde_json::Value = serde_json::from_str(&line).unwrap_or_default();
                match message["type"].as_str() {
                    Some("progress") => Some(Event::Progress(message["progress"].as_f64().unwrap_or(0.0))),
                    Some("error") => {
                        let text = message["message"]
                            .as_str()
                            .unwrap_or("This file cannot be read")
                            .to_string();
                        Some(self.finish(Event::Failed(text)))
                    }
                    _ => Some(self.finish(Event::Failed("The reader answered nonsense".into()))),
                }
            }
            Err(RecvTimeoutError::Timeout) => {
                Some(self.finish(Event::Failed("Reading this file takes too long".into())))
            }
            // It ended without a result: crashed, or out of memory.
            Err(RecvTimeoutError::Disconnected) => {
                // Waited for without the lock: cancel() must never block.
                let child = self.process.lock().unwrap().child.take();
                let status = child.and_then(super::reap);
                let message = if status.and_then(|s| s.code()) == Some(3) {
                    "This file needs too much memory to read"
                } else {
                    "This file cannot be read (the reader stopped)"
                };
                Some(self.finish(Event::Failed(message.into())))
            }
        }
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        self.process.lock().unwrap().end();
    }
}
