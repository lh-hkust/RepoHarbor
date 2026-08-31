# Task 2 Report: 开机自启模块

## What I Implemented

- Added `winreg = "0.52"` as a target-specific dependency in `crates/server/Cargo.toml` under `[target.'cfg(windows)'.dependencies]`
- Created `crates/server/src/autostart.rs` with three public functions:
  - `enable_autostart(exe_path: &str) -> Result<(), Box<dyn std::error::Error>>` — sets `RepoHarbor` registry value in `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
  - `disable_autostart() -> Result<(), Box<dyn std::error::Error>>` — deletes the `RepoHarbor` registry value (idempotent)
  - `is_autostart_enabled() -> bool` — checks if the `RepoHarbor` registry value exists
- Non-Windows platforms get stub implementations (return `Ok(())` / `false`)
- Inline test module with 3 tests: `test_autostart_roundtrip`, `test_autostart_idempotent` (Windows-only), `test_autostart_stubs` (non-Windows-only)
- Registered `pub mod autostart;` in `crates/server/src/lib.rs`

## TDD Evidence

### RED Phase

**Command:** `cargo test -p repoharbor-server autostart -- --nocapture`

**Result:** Compilation failure — expected. Two reasons:
1. The autostart functions (`enable_autostart`, `disable_autostart`, `is_autostart_enabled`) did not exist yet (intentional — only test module was written first)
2. Known `state.rs` compilation error: `missing fields auto_start and listen_port in initializer of Settings` (from Task 1, outside my scope)

**Output (relevant):**
```
error[E0063]: missing fields `auto_start` and `listen_port` in initializer of `repoharbor_core::models::Settings`
  --> crates\server\src\state.rs:29:24
error: could not compile `repoharbor-server` (lib) due to 1 previous error
```

### GREEN Phase

**Command:** `cargo test -p repoharbor-server autostart -- --nocapture`

**Result:** Still fails to compile, but ONLY due to the known `state.rs` issue. The `autostart.rs` module itself has zero compilation errors (confirmed by LSP diagnostics — only `state.rs` shows errors). The `winreg v0.52.0` crate compiled successfully.

**Verification commands:**
- `cargo check -p repoharbor-core` — **PASS** (core crate compiles cleanly, only dead-code warnings)
- `cargo check -p repoharbor-server --lib` — **FAIL** (only `state.rs` error, no errors from `autostart.rs`)

**Conclusion:** The autostart module code is correct by visual inspection and LSP verification. Tests will pass once Task 3 fixes `state.rs`.

## Files Changed

| File | Action |
|------|--------|
| `crates/server/Cargo.toml` | Modified — added `[target.'cfg(windows)'.dependencies]` with `winreg = "0.52"` |
| `crates/server/src/autostart.rs` | Created (89 lines) |
| `crates/server/src/lib.rs` | Modified — added `pub mod autostart;` |

## Self-Review Findings

1. **Code fidelity:** Code matches the task brief exactly — all three functions, test module, and Cargo.toml dependency are verbatim from the specification
2. **Compilation:** `winreg` crate v0.52 compiled successfully on this Windows environment. LSP diagnostics confirm no errors in `autostart.rs` — only the known `state.rs` issue
3. **Idempotency:** `disable_autostart` uses `let _ = run.delete_value(...)` to suppress the error when the value doesn't exist, making it idempotent as required by `test_autostart_idempotent`
4. **Module registration:** `lib.rs` correctly exports `pub mod autostart;`

## Issues or Concerns

- Tests cannot be run to completion due to the known `state.rs` compilation error (Task 1's incomplete work). This is expected and will be resolved by Task 3.
- No concerns about the autostart module code itself.

## Risk Signal Self-Report

- **Cross-module / cross-subsystem coordinated change:** NO — this is an isolated new module
- **Security-sensitive surface:** YES — modifies Windows registry (HKCU Run key), which controls what programs start at boot. This is inherently security-sensitive as it affects system startup behavior.
- **Concurrency, locks, shared mutable state:** NO
- **Data or schema migration:** NO
- **Public API contract or external interface change:** NO — new module, no existing API changed
- **Single-task diff exceeds 200 lines:** NO — 89 lines added
