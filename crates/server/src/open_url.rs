//! Open a URL in the default browser without flashing a console window.
//!
//! On Windows the `webbrowser` crate resolves the default browser via
//! `AssocQueryStringW` and spawns it with `Command::spawn`. When the
//! resolved command line is `cmd.exe /c start …` (which some browsers or
//! system configurations register for the `http` protocol), spawning
//! `cmd.exe` from a GUI-subsystem process allocates a new console that
//! flashes on screen for the lifetime of the child. To avoid that, we call
//! `ShellExecuteW` directly — the canonical Windows API for "open this URL
//! in the user's default handler" — which never creates a console.
//!
//! On non-Windows platforms we delegate to `webbrowser`, which uses the
//! platform's standard `open`/`xdg-open` and has no console-window issue.

#[cfg(target_os = "windows")]
pub fn open_url(url: &str) -> Result<(), OpenUrlError> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{SHOW_WINDOW_CMD, SW_SHOWNORMAL};

    /// `ShellExecuteW` returns an `HINSTANCE`; when cast to `i32` the value
    /// is <= 32 on error, per the Win32 documentation.
    const SHELL_EXECUTE_ERROR_THRESHOLD: i32 = 32;

    fn wide(s: &str) -> Vec<u16> {
        OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    let verb = wide("open");
    let file = wide(url);
    let result: *mut core::ffi::c_void = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL as SHOW_WINDOW_CMD,
        )
    };
    // `ShellExecuteW` returns an HINSTANCE; values <= 32 (as an i32) indicate
    // an error per the Win32 documentation.
    let code = result as i32;
    if code <= SHELL_EXECUTE_ERROR_THRESHOLD {
        tracing::warn!(url = %url, error_code = code, "open_url: shell_execute failed");
        return Err(OpenUrlError::ShellExecuteFailed(code));
    }
    tracing::debug!(url = %url, "open_url: shell_execute succeeded");
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn open_url(url: &str) -> Result<(), OpenUrlError> {
    webbrowser::open(url).map_err(OpenUrlError::Webbrowser)
}

/// Error returned by [`open_url`].
#[derive(Debug)]
pub enum OpenUrlError {
    /// `ShellExecuteW` returned an error code (<= 32).
    #[cfg(target_os = "windows")]
    ShellExecuteFailed(i32),
    /// `webbrowser` returned an error (non-Windows platforms).
    #[cfg(not(target_os = "windows"))]
    Webbrowser(webbrowser::Error),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_url_error_is_debug() {
        // Compile-time check that the error type implements Debug.
        #[cfg(target_os = "windows")]
        let err = OpenUrlError::ShellExecuteFailed(2);
        #[cfg(not(target_os = "windows"))]
        let err = OpenUrlError::Webbrowser(webbrowser::Error::other("test"));
        assert!(!format!("{:?}", err).is_empty());
    }
}
