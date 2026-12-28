//! Source-scan regression test: no direct `Command::new(` calls outside
//! the centralized process helper.
//!
//! Every child process RepoHarbor spawns must go through
//! [`repoharbor_core::process::hidden_command`] (or its tokio counterpart),
//! which sets `CREATE_NO_WINDOW` on Windows so a console window never
//! flashes. This test recursively scans `crates/server/src` and
//! `crates/core/src` for direct `Command::new(` calls and fails if any are
//! found outside the helper module itself.
//!
//! The whitelist below lists every permitted exception with a reason.
//! Add to it only when a genuine exception is justified (for example a
//! third-party macro that expands to `Command::new` inside a generated
//! file), and always include a comment explaining why the helper cannot
//! be used.

use std::fs;
use std::path::{Path, PathBuf};

/// The helper module that defines `hidden_command`, relative to the workspace
/// root with forward slashes. Direct `Command::new` calls inside this file are
/// the intended centralization point.
const HELPER_MODULE: &str = "crates/core/src/process.rs";

/// Per-file whitelist of direct `Command::new(` occurrences that are
/// permitted. Each entry is `(relative_path, reason)`.
///
/// As of this writing there are **no** exceptions — all spawn sites use the
/// helper. If a future change adds a justified exception, add it here with
/// a clear reason.
fn whitelist() -> Vec<(&'static str, &'static str)> {
    vec![
        // (relative_path, reason)
        // No exceptions currently — all spawns go through hidden_command.
    ]
}

fn is_whitelisted(rel_path: &str, whitelist: &[(&str, &str)]) -> bool {
    whitelist.iter().any(|(p, _)| *p == rel_path)
}

/// Recursively collect all `.rs` files under `dir`.
fn collect_rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_rust_files(&path, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
            out.push(path);
        }
    }
}

#[test]
fn no_direct_command_new_outside_helper() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    // Scan crates/server/src and crates/core/src from the core crate's
    // manifest dir (workspace root is two levels up).
    let workspace_root = manifest_dir
        .parent()
        .and_then(Path::parent)
        .expect("failed to resolve workspace root");

    let scan_dirs = [
        workspace_root.join("crates").join("server").join("src"),
        workspace_root.join("crates").join("core").join("src"),
    ];

    let whitelist = whitelist();
    let mut violations: Vec<String> = Vec::new();

    for scan_dir in &scan_dirs {
        let mut files = Vec::new();
        collect_rust_files(scan_dir, &mut files);
        for file in &files {
            let rel_path = file
                .strip_prefix(workspace_root)
                .unwrap_or(file)
                .to_string_lossy()
                .replace('\\', "/");

            // The helper module itself is allowed to call Command::new.
            if rel_path == HELPER_MODULE {
                continue;
            }

            if is_whitelisted(&rel_path, &whitelist) {
                continue;
            }

            let Ok(content) = fs::read_to_string(file) else {
                continue;
            };
            for (line_no, line) in content.lines().enumerate() {
                // Look for `Command::new(` — covers both
                // `std::process::Command::new(` and `tokio::process::Command::new(`.
                if line.contains("Command::new(") {
                    violations.push(format!("{}:{}: {}", rel_path, line_no + 1, line.trim()));
                }
            }
        }
    }

    if !violations.is_empty() {
        panic!(
            "found direct Command::new( calls outside the process helper. \
             All child processes must be created via \
             repoharbor_core::process::hidden_command or \
             hidden_command_tokio to ensure CREATE_NO_WINDOW is set on \
             Windows. Violations:\n  - {}\n\
             If a call is a justified exception, add it to the whitelist in \
             this test with a reason.",
            violations.join("\n  - ")
        );
    }
}
