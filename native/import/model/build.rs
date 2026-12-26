//! llama.cpp's Metal code asks `@available`, which is a function of clang's
//! runtime once the build's oldest macOS is older than the SDK. rustc links
//! without it.

use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let dir = Command::new("clang")
        .arg("--print-resource-dir")
        .output()
        .expect("clang builds llama.cpp, so it is there");
    let dir = String::from_utf8(dir.stdout).expect("a path");
    println!("cargo:rustc-link-search=native={}/lib/darwin", dir.trim());
    println!("cargo:rustc-link-lib=static=clang_rt.osx");
}
