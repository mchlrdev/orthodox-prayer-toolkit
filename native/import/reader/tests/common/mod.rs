//! Runs the `prayer-reader` binary as the app does, and builds small files.

#![allow(dead_code)]

use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::Value;

/// One job; the result or the error message. Fails on a crash or a hang.
pub fn job(request: Value) -> Result<Value, String> {
    let mut child = Command::new(env!("CARGO_BIN_EXE_prayer-reader"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .unwrap();
    // Stdin stays open: closing it tells the reader to give up.
    let mut stdin = child.stdin.take().unwrap();
    writeln!(stdin, "{request}").unwrap();
    let mut stdout = child.stdout.take().unwrap();
    let output = std::thread::spawn(move || {
        let mut text = String::new();
        stdout.read_to_string(&mut text).unwrap();
        text
    });
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break status;
        }
        if started.elapsed() > Duration::from_secs(120) {
            child.kill().unwrap();
            panic!("the reader hangs on a {} job", request["job"]);
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    drop(stdin);
    let text = output.join().unwrap();
    let last: Value = text
        .lines()
        .last()
        .and_then(|line| {
            // Trees nest deeper than serde's default limit.
            let mut reader = serde_json::Deserializer::from_str(line);
            reader.disable_recursion_limit();
            Value::deserialize(&mut reader).ok()
        })
        .unwrap_or_else(|| panic!("no answer ({status}) to a {} job", request["job"]));
    match last["type"].as_str() {
        Some("done") => Ok(last["result"].clone()),
        Some("error") => Err(last["message"].as_str().unwrap().to_string()),
        _ => panic!("no result ({status}) to a {} job", request["job"]),
    }
}

/// A PDF from its objects; object 1 is the catalog.
pub fn pdf(objects: &[Vec<u8>]) -> Vec<u8> {
    let mut out = b"%PDF-1.7\n".to_vec();
    let mut offsets = Vec::new();
    for (i, body) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.extend(format!("{} 0 obj\n", i + 1).bytes());
        out.extend(body);
        out.extend(b"\nendobj\n");
    }
    let xref = out.len();
    out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).bytes());
    for offset in offsets {
        out.extend(format!("{offset:010} 00000 n \n").bytes());
    }
    out.extend(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len() + 1
        )
        .bytes(),
    );
    out
}

pub fn stream(dictionary: &str, data: &[u8]) -> Vec<u8> {
    let mut out = format!("<< {dictionary} /Length {} >>\nstream\n", data.len()).into_bytes();
    out.extend(data);
    out.extend(b"\nendstream");
    out
}

/// One page of `size` with `content`; `resources` as dictionary entries and
/// further objects numbered from 5.
pub fn page(size: &str, resources: &str, content: &[u8], more: &[Vec<u8>]) -> Vec<u8> {
    let mut objects = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_vec(),
        format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {size}] /Contents 4 0 R /Resources << {resources} >> >>")
            .into_bytes(),
        stream("", content),
    ];
    objects.extend_from_slice(more);
    pdf(&objects)
}

pub fn write(folder: &Path, name: &str, data: &[u8]) -> std::path::PathBuf {
    let path = folder.join(name);
    std::fs::write(&path, data).unwrap();
    path
}
