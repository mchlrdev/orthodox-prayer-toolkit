//! Text as the Electron app draws it. Its Chromium renders with grayscale
//! antialiasing (Mantine's `-webkit-font-smoothing: antialiased`); nsh has
//! that for its views (`antialiased`) but not for canvas text, which the
//! Prayer text is drawn with. macOS's own switch covers both.

use nsh_core::prelude::*;

/// How the app's text is smoothed.
#[module]
pub struct Glyphs;

#[module]
impl Glyphs {
    /// Turns macOS's stroke thickening off for this app. Call before the
    /// first text is drawn. Does nothing elsewhere.
    pub fn grayscale() {
        #[cfg(target_os = "macos")]
        {
            use objc2_core_foundation::{
                CFNumber, CFPreferencesSetAppValue, CFString, kCFPreferencesCurrentApplication,
            };
            let key = CFString::from_static_str("AppleFontSmoothing");
            let off = CFNumber::new_i32(0);
            // SAFETY: a number is a property list value; the constant is set by
            // CoreFoundation before any code of this process runs.
            unsafe { CFPreferencesSetAppValue(&key, Some(&off), kCFPreferencesCurrentApplication) };
        }
    }
}
