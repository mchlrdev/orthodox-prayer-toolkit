//! The environment variables that move the app's folders (`PRAYER_TOOLKIT_*`),
//! for tests and dev runs.

use std::ffi::OsString;
use std::path::Path;

/// `name` from the environment; never in a package.
pub fn var(name: &str) -> Option<OsString> {
    var_for(std::env::current_exe().ok().as_deref(), name)
}

/// Whether the program `exe` is inside a macOS package.
pub fn packaged(exe: &Path) -> bool {
    exe.to_string_lossy().contains(".app/Contents/")
}

fn var_for(exe: Option<&Path>, name: &str) -> Option<OsString> {
    if exe.is_some_and(packaged) {
        return None;
    }
    std::env::var_os(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_package_ignores_them() {
        let package = Path::new("/Applications/A B.app/Contents/MacOS/app");
        let build = Path::new("/work/target/debug/app");
        // Cargo sets this one for every test.
        let name = "CARGO_PKG_NAME";
        assert_eq!(var_for(Some(package), name), None);
        assert_eq!(var_for(Some(build), name), Some("prayer-env".into()));
        assert_eq!(var_for(None, name), Some("prayer-env".into()));
    }
}
