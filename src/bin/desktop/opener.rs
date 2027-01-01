use std::path::Path;

use anyhow::{Context, Result, ensure};

#[cfg(windows)]
pub(super) fn open_in_system(path: &Path) -> Result<()> {
    use std::{os::windows::ffi::OsStrExt, ptr::null_mut};
    use windows_sys::Win32::{
        System::Com::{
            COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize,
        },
        UI::{
            Shell::{SE_ERR_NOASSOC, ShellExecuteW},
            WindowsAndMessaging::SW_SHOWNORMAL,
        },
    };

    let path = dunce::simplified(path);
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    // Initialize COM for shell extensions on this worker thread. The path
    // stays null-terminated and alive until ShellExecuteW returns.
    let result = unsafe {
        let initialized = CoInitializeEx(
            std::ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        );
        ensure!(
            initialized >= 0,
            "Could not initialize the Windows file opener (0x{initialized:08x})"
        );
        let result = ShellExecuteW(
            null_mut(),
            std::ptr::null(),
            wide.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        );
        CoUninitialize();
        result as usize
    };
    if result == SE_ERR_NOASSOC as usize && path.extension().is_some_and(|ext| ext == "md") {
        std::process::Command::new("notepad.exe")
            .arg(path)
            .spawn()
            .context("Could not open the Markdown file")?;
        return Ok(());
    }
    ensure!(
        result > 32,
        "Windows could not open the session source (code {result})"
    );
    Ok(())
}

#[cfg(not(windows))]
pub(super) fn open_in_system(path: &Path) -> Result<()> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let output = std::process::Command::new(opener)
        .arg(path)
        .output()
        .context("Could not start the system file opener")?;
    ensure!(
        output.status.success(),
        "Could not open the session source: {}",
        String::from_utf8_lossy(&output.stderr).trim()
    );
    Ok(())
}
