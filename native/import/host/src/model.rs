//! The model process: started on the first job, fed one request line at a
//! time, gone after its own idle time, started again when needed.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};

/// A message of the model process as JSON text (`ModelJobMessage`).
#[derive(Debug, PartialEq)]
pub enum ModelEvent {
    Message(String),
    /// The last one: `done` or `error`.
    End(String),
}

struct Pending {
    events: Sender<ModelEvent>,
    request: String,
    answered: bool,
    retried: bool,
}

#[derive(Default)]
struct State {
    process: Option<(u64, Child, ChildStdin)>,
    started: u64,
    jobs: HashMap<u64, Pending>,
    /// The last `device` message.
    device: Option<String>,
}

#[derive(Clone)]
pub struct Model {
    program: PathBuf,
    state: Arc<Mutex<State>>,
}

fn failed(job: u64, message: &str) -> ModelEvent {
    ModelEvent::End(serde_json::json!({ "type": "error", "job": job, "message": message }).to_string())
}

impl Model {
    pub fn new(program: PathBuf) -> Model {
        Model {
            program,
            state: Arc::default(),
        }
    }

    /// The last thing the process said about where the model runs.
    pub fn device(&self) -> Option<String> {
        self.state.lock().unwrap().device.clone()
    }

    fn write(&self, state: &mut State, line: &str) -> bool {
        if state.process.is_none() {
            let Ok(mut child) = super::command(&self.program).spawn() else {
                return false;
            };
            let stdin = child.stdin.take().expect("piped");
            let stdout = child.stdout.take().expect("piped");
            state.started += 1;
            let generation = state.started;
            state.process = Some((generation, child, stdin));
            let this = self.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(stdout).lines() {
                    let Ok(line) = line else { break };
                    this.receive(line);
                }
                this.ended(generation);
            });
        }
        let Some((_, _, stdin)) = state.process.as_mut() else {
            return false;
        };
        writeln!(stdin, "{line}").and_then(|()| stdin.flush()).is_ok()
    }

    /// Send a job (`request` is the request's JSON with its `job` number).
    pub fn run(&self, job: u64, request: &str) -> Receiver<ModelEvent> {
        let (events, receiver) = channel();
        let request = request.replace(['\n', '\r'], " ");
        let mut state = self.state.lock().unwrap();
        state.jobs.insert(
            job,
            Pending {
                events: events.clone(),
                request: request.clone(),
                answered: false,
                retried: false,
            },
        );
        if !self.write(&mut state, &request) {
            // Gone since the last job: once more with a new process.
            Self::kill(&mut state);
            if !self.write(&mut state, &request) {
                state.jobs.remove(&job);
                let _ = events.send(failed(job, "The model process cannot be started"));
            }
        }
        receiver
    }

    /// Ask where the model would run; the answer arrives as `device()`.
    pub fn probe(&self, request: &str) {
        let mut state = self.state.lock().unwrap();
        self.write(&mut state, &request.replace(['\n', '\r'], " "));
    }

    pub fn cancel(&self, job: u64) {
        let mut state = self.state.lock().unwrap();
        if state.jobs.contains_key(&job)
            && let Some((_, _, stdin)) = state.process.as_mut()
        {
            let _ = writeln!(stdin, "{{\"type\":\"cancel\",\"job\":{job}}}").and_then(|()| stdin.flush());
        }
    }

    fn kill(state: &mut State) {
        if let Some((_, mut child, _)) = state.process.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    /// End the process (the model was deleted, the app quits).
    pub fn stop(&self) {
        let mut state = self.state.lock().unwrap();
        Self::kill(&mut state);
        for (job, pending) in state.jobs.drain() {
            let _ = pending.events.send(failed(job, "The model was stopped"));
        }
    }

    fn receive(&self, line: String) {
        let message: serde_json::Value = serde_json::from_str(&line).unwrap_or_default();
        let mut state = self.state.lock().unwrap();
        if message["type"] == "device" {
            if !message["device"].is_null() {
                state.device = Some(message["device"].to_string());
            }
            return;
        }
        let Some(job) = message["job"].as_u64() else { return };
        let over = matches!(message["type"].as_str(), Some("done" | "error"));
        if over {
            if let Some(pending) = state.jobs.remove(&job) {
                let _ = pending.events.send(ModelEvent::End(line));
            }
        } else if let Some(pending) = state.jobs.get_mut(&job) {
            pending.answered = true;
            let _ = pending.events.send(ModelEvent::Message(line));
        }
    }

    fn ended(&self, generation: u64) {
        let (child, jobs) = {
            let mut state = self.state.lock().unwrap();
            if state.process.as_ref().is_none_or(|p| p.0 != generation) {
                return;
            }
            let child = state.process.take().map(|(_, child, _)| child);
            (child, state.jobs.keys().copied().collect::<Vec<u64>>())
        };
        // Waited for without the lock: the app must never block on it.
        let status = child.and_then(super::reap);
        let mut state = self.state.lock().unwrap();
        // It may have ended for being idle just as a job was sent: such a job
        // gets a new process, once.
        let clean = status.is_some_and(|s| s.success());
        for job in jobs {
            let Some(pending) = state.jobs.get(&job) else {
                continue;
            };
            if clean && !pending.answered && !pending.retried {
                let request = pending.request.clone();
                state.jobs.get_mut(&job).expect("listed").retried = true;
                if self.write(&mut state, &request) {
                    continue;
                }
            }
            if let Some(pending) = state.jobs.remove(&job) {
                let message = match status.and_then(|s| s.code()) {
                    Some(code) => format!("The model process stopped (code {code})."),
                    None => "The model process stopped.".to_string(),
                };
                let _ = pending.events.send(failed(job, &message));
            }
        }
    }
}
