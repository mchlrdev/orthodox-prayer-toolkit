//! Tesseract and Leptonica as static libraries from pinned sources: no system
//! library, no image libraries, no legacy engine, no network code. The sources
//! are fetched once into OUT_DIR (or taken from PRAYER_OCR_SOURCES) and
//! checked against their hashes.

use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use sha2::{Digest, Sha256};

struct Source {
    file: &'static str,
    url: &'static str,
    sha256: &'static str,
    dir: &'static str,
}

/// BSD-2-Clause.
const LEPTONICA: Source = Source {
    file: "leptonica-1.87.0.tar.gz",
    url: "https://github.com/DanBloomberg/leptonica/archive/refs/tags/1.87.0.tar.gz",
    sha256: "fa2b40c5caea96d1bb93a97486262aed8731b69ce25a84a6bf5d25323e33f631",
    dir: "leptonica-1.87.0",
};

/// Apache-2.0.
const TESSERACT: Source = Source {
    file: "tesseract-5.5.6.tar.gz",
    url: "https://github.com/tesseract-ocr/tesseract/archive/refs/tags/5.5.6.tar.gz",
    sha256: "0344a7f4dee60cb59aa3898537db71e704657e7ed5d1ab3d4abf21f15c8a6cdd",
    dir: "tesseract-5.5.6",
};

fn unpack(source: &Source, out: &Path) -> PathBuf {
    let dir = out.join(source.dir);
    if dir.join("CMakeLists.txt").exists() {
        return dir;
    }
    let archive = match env::var_os("PRAYER_OCR_SOURCES") {
        Some(folder) => PathBuf::from(folder).join(source.file),
        None => {
            let file = out.join(source.file);
            run(Command::new("curl")
                .args(["-sSfL", "--retry", "3", "-o"])
                .arg(&file)
                .arg(source.url));
            file
        }
    };
    let bytes = fs::read(&archive).unwrap_or_else(|e| panic!("{}: {e}", archive.display()));
    let hash: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(hash, source.sha256, "{} does not match its hash", source.file);
    run(Command::new("tar").arg("-xzf").arg(&archive).arg("-C").arg(out));
    dir
}

fn run(command: &mut Command) {
    let status = command.status().unwrap_or_else(|e| panic!("{command:?}: {e}"));
    assert!(status.success(), "{command:?} failed");
}

fn cmake(source: &Path, out: &Path, options: &[(&str, &str)]) -> PathBuf {
    let mut config = cmake::Config::new(source);
    config
        .out_dir(out)
        .profile("Release")
        .define("BUILD_SHARED_LIBS", "OFF")
        .define("SW_BUILD", "OFF");
    for (key, value) in options {
        config.define(key, value);
    }
    config.build()
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=shim/ocr.cpp");
    println!("cargo:rerun-if-env-changed=PRAYER_OCR_SOURCES");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());

    let leptonica = cmake(
        &unpack(&LEPTONICA, &out),
        &out.join("leptonica"),
        &[
            ("BUILD_PROG", "OFF"),
            ("ENABLE_ZLIB", "OFF"),
            ("ENABLE_PNG", "OFF"),
            ("ENABLE_GIF", "OFF"),
            ("ENABLE_JPEG", "OFF"),
            ("ENABLE_TIFF", "OFF"),
            ("ENABLE_WEBP", "OFF"),
            ("ENABLE_OPENJPEG", "OFF"),
        ],
    );
    let leptonica_cmake = leptonica.join("lib/cmake/leptonica");
    let tesseract = cmake(
        &unpack(&TESSERACT, &out),
        &out.join("tesseract"),
        &[
            ("Leptonica_DIR", leptonica_cmake.to_str().unwrap()),
            ("BUILD_TRAINING_TOOLS", "OFF"),
            ("BUILD_TESTS", "OFF"),
            ("DISABLE_LEGACY_ENGINE", "ON"),
            ("OPENMP_BUILD", "OFF"),
            ("DISABLE_CURL", "ON"),
            ("DISABLE_ARCHIVE", "ON"),
            ("DISABLE_TIFF", "ON"),
            // Its configure step runs a program to ask Leptonica for TIFF, which
            // a cross build (Intel on Apple silicon) cannot; the answer is no.
            ("LEPT_TIFF_RESULT", "1"),
            ("LEPT_TIFF_RESULT__TRYRUN_OUTPUT", ""),
            ("GRAPHICS_DISABLED", "ON"),
            ("INSTALL_CONFIGS", "OFF"),
        ],
    );

    cc::Build::new()
        .cpp(true)
        .std("c++17")
        .warnings(false)
        .include(tesseract.join("include"))
        .include(leptonica.join("include"))
        .file("shim/ocr.cpp")
        .compile("prayer_ocr_shim");

    for root in [&tesseract, &leptonica] {
        println!("cargo:rustc-link-search=native={}", root.join("lib").display());
    }
    // The shim first: it needs the two after it.
    println!("cargo:rustc-link-lib=static=prayer_ocr_shim");
    let windows = env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    for (root, name) in [(&tesseract, "tesseract"), (&leptonica, "leptonica")] {
        // MSVC appends the version to the file name.
        let lib = fs::read_dir(root.join("lib"))
            .ok()
            .and_then(|dir| {
                dir.flatten()
                    .filter_map(|e| e.path().file_stem()?.to_str().map(str::to_string))
                    .find(|stem| stem.trim_start_matches("lib").starts_with(name))
            })
            .unwrap_or_else(|| panic!("no {name} library"));
        let lib = if windows {
            lib
        } else {
            lib.trim_start_matches("lib").to_string()
        };
        println!("cargo:rustc-link-lib=static={lib}");
    }
}
