//! Page pictures (scans, the scan view, the thumbnail of the import dialog).

use hayro::hayro_interpret::InterpreterSettings;
use hayro::hayro_syntax::page::Page;
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{PixmapSettings, RenderCache, RenderSettings, render};
use image::{Rgb, RgbImage};

/// No page picture is larger than this on a side.
const MAX_PIXELS: f32 = 6000.0;

/// The page on white at `scale` pixels per point.
pub fn page(page: &Page<'_>, scale: f32) -> Result<RgbImage, String> {
    let (width, height) = page.render_dimensions();
    let (w, h) = (width * scale, height * scale);
    if !(w >= 1.0 && h >= 1.0 && w <= MAX_PIXELS && h <= MAX_PIXELS) {
        return Err("A page of this PDF has an impossible size".into());
    }
    let cache = RenderCache::new();
    let pixmap = render(
        page,
        &cache,
        &InterpreterSettings::default(),
        &RenderSettings::default(),
        &PixmapSettings {
            x_scale: scale,
            y_scale: scale,
            bg_color: WHITE,
        },
    );
    let (w, h) = (u32::from(pixmap.width()), u32::from(pixmap.height()));
    let pixels = pixmap.data_as_u8_slice();
    // Opaque: the background is white.
    Ok(RgbImage::from_fn(w, h, |x, y| {
        let i = (y as usize * w as usize + x as usize) * 4;
        Rgb([pixels[i], pixels[i + 1], pixels[i + 2]])
    }))
}
