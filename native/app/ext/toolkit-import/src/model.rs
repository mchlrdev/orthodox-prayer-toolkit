//! The Built-in model's process: jobs in, their messages out in one stream.

use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};

use nsh_core::prelude::*;
use prayer_helpers::{Model, ModelEvent};

use crate::places::helper;

#[class]
pub struct ModelProcess {
    model: Model,
    send: Sender<String>,
    messages: Arc<Mutex<Receiver<String>>>,
}

#[class]
impl ModelProcess {
    pub fn new() -> Self {
        let (send, messages) = channel();
        ModelProcess {
            model: Model::new(helper("prayer-model")),
            send,
            messages: Arc::new(Mutex::new(messages)),
        }
    }

    /// Sends a job; `request` carries the same `job` number.
    pub fn run(&self, job: u32, request: String) {
        let events = self.model.run(u64::from(job), &request);
        let send = self.send.clone();
        std::thread::spawn(move || {
            for event in events {
                let (ModelEvent::Message(line) | ModelEvent::End(line)) = event;
                if send.send(line).is_err() {
                    break;
                }
            }
        });
    }

    /// The next message of any job (`ModelJobMessage` as JSON).
    pub async fn next(this: Instance<Self>) -> Option<String> {
        let messages = this.with(|m| m.messages.clone());
        blocking(move || messages.lock().ok()?.recv().ok())
            .await
            .ok()?
    }

    pub fn cancel(&self, job: u32) {
        self.model.cancel(u64::from(job));
    }

    /// Asks where the model would run; `device()` tells once it answered.
    pub fn probe(&self, request: String) {
        self.model.probe(&request);
    }

    /// The last thing the process said about where the model runs.
    pub fn device(&self) -> Option<String> {
        self.model.device()
    }

    /// Ends the process (the model is deleted).
    pub fn stop(&self) {
        self.model.stop();
    }
}
