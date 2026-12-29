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

#[test]
fn a_query_for_narrower_screens_hides_nothing() {
    let hidden = |query: &str| {
        let html = format!("<style>@media {query} {{ p {{ display: none }} }}</style><p>Amen</p>");
        let mut looks = Vec::new();
        let document = read(&html).unwrap();
        flatten(&document.root, &document, &mut looks);
        looks.iter().any(|look| look[0] == "P" && look[1] == true)
    };
    // The page is laid out 900 px wide.
    for narrow in [
        "(max-width: 40rem)",
        "(max-width: 40em)",
        "(width < 48rem)",
        "screen and (width <= 600px)",
        "(48rem > width)",
        "(400px <= width < 900px)",
        "(width >= 901px)",
    ] {
        assert!(!hidden(narrow), "{narrow}");
    }
    for wide in ["(max-width: 60rem)", "(width > 48rem)", "(width <= 900px)", "(400px <= width <= 900px)"] {
        assert!(hidden(wide), "{wide}");
    }
}
