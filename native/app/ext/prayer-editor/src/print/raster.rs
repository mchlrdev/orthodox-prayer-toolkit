//! The screen's picture of a data URL. Bitmaps and SVG go to nsh as they are.
//! A PDF is drawn once by CoreGraphics into a PNG: nsh's decoder would draw it
//! at 72 dpi, soft when shown larger.

use std::cell::RefCell;
use std::sync::Arc;

const PDF: &str = "data:application/pdf";

/// The PDF pictures drawn so far.
#[derive(Default)]
pub struct Rasters(RefCell<Vec<(String, Arc<str>)>>);

impl Rasters {
    /// What the canvas is given for `data`.
    pub fn uri(&self, data: &str) -> Arc<str> {
        if !data.starts_with(PDF) {
            return Arc::from(data);
        }
        if let Some((_, drawn)) = self.0.borrow().iter().find(|(known, _)| known == data) {
            return drawn.clone();
        }
        let drawn: Arc<str> = draw(data).map_or_else(|| Arc::from(data), Arc::from);
        let mut held = self.0.borrow_mut();
        // A layout holds few pictures; older ones are drawn again if needed.
        if held.len() >= 8 {
            held.remove(0);
        }
        held.push((data.to_owned(), drawn.clone()));
        drawn
    }
}

/// The first page as a PNG data URL.
#[cfg(target_os = "macos")]
fn draw(data: &str) -> Option<String> {
    use base64::Engine;
    use objc2_core_foundation::{CFData, CGPoint, CGRect, CGSize};
    use objc2_core_graphics::{
        CGBitmapContextCreate, CGColorSpace, CGContext, CGDataProvider, CGImageAlphaInfo, CGPDFBox,
        CGPDFDocument, CGPDFPage,
    };

    /// The longest side drawn, px.
    const SIDE: f64 = 2000.0;

    let bytes = prayer_pdf::data_url_bytes(data).ok()?;
    let provider = CGDataProvider::with_cf_data(Some(&CFData::from_bytes(&bytes)))?;
    let document = CGPDFDocument::with_provider(Some(&provider))?;
    let page = CGPDFDocument::page(Some(&document), 1)?;
    let page = Some(&*page);
    let bounds = CGPDFPage::box_rect(page, CGPDFBox::CropBox);
    let turned = CGPDFPage::rotation_angle(page).rem_euclid(180) == 90;
    let (mut width, mut height) = (bounds.size.width, bounds.size.height);
    if turned {
        (width, height) = (height, width);
    }
    if width <= 0.0 || height <= 0.0 {
        return None;
    }
    let scale = SIDE / width.max(height);
    let (wide, tall) = (
        (width * scale).round().max(1.0) as usize,
        (height * scale).round().max(1.0) as usize,
    );
    let mut pixels = vec![0u8; wide * tall * 4];
    let space = CGColorSpace::new_device_rgb()?;
    // SAFETY: the buffer holds `tall` rows of `wide` RGBA pixels and outlives
    // the context.
    let context = unsafe {
        CGBitmapContextCreate(
            pixels.as_mut_ptr().cast(),
            wide,
            tall,
            8,
            wide * 4,
            Some(&space),
            CGImageAlphaInfo::PremultipliedLast.0,
        )
    }?;
    CGContext::scale_ctm(Some(&context), scale, scale);
    // Turns and moves the page into place; it does not scale.
    let at = CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(width, height));
    let place = CGPDFPage::drawing_transform(page, CGPDFBox::CropBox, at, 0, true);
    CGContext::concat_ctm(Some(&context), place);
    CGContext::draw_pdf_page(Some(&context), page);
    drop(context);
    // PNG keeps colour apart from alpha.
    for pixel in pixels.as_chunks_mut::<4>().0 {
        let alpha = u32::from(pixel[3]);
        if alpha > 0 && alpha < 255 {
            for channel in &mut pixel[..3] {
                *channel = (u32::from(*channel) * 255 / alpha).min(255) as u8;
            }
        }
    }
    let mut file = Vec::new();
    let mut encoder = png::Encoder::new(&mut file, wide as u32, tall as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    let mut writer = encoder.write_header().ok()?;
    writer.write_image_data(&pixels).ok()?;
    writer.finish().ok()?;
    let body = base64::engine::general_purpose::STANDARD.encode(&file);
    Some(format!("data:image/png;base64,{body}"))
}

#[cfg(not(target_os = "macos"))]
fn draw(_data: &str) -> Option<String> {
    None
}
