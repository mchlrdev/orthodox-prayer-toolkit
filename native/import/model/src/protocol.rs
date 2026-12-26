//! One JSON message per line: the jobs of `modelWorker.ts` (Electron), so the
//! app's `DecisionRuntime` reads the same shapes from both.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// A Core `DecisionPrompt`.
#[derive(Deserialize, Debug)]
pub struct Prompt {
    pub system: String,
    pub user: String,
    /// Option letters; the answer for item i is read right after "i+1=".
    pub letters: Vec<String>,
    /// Index into the batch's items of the prompt's first item.
    pub first: usize,
    pub count: usize,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Generate {
    pub system: String,
    pub user: String,
    pub max_tokens: Option<usize>,
    /// JSON schema the answer must follow (a grammar holds the model to it).
    pub json: Option<serde_json::Value>,
}

#[derive(Deserialize, Debug)]
#[serde(tag = "type", rename_all = "lowercase", rename_all_fields = "camelCase")]
pub enum Request {
    Decide {
        job: u64,
        model_path: PathBuf,
        prompt: Prompt,
    },
    Generate {
        job: u64,
        model_path: PathBuf,
        request: Generate,
    },
    /// Where the model would run; no weights are loaded.
    Probe {
        model_path: PathBuf,
    },
    Cancel {
        job: u64,
    },
}

/// `ModelDevice` of `modelDevice.ts`.
#[derive(Serialize, Debug, Clone)]
pub struct Device {
    pub placement: &'static str,
    pub backend: Option<&'static str>,
    pub gpus: Vec<String>,
    pub listed: Vec<String>,
    pub fallback: bool,
    pub loaded: bool,
}

#[derive(Serialize, Debug)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Message<'a> {
    Item {
        job: u64,
        index: usize,
        probabilities: &'a [f64],
    },
    Text {
        job: u64,
        text: &'a str,
    },
    Done {
        job: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        text: Option<String>,
    },
    Error {
        job: u64,
        message: String,
    },
    Device {
        device: Option<&'a Device>,
    },
}
