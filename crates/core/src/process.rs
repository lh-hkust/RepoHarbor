//! Centralized subprocess creation helpers.
//!
//! Every child process spawned by RepoHarbor goes through [`hidden_command`]
//! (or [`hidden_command_tokio`]) so that the platform-specific "no console
//! window" flag is applied in exactly one place. On Windows the server is a
//! GUI-subsystem binary (`windows_subsystem = "windows"`); without
//! `CREATE_NO_WINDOW` any console-subsystem child (cmd.exe, git.exe,
//! explorer.exe, …) flashes a black CMD window for the lifetime of the
//! child. On non-Windows platforms the helpers are transparent pass-throughs.

use std::ffi::OsStr;
use std::process::Command;

/// `CREATE_NO_WINDOW` — prevents Windows from allocating a new console
/// for the child. Defined here so callers do not need to repeat the magic
/// constant or pull in `windows-sys` just to set it.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Build a [`std::process::Command`] that never flashes a console window.
///
/// On Windows this sets `CREATE_NO_WINDOW` via
/// [`CommandExt::creation_flags`](std::os::windows::process::CommandExt::creation_flags).
/// On other platforms it returns a plain `Command`.
///
/// The program name is logged at `debug` level (arguments are intentionally
/// not logged, to avoid leaking secrets or tokens that may be passed on the
/// command line).
#[must_use]
pub fn hidden_command(program: impl AsRef<OsStr>) -> Command {
    let program = program.as_ref();
    tracing::debug!(
        program = %program.to_string_lossy(),
        "process: spawning child process"
    );
    let mut cmd = Command::new(program);
    apply_no_window(&mut cmd);
    cmd
}

/// Build a [`tokio::process::Command`] that never flashes a console window.
///
/// This is the async counterpart of [`hidden_command`]; it converts the
/// configured `std::process::Command` into a `tokio::process::Command`.
#[must_use]
pub fn hidden_command_tokio(program: impl AsRef<OsStr>) -> tokio::process::Command {
    let std_cmd = hidden_command(program);
    tokio::process::Command::from(std_cmd)
}

/// Apply the no-console-window flag to a `std::process::Command` in place.
///
/// This is intended for the rare case where a caller already holds a
/// `Command` it cannot replace (for example one returned by a third-party
/// helper) and only needs the flag applied. Prefer [`hidden_command`] for
/// new code.
#[allow(clippy::missing_panics_doc)]
pub fn apply_no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        // No console-window behavior to suppress on non-Windows.
        let _ = cmd;
    }
}

/// Apply the no-console-window flag to a `tokio::process::Command` in place.
#[allow(clippy::missing_panics_doc)]
pub fn apply_no_window_tokio(cmd: &mut tokio::process::Command) {
    #[cfg(windows)]
    {
        // tokio::process::Command provides `creation_flags` natively on
        // Windows (it does not require the std `CommandExt` trait).
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_command_returns_command_for_program() {
        let cmd = hidden_command("git");
        assert_eq!(cmd.get_program(), "git");
    }

    #[test]
    fn hidden_command_tokio_does_not_panic() {
        // tokio::process::Command does not expose get_program; we only
        // verify the helper constructs without panicking. The source-scan
        // test and end-to-end build verify correctness.
        let _cmd = hidden_command_tokio("git");
    }

    #[cfg(windows)]
    #[test]
    fn hidden_command_sets_creation_flags_on_windows() {
        // `creation_flags` is stored on the Command; there is no public
        // getter, so we rely on the helper not panicking and producing a
        // Command whose program matches. The flag is exercised end-to-end
        // by the source-scan test and manual verification.
        let cmd = hidden_command("git");
        assert_eq!(cmd.get_program(), "git");
    }

    #[test]
    fn apply_no_window_does_not_panic() {
        let mut cmd = Command::new("git");
        apply_no_window(&mut cmd);
        assert_eq!(cmd.get_program(), "git");
    }

    #[test]
    fn apply_no_window_tokio_does_not_panic() {
        let mut cmd = tokio::process::Command::new("git");
        apply_no_window_tokio(&mut cmd);
    }
}
