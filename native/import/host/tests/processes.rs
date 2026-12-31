//! Helpers that answer, crash, hang or go away, played by shell scripts.

#![cfg(unix)]

use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use prayer_helpers::{Event, Job, Limits, Model, ModelEvent};

fn script(folder: &tempfile::TempDir, body: &str) -> PathBuf {
    let path = folder.path().join("helper.sh");
    // Written by another process: while a sibling test forks, a file this one
    // still holds open for writing cannot be run on Linux ("Text file busy").
    let written = std::process::Command::new("sh")
        .args(["-c", r#"printf '#!/bin/sh\n%s\n' "$1" > "$0""#])
        .arg(&path)
        .arg(body)
        .status()
        .unwrap();
    assert!(written.success());
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    path
}

// macOS takes a moment to start a script it has never seen.
const QUICK: Limits = Limits {
    total: Duration::from_secs(30),
    silence: Duration::from_secs(30),
};
const HANGING: Limits = Limits {
    total: Duration::from_secs(30),
    silence: Duration::from_secs(1),
};

fn events(job: &mut Job) -> Vec<Event> {
    std::iter::from_fn(|| job.next()).collect()
}

#[test]
fn progress_then_result() {
    let folder = tempfile::tempdir().unwrap();
    let program = script(
        &folder,
        r#"read request; echo '{"progress":0.5,"type":"progress"}'; echo "{\"type\":\"done\",\"result\":$request}""#,
    );
    let mut job = Job::start(&program, "{\"a\":[1]}", QUICK).unwrap();
    assert_eq!(
        events(&mut job),
        [Event::Progress(0.5), Event::Done("{\"a\":[1]}".into())]
    );
}

#[test]
fn errors_crashes_hangs_and_cancel() {
    let folder = tempfile::tempdir().unwrap();
    let fails_within = |body: &str, limits: Limits| {
        let mut job = Job::start(&script(&folder, body), "{}", limits).unwrap();
        match events(&mut job).pop() {
            Some(Event::Failed(message)) => message,
            other => panic!("{other:?}"),
        }
    };
    let fails = |body: &str| fails_within(body, QUICK);
    assert_eq!(fails(r#"echo '{"message":"Broken","type":"error"}'"#), "Broken");
    assert!(fails("kill -9 $$").contains("stopped"));
    assert!(fails("exit 3").contains("memory"));
    let started = Instant::now();
    assert!(fails_within("exec sleep 30", HANGING).contains("too long"));
    assert!(started.elapsed() < Duration::from_secs(10));

    let mut job = Job::start(&script(&folder, "exec sleep 30"), "{}", Limits::READ).unwrap();
    let stop = job.stop();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(100));
        stop.cancel();
    });
    assert_eq!(events(&mut job), [Event::Cancelled]);

    // Stopped before anything was asked of it.
    let mut job = Job::start(&script(&folder, "exec sleep 30"), "{}", Limits::READ).unwrap();
    job.stop().cancel();
    assert_eq!(events(&mut job), [Event::Cancelled]);
}

fn all(model: &Model, job: u64) -> Vec<ModelEvent> {
    model.run(job, &format!("{{\"job\":{job}}}")).iter().collect()
}

#[test]
fn model_answers_and_is_started_again() {
    let folder = tempfile::tempdir().unwrap();
    // One job, then gone, as after its idle time.
    let program = script(
        &folder,
        r#"read line; job=$(echo "$line" | tr -cd 0-9)
echo "{\"type\":\"device\",\"device\":{\"placement\":\"gpu\"}}"
echo "{\"type\":\"item\",\"job\":$job}"; echo "{\"type\":\"done\",\"job\":$job}""#,
    );
    let model = Model::new(program);
    for job in [1, 2] {
        assert_eq!(
            all(&model, job),
            [
                ModelEvent::Message(format!("{{\"type\":\"item\",\"job\":{job}}}")),
                ModelEvent::End(format!("{{\"type\":\"done\",\"job\":{job}}}")),
            ]
        );
    }
    assert_eq!(model.device().as_deref(), Some("{\"placement\":\"gpu\"}"));
}

#[test]
fn model_crash_is_an_error() {
    let folder = tempfile::tempdir().unwrap();
    let model = Model::new(script(&folder, "read line; exit 9"));
    let events = all(&model, 7);
    assert!(
        matches!(&events[..], [ModelEvent::End(line)] if line.contains("code 9")),
        "{events:?}"
    );
    let missing = Model::new(folder.path().join("nothing"));
    assert!(matches!(&all(&missing, 1)[..], [ModelEvent::End(line)] if line.contains("cannot be started")));
}

/// A helper that closed its output but lives on must not hold up anybody.
#[test]
fn a_helper_that_only_stops_talking_is_killed() {
    let folder = tempfile::tempdir().unwrap();
    let mut job = Job::start(&script(&folder, "exec 1>&-; exec sleep 30"), "{}", QUICK).unwrap();
    let stop = job.stop();
    let started = Instant::now();
    let canceller = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(500));
        let asked = Instant::now();
        stop.cancel();
        asked.elapsed()
    });
    let last = events(&mut job).pop();
    assert!(canceller.join().unwrap() < Duration::from_millis(100));
    assert_eq!(last, Some(Event::Cancelled));
    assert!(started.elapsed() < Duration::from_secs(10));

    let model = Model::new(script(&folder, "read line; exec 1>&-; exec sleep 30"));
    let events = all(&model, 3);
    assert!(
        matches!(&events[..], [ModelEvent::End(line)] if line.contains("stopped")),
        "{events:?}"
    );
}
