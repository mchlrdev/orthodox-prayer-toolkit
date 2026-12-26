//! The element tree the shared readers walk (`readHtml.ts`, `readDocx.ts`),
//! in compact JSON: text is a string, an element is
//! `[name, attributes, children]`, with the index of its look added for HTML.

use std::collections::BTreeMap;

use serde::{Serialize, Serializer, ser::SerializeSeq};

/// Elements nest no deeper than this: real pages reach about 30, and the app's
/// JavaScript engine runs out of stack somewhere past 200. Browsers cap too.
pub const MAX_DEPTH: usize = 96;
/// A document with more nodes than this is refused.
pub const MAX_NODES: usize = 500_000;

#[derive(Debug)]
pub enum Node {
    Text(String),
    Element(Element),
}

#[derive(Debug, Default)]
pub struct Element {
    pub name: String,
    pub attributes: BTreeMap<String, String>,
    pub children: Vec<Node>,
    pub look: Option<usize>,
}

impl Serialize for Node {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Node::Text(text) => serializer.serialize_str(text),
            Node::Element(element) => element.serialize(serializer),
        }
    }
}

impl Serialize for Element {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut seq = serializer.serialize_seq(None)?;
        seq.serialize_element(&self.name)?;
        seq.serialize_element(&self.attributes)?;
        seq.serialize_element(&self.children)?;
        if let Some(look) = self.look {
            seq.serialize_element(&look)?;
        }
        seq.end()
    }
}
