//! One file read by `prayer-reader`, in a process of its own.

use std::sync::{Arc, Mutex};

use nsh_core::prelude::*;
use prayer_helpers::{Event, Job, Limits, Stop};

use crate::places::helper;

#[derive(JsObject)]
pub struct ReadEvent {
    /// `progress`, `done`, `failed` or `cancelled`.
    pub kind: String,
    /// 0–1 with `progress`.
    pub progress: f64,
    /// The result as JSON with `done`, the message with `failed`.
    pub data: String,
}

#[class]
pub struct ReadJob {
    job: Arc<Mutex<Job>>,
    stop: Stop,
}

#[class]
impl ReadJob {
    /// `request` is one job of `prayer-reader`; `scan` allows the hour that
    /// recognising hundreds of pages can take.
    pub fn new(request: String, scan: bool) -> Result<Self, String> {
        let limits = if scan { Limits::SCAN } else { Limits::READ };
        let job = Job::start(&helper("prayer-reader"), &request, limits)?;
        let stop = job.stop();
        Ok(ReadJob {
            job: Arc::new(Mutex::new(job)),
            stop,
        })
    }

    /// The next event; `null` after the last.
    pub async fn next(this: Instance<Self>) -> Option<ReadEvent> {
        let job = this.with(|r| r.job.clone());
        let event = blocking(move || job.lock().ok()?.next()).await.ok()??;
        let (kind, progress, data) = match event {
            Event::Progress(progress) => ("progress", progress, String::new()),
            Event::Done(result) => ("done", 1.0, result),
            Event::Failed(message) => ("failed", 0.0, message),
            Event::Cancelled => ("cancelled", 0.0, String::new()),
        };
        Some(ReadEvent {
            kind: kind.into(),
            progress,
            data,
        })
    }

    /// Ends the process now.
    pub fn cancel(&self) {
        self.stop.cancel();
    }
}
