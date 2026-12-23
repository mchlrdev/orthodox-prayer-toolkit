//! Print finishing for Typst's PDF.
//!
//! Typst writes MediaBox (trim + bleed) and TrimBox. Printers also want a
//! BleedBox, and PDF/X-4 needs an OutputIntent with the printer's CMYK
//! profile plus the PDF/X version and trapping state in the Info dictionary
//! and the XMP. Typst has no PDF/X option, so this adds those parts to the
//! finished file.
//!
//! Checked for structure by the tests here and in `tests/engine.test.ts`.
//! Run a real preflight (Acrobat, callas pdfToolbox) before relying on it.

use lopdf::{Dictionary, Document, Object, ObjectId, Stream, StringFormat};

/// Largest output profile we accept (real ones are 0.5–4 MB).
const MAX_PROFILE_BYTES: usize = 10 * 1024 * 1024;

/// What the printer gave us for PDF/X-4.
pub struct OutputIntent<'a> {
    /// The ICC output profile (CMYK, printer class).
    pub icc: &'a [u8],
    /// A registered characterization, e.g. "FOGRA39". None: a custom profile.
    pub condition: Option<&'a str>,
}

/// A checked output profile.
pub struct Profile {
    pub description: String,
}

/// A PDF text string: ASCII as is, anything else as UTF-16BE with a BOM
/// (PDF text strings are PDFDocEncoding or UTF-16, never UTF-8 in PDF 1.6).
fn text(value: &str) -> Object {
    if value.is_ascii() {
        return Object::String(value.as_bytes().to_vec(), StringFormat::Literal);
    }
    let mut bytes = vec![0xFE, 0xFF];
    for unit in value.encode_utf16() {
        bytes.extend_from_slice(&unit.to_be_bytes());
    }
    Object::String(bytes, StringFormat::Hexadecimal)
}

fn be_u32(bytes: &[u8], at: usize) -> Option<usize> {
    let b = bytes.get(at..at + 4)?;
    Some(u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize)
}

/// Checks an ICC file is a CMYK printer profile: size, `acsp` signature,
/// device class `prtr`, colour space `CMYK`. Returns its description.
pub fn check_profile(icc: &[u8]) -> Result<Profile, String> {
    let not_icc = || "This file is not an ICC colour profile.".to_string();
    if icc.len() < 132 || icc.len() > MAX_PROFILE_BYTES {
        return Err(not_icc());
    }
    if be_u32(icc, 0) != Some(icc.len()) || icc.get(36..40) != Some(b"acsp") {
        return Err(not_icc());
    }
    if icc.get(16..20) != Some(b"CMYK") || icc.get(12..16) != Some(b"prtr") {
        return Err("The output profile must be a CMYK printer profile (from the print shop).".into());
    }
    Ok(Profile { description: profile_description(icc).unwrap_or_default() })
}

/// The `desc` tag: ICC v2 `desc` (ASCII) or v4 `mluc` (UTF-16, first record).
fn profile_description(icc: &[u8]) -> Option<String> {
    let count = be_u32(icc, 128)?;
    for i in 0..count.min(256) {
        let entry = 132 + i * 12;
        if icc.get(entry..entry + 4)? != b"desc" {
            continue;
        }
        let offset = be_u32(icc, entry + 4)?;
        let size = be_u32(icc, entry + 8)?;
        let tag = icc.get(offset..offset.checked_add(size)?)?;
        return match tag.get(0..4)? {
            b"desc" => {
                let len = be_u32(tag, 8)?;
                let raw = tag.get(12..12 + len)?;
                let end = raw.iter().position(|&b| b == 0).unwrap_or(raw.len());
                Some(String::from_utf8_lossy(&raw[..end]).trim().to_string())
            }
            b"mluc" => {
                let len = be_u32(tag, 20)?;
                let at = be_u32(tag, 24)?;
                let raw = tag.get(at..at + len)?;
                let units: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
                Some(String::from_utf16_lossy(&units).trim_end_matches('\0').trim().to_string())
            }
            _ => None,
        };
    }
    None
}

/// Output conditions in the ICC characterization registry. Only these get a
/// `RegistryName`; anything else is written as a custom condition.
fn is_registered_condition(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    ["FOGRA", "CGATS", "CRPC", "GRACOL", "SWOP", "JC200", "JCW", "IFRA"]
        .iter()
        .any(|prefix| upper.starts_with(prefix))
}

/// A box `slug` pt inside `media` on every side (the media box unchanged when 0).
fn inset_box(media: &Object, slug: f64) -> Result<Object, String> {
    if slug <= 0.0 {
        return Ok(media.clone());
    }
    let values = media
        .as_array()
        .map_err(|_| "A page has no valid MediaBox.".to_string())?
        .iter()
        .map(|v| v.as_float().map(|f| f as f64).or_else(|_| v.as_i64().map(|i| i as f64)))
        .collect::<Result<Vec<f64>, _>>()
        .map_err(|_| "A page has no valid MediaBox.".to_string())?;
    let [x0, y0, x1, y1] = values[..] else {
        return Err("A page has no valid MediaBox.".to_string());
    };
    if x1 - x0 <= 2.0 * slug || y1 - y0 <= 2.0 * slug {
        return Err("The crop mark area is larger than the page.".to_string());
    }
    Ok(Object::Array(
        [x0 + slug, y0 + slug, x1 - slug, y1 - slug].iter().map(|v| Object::Real(*v)).collect(),
    ))
}

/// Adds BleedBox to every page and, with `intent`, makes the file PDF/X-4.
/// `slug` (pt): room for crop marks outside the bleed, left out of the BleedBox.
pub fn finish(pdf: Vec<u8>, intent: Option<OutputIntent>, slug: f64) -> Result<Vec<u8>, String> {
    let mut doc = Document::load_mem(&pdf).map_err(|e| format!("PDF could not be read: {e}"))?;

    // BleedBox = MediaBox (less the slug): Typst's media box is trim + bleed.
    let pages: Vec<ObjectId> = doc.get_pages().values().copied().collect();
    for id in pages {
        let page = doc.get_dictionary_mut(id).map_err(|e| e.to_string())?;
        let media = page.get(b"MediaBox").cloned().map_err(|_| "A page has no MediaBox.".to_string())?;
        let bleed = inset_box(&media, slug)?;
        page.set("BleedBox", bleed.clone());
        if page.get(b"TrimBox").is_err() {
            page.set("TrimBox", bleed);
        }
    }

    if let Some(intent) = intent {
        let profile = check_profile(intent.icc)?;
        let mut icc_dict = Dictionary::new();
        icc_dict.set("N", 4);
        let mut icc_stream = Stream::new(icc_dict, intent.icc.to_vec());
        icc_stream.compress().map_err(|e| format!("Profile could not be embedded: {e}"))?;
        let icc_id = doc.add_object(icc_stream);

        let mut oi = Dictionary::new();
        oi.set("Type", Object::Name(b"OutputIntent".to_vec()));
        oi.set("S", Object::Name(b"GTS_PDFX".to_vec()));
        let label = if profile.description.is_empty() { "Custom" } else { profile.description.as_str() };
        match intent.condition.filter(|c| is_registered_condition(c)) {
            Some(registered) => {
                oi.set("OutputConditionIdentifier", text(registered));
                oi.set("RegistryName", text("http://www.color.org"));
            }
            None => oi.set("OutputConditionIdentifier", text("Custom")),
        }
        oi.set("OutputCondition", text(label));
        oi.set("Info", text(label));
        oi.set("DestOutputProfile", Object::Reference(icc_id));
        let oi_id = doc.add_object(oi);

        let catalog = doc.catalog_mut().map_err(|e| e.to_string())?;
        catalog.set("OutputIntents", Object::Array(vec![Object::Reference(oi_id)]));
        let metadata = catalog
            .get(b"Metadata")
            .ok()
            .and_then(|o| o.as_reference().ok())
            .ok_or("The PDF has no XMP metadata.")?;

        // Info dictionary: PDF/X version and trapping state.
        let info_id = match doc.trailer.get(b"Info").ok().and_then(|o| o.as_reference().ok()) {
            Some(id) => id,
            None => {
                let id = doc.add_object(Dictionary::new());
                doc.trailer.set("Info", Object::Reference(id));
                id
            }
        };
        let info = doc.get_dictionary_mut(info_id).map_err(|e| e.to_string())?;
        info.set("GTS_PDFXVersion", text("PDF/X-4"));
        info.set("Trapped", Object::Name(b"False".to_vec()));
        if info.get(b"Title").is_err() {
            info.set("Title", text("Book"));
        }

        // XMP must say the same as the Info dictionary.
        let Ok(Object::Stream(stream)) = doc.get_object_mut(metadata) else {
            return Err("The PDF's XMP metadata could not be read.".into());
        };
        let content = stream.decompressed_content().map_err(|e| e.to_string())?;
        let xmp = String::from_utf8_lossy(&content).into_owned();
        let patched = add_pdfx_xmp(&xmp).ok_or("The PDF's XMP metadata could not be updated.")?;
        stream.dict.remove(b"Filter");
        stream.dict.remove(b"DecodeParms");
        stream.set_plain_content(patched.into_bytes());
    }

    let mut out = Vec::new();
    doc.save_to(&mut out).map_err(|e| format!("PDF could not be written: {e}"))?;
    Ok(out)
}

/// Adds what PDF/X-4 needs to the XMP and Typst does not write: the PDF/X
/// version, `pdf:Trapped` and `xmpMM:VersionID`. Each only if missing.
fn add_pdfx_xmp(xmp: &str) -> Option<String> {
    let at = xmp.find("</rdf:RDF>")?;
    let mut parts = String::new();
    if !xmp.contains("GTS_PDFXVersion") {
        parts.push_str(concat!(
            r#"<rdf:Description rdf:about="" xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/">"#,
            "<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>",
            "</rdf:Description>",
        ));
    }
    if !xmp.contains("pdf:Trapped") {
        parts.push_str(concat!(
            r#"<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">"#,
            "<pdf:Trapped>False</pdf:Trapped>",
            "</rdf:Description>",
        ));
    }
    let version = !xmp.contains("xmpMM:VersionID");
    let rendition = !xmp.contains("xmpMM:RenditionClass");
    if version || rendition {
        parts.push_str(r#"<rdf:Description rdf:about="" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/">"#);
        if version {
            parts.push_str("<xmpMM:VersionID>1</xmpMM:VersionID>");
        }
        if rendition {
            parts.push_str("<xmpMM:RenditionClass>default</xmpMM:RenditionClass>");
        }
        parts.push_str("</rdf:Description>");
    }
    Some(format!("{}{}{}", &xmp[..at], parts, &xmp[at..]))
}

#[cfg(test)]
mod tests {
    #[test]
    fn writes_non_ascii_text_as_utf16() {
        match super::text("Coated FOGRA39") {
            lopdf::Object::String(bytes, _) => assert_eq!(bytes, b"Coated FOGRA39"),
            _ => panic!("not a string"),
        }
        match super::text("Überzug") {
            lopdf::Object::String(bytes, lopdf::StringFormat::Hexadecimal) => {
                assert_eq!(&bytes[..4], &[0xFE, 0xFF, 0x00, 0xDC]);
            }
            _ => panic!("not a UTF-16 string"),
        }
    }

    use super::*;

    /// A minimal v2 printer profile with a `desc` tag.
    fn profile(class: &[u8; 4], space: &[u8; 4]) -> Vec<u8> {
        let name = b"Test Coated";
        let tag_offset = 144;
        let tag_len = 12 + name.len() + 1;
        let total = tag_offset + tag_len;
        let mut icc = vec![0u8; total];
        icc[0..4].copy_from_slice(&(total as u32).to_be_bytes());
        icc[12..16].copy_from_slice(class);
        icc[16..20].copy_from_slice(space);
        icc[36..40].copy_from_slice(b"acsp");
        icc[128..132].copy_from_slice(&1u32.to_be_bytes());
        icc[132..136].copy_from_slice(b"desc");
        icc[136..140].copy_from_slice(&(tag_offset as u32).to_be_bytes());
        icc[140..144].copy_from_slice(&(tag_len as u32).to_be_bytes());
        icc[144..148].copy_from_slice(b"desc");
        icc[152..156].copy_from_slice(&((name.len() + 1) as u32).to_be_bytes());
        icc[156..156 + name.len()].copy_from_slice(name);
        icc
    }

    #[test]
    fn accepts_cmyk_printer_profiles_and_reads_their_name() {
        let checked = check_profile(&profile(b"prtr", b"CMYK")).unwrap();
        assert_eq!(checked.description, "Test Coated");
    }

    #[test]
    fn rejects_other_profiles_and_non_profiles() {
        assert!(check_profile(&profile(b"mntr", b"RGB ")).is_err());
        assert!(check_profile(&profile(b"prtr", b"RGB ")).is_err());
        assert!(check_profile(&profile(b"scnr", b"CMYK")).is_err());
        let mut bad_size = profile(b"prtr", b"CMYK");
        bad_size.push(0);
        assert!(check_profile(&bad_size).is_err());
        let mut no_magic = profile(b"prtr", b"CMYK");
        no_magic[36] = b'x';
        assert!(check_profile(&no_magic).is_err());
        assert!(check_profile(&[0u8; 64]).is_err());
    }

    #[test]
    fn only_registry_conditions_get_a_registry_name() {
        assert!(is_registered_condition("FOGRA39"));
        assert!(is_registered_condition("CGATS TR 006"));
        assert!(!is_registered_condition("ISO Coated v2 (ECI)"));
        assert!(!is_registered_condition("Custom"));
    }

    #[test]
    fn xmp_gets_pdfx_keys_once() {
        let xmp = r#"<x:xmpmeta><rdf:RDF><rdf:Description/></rdf:RDF></x:xmpmeta>"#;
        let once = add_pdfx_xmp(xmp).unwrap();
        assert!(once.contains("<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>"));
        assert!(once.contains("<pdf:Trapped>False</pdf:Trapped>"));
        assert!(once.contains("<xmpMM:VersionID>1</xmpMM:VersionID>"));
        assert_eq!(add_pdfx_xmp(&once).unwrap(), once);
        assert!(add_pdfx_xmp("<x:xmpmeta/>").is_none());
    }
}
