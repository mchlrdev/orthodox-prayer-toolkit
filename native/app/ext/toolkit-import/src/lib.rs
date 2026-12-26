//! Import, the native half: the two helper processes (reading foreign files,
//! the Built-in model), the downloaded files they need and the web pages the
//! user names. Everything that decides what text means is TypeScript
//! (`packages/import`); the helpers and stores are crates of `native/import`.

mod model;
mod packs;
mod places;
mod read;
mod web;

use nsh_core::prelude::*;

/// What TSX imports from `toolkit-import`.
#[native_module("toolkit-import")]
fn native(registry: &mut Registry) {
    registry
        .module::<web::Web>()
        .module::<places::Places>()
        .class::<read::ReadJob>()
        .class::<model::ModelProcess>()
        .class::<packs::PackStore>();
}
