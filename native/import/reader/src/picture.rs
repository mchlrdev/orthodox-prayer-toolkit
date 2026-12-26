//! Pictures for recognition and the scan view: decoded within limits, turned
//! as their EXIF says, on white, at a size Tesseract reads well.

use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ImageDecoder, ImageReader, Limits, Rgb, RgbImage};

/// Longest side of a page sent to recognition, in pixels (`readScan.ts`).
pub const MAX_SIDE: u32 = 3000;
/// Smaller images are enlarged (at most twice) up to this; tiny letters read badly.
const MIN_SIDE: u32 = 1600;
/// No picture side is decoded beyond this.
const DECODE_SIDE: u32 = 20_000;
const DECODE_BYTES: u64 = 600 * 1024 * 1024;

fn side_scale(width: u32, height: u32) -> f64 {
    let long = f64::from(width.max(height));
    if long > f64::from(MAX_SIDE) {
        f64::from(MAX_SIDE) / long
    } else if long < f64::from(MIN_SIDE) {
        (f64::from(MIN_SIDE) / long).min(2.0)
    } else {
        1.0
    }
}

fn on_white(image: DynamicImage) -> RgbImage {
    if !image.color().has_alpha() {
        return image.into_rgb8();
    }
    let rgba = image.into_rgba8();
    RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let [r, g, b, a] = rgba.get_pixel(x, y).0;
        let over = |c: u8| ((u32::from(c) * u32::from(a) + 255 * (255 - u32::from(a)) + 127) / 255) as u8;
        Rgb([over(r), over(g), over(b)])
    })
}

/// An image file as it is recognised.
pub fn load(data: &[u8]) -> Result<RgbImage, String> {
    let unreadable = |_| "This image cannot be read (damaged or too large)".to_string();
    let mut reader = ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(DECODE_SIDE);
    limits.max_image_height = Some(DECODE_SIDE);
    limits.max_alloc = Some(DECODE_BYTES);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(unreadable)?;
    let turn = decoder.orientation().ok();
    let mut image = DynamicImage::from_decoder(decoder).map_err(unreadable)?;
    if let Some(turn) = turn {
        image.apply_orientation(turn);
    }
    let image = on_white(image);
    let scale = side_scale(image.width(), image.height());
    if scale == 1.0 {
        return Ok(image);
    }
    let side = |n: u32| ((f64::from(n) * scale).round() as u32).max(1);
    Ok(image::imageops::resize(
        &image,
        side(image.width()),
        side(image.height()),
        FilterType::Triangle,
    ))
}

pub fn jpeg(image: &RgbImage, quality: u8) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, quality)
        .encode_image(image)
        .map_err(|e| format!("Cannot encode the image: {e}"))?;
    Ok(bytes)
}
