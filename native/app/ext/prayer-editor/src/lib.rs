//! The editor's text surface: the typesetting kernel (`prayer-typeset`) behind
//! an nsh component. TSX uses it through `PrayerEditor.tsx`.

mod aim;
pub mod buffer;
#[cfg(target_os = "macos")]
mod dead_keys;
pub mod events;
pub mod model;
pub mod paint;
pub mod paper;
mod plate;
mod print;
pub mod protocol;
pub mod spell;
#[cfg(target_os = "macos")]
mod spell_mac;
mod typing;
mod view;

use nsh_core::prelude::*;

/// What TSX imports from `prayer-editor`.
#[native_module("prayer-editor")]
fn native(registry: &mut Registry) {
    if view::timing() {
        eprintln!("TIMING host {} t {:.1}", std::process::id(), view::epoch_ms());
    }
    // Reading the system's fonts takes a moment: not on the first frame.
    std::thread::spawn(view::fonts);
    registry.register::<view::PrayerSurface>();
    registry.register::<print::PrintSurface>();
    registry.module::<print::PrintTypefaces>();
}
