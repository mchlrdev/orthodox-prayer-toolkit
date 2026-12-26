//! The wording of a prayer is never changed or lost: every character of a
//! file comes out.

mod common;

use common::{job, page, stream, write};
use serde_json::json;

fn text_of(result: &serde_json::Value) -> String {
    result["pages"][0]["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["str"].as_str().unwrap())
        .collect()
}

#[test]
fn pdf_text_keeps_every_character() {
    let folder = tempfile::tempdir().unwrap();
    // Codes 1… mapped to Cyrillic and Church Slavonic through ToUnicode, as
    // embedded fonts of prayer books do.
    let wanted = "Господи, помилуй. Ѿ ѣ і҆ а́ — „Amen“";
    let characters: Vec<char> = {
        let mut seen = Vec::new();
        for c in wanted.chars() {
            if !seen.contains(&c) {
                seen.push(c);
            }
        }
        seen
    };
    let map: String = characters
        .iter()
        .enumerate()
        .map(|(i, c)| format!("<{:02X}> <{:04X}>\n", i + 33, u32::from(*c)))
        .collect();
    let cmap = format!(
        "/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n1 begincodespacerange <00> <FF> endcodespacerange\n{} beginbfchar\n{map}endbfchar\nendcmap end end",
        characters.len()
    );
    let codes: String = wanted
        .chars()
        .map(|c| format!("{:02X}", characters.iter().position(|x| *x == c).unwrap() + 33))
        .collect();
    let data = page(
        "400 400",
        "/Font << /F1 5 0 R >>",
        format!("BT /F1 14 Tf 20 300 Td <{codes}> Tj ET").as_bytes(),
        &[
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Times-BoldItalic /ToUnicode 6 0 R >>".to_vec(),
            stream("", cmap.as_bytes()),
        ],
    );
    let file = write(folder.path(), "a.pdf", &data);
    let result = job(json!({ "job": "pdfText", "file": file })).unwrap();
    // The spaces of this font have no width of their own, so compare without them.
    let squeeze = |s: &str| s.split_whitespace().collect::<String>();
    assert_eq!(squeeze(&text_of(&result)), squeeze(wanted));
    let item = &result["pages"][0]["items"][0];
    assert_eq!(
        (&item["font"], &item["bold"], &item["italic"]),
        (&json!("Times-BoldItalic"), &json!(true), &json!(true))
    );
    assert!(item.get("color").is_none());
}

#[test]
fn pdf_words_and_colour() {
    let folder = tempfile::tempdir().unwrap();
    let data = page(
        "400 400",
        "/Font << /F1 5 0 R >>",
        // Two words set apart by position only, a red heading, a space the pen takes back.
        b"BT /F1 12 Tf 20 300 Td [(Heilig,) -400 (heilig.)] TJ 0 -20 Td 1 0 0 rg (Gebet) Tj ET \
          BT /F1 12 Tf 20 200 Td [(Un) ( ) 278 (sterblich)] TJ ET",
        &[b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_vec()],
    );
    let file = write(folder.path(), "a.pdf", &data);
    let result = job(json!({ "job": "pdfText", "file": file })).unwrap();
    let items = result["pages"][0]["items"].as_array().unwrap();
    let texts: Vec<&str> = items
        .iter()
        .map(|i| i["str"].as_str().unwrap())
        .filter(|s| !s.trim().is_empty())
        .collect();
    assert_eq!(texts, ["Heilig,", "heilig.", "Gebet", "Unsterblich"]);
    let red = items.iter().find(|i| i["str"] == "Gebet").unwrap();
    assert_eq!(red["color"], "#ff0000");
}

#[test]
fn docx_and_html_keep_the_characters() {
    let folder = tempfile::tempdir().unwrap();
    let text = "Ἅγιος ὁ Θεός · „Свѧтый“ & <Amen>";
    let xml = "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body><w:p><w:r>\
               <w:t>Ἅγιος ὁ Θεός · „Свѧтый“ &amp; &lt;Amen&gt;</w:t></w:r></w:p></w:body></w:document>";
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    zip.start_file("word/document.xml", zip::write::SimpleFileOptions::default())
        .unwrap();
    std::io::Write::write_all(&mut zip, xml.as_bytes()).unwrap();
    let file = write(folder.path(), "a.docx", &zip.finish().unwrap().into_inner());
    let result = job(json!({ "job": "docx", "file": file })).unwrap();
    // [name, attributes, children]
    let t = &result["document"][2][0][2][0][2][0][2][0];
    assert_eq!(t[0], "w:t");
    assert_eq!(t[2][0], text);

    let html = "<p>Ἅγιος ὁ Θεός · „Свѧтый“ &amp; &lt;Amen&gt;</p>";
    let result = job(json!({ "job": "html", "text": html })).unwrap();
    let body = &result["root"][2][1];
    assert_eq!(body[2][0][2][0], text);
}
