//! The helper answers every job exactly once, one cancelled before it began
//! too: the app's wait ends with the answer. No model is needed, the file of
//! these jobs does not exist.

use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc::channel;
use std::time::Duration;

#[test]
fn a_job_cancelled_before_it_starts_is_answered() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_prayer-model"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let decide = |job| {
        format!(
            r#"{{"type":"decide","job":{job},"modelPath":"/no/such/model.gguf","prompt":{{"system":"","user":"","letters":["A"],"first":0,"count":1}}}}"#
        )
    };
    // In one write: the cancel is read while the helper still starts.
    let mut stdin = child.stdin.take().unwrap();
    let cancel = r#"{"type":"cancel","job":1}"#;
    writeln!(stdin, "{}\n{cancel}\n{}", decide(1), decide(2)).unwrap();

    let (send, lines) = channel();
    let stdout = child.stdout.take().unwrap();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let _ = send.send(line);
        }
    });
    let mut answered = Vec::new();
    while answered.last() != Some(&2) {
        let line = lines.recv_timeout(Duration::from_secs(60)).expect("an answer");
        let message: serde_json::Value = serde_json::from_str(&line).unwrap();
        if matches!(message["type"].as_str(), Some("done" | "error")) {
            answered.push(message["job"].as_u64().unwrap());
        }
    }
    drop(stdin);
    let _ = child.wait();
    assert_eq!(answered, [1, 2]);
}

/// Quitting the app closes the pipe while the model is in memory: the helper
/// ends, it does not abort. Needs the real weights, so it is not run by itself:
/// `PRAYER_MODEL_FILE=<gguf> cargo test --release -p prayer-model -- --ignored`.
#[test]
#[ignore = "needs the real weights in PRAYER_MODEL_FILE"]
fn it_ends_cleanly_with_the_model_loaded() {
    let model = std::env::var("PRAYER_MODEL_FILE").expect("set PRAYER_MODEL_FILE");
    let mut child = Command::new(env!("CARGO_BIN_EXE_prayer-model"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let job = serde_json::json!({
        "type": "decide", "job": 1, "modelPath": model,
        "prompt": {"system": "Answer with a letter.", "user": "1. Amen.", "letters": ["A", "B"], "first": 0, "count": 1},
    });
    writeln!(stdin, "{job}").unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    loop {
        let message: serde_json::Value = serde_json::from_str(&lines.next().expect("an answer").unwrap()).unwrap();
        assert_ne!(message["type"], "error", "{message}");
        if message["type"] == "done" {
            break;
        }
    }
    drop(stdin);
    let status = child.wait().unwrap();
    assert!(status.success(), "{status}");
}
