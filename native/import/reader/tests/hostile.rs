//! Foreign files are hostile: broken, oversized, endless, nested without end.
//! Each must end in a result or an error, never a crash or a hang.

mod common;

use std::io::Write;

use common::{job, page, pdf, stream, write};
use serde_json::json;

const WORD: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

fn docx(parts: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, data) in parts {
        zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

#[test]
fn broken_files() {
    let folder = tempfile::tempdir().unwrap();
    let good = page("200 200", "", b"", &[]);
    for (name, data) in [
        ("empty.pdf", Vec::new()),
        ("noise.pdf", (0..=255).cycle().take(100_000).collect()),
        ("cut.pdf", good[..good.len() / 3].to_vec()),
    ] {
        let file = write(folder.path(), name, &data);
        // Whatever the answer, there is one.
        let _ = job(json!({ "job": "pdfText", "file": file }));
        assert!(job(json!({ "job": "docx", "file": file })).is_err());
    }
    assert!(job(json!({ "job": "pdfText", "file": folder.path() })).is_err());
    assert!(job(json!({ "job": "pdfText", "file": "/dev/zero" })).is_err());
    assert!(job(json!({ "job": "nonsense" })).is_err());
}

#[test]
fn too_large() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("huge");
    std::fs::File::create(&path)
        .unwrap()
        .set_len(400 * 1024 * 1024)
        .unwrap();
    for kind in ["pdfText", "docx", "html"] {
        let error = job(json!({ "job": kind, "file": path })).unwrap_err();
        assert!(error.contains("too large"), "{kind}: {error}");
    }
}

#[test]
fn zip_bomb() {
    let folder = tempfile::tempdir().unwrap();
    // 200 MB of zeros in a few hundred KB.
    let bomb = docx(&[("word/document.xml", &vec![b' '; 200 * 1024 * 1024])]);
    assert!(bomb.len() < 1024 * 1024);
    let file = write(folder.path(), "bomb.docx", &bomb);
    assert!(
        job(json!({ "job": "docx", "file": file }))
            .unwrap_err()
            .contains("too large")
    );
}

#[test]
fn hostile_xml() {
    let folder = tempfile::tempdir().unwrap();
    let laughs = "<?xml version=\"1.0\"?><!DOCTYPE d [<!ENTITY a \"aaaaaaaaaa\"><!ENTITY b \"&a;&a;&a;&a;&a;&a;&a;&a;\">]><d>&b;</d>";
    let deep = format!(
        "<w:document xmlns:w=\"{WORD}\">{}{}</w:document>",
        "<w:p>".repeat(100_000),
        "</w:p>".repeat(100_000)
    );
    let wide = format!(
        "<w:document xmlns:w=\"{WORD}\">{}</w:document>",
        "<w:p/>".repeat(1_000_000)
    );
    for xml in [laughs.to_string(), deep, wide] {
        let file = write(folder.path(), "a.docx", &docx(&[("word/document.xml", xml.as_bytes())]));
        assert!(job(json!({ "job": "docx", "file": file })).is_err());
    }
}

#[test]
fn hostile_html() {
    // Deeper than any page is flattened; absurdly deep is refused.
    let nested = |n: usize| format!("{}text{}", "<div>".repeat(n), "</div>".repeat(n));
    let result = job(json!({ "job": "html", "text": nested(2_000) })).unwrap();
    assert!(result.to_string().contains("\"text\""));
    let refused = job(json!({ "job": "html", "text": nested(30_000) })).unwrap_err();
    assert!(refused.contains("nested too deeply"));
    let bomb = format!(
        "<style>:root {{ --a: aaaaaaaaaa; {} }} p {{ color: var(--v12) }}</style><p>x</p>",
        (1..=12)
            .map(|i| {
                let last = if i == 1 { "a".to_string() } else { format!("v{}", i - 1) };
                format!("--v{i}: {};", format!("var(--{last}) ").repeat(10))
            })
            .collect::<String>()
    );
    job(json!({ "job": "html", "text": bomb })).unwrap();
    let calc = format!(
        "<p style=\"font-size: {}1px{}\">x</p>",
        "calc(".repeat(100_000),
        ")".repeat(100_000)
    );
    job(json!({ "job": "html", "text": calc })).unwrap();
    let many = "<p>x</p>".repeat(600_000);
    assert!(
        job(json!({ "job": "html", "text": many }))
            .unwrap_err()
            .contains("too large")
    );
}

#[test]
fn hostile_pdf() {
    let folder = tempfile::tempdir().unwrap();
    // A form that draws itself, ten times over.
    let recursive = page(
        "200 200",
        "/XObject << /X 5 0 R >>",
        b"/X Do",
        &[stream(
            "/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << /XObject << /X 5 0 R >> >>",
            &b"/X Do ".repeat(10),
        )],
    );
    // A page tree that contains itself.
    let looping = pdf(&[
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        b"<< /Type /Pages /Kids [2 0 R] /Count 1000000000 >>".to_vec(),
    ]);
    // Deeply nested saves and arrays.
    let nested = page(
        "200 200",
        "",
        format!("{}{}", "q ".repeat(1_000_000), "[".repeat(100_000)).as_bytes(),
        &[],
    );
    for (name, data) in [
        ("recursive.pdf", recursive),
        ("looping.pdf", looping),
        ("nested.pdf", nested),
    ] {
        let file = write(folder.path(), name, &data);
        let _ = job(json!({ "job": "pdfText", "file": file }));
        let _ = job(json!({ "job": "pdfPage", "file": file, "page": 1, "width": 264, "out": folder.path() }));
    }
}

#[test]
fn impossible_pictures() {
    let folder = tempfile::tempdir().unwrap();
    let tall = write(folder.path(), "tall.pdf", &page("10 1000000", "", b"", &[]));
    let answer = job(json!({ "job": "pdfPage", "file": tall, "page": 1, "width": 2000, "out": folder.path() }));
    assert!(answer.is_err());
    // A PNG header that claims 100 000 × 100 000 pixels.
    let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
    png.extend(100_000u32.to_be_bytes());
    png.extend(100_000u32.to_be_bytes());
    png.extend([8, 2, 0, 0, 0, 0x10, 0xd4, 0x23, 0x3a]);
    png.extend(b"\0\0\0\0IEND\xae\x42\x60\x82");
    let file = write(folder.path(), "bomb.png", &png);
    let pack = write(
        folder.path(),
        "deu.traineddata.gz",
        b"\x1f\x8b\x08\0\0\0\0\0\0\x03\x03\0\0\0\0\0\0\0\0\0",
    );
    let answer = job(
        json!({ "job": "scanImage", "file": file, "languages": ["deu"], "packs": { "deu": pack }, "out": folder.path() }),
    );
    assert!(answer.unwrap_err().contains("image"));
    // A language code that is no code never becomes a path.
    let answer = job(
        json!({ "job": "scanImage", "file": file, "languages": ["../x"], "packs": { "../x": pack }, "out": folder.path() }),
    );
    assert!(answer.unwrap_err().contains("language code"));
}
