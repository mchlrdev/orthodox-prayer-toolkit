//! A web page the user asked to import: http and https only, on every hop of
//! a redirect, with a size and a time limit. What the page is (status, type,
//! charset) is judged by the app's shared code.

use std::io::Read;
use std::time::{Duration, Instant};

use url::Url;

const MAX_HOPS: u32 = 10;
/// Once a PDF arrives, a whole book has this many times the time of a page.
const PDF_TIME: u32 = 10;

#[derive(Debug)]
pub struct Page {
    /// Where the page was after its redirects.
    pub url: String,
    pub status: u16,
    pub content_type: String,
    /// Empty when the answer is not a successful page of text or a PDF.
    pub bytes: Vec<u8>,
}

#[derive(Debug, PartialEq)]
pub enum PageError {
    TooSlow,
    Refused(String),
}

fn allowed(url: &Url) -> Result<(), PageError> {
    if matches!(url.scheme(), "http" | "https") && url.host_str().is_some() {
        Ok(())
    } else {
        Err(PageError::Refused(
            "Only http and https addresses can be imported".into(),
        ))
    }
}

/// Text, or a kind the server did not say.
fn is_text(content_type: &str) -> bool {
    let kind = content_type.trim().to_ascii_lowercase();
    kind.is_empty() || kind.starts_with("text/") || kind.starts_with("application/xhtml")
}

/// A PDF by its type, or by its name where the server only says "bytes".
fn is_pdf(content_type: &str, path: &str) -> bool {
    let kind = content_type.trim().to_ascii_lowercase();
    kind.starts_with("application/pdf")
        || (kind.starts_with("application/octet-stream") && path.to_ascii_lowercase().ends_with(".pdf"))
}

fn failed(error: ureq::Error) -> PageError {
    match error {
        ureq::Error::Timeout(_) => PageError::TooSlow,
        other => PageError::Refused(format!("The page could not be loaded ({other})")),
    }
}

pub fn fetch_page(address: &str, max_bytes: u64, max_pdf_bytes: u64, timeout: Duration) -> Result<Page, PageError> {
    let mut url =
        Url::parse(address).map_err(|_| PageError::Refused("Only http and https addresses can be imported".into()))?;
    let started = Instant::now();
    for _ in 0..=MAX_HOPS {
        allowed(&url)?;
        let left = timeout.checked_sub(started.elapsed()).ok_or(PageError::TooSlow)?;
        let agent = super::agent_builder()
            .max_redirects(0)
            .max_redirects_will_error(false)
            .timeout_global(Some(left + timeout * (PDF_TIME - 1)))
            .timeout_resolve(Some(left))
            .timeout_connect(Some(left))
            .timeout_recv_response(Some(left))
            .user_agent("Mozilla/5.0 (compatible; OrthodoxPrayerToolkit)")
            .build()
            .new_agent();
        let response = agent
            .get(url.as_str())
            .header("Accept", "text/html,application/xhtml+xml,text/plain;q=0.9,application/pdf;q=0.9")
            .call()
            .map_err(failed)?;
        let status = response.status().as_u16();
        let header = |name: &str| {
            response
                .headers()
                .get(name)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string)
        };
        if matches!(status, 301 | 302 | 303 | 307 | 308)
            && let Some(next) = header("location")
        {
            url = url
                .join(&next)
                .map_err(|_| PageError::Refused("The page redirects to an address that cannot be read".into()))?;
            continue;
        }
        let content_type = header("content-type").unwrap_or_default();
        let mut bytes = Vec::new();
        let pdf = is_pdf(&content_type, url.path());
        if (200..300).contains(&status) && (pdf || is_text(&content_type)) {
            let max_bytes = if pdf { max_pdf_bytes } else { max_bytes };
            let too_large = || PageError::Refused("The page is too large".into());
            if header("content-length")
                .and_then(|l| l.parse::<u64>().ok())
                .is_some_and(|l| l > max_bytes)
            {
                return Err(too_large());
            }
            let limit = if pdf { timeout * PDF_TIME } else { timeout };
            let mut body = response.into_body().into_reader().take(max_bytes + 1);
            let mut chunk = [0; 16 * 1024];
            loop {
                let read = body.read(&mut chunk);
                if started.elapsed() >= limit {
                    return Err(PageError::TooSlow);
                }
                match read.map_err(|e| PageError::Refused(format!("The page could not be loaded ({e})")))? {
                    0 => break,
                    n => bytes.extend_from_slice(&chunk[..n]),
                }
            }
            if bytes.len() as u64 > max_bytes {
                return Err(too_large());
            }
        }
        return Ok(Page {
            url: url.to_string(),
            status,
            content_type,
            bytes,
        });
    }
    Err(PageError::Refused("The page redirects too often".into()))
}
