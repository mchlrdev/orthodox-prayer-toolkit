//! What keeps a helper process from doing harm: a memory watchdog, its end
//! when the app lets go of it, and on macOS a sandbox without network or
//! programs and, on request, without writing outside one folder.

use std::path::Path;
use std::time::Duration;

/// Exit status when the memory limit was hit.
pub const OUT_OF_MEMORY: i32 = 3;

/// Ends the process when it grows beyond `limit` bytes.
pub fn watch_memory(limit: usize) {
    std::thread::spawn(move || {
        loop {
            if memory_stats::memory_stats().is_some_and(|m| m.physical_mem > limit) {
                std::process::exit(OUT_OF_MEMORY);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    });
}

/// The app holds stdin open while it wants the result.
pub fn exit_when_abandoned() {
    std::thread::spawn(|| {
        let _ = std::io::copy(&mut std::io::stdin().lock(), &mut std::io::sink());
        std::process::exit(0);
    });
}

/// What a confined process may write.
pub enum Writes<'a> {
    Nothing,
    /// Only below this folder.
    Within(&'a Path),
    /// Anywhere (the model: Metal keeps its compiled shaders in caches).
    Anywhere,
}

#[cfg(target_os = "macos")]
pub fn sandbox(writes: Writes<'_>) -> Result<(), String> {
    use std::ffi::{CStr, CString, c_char, c_int};

    unsafe extern "C" {
        fn sandbox_init(profile: *const c_char, flags: u64, error: *mut *mut c_char) -> c_int;
        fn sandbox_free_error(error: *mut c_char);
    }

    let mut profile = String::from("(version 1)(allow default)(deny network*)(deny process-exec*)(deny process-fork)");
    if !matches!(writes, Writes::Anywhere) {
        profile.push_str("(deny file-write*)(allow file-write-data (literal \"/dev/null\"))");
    }
    if let Writes::Within(folder) = writes {
        let folder = folder
            .canonicalize()
            .map_err(|e| format!("No folder to write into: {e}"))?;
        let folder = folder.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"");
        profile.push_str(&format!("(allow file-write* (subpath \"{folder}\"))"));
    }
    let profile = CString::new(profile).map_err(|e| e.to_string())?;
    let mut error = std::ptr::null_mut();
    // SAFETY: a NUL-terminated profile and an out pointer for the message.
    if unsafe { sandbox_init(profile.as_ptr(), 0, &mut error) } == 0 {
        return Ok(());
    }
    // SAFETY: set by a failed `sandbox_init`, freed once.
    let message = unsafe {
        let message = if error.is_null() {
            String::new()
        } else {
            CStr::from_ptr(error).to_string_lossy().into_owned()
        };
        sandbox_free_error(error);
        message
    };
    Err(format!("The helper cannot be confined: {message}"))
}

/// Elsewhere the helpers have no network code, but nothing enforces it.
#[cfg(not(target_os = "macos"))]
pub fn sandbox(_writes: Writes<'_>) -> Result<(), String> {
    Ok(())
}
