//! The Built-in model's process: one request per line on stdin, messages on
//! stdout. Loads the model on the first job, answers one job at a time, and
//! ends after three minutes without one (about 3 GB come back) or when the
//! app closes its end of stdin.

use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use llama_cpp_2::llama_backend::LlamaBackend;
use prayer_model::decider::{self, Loaded};
use prayer_model::protocol::{Message, Request};

const IDLE: Duration = Duration::from_secs(3 * 60);

type Cancels = Arc<Mutex<HashMap<u64, Arc<AtomicBool>>>>;

fn send(message: Message<'_>) {
    let mut out = std::io::stdout().lock();
    // A closed pipe: the app is gone, and so is the reason to live.
    let sent = serde_json::to_writer(&mut out, &message)
        .map_err(std::io::Error::from)
        .and_then(|()| out.write_all(b"\n"))
        .and_then(|()| out.flush());
    if sent.is_err() {
        quit();
    }
}

/// Ends at once, without exit handlers: llama.cpp's Metal ones abort while a
/// model is still loaded, which macOS records as a crash.
fn quit() -> ! {
    unsafe extern "C" {
        safe fn _exit(status: std::ffi::c_int) -> !;
    }
    _exit(0)
}

fn job_of(request: &Request) -> Option<u64> {
    match request {
        Request::Decide { job, .. } | Request::Generate { job, .. } => Some(*job),
        Request::Probe { .. } | Request::Cancel { .. } => None,
    }
}

/// Stdin on its own thread, so that "cancel" arrives while a job runs.
fn listen(cancels: Cancels) -> mpsc::Receiver<(Request, Arc<AtomicBool>)> {
    let (jobs, queue) = mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            let Ok(request) = serde_json::from_str::<Request>(&line) else {
                eprintln!("prayer-model: unreadable request");
                continue;
            };
            if let Request::Cancel { job } = request {
                if let Some(flag) = cancels.lock().unwrap().get(&job) {
                    flag.store(true, Ordering::Relaxed);
                }
                continue;
            }
            let flag = Arc::new(AtomicBool::new(false));
            if let Some(job) = job_of(&request) {
                cancels.lock().unwrap().insert(job, flag.clone());
            }
            if jobs.send((request, flag)).is_err() {
                break;
            }
        }
        // The app closed the pipe.
        quit();
    });
    queue
}

fn main() {
    // The model reads prompts made from foreign text: no network, no programs.
    if let Err(error) = prayer_confine::sandbox(prayer_confine::Writes::Anywhere) {
        eprintln!("prayer-model: {error}");
        std::process::exit(1);
    }
    let cancels = Cancels::default();
    let queue = listen(cancels.clone());
    let mut backend = match LlamaBackend::init() {
        Ok(backend) => backend,
        Err(error) => {
            eprintln!("prayer-model: {error}");
            std::process::exit(1);
        }
    };
    if std::env::var_os("PRAYER_MODEL_LOG").is_none() {
        backend.void_logs();
    }
    // One model per process: another path means another process.
    let mut loaded: Option<(PathBuf, Loaded)> = None;
    let mut waiting = None;
    loop {
        let next = match waiting.take() {
            Some(next) => next,
            None => match queue.recv_timeout(IDLE) {
                Ok(next) => next,
                Err(RecvTimeoutError::Timeout | RecvTimeoutError::Disconnected) => return,
            },
        };
        let (request, cancel) = next;
        match request {
            Request::Cancel { .. } => {}
            Request::Probe { .. } => send(Message::Device {
                device: Some(&decider::probe()),
            }),
            Request::Decide { ref model_path, .. } | Request::Generate { ref model_path, .. } => {
                let job = job_of(&request).unwrap_or_default();
                if cancel.load(Ordering::Relaxed) {
                    // Every job is answered, or the app would wait for it.
                    send(Message::Done { job, text: None });
                    cancels.lock().unwrap().remove(&job);
                    continue;
                }
                if loaded.as_ref().is_some_and(|(path, _)| path != model_path) {
                    loaded = None;
                }
                if loaded.is_none() {
                    match Loaded::open(&backend, model_path) {
                        Ok(model) => {
                            send(Message::Device {
                                device: Some(&model.device),
                            });
                            loaded = Some((model_path.clone(), model));
                        }
                        Err(message) => {
                            send(Message::Error { job, message });
                            cancels.lock().unwrap().remove(&job);
                            continue;
                        }
                    }
                }
                let (path, model) = loaded.as_ref().expect("just loaded");
                // The context lives as long as jobs for this model keep coming.
                let mut session = match model.session(&backend) {
                    Ok(session) => session,
                    Err(message) => {
                        send(Message::Error { job, message });
                        cancels.lock().unwrap().remove(&job);
                        continue;
                    }
                };
                let path = path.clone();
                let mut current = (request, cancel);
                loop {
                    run(&mut session, &current.0, &current.1);
                    cancels.lock().unwrap().remove(&job_of(&current.0).unwrap_or_default());
                    match queue.recv_timeout(IDLE) {
                        Ok(next) => match &next.0 {
                            Request::Decide { model_path, .. } | Request::Generate { model_path, .. }
                                if *model_path == path =>
                            {
                                current = next;
                            }
                            _ => {
                                waiting = Some(next);
                                break;
                            }
                        },
                        Err(_) => return,
                    }
                }
            }
        }
    }
}

/// Ends with `done` or `error`, also for a job that was cancelled already.
fn run(session: &mut decider::Session<'_>, request: &Request, cancel: &AtomicBool) {
    if cancel.load(Ordering::Relaxed) {
        if let Some(job) = job_of(request) {
            send(Message::Done { job, text: None });
        }
        return;
    }
    match request {
        Request::Decide { job, prompt, .. } => {
            let job = *job;
            let done = session.decide(prompt, cancel, &mut |index, probabilities| {
                send(Message::Item {
                    job,
                    index,
                    probabilities,
                });
            });
            match done {
                Ok(()) => send(Message::Done { job, text: None }),
                Err(message) => send(Message::Error { job, message }),
            }
        }
        Request::Generate { job, request, .. } => {
            let job = *job;
            let done = session.generate(request, cancel, &mut |text| send(Message::Text { job, text }));
            match done {
                Ok(text) => send(Message::Done { job, text: Some(text) }),
                Err(message) => send(Message::Error { job, message }),
            }
        }
        _ => {}
    }
}
