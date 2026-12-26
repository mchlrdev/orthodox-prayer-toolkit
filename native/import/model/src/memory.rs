//! Whether to load at all. "Free memory" says little on macOS (it compresses
//! and reclaims), so the check is: the machine is big enough for the model at
//! all, and the system is not already in trouble.

use std::path::Path;

/// What the rest of the system needs beside the weights.
const BESIDE: u64 = 2_000_000_000;

#[cfg(target_os = "macos")]
fn under_pressure(_size: u64, _system: &sysinfo::System) -> bool {
    let mut level: libc::c_int = 0;
    let mut len = std::mem::size_of::<libc::c_int>();
    // SAFETY: a fixed name, an out value of the size passed, nothing written by us.
    let read = unsafe {
        libc::sysctlbyname(
            c"kern.memorystatus_vm_pressure_level".as_ptr(),
            (&raw mut level).cast(),
            &raw mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    // 1 normal, 2 warning, 4 critical.
    read == 0 && level >= 4
}

#[cfg(not(target_os = "macos"))]
fn under_pressure(size: u64, system: &sysinfo::System) -> bool {
    let available = system.available_memory();
    // 0: the system does not say.
    available != 0 && available < size
}

pub fn check(model: &Path) -> Result<(), String> {
    let size = std::fs::metadata(model)
        .map_err(|_| "The model file is missing".to_string())?
        .len();
    let mut system = sysinfo::System::new();
    system.refresh_memory();
    let total = system.total_memory();
    if total != 0 && total < size + BESIDE {
        return Err(format!(
            "This computer has too little memory for the model ({:.0} GB).",
            total as f64 / f64::from(1 << 30)
        ));
    }
    if under_pressure(size, &system) {
        return Err("Not enough free memory for the model. Close other apps and try again.".into());
    }
    Ok(())
}
