//! The web page fetch against a server on this Mac.

use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::time::Duration;

use prayer_store::{PageError, fetch_page};

/// Answers each path with a fixed head and body; `/slow` never answers.
fn serve() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
            let path = lines.next().unwrap().unwrap().split(' ').nth(1).unwrap().to_string();
            let mut takes_pdf = false;
            for line in lines {
                let line = line.unwrap().to_ascii_lowercase();
                takes_pdf |= line.starts_with("accept:") && line.contains("application/pdf");
                if line.is_empty() {
                    break;
                }
            }
            let (head, body): (String, Vec<u8>) = match path.as_str() {
                "/page" => (
                    "200 OK\r\nContent-Type: text/html; charset=windows-1251".into(),
                    vec![0xcc, 0xe8, 0xf0],
                ),
                "/moved" => ("302 Found\r\nLocation: /page".into(), Vec::new()),
                "/loop" => ("302 Found\r\nLocation: /loop".into(), Vec::new()),
                "/away" => ("302 Found\r\nLocation: file:///etc/hosts".into(), Vec::new()),
                "/big" => ("200 OK\r\nContent-Type: text/html".into(), vec![b'a'; 2000]),
                // A server may hand a PDF only to who says it takes one.
                "/pdf" if takes_pdf => ("200 OK\r\nContent-Type: application/pdf".into(), vec![1; 10]),
                "/slow" => {
                    held.push(stream);
                    continue;
                }
                // Head at once, the body later.
                "/late.pdf" | "/late" => {
                    let kind = if path == "/late" { "text/html" } else { "application/pdf" };
                    let head = format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: 10\r\nConnection: close\r\n\r\n");
                    let _ = stream.write_all(head.as_bytes());
                    std::thread::sleep(Duration::from_millis(600));
                    let _ = stream.write_all(&[1; 10]);
                    continue;
                }
                _ => ("404 Not Found".into(), Vec::new()),
            };
            let head = format!(
                "HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
        }
    });
    url
}

fn get(address: &str) -> Result<prayer_store::Page, PageError> {
    fetch_page(address, 1000, 20, Duration::from_millis(1500))
}

#[test]
fn follows_redirects_and_keeps_to_web_addresses() {
    let url = serve();
    let page = get(&format!("{url}/moved")).unwrap();
    assert_eq!((page.status, page.url.as_str()), (200, format!("{url}/page").as_str()));
    assert_eq!(page.bytes, [0xcc, 0xe8, 0xf0]);
    assert!(page.content_type.contains("windows-1251"));
    for refused in [
        "file:///etc/hosts",
        "ftp://host/x",
        "data:text/html,x",
        "not an address",
    ] {
        assert!(
            matches!(get(refused), Err(PageError::Refused(m)) if m.contains("http")),
            "{refused}"
        );
    }
    assert!(matches!(get(&format!("{url}/away")), Err(PageError::Refused(m)) if m.contains("http")));
    assert!(matches!(get(&format!("{url}/loop")), Err(PageError::Refused(m)) if m.contains("too often")));
}

#[test]
fn limits_size_and_time_and_reports_the_answer() {
    let url = serve();
    assert!(matches!(get(&format!("{url}/big")), Err(PageError::Refused(m)) if m.contains("too large")));
    assert_eq!(get(&format!("{url}/slow")).unwrap_err(), PageError::TooSlow);
    assert_eq!(get(&format!("{url}/missing")).unwrap().status, 404);
    let pdf = get(&format!("{url}/pdf")).unwrap();
    assert_eq!((pdf.bytes.len(), pdf.content_type.as_str()), (10, "application/pdf"));
    // A PDF has a limit of its own.
    assert!(matches!(fetch_page(&format!("{url}/pdf"), 1000, 5, Duration::from_millis(1500)), Err(PageError::Refused(m)) if m.contains("too large")));
}

#[test]
fn a_pdf_that_arrives_has_longer_than_a_page() {
    let url = serve();
    let limit = Duration::from_millis(300);
    assert_eq!(fetch_page(&format!("{url}/late"), 1000, 20, limit).unwrap_err(), PageError::TooSlow);
    assert_eq!(fetch_page(&format!("{url}/late.pdf"), 1000, 20, limit).unwrap().bytes.len(), 10);
}
