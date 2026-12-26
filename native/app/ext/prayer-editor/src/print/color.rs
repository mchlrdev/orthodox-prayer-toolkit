//! CMYK as a screen shows it, with the profile and intent Typst uses, so the
//! pages have the colours of today's print view. `cmyk.icc` is CC0
//! (github.com/saucecontrol/Compact-ICC-Profiles).

use std::sync::{Arc, LazyLock};

use moxcms::{ColorProfile, Layout, RenderingIntent, Transform8BitExecutor, TransformOptions};
use nsh_core::Color;
use prayer_pdf::PaletteColor;

static TO_SRGB: LazyLock<Option<Arc<Transform8BitExecutor>>> = LazyLock::new(|| {
    let cmyk = ColorProfile::new_from_slice(include_bytes!("cmyk.icc")).ok()?;
    let options = TransformOptions {
        rendering_intent: RenderingIntent::Perceptual,
        ..TransformOptions::default()
    };
    cmyk.create_transform_8bit(
        Layout::Rgba,
        &ColorProfile::new_srgb(),
        Layout::Rgb,
        options,
    )
    .ok()
});

pub fn screen_color(color: &PaletteColor) -> Color {
    let inks = color
        .cmyk
        .map(|v| (v * 2.55).round().clamp(0.0, 255.0) as u8);
    let mut rgb = [0u8; 3];
    let converted = TO_SRGB
        .as_ref()
        .is_some_and(|t| t.transform(&inks, &mut rgb).is_ok());
    if !converted {
        let [c, m, y, k] = inks.map(u32::from);
        rgb = [c, m, y].map(|v| ((255 - v) * (255 - k) / 255) as u8);
    }
    let [r, g, b] = rgb.map(u32::from);
    Color(r << 24 | g << 16 | b << 8 | 0xff)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inks_become_screen_colours_like_typst() {
        let color = |cmyk| {
            let c = screen_color(&PaletteColor {
                cmyk,
                ..Default::default()
            })
            .0;
            [c >> 24, (c >> 16) & 0xff, (c >> 8) & 0xff]
        };
        assert!(
            color([0.0; 4]).iter().all(|v| *v > 250),
            "paper stays white"
        );
        // A rich red is darker on screen than the plain arithmetic makes it.
        let red = color([0.0, 100.0, 100.0, 10.0]);
        assert!(
            (150..225).contains(&red[0]) && red[1] < 60 && red[2] < 60,
            "{red:?}"
        );
    }
}
