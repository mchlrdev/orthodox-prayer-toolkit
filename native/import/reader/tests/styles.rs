//! The computed looks against Chromium's, which the Electron app asks
//! (`fixtures/styles.chromium.json`: every element of `styles.html` in
//! document order, `getComputedStyle` in a 900 px frame, links without `href`).
//! To change the page, take the values from a Chromium again.

use prayer_reader::html::{Document, read};
use prayer_reader::tree::{Element, Node};
use serde_json::{Value, json};

fn flatten(element: &Element, document: &Document, into: &mut Vec<Value>) {
    let look = serde_json::to_value(&document.looks[element.look.unwrap()]).unwrap();
    let field = |name: &str| look[name].clone();
    into.push(json!([
        element.name,
        field("hidden"),
        field("block"),
        field("pre"),
        field("weight"),
        field("style"),
        field("size"),
        field("color"),
        field("align")
    ]));
    for child in &element.children {
        if let Node::Element(child) = child {
            flatten(child, document, into);
        }
    }
}

#[test]
fn looks_match_chromium() {
    let expected: Vec<Value> = serde_json::from_str(include_str!("fixtures/styles.chromium.json")).unwrap();
    let document = read(include_str!("fixtures/styles.html")).unwrap();
    let mut actual = Vec::new();
    flatten(&document.root, &document, &mut actual);
    let differing: Vec<String> = expected
        .iter()
        .zip(&actual)
        .enumerate()
        .filter(|(_, (e, a))| e != a)
        .map(|(i, (e, a))| format!("#{i}\n  chromium {e}\n  reader   {a}"))
        .collect();
    assert!(
        differing.is_empty(),
        "{} differ:\n{}",
        differing.len(),
        differing.join("\n")
    );
    assert_eq!(expected.len(), actual.len());
}
