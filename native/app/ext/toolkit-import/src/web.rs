//! A web page for the import, and text in the older encodings some prayer
//! sites still use (windows-1251, koi8-r, …), which the app's JavaScript
//! engine cannot decode itself.

use std::time::Duration;

use nsh_core::prelude::*;
use prayer_store::{PageError, fetch_page};

#[derive(JsObject)]
pub struct WebPage {
    /// After redirects.
    pub url: String,
    pub status: u32,
    pub content_type: String,
    /// Empty unless the answer is a successful page of text or a PDF.
    pub bytes: Vec<u8>,
}

#[module]
pub struct Web;

#[module]
impl Web {
    /// http and https only, on every redirect too. Rejects with `timeout`
    /// when the page takes too long.
    pub async fn fetch(url: String, max_bytes: u32, max_pdf_bytes: u32, timeout_ms: u32) -> Result<WebPage, String> {
        let limit = Duration::from_millis(u64::from(timeout_ms));
        let page = blocking(move || fetch_page(&url, u64::from(max_bytes), u64::from(max_pdf_bytes), limit))
            .await
            .map_err(|e| e.to_string())?;
        match page {
            Ok(page) => Ok(WebPage {
                url: page.url,
                status: u32::from(page.status),
                content_type: page.content_type,
                bytes: page.bytes,
            }),
            Err(PageError::TooSlow) => Err("timeout".into()),
            Err(PageError::Refused(message)) => Err(message),
        }
    }

    /// `bytes` in the charset a server named, as `TextDecoder` reads it
    /// (UTF-8 for a name nobody knows).
    pub fn decode(bytes: Vec<u8>, charset: String) -> String {
        let encoding =
            encoding_rs::Encoding::for_label(charset.trim().trim_matches('"').as_bytes())
                .unwrap_or(encoding_rs::UTF_8);
        encoding.decode_with_bom_removal(&bytes).0.into_owned()
    }
}
