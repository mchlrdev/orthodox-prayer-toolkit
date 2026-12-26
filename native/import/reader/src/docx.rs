//! Word: the two XML parts `readDocx.ts` reads, unzipped within limits and
//! parsed (no DTDs, so no entity bombs).

use std::io::{Cursor, Read};

use roxmltree::{Document, Node as XmlNode, ParsingOptions};
use serde::Serialize;

use crate::tree::{Element, MAX_DEPTH, MAX_NODES, Node};

const WORD: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
/// No part unpacks to more than this (zip bombs).
const PART_BYTES: u64 = 48 * 1024 * 1024;
const NOT_WORD: &str = "This is not a Word document (word/document.xml is missing)";
const DAMAGED: &str = "The Word document is damaged (its XML cannot be read)";

#[derive(Serialize, Debug)]
pub struct Parts {
    pub document: Element,
    pub styles: Option<Element>,
}

fn part(zip: &mut zip::ZipArchive<Cursor<&[u8]>>, name: &str) -> Result<Option<String>, String> {
    let file = match zip.by_name(name) {
        Ok(file) => file,
        Err(zip::result::ZipError::FileNotFound) => return Ok(None),
        Err(_) => return Err(DAMAGED.into()),
    };
    let mut bytes = Vec::new();
    file.take(PART_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| DAMAGED.to_string())?;
    if bytes.len() as u64 > PART_BYTES {
        return Err("This Word document is too large to import".into());
    }
    let text = String::from_utf8(bytes).map_err(|_| DAMAGED.to_string())?;
    Ok(Some(text))
}

/// Word's own names get the prefix `w:`; others lose theirs.
fn name(namespace: Option<&str>, local: &str) -> String {
    if namespace == Some(WORD) {
        format!("w:{local}")
    } else {
        local.to_string()
    }
}

fn element(at: XmlNode<'_, '_>, depth: usize, nodes: &mut usize) -> Result<Element, String> {
    let mut out = Element {
        name: name(at.tag_name().namespace(), at.tag_name().name()),
        attributes: at
            .attributes()
            .map(|a| (name(a.namespace(), a.name()), a.value().to_string()))
            .collect(),
        ..Element::default()
    };
    for child in at.children() {
        *nodes += 1;
        if *nodes > MAX_NODES {
            return Err("This Word document is too large to import".into());
        }
        if child.is_element() {
            if depth >= MAX_DEPTH {
                return Err(DAMAGED.into());
            }
            out.children.push(Node::Element(element(child, depth + 1, nodes)?));
        } else if let Some(text) = child.text().filter(|_| child.is_text()) {
            out.children.push(Node::Text(text.to_string()));
        }
    }
    Ok(out)
}

fn tree(xml: &str) -> Result<Element, String> {
    let options = ParsingOptions {
        nodes_limit: MAX_NODES as u32 * 2,
        ..ParsingOptions::default()
    };
    let document = Document::parse_with_options(xml, options).map_err(|_| DAMAGED.to_string())?;
    element(document.root_element(), 1, &mut 0)
}

pub fn read(data: &[u8]) -> Result<Parts, String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(data)).map_err(|_| NOT_WORD.to_string())?;
    let document = part(&mut zip, "word/document.xml")?.ok_or(NOT_WORD)?;
    let styles = part(&mut zip, "word/styles.xml")?;
    Ok(Parts {
        document: tree(&document)?,
        styles: styles.as_deref().map(tree).transpose()?,
    })
}
