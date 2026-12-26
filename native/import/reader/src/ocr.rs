//! Recognition of one picture: the language packs, Tesseract, and the ink
//! colour of each line. What the layout does with it is shared TypeScript.

use std::fs;
use std::io::Read;
use std::path::Path;

use image::RgbImage;
use prayer_tesseract as tesseract;
use serde::Serialize;

/// An unpacked pack is never larger than this.
const PACK_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Serialize, Debug)]
pub struct Bbox {
    pub x0: i32,
    pub y0: i32,
    pub x1: i32,
    pub y1: i32,
}

impl From<tesseract::Box2> for Bbox {
    fn from(b: tesseract::Box2) -> Self {
        Bbox {
            x0: b.x0,
            y0: b.y0,
            x1: b.x1,
            y1: b.y1,
        }
    }
}

#[derive(Serialize, Debug)]
pub struct Word {
    pub text: String,
    pub bbox: Bbox,
    pub confidence: f32,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub text: String,
    pub bbox: Bbox,
    pub baseline: Bbox,
    pub row_height: f32,
    pub confidence: f32,
    pub words: Vec<Word>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ink: Option<[u8; 3]>,
}

/// Tesseract reads every pack of a job from one folder, unpacked.
pub fn unpack(packs: &[(String, impl AsRef<Path>)], folder: &Path) -> Result<(), String> {
    for (code, pack) in packs {
        let missing = |e| format!("The language pack “{code}” cannot be read: {e}");
        let file = fs::File::open(pack).map_err(missing)?;
        let mut data = Vec::new();
        flate2::read::GzDecoder::new(file)
            .take(PACK_BYTES + 1)
            .read_to_end(&mut data)
            .map_err(missing)?;
        if data.len() as u64 > PACK_BYTES {
            return Err(format!("The language pack “{code}” is too large"));
        }
        fs::write(folder.join(format!("{code}.traineddata")), data).map_err(missing)?;
    }
    Ok(())
}

/// Ink of a line: the darkest fifth of the pixels inside its words (the
/// letters, not the paper), averaged (`measureInk` of `readScan.ts`).
fn ink(image: &RgbImage, words: &[tesseract::Word]) -> Option<[u8; 3]> {
    let (width, height) = (image.width() as i32, image.height() as i32);
    let mut samples: Vec<(u32, [u8; 3])> = Vec::new();
    for word in words {
        let b = word.bbox;
        // Every second pixel is plenty for a colour.
        for y in (b.y0.max(0)..b.y1.min(height)).step_by(2) {
            for x in (b.x0.max(0)..b.x1.min(width)).step_by(2) {
                let [r, g, b] = image.get_pixel(x as u32, y as u32).0;
                let light = 299 * u32::from(r) + 587 * u32::from(g) + 114 * u32::from(b);
                samples.push((light, [r, g, b]));
            }
        }
    }
    if samples.len() < 10 {
        return None;
    }
    let dark = (samples.len() / 5).max(5);
    samples.sort_by_key(|s| s.0);
    Some([0, 1, 2].map(|k| {
        let sum: u32 = samples[..dark].iter().map(|s| u32::from(s.1[k])).sum();
        (f64::from(sum) / dark as f64).round() as u8
    }))
}

pub fn recognize(
    image: &RgbImage,
    data: &Path,
    languages: &[String],
    progress: &mut dyn FnMut(f32),
) -> Result<Vec<Line>, String> {
    let lines = tesseract::recognize(data, languages, image.as_raw(), image.width(), image.height(), progress)?;
    Ok(lines
        .into_iter()
        .map(|line| Line {
            ink: ink(image, &line.words),
            text: line.text,
            bbox: line.bbox.into(),
            baseline: line.baseline.into(),
            row_height: line.row_height,
            confidence: line.confidence,
            words: line
                .words
                .into_iter()
                .map(|w| Word {
                    text: w.text,
                    bbox: w.bbox.into(),
                    confidence: w.confidence,
                })
                .collect(),
        })
        .collect())
}
