//! Agent access, the native half: a local HTTP server and its guard, and the
//! guides the app ships. It knows nothing about MCP or the tools; those are
//! TypeScript (`packages/agent`).

pub mod server;

use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex};

use nsh_core::prelude::*;
use server::{Incoming, Limits, Server};

/// What TSX imports from `agent-server`.
#[native_module("agent-server")]
fn native(registry: &mut Registry) {
    registry.module::<AgentFiles>().class::<AgentServer>();
}

/// One request the guard let through.
#[derive(JsObject)]
pub struct AgentRequest {
    pub id: u32,
    pub body: String,
    /// The `MCP-Protocol-Version` header.
    pub protocol_version: Option<String>,
    /// The `Mcp-Method` header.
    pub method: Option<String>,
    /// The `Mcp-Name` header.
    pub name: Option<String>,
}

/// A running server on 127.0.0.1.
#[class]
pub struct AgentServer {
    server: Server,
    requests: Arc<Mutex<Receiver<Incoming>>>,
}

#[class]
impl AgentServer {
    /// Listens on `port`; fails when it is taken.
    pub fn new(port: u32, key: String) -> Result<Self, String> {
        let port = u16::try_from(port).map_err(|_| format!("{port} is not a port"))?;
        let mut server = Server::start(port, key, Limits::default())
            .map_err(|error| match error.kind() {
                std::io::ErrorKind::AddrInUse => format!("Port {port} is already in use"),
                _ => format!("Cannot listen on port {port}: {error}"),
            })?;
        let requests = Arc::new(Mutex::new(server.take_requests()));
        Ok(AgentServer { server, requests })
    }

    /// The port it listens on.
    #[getter]
    pub fn port(&self) -> u32 {
        u32::from(self.server.port())
    }

    /// The next request; `null` once stopped.
    pub async fn next(this: Instance<Self>) -> Option<AgentRequest> {
        let requests = this.with(|s| s.requests.clone());
        let incoming = blocking(move || requests.lock().ok()?.recv().ok()).await.ok()??;
        Some(AgentRequest {
            id: incoming.id,
            body: incoming.body,
            protocol_version: incoming.protocol_version,
            method: incoming.method,
            name: incoming.name,
        })
    }

    /// Answers a request; `body` is JSON or nothing.
    pub fn respond(&self, id: u32, status: u32, body: Option<String>) {
        self.server.respond(id, u16::try_from(status).unwrap_or(500), body);
    }

    /// Closes every connection and frees the port.
    pub fn stop(&mut self) {
        self.server.stop();
    }
}

/// The key and the guides.
#[module]
pub struct AgentFiles;

#[module]
impl AgentFiles {
    /// A new secret: 32 random bytes as hex.
    pub fn new_key() -> Result<String, String> {
        let mut bytes = [0u8; 32];
        getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
        Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
    }

    /// A guide or skill the app ships, by name.
    pub fn document(name: String) -> Option<String> {
        let text = match name.as_str() {
            "prayer-format" => include_str!("../../../../../docs/prayer-format.md"),
            "prayer-schema" => include_str!("../../../../../packages/core/schema/prayer.schema.json"),
            "glossary" => include_str!("../../../../../docs/glossary.md"),
            "encode-prayer" => include_str!("../../../../../skills/encode-prayer/SKILL.md"),
            "toolkit-skill" => include_str!("../../../../../skills/orthodox-prayer-toolkit/SKILL.md"),
            _ => return None,
        };
        Some(text.to_string())
    }
}
