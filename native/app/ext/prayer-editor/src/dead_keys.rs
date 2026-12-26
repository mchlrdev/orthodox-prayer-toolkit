//! Dead keys such as the German ´ ^ ` and the Greek polytonic ones.
//! nsh 0.11 hands a dead key to the input method only if it still names a
//! letter without modifiers (the U.S. layout's Option+E). These name none, so
//! the accent was lost; this hands them over itself.

use std::ptr::{self, NonNull};

use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags};
use objc2_foundation::NSArray;

/// Watches the app's key presses while it lives.
pub struct DeadKeys(Retained<AnyObject>);

impl DeadKeys {
    /// `wants`: the surface has the keyboard and is not composing already
    /// (then nsh hands every key over itself).
    pub fn watch(wants: impl Fn() -> bool + 'static) -> Option<Self> {
        let block = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
            // SAFETY: AppKit passes a live event to the monitor.
            let seen = unsafe { event.as_ref() };
            if is_dead_key(seen) && wants() && hand_over(seen) {
                ptr::null_mut()
            } else {
                event.as_ptr()
            }
        });
        // SAFETY: the handler returns the event it got, or null (consumed).
        let monitor = unsafe {
            NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &block)
        };
        monitor.map(Self)
    }
}

impl Drop for DeadKeys {
    fn drop(&mut self) {
        // SAFETY: a monitor `addLocalMonitorForEventsMatchingMask` returned.
        unsafe { NSEvent::removeMonitor(&self.0) };
    }
}

fn is_dead_key(event: &NSEvent) -> bool {
    let held = NSEventModifierFlags::Command | NSEventModifierFlags::Control;
    !event.modifierFlags().intersects(held)
        && event.characters().is_some_and(|c| c.length() == 0)
        && event
            .charactersIgnoringModifiers()
            .is_some_and(|c| c.length() == 0)
}

/// Lets the focused view's input method read the key, as a text view does.
fn hand_over(event: &NSEvent) -> bool {
    let Some(responder) = MainThreadMarker::new()
        .and_then(|mtm| event.window(mtm))
        .and_then(|window| window.firstResponder())
    else {
        return false;
    };
    responder.interpretKeyEvents(&NSArray::from_slice(&[event]));
    true
}
