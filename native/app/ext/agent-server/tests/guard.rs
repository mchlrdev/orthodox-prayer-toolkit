//! The server over real sockets: every refusal of the guard, the limits,
//! parallel calls, and that stopping frees the port.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use agent_server::server::{Limits, Server};

const KEY: &str = "0123456789abcdef";

/// A server whose app answers each request with its body and headers.
fn echo(limits: Limits) -> (Arc<Mutex<Server>>, u16) {
    let mut server = Server::start(0, KEY.into(), limits).expect("starts");
    let requests = server.take_requests();
    let port = server.port();
    let server = Arc::new(Mutex::new(server));
    let responder = Arc::downgrade(&server);
    std::thread::spawn(move || {
        while let Ok(request) = requests.recv() {
            let Some(server) = responder.upgrade() else { break };
            let server = server.lock().unwrap();
            match request.body.as_str() {
                "silent" => {}
                "note" => server.respond(request.id, 202, None),
                body => {
                    let headers = format!(
                        "{:?}|{:?}|{:?}",
                        request.protocol_version, request.method, request.name
                    );
                    server.respond(request.id, 200, Some(format!("{body} {headers}")));
                }
            }
        }
    });
    (server, port)
}

fn send(port: u16, raw: &[u8]) -> String {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connects");
    stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    // A refused request may be closed while it is still being written.
    let _ = stream.write_all(raw);
    let mut answer = String::new();
    let _ = stream.read_to_string(&mut answer);
    answer
}

struct Call {
    method: &'static str,
    path: &'static str,
    headers: Vec<(&'static str, String)>,
    body: Vec<u8>,
}

fn call(port: u16) -> Call {
    Call {
        method: "POST",
        path: "/mcp",
        headers: vec![
            ("Host", format!("127.0.0.1:{port}")),
            ("Authorization", format!("Bearer {KEY}")),
            ("Content-Type", "application/json".into()),
        ],
        body: b"hello".to_vec(),
    }
}

impl Call {
    fn header(mut self, name: &'static str, value: impl Into<String>) -> Self {
        self.headers.retain(|(n, _)| *n != name);
        self.headers.push((name, value.into()));
        self
    }
    fn without(mut self, name: &str) -> Self {
        self.headers.retain(|(n, _)| *n != name);
        self
    }
    fn body(mut self, body: impl Into<Vec<u8>>) -> Self {
        self.body = body.into();
        self
    }
    fn raw(&self) -> Vec<u8> {
        let mut raw = format!("{} {} HTTP/1.1\r\nConnection: close\r\n", self.method, self.path);
        for (name, value) in &self.headers {
            raw.push_str(&format!("{name}: {value}\r\n"));
        }
        raw.push_str(&format!("Content-Length: {}\r\n\r\n", self.body.len()));
        let mut raw = raw.into_bytes();
        raw.extend_from_slice(&self.body);
        raw
    }
    fn send(&self, port: u16) -> String {
        send(port, &self.raw())
    }
}

fn status(answer: &str) -> u16 {
    answer.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0)
}

#[test]
fn passes_a_good_request_with_its_headers() {
    let (_server, port) = echo(Limits::default());
    let answer = call(port)
        .header("MCP-Protocol-Version", "2026-07-28")
        .header("Mcp-Method", "tools/call")
        .header("Mcp-Name", "library_list")
        .send(port);
    assert_eq!(status(&answer), 200, "{answer}");
    assert!(answer.contains(r#"hello Some("2026-07-28")|Some("tools/call")|Some("library_list")"#), "{answer}");
    assert!(!answer.to_lowercase().contains("access-control"), "no CORS headers");

    let local = call(port).header("Host", format!("localhost:{port}")).send(port);
    assert_eq!(status(&local), 200);
    let charset = call(port).header("Content-Type", "Application/JSON; charset=utf-8").send(port);
    assert_eq!(status(&charset), 200);
    let note = call(port).body("note").send(port);
    assert_eq!(status(&note), 202);
    assert!(!note.to_lowercase().contains("content-type"), "{note}");
}

#[test]
fn refuses_what_the_guard_refuses() {
    let (_server, port) = echo(Limits::default());
    let cases: Vec<(&str, Call, u16)> = vec![
        ("foreign host", call(port).header("Host", "evil.example"), 403),
        ("other port in host", call(port).header("Host", "127.0.0.1:1"), 403),
        ("no host", call(port).without("Host"), 403),
        ("web page", call(port).header("Origin", "http://evil.example"), 403),
        ("own origin", call(port).header("Origin", format!("http://127.0.0.1:{port}")), 403),
        ("other path", Call { path: "/", ..call(port) }, 404),
        ("oauth discovery", Call { method: "GET", path: "/.well-known/oauth-protected-resource", ..call(port) }, 404),
        ("no key", call(port).without("Authorization"), 401),
        ("wrong key", call(port).header("Authorization", "Bearer 0123456789abcdee"), 401),
        ("short key", call(port).header("Authorization", "Bearer 0123"), 401),
        ("long key", call(port).header("Authorization", format!("Bearer {KEY}0")), 401),
        ("not bearer", call(port).header("Authorization", KEY), 401),
        ("get", Call { method: "GET", ..call(port) }, 405),
        ("delete", Call { method: "DELETE", ..call(port) }, 405),
        ("preflight", Call { method: "OPTIONS", ..call(port) }.header("Origin", "null"), 403),
        ("form", call(port).header("Content-Type", "text/plain"), 415),
        ("no type", call(port).without("Content-Type"), 415),
        ("not utf-8", call(port).body(vec![0xff, 0xfe]), 400),
    ];
    for (name, request, expected) in cases {
        let answer = request.send(port);
        assert_eq!(status(&answer), expected, "{name}: {answer}");
        assert!(!answer.to_lowercase().contains("access-control"), "{name}");
        assert!(!answer.contains(KEY), "{name}: the key is never echoed");
    }
    assert!(call(port).without("Authorization").send(port).to_lowercase().contains("www-authenticate: bearer"));
}

#[test]
fn an_empty_key_lets_nobody_in() {
    let server = Server::start(0, String::new(), Limits::default()).unwrap();
    let port = server.port();
    assert_eq!(status(&call(port).header("Authorization", "Bearer ").send(port)), 401);
}

#[test]
fn limits_the_body() {
    let (_server, port) = echo(Limits { body: 1000, ..Limits::default() });
    assert_eq!(status(&call(port).body(vec![b'a'; 1000]).send(port)), 200);
    assert_eq!(status(&call(port).body(vec![b'a'; 1001]).send(port)), 413);
    // Without a length the bytes are counted as they come.
    let head = call(port).raw();
    let head = String::from_utf8(head).unwrap().replace("Content-Length: 5\r\n\r\nhello", "Transfer-Encoding: chunked\r\n\r\n");
    let chunked = format!("{head}7d0\r\n{}\r\n0\r\n\r\n", "a".repeat(2000));
    assert_eq!(status(&send(port, chunked.as_bytes())), 413);
}

#[test]
fn drops_slow_requests_and_times_out_a_silent_app() {
    let short = Duration::from_millis(300);
    let (_server, port) = echo(Limits { header: short, read_body: short, answer: short, ..Limits::default() });
    let started = Instant::now();
    let half_headers = send(port, b"POST /mcp HTTP/1.1\r\nHost: ");
    assert!(half_headers.is_empty() || status(&half_headers) == 408, "{half_headers}");
    let raw = call(port).raw();
    assert_eq!(status(&send(port, &raw[..raw.len() - 2])), 408);
    assert_eq!(status(&call(port).body("silent").send(port)), 504);
    assert!(started.elapsed() < Duration::from_secs(4));
}

#[test]
fn takes_its_connections_and_turns_the_next_away() {
    let (_server, port) = echo(Limits::default());
    let held: Vec<TcpStream> = (0..Limits::default().connections).map(|_| TcpStream::connect(("127.0.0.1", port)).unwrap()).collect();
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(status(&call(port).send(port)), 503);
    drop(held);
    std::thread::sleep(Duration::from_millis(200));
    assert_eq!(status(&call(port).send(port)), 200);
}

#[test]
fn answers_parallel_calls_each_with_its_own_reply() {
    let (_server, port) = echo(Limits::default());
    for _ in 0..4 {
        let calls: Vec<_> = (0..12)
            .map(|i| std::thread::spawn(move || (i, call(port).body(format!("call-{i};")).send(port))))
            .collect();
        for handle in calls {
            let (i, answer) = handle.join().unwrap();
            assert!(answer.contains(&format!("call-{i};")), "{answer}");
        }
    }
}

#[test]
fn stopping_frees_the_port_and_closes_the_channel() {
    let mut server = Server::start(0, KEY.into(), Limits::default()).unwrap();
    let requests = server.take_requests();
    let port = server.port();
    let taken = Server::start(port, KEY.into(), Limits::default()).err().expect("the port is taken");
    assert_eq!(taken.kind(), std::io::ErrorKind::AddrInUse);

    // A call is waiting for the app while it stops.
    let waiting = std::thread::spawn(move || call(port).send(port));
    requests.recv().unwrap();
    server.stop();
    assert!(requests.recv().is_err());
    assert_ne!(status(&waiting.join().unwrap()), 200);
    assert!(TcpStream::connect(("127.0.0.1", port)).is_err(), "nothing listens");
    let again = Server::start(port, KEY.into(), Limits::default()).expect("the port is free again");
    drop(again);
}
