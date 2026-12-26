//! The grey plate under the pointer: one view behind the rows, clipped to the
//! hovered one, so its way from row to row is a transition, which the system's
//! Reduce Motion drops. The row of the caret has a plate of its own.

use nsh_base::theme;
use nsh_core::Color;
use nsh_core::element::Spring;
use nsh_core::geometry::Percentage;
use nsh_core::prelude::*;
use nsh_core::{ClipInset, Corners, Points};

/// The corners of a row's plate.
pub(crate) const RADIUS: f32 = 10.0;

/// As the lists' highlight (`ui/motion.ts`, the fast spring).
const SPRING: (f32, f32) = (6170.0, 157.0);

/// Where the plate is, in the scrolled content, and how it got there.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub(crate) struct Plate {
    pub left: f32,
    pub width: f32,
    pub top: f32,
    pub height: f32,
    pub shown: bool,
    /// It comes from where it was; otherwise it is here at once.
    pub travels: bool,
}

impl Plate {
    fn clip(&self) -> ClipInset {
        let mut clip = ClipInset::new();
        // The right and bottom edges count from the near side: the plate's place
        // does not depend on how large the content is.
        clip.offsets.left = Points(self.left);
        clip.offsets.top = Points(self.top);
        clip.offsets.right = Points(-(self.left + self.width));
        clip.offsets.bottom = Points(-(self.top + self.height));
        clip.fractions.right = Percentage(1.0);
        clip.fractions.bottom = Percentage(1.0);
        let r = Points(RADIUS);
        clip.radii = Corners {
            top_left: r,
            top_right: r,
            bottom_right: r,
            bottom_left: r,
        };
        clip
    }
}

/// The theme color `name` laid over the card the text lies on, as one opaque
/// color: where two plates of it cross, nothing gets darker.
pub(crate) fn on_card(name: &str) -> AdaptiveColor {
    let theme = theme();
    let (Some(top), Some(card)) = (theme.color(name), theme.color("card")) else {
        return AdaptiveColor::TRANSPARENT;
    };
    AdaptiveColor {
        light: AdaptiveColor::from(over(Color::from(top.light), Color::from(card.light))).light,
        dark: AdaptiveColor::from(over(Color::from(top.dark), Color::from(card.dark))).light,
    }
}

/// `top` over the opaque `ground`.
fn over(top: Color, ground: Color) -> Color {
    let alpha = (top.0 & 0xff) as f32 / 255.0;
    let channel = |shift: u32| {
        let (t, g) = ((top.0 >> shift) & 0xff, (ground.0 >> shift) & 0xff);
        ((t as f32 * alpha + g as f32 * (1.0 - alpha)).round() as u32) << shift
    };
    Color(channel(24) | channel(16) | channel(8) | 0xff)
}

/// The plate's view, the size of the content.
pub(crate) fn view_of(plate: Memo<Plate>) -> impl IntoElement {
    view()
        .absolute()
        .inset_0()
        .pointer_events(PointerEvents::None)
        .bg(|| on_card("hover"))
        .clip_path(move || plate.get().clip())
        .opacity(move || if plate.get().shown { 1.0_f32 } else { 0.0 })
        .transition_opacity()
        .style_when(move || plate.get().travels, |s| s.transition_all())
        // nsh's own setting, which UI tests can turn on too.
        .style_when(reduce_motion, |s| s.transition_none())
        .ease_spring(Spring {
            stiffness: SPRING.0,
            damping: SPRING.1,
            ..Spring::default()
        })
        .test_id("hover-plate")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_color_over_the_card_is_opaque_and_between_them() {
        assert_eq!(
            over(Color(0x0000_000a), Color(0xffff_ffff)),
            Color(0xf5f5_f5ff)
        );
        assert_eq!(
            over(Color(0xffff_ff0f), Color(0x1c1c_1eff)),
            Color(0x2929_2bff)
        );
    }

    #[test]
    fn the_clip_leaves_the_row() {
        let plate = Plate {
            left: 10.0,
            width: 100.0,
            top: 40.0,
            height: 30.0,
            ..Plate::default()
        };
        let size = nsh_core::geometry::size(Points(500.0), Points(900.0));
        let (bounds, _) = plate.clip().resolve(size);
        assert_eq!(
            (
                bounds.origin.x,
                bounds.origin.y,
                bounds.size.width,
                bounds.size.height
            ),
            (Points(10.0), Points(40.0), Points(100.0), Points(30.0))
        );
    }
}
