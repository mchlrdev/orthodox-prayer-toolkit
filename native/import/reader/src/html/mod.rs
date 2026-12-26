//! HTML → the element tree and looks `readHtml.ts` segments. Parsed as a
//! browser does (html5ever); what `sanitizeHtml` removes there is removed here.

mod css;
mod value;

use std::collections::HashMap;

use scraper::{ElementRef, Html, Node as HtmlNode};
use serde::Serialize;

use crate::tree::{Element, MAX_DEPTH, MAX_NODES, Node};
use css::{Computed, Stylesheet, compute};

/// Longer documents are refused.
const MAX_BYTES: usize = 20 * 1024 * 1024;

/// Tags left open more than this deep are refused before parsing: the parser
/// walks all open elements for every tag, so a megabyte of them takes minutes.
/// Real pages reach about 30.
const MAX_OPEN: usize = 3000;

/// Elements that hold nothing, and those whose end tag may be left out (a list
/// of thousands of `<li>` is flat). Neither counts as nesting.
const NOT_NESTING: &[&str] = &[
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr", "param",
    "p", "li", "dt", "dd", "tr", "td", "th", "thead", "tbody", "tfoot", "colgroup", "caption", "option", "optgroup",
    "rt", "rp", "html", "head", "body",
];

/// Whether more than [`MAX_OPEN`] elements are open at once, by the tags alone.
fn too_deep(html: &str) -> bool {
    let bytes = html.as_bytes();
    let mut open = 0usize;
    let mut at = 0;
    while let Some(found) = html[at..].find('<') {
        at += found + 1;
        if html[at..].starts_with("!--") {
            at += html[at..].find("-->").map_or(html.len() - at, |end| end + 3);
            continue;
        }
        let closing = bytes.get(at) == Some(&b'/');
        let start = at + usize::from(closing);
        if !bytes.get(start).is_some_and(u8::is_ascii_alphabetic) {
            continue;
        }
        let end = bytes[start..]
            .iter()
            .position(|b| !b.is_ascii_alphanumeric() && *b != b'-')
            .map_or(bytes.len(), |n| start + n);
        let name = html[start..end].to_ascii_lowercase();
        if NOT_NESTING.contains(&name.as_str()) {
            continue;
        }
        if closing {
            open = open.saturating_sub(1);
            continue;
        }
        // The end of the start tag; `>` inside a quoted value is none.
        let mut quote = None;
        let mut close = end;
        while let Some(&b) = bytes.get(close) {
            match quote {
                Some(q) if b == q => quote = None,
                Some(_) => {}
                None if b == b'"' || b == b'\'' => quote = Some(b),
                None if b == b'>' => break,
                None => {}
            }
            close += 1;
        }
        if close > 0 && bytes.get(close - 1) == Some(&b'/') {
            continue;
        }
        at = close.min(bytes.len());
        // Their text is not markup.
        if name == "script" || name == "style" {
            let rest = html.get(at..).unwrap_or("").to_ascii_lowercase();
            at += rest.find(&format!("</{name}")).unwrap_or(rest.len());
        }
        open += 1;
        if open > MAX_OPEN {
            return true;
        }
    }
    false
}

/// Never shown, whatever their style says (`NEVER_SHOWN` of `readHtml.ts`).
const NEVER_SHOWN: &[&str] = &[
    "script", "style", "template", "noscript", "head", "title", "meta", "link", "base", "iframe", "frame", "frameset",
    "object", "embed", "svg", "canvas", "video", "audio", "img", "picture", "source", "track", "input", "select",
    "textarea", "option", "datalist",
];

/// Taken out before the page is read (`UNSAFE_ELEMENTS`); a form's text stays.
const REMOVED: &[&str] = &[
    "script", "iframe", "frame", "frameset", "object", "embed", "link", "base", "noscript", "img", "picture", "video",
    "audio", "source", "track", "svg", "canvas", "input", "select", "textarea",
];

/// `ElementInfo` of `readHtml.ts`.
#[derive(Serialize, Debug, Clone, PartialEq, Eq, Hash)]
pub struct Info {
    pub hidden: bool,
    pub block: bool,
    pub pre: bool,
    pub weight: &'static str,
    pub style: String,
    pub size: String,
    pub color: String,
    pub align: String,
}

#[derive(Serialize, Debug)]
pub struct Document {
    pub root: Element,
    pub looks: Vec<Info>,
}

fn px(size: f64) -> String {
    let text = format!("{size:.4}");
    let text = text.trim_end_matches('0').trim_end_matches('.');
    format!("{text}px")
}

fn info(tag: &str, style: &Computed) -> Info {
    Info {
        hidden: NEVER_SHOWN.contains(&tag) || style.display == "none" || style.invisible,
        block: !style.display.starts_with("inline") && style.display != "contents",
        pre: style.white_space.starts_with("pre") || style.white_space == "break-spaces",
        weight: if style.weight >= 600 { "bold" } else { "normal" },
        style: style.style.clone(),
        size: px(style.size),
        color: style.color.clone(),
        align: style.align.clone(),
    }
}

struct Walk {
    sheet: Stylesheet,
    looks: Vec<Info>,
    index: HashMap<Info, usize>,
    nodes: usize,
}

impl Walk {
    fn count(&mut self) -> Result<(), String> {
        self.nodes += 1;
        if self.nodes > MAX_NODES {
            return Err("This page is too large to import".into());
        }
        Ok(())
    }

    fn element(&mut self, at: ElementRef<'_>, style: &Computed) -> Element {
        let tag = at.value().name();
        let info = info(tag, style);
        let next = self.looks.len();
        let look = *self.index.entry(info.clone()).or_insert(next);
        if look == next {
            self.looks.push(info);
        }
        Element {
            name: tag.to_ascii_uppercase(),
            // Only what the reader asks about; nothing that could load or run.
            attributes: at
                .value()
                .attrs()
                .filter(|(name, _)| {
                    matches!(
                        *name,
                        "id" | "class" | "lang" | "role" | "name" | "property" | "content"
                    )
                })
                .map(|(name, value)| (name.to_string(), value.to_string()))
                .collect(),
            children: Vec::new(),
            look: Some(look),
        }
    }

    /// Deeper than any page: elements and text follow one another in place,
    /// in order, without nesting (and without a stack of our own to overflow).
    fn flatten(
        &mut self,
        of: ElementRef<'_>,
        style: &Computed,
        root_size: f64,
        into: &mut Vec<Node>,
    ) -> Result<(), String> {
        for node in of.descendants() {
            match node.value() {
                HtmlNode::Text(text) => {
                    let inside = node
                        .ancestors()
                        .take_while(|a| a.id() != of.id())
                        .chain(std::iter::once(*of))
                        .take(8)
                        .any(|a| a.value().as_element().is_some_and(|e| REMOVED.contains(&e.name())));
                    if !inside {
                        self.count()?;
                        into.push(Node::Text(text.to_string()));
                    }
                }
                HtmlNode::Element(value) if !REMOVED.contains(&value.name()) && value.name() != "form" => {
                    let Some(element) = ElementRef::wrap(node) else {
                        continue;
                    };
                    self.count()?;
                    let own = compute(&self.sheet, &element, style, root_size);
                    into.push(Node::Element(self.element(element, &own)));
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn children(
        &mut self,
        of: ElementRef<'_>,
        style: &Computed,
        root_size: f64,
        depth: usize,
        into: &mut Vec<Node>,
    ) -> Result<(), String> {
        for child in of.children() {
            match child.value() {
                HtmlNode::Text(text) => {
                    self.count()?;
                    into.push(Node::Text(text.to_string()));
                }
                HtmlNode::Element(value) => {
                    let tag = value.name();
                    if REMOVED.contains(&tag) {
                        continue;
                    }
                    let Some(child) = ElementRef::wrap(child) else { continue };
                    self.count()?;
                    let own = compute(&self.sheet, &child, style, root_size);
                    if depth >= MAX_DEPTH {
                        self.flatten(child, &own, root_size, into)?;
                        continue;
                    }
                    if tag == "form" {
                        // Its text stays, only the element goes.
                        self.children(child, style, root_size, depth + 1, into)?;
                        continue;
                    }
                    let mut element = self.element(child, &own);
                    self.children(child, &own, root_size, depth + 1, &mut element.children)?;
                    into.push(Node::Element(element));
                }
                _ => {}
            }
        }
        Ok(())
    }
}

pub fn read(html: &str) -> Result<Document, String> {
    if html.len() > MAX_BYTES {
        return Err("This page is too large to import".into());
    }
    if too_deep(html) {
        return Err("This page is nested too deeply to import".into());
    }
    let parsed = Html::parse_document(html);
    let mut sheet = Stylesheet::default();
    let styles = scraper::Selector::parse("style").map_err(|e| e.to_string())?;
    for style in parsed.select(&styles) {
        sheet.add(&style.text().collect::<String>());
    }
    let mut walk = Walk {
        sheet,
        looks: Vec::new(),
        index: HashMap::new(),
        nodes: 0,
    };
    let top = parsed.root_element();
    let style = compute(&walk.sheet, &top, &Computed::default(), 16.0);
    let root_size = style.size;
    let mut root = walk.element(top, &style);
    walk.children(top, &style, root_size, 1, &mut root.children)?;
    Ok(Document {
        root,
        looks: walk.looks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn absurd_nesting_is_refused_at_once() {
        let started = std::time::Instant::now();
        let page = format!("<p>x</p>{}", "<div>".repeat(200_000));
        assert_eq!(read(&page).unwrap_err(), "This page is nested too deeply to import");
        assert!(started.elapsed().as_secs() < 2);
    }

    #[test]
    fn long_flat_pages_are_not_nesting() {
        let flat = "<ul>".to_string() + &"<li>a<br><img src=x><span/>".repeat(20_000) + "</ul>";
        assert!(!too_deep(&flat));
        assert!(!too_deep(&"<div title='<div>'>a</div>".repeat(5_000)));
        assert!(!too_deep(&"<!-- <div> --><script>'<div>'</script>".repeat(5_000)));
        assert!(!too_deep(&"<div>".repeat(MAX_OPEN)));
        assert!(too_deep(&"<font>".repeat(MAX_OPEN + 1)));
    }
}
