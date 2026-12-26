//! HTTP/1.1 on 127.0.0.1 with the guard in front: foreign `Host`, any
//! `Origin`, a missing or wrong key, the wrong path, method or content type,
//! too large or too slow requests and too many connections never reach the app.

use std::collections::HashMap;
use std::convert::Infallible;
use std::io;
use std::net::{Ipv4Addr, SocketAddr, TcpListener as StdListener};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

use http_body_util::{BodyExt, Full, Limited};
use hyper::body::{Body, Bytes, Incoming as HyperBody};
use hyper::header::{self, HeaderMap, HeaderValue};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use subtle::ConstantTimeEq;
use tokio::io::AsyncWriteExt;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Semaphore, oneshot};

/// The one endpoint.
pub const PATH: &str = "/mcp";

#[derive(Clone, Copy)]
pub struct Limits {
    pub connections: usize,
    pub body: usize,
    /// For the headers of a request; also how long an idle connection lives.
    pub header: Duration,
    pub read_body: Duration,
    /// For the app's answer.
    pub answer: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            connections: 64,
            body: 8 * 1024 * 1024,
            header: Duration::from_secs(20),
            read_body: Duration::from_secs(30),
            answer: Duration::from_secs(90),
        }
    }
}

/// A request for the app.
pub struct Incoming {
    pub id: u32,
    pub body: String,
    pub protocol_version: Option<String>,
    pub method: Option<String>,
    pub name: Option<String>,
}

struct Reply {
    status: u16,
    body: Option<String>,
}

struct Shared {
    port: u16,
    key: String,
    pending: Mutex<HashMap<u32, oneshot::Sender<Reply>>>,
    next_id: AtomicU32,
    to_app: Mutex<Option<Sender<Incoming>>>,
    limits: Limits,
}

pub struct Server {
    shared: Arc<Shared>,
    requests: Option<Receiver<Incoming>>,
    stop: Option<oneshot::Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl Server {
    /// Binds `127.0.0.1:port` (0: any free port) and serves on its own thread.
    pub fn start(port: u16, key: String, limits: Limits) -> io::Result<Server> {
        let listener = StdListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port)))?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let runtime = tokio::runtime::Builder::new_current_thread().enable_io().enable_time().build()?;
        let (to_app, requests) = channel();
        let shared = Arc::new(Shared {
            port,
            key,
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU32::new(1),
            to_app: Mutex::new(Some(to_app)),
            limits,
        });
        let (stop, stopped) = oneshot::channel();
        let served = shared.clone();
        let thread = std::thread::Builder::new().name("agent-server".into()).spawn(move || {
            runtime.block_on(async move {
                tokio::select! {
                    () = accept(listener, served) => {}
                    _ = stopped => {}
                }
            });
            // Dropping the runtime closes the listener and every connection.
        })?;
        Ok(Server { shared, requests: Some(requests), stop: Some(stop), thread: Some(thread) })
    }

    pub fn port(&self) -> u16 {
        self.shared.port
    }

    /// The requests for the app; the channel closes when the server stops.
    pub fn take_requests(&mut self) -> Receiver<Incoming> {
        self.requests.take().expect("taken once")
    }

    pub fn respond(&self, id: u32, status: u16, body: Option<String>) {
        if let Ok(mut pending) = self.shared.pending.lock()
            && let Some(reply) = pending.remove(&id)
        {
            let _ = reply.send(Reply { status, body });
        }
    }

    pub fn stop(&mut self) {
        if let Ok(mut to_app) = self.shared.to_app.lock() {
            *to_app = None;
        }
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop();
    }
}

async fn accept(listener: StdListener, shared: Arc<Shared>) {
    let Ok(listener) = TcpListener::from_std(listener) else { return };
    let connections = Arc::new(Semaphore::new(shared.limits.connections));
    loop {
        let Ok((stream, peer)) = listener.accept().await else {
            // Out of file handles and the like: do not spin.
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        if !peer.ip().is_loopback() {
            continue;
        }
        let Ok(permit) = connections.clone().try_acquire_owned() else {
            tokio::spawn(turn_away(stream));
            continue;
        };
        let shared = shared.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let limit = shared.limits.header;
            let service = service_fn(move |request| handle(shared.clone(), request));
            let _ = http1::Builder::new()
                .timer(TokioTimer::new())
                .header_read_timeout(limit)
                .serve_connection(TokioIo::new(stream), service)
                .await;
        });
    }
}

async fn turn_away(mut stream: TcpStream) {
    const BUSY: &[u8] = b"HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
    let _ = tokio::time::timeout(Duration::from_secs(1), async {
        let _ = stream.write_all(BUSY).await;
        let _ = stream.shutdown().await;
    })
    .await;
}

fn text(headers: &HeaderMap, name: &str) -> Option<String> {
    headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_string)
}

/// Why a request is refused before its body is read, or `None`.
fn refusal<B>(shared: &Shared, request: &Request<B>) -> Option<(StatusCode, &'static str)> {
    let headers = request.headers();
    // DNS rebinding: a page on another name that resolves here sends that name.
    let mut hosts = headers.get_all(header::HOST).iter();
    let host = hosts.next().and_then(|v| v.to_str().ok());
    let port = shared.port;
    let ours = host.is_some_and(|h| h == format!("127.0.0.1:{port}") || h == format!("localhost:{port}"));
    if !ours || hosts.next().is_some() {
        return Some((StatusCode::FORBIDDEN, "Unexpected Host"));
    }
    // Browsers name the page that asks; agents do not.
    if headers.contains_key(header::ORIGIN) {
        return Some((StatusCode::FORBIDDEN, "Requests from web pages are not allowed"));
    }
    if request.uri().path() != PATH {
        return Some((StatusCode::NOT_FOUND, "Not found"));
    }
    let given = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.as_bytes().strip_prefix(b"Bearer "))
        .unwrap_or_default();
    let right = !shared.key.is_empty() && bool::from(given.ct_eq(shared.key.as_bytes()));
    if !right {
        return Some((StatusCode::UNAUTHORIZED, "Missing or wrong key"));
    }
    if request.method() != Method::POST {
        return Some((StatusCode::METHOD_NOT_ALLOWED, "Use POST"));
    }
    let json = text(headers, "content-type")
        .is_some_and(|t| t.split(';').next().unwrap_or_default().trim().eq_ignore_ascii_case("application/json"));
    if !json {
        return Some((StatusCode::UNSUPPORTED_MEDIA_TYPE, "Content-Type must be application/json"));
    }
    None
}

fn answer(status: StatusCode, body: Option<String>) -> Response<Full<Bytes>> {
    let has_body = body.is_some();
    let mut response = Response::new(Full::new(Bytes::from(body.unwrap_or_default())));
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if has_body {
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    }
    match status {
        StatusCode::UNAUTHORIZED => {
            headers.insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
        }
        StatusCode::METHOD_NOT_ALLOWED => {
            headers.insert(header::ALLOW, HeaderValue::from_static("POST"));
        }
        _ => {}
    }
    response
}

fn refuse(status: StatusCode, message: &str) -> Response<Full<Bytes>> {
    // `message` is one of the fixed texts here: no escaping needed.
    let body = format!(r#"{{"jsonrpc":"2.0","id":null,"error":{{"code":-32600,"message":"{message}"}}}}"#);
    let mut response = answer(status, Some(body));
    response.headers_mut().insert(header::CONNECTION, HeaderValue::from_static("close"));
    response
}

async fn handle(shared: Arc<Shared>, request: Request<HyperBody>) -> Result<Response<Full<Bytes>>, Infallible> {
    if let Some((status, message)) = refusal(&shared, &request) {
        return Ok(refuse(status, message));
    }
    let limits = shared.limits;
    if request.body().size_hint().lower() > limits.body as u64 {
        return Ok(refuse(StatusCode::PAYLOAD_TOO_LARGE, "Request too large"));
    }
    let (parts, body) = request.into_parts();
    let body = match tokio::time::timeout(limits.read_body, Limited::new(body, limits.body).collect()).await {
        Err(_) => return Ok(refuse(StatusCode::REQUEST_TIMEOUT, "Request too slow")),
        Ok(Err(error)) if error.is::<http_body_util::LengthLimitError>() => {
            return Ok(refuse(StatusCode::PAYLOAD_TOO_LARGE, "Request too large"));
        }
        Ok(Err(_)) => return Ok(refuse(StatusCode::BAD_REQUEST, "Broken request")),
        Ok(Ok(collected)) => collected.to_bytes(),
    };
    let Ok(body) = String::from_utf8(body.to_vec()) else {
        return Ok(refuse(StatusCode::BAD_REQUEST, "The body is not UTF-8"));
    };

    let id = shared.next_id.fetch_add(1, Ordering::Relaxed);
    let (reply, replied) = oneshot::channel();
    if let Ok(mut pending) = shared.pending.lock() {
        pending.insert(id, reply);
    }
    let incoming = Incoming {
        id,
        body,
        protocol_version: text(&parts.headers, "mcp-protocol-version"),
        method: text(&parts.headers, "mcp-method"),
        name: text(&parts.headers, "mcp-name"),
    };
    let sent = shared.to_app.lock().ok().is_some_and(|to_app| to_app.as_ref().is_some_and(|c| c.send(incoming).is_ok()));
    // The client may hang up: the entry goes with this future.
    let _forget = Forget { shared: &shared, id };
    if !sent {
        return Ok(refuse(StatusCode::SERVICE_UNAVAILABLE, "The app is not listening"));
    }
    Ok(match tokio::time::timeout(limits.answer, replied).await {
        Err(_) => refuse(StatusCode::GATEWAY_TIMEOUT, "The app did not answer"),
        Ok(Err(_)) => refuse(StatusCode::SERVICE_UNAVAILABLE, "The app is not listening"),
        Ok(Ok(Reply { status, body })) => {
            answer(StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), body)
        }
    })
}

struct Forget<'a> {
    shared: &'a Shared,
    id: u32,
}

impl Drop for Forget<'_> {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.shared.pending.lock() {
            pending.remove(&self.id);
        }
    }
}
