//! What nsh's TSX modules do not offer and the Library needs: symlink-aware
//! paths, writes that never leave half a file, creating without overwriting,
//! and watching the Library folder. Path confinement itself stays in TSX
//! (`src/platform/libraryFs.ts`), which asks `realPath` here.

mod files;
mod glyphs;
mod recovery;
mod watch;

use nsh_core::prelude::*;

/// What TSX imports from `toolkit-native`.
#[native_module("toolkit-native")]
fn native(registry: &mut Registry) {
    registry
        .module::<files::Files>()
        .module::<glyphs::Glyphs>()
        .class::<watch::LibraryWatch>()
        .class::<recovery::Recovery>();
}
