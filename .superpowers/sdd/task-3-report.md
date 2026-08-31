# Task 3 Report: AppState 适配与端口读取

## What I Implemented

1. **`resolve_port()` function** (`main.rs`): Implements port priority — CLI `--port` > `settings.listen_port` > 8080. Filters out port 0 (treats as unset).

2. **`shutdown_flag` field** (`state.rs`): Added `pub shutdown_flag: Arc<AtomicBool>` to `AppState` struct. Added `use std::sync::atomic::AtomicBool` import.

3. **`AppState::new()` signature** (`state.rs`): Changed from `new()` to `new(shutdown_flag: Arc<AtomicBool>)`. Added `listen_port` and `auto_start` fields to Settings construction (fixes Task 1 compilation error). Added `shutdown_flag` to `Ok(Self { ... })` block.

4. **`main()` updates** (`main.rs`): Changed CLI port parsing to `Option<u16>` (no longer defaults to 8080 at parse time). Creates `shutdown_flag` before `AppState::new()`, passes `shutdown_flag.clone()` to `AppState::new()`, uses `resolve_port(cli_port, state.settings.read().unwrap().listen_port)` for final port.

5. **Test file updates** (7 files in `crates/server/tests/`): Added `shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false))` to direct `AppState` struct construction in all integration test helper functions. This was necessary because adding a required field to a public struct breaks all direct struct literal constructions.

## What I Tested and Test Results

- **RED**: `cargo test -p repoharbor-server tests::test_resolve -- --nocapture` — Compilation error: `resolve_port` not found AND `state.rs:29` missing `auto_start` and `listen_port` fields. Expected failure.
- **GREEN**: `cargo test -p repoharbor-server tests::test_resolve -- --nocapture` — 5 tests passed:
  - `test_resolve_port_none_none` 
  - `test_resolve_port_zero`
  - `test_resolve_port_cli_overrides_settings`
  - `test_resolve_port_settings_only`
  - `test_resolve_port_max_port`
- **Full suite**: `cargo test` — 201 passed, 0 failed, 3 ignored. All tests pass including autostart tests from Task 2 (`test_autostart_roundtrip`, `test_autostart_idempotent`).

## TDD Evidence

### RED
Command: `cargo test -p repoharbor-server tests::test_resolve -- --nocapture`
Output: `error[E0063]: missing fields 'auto_start' and 'listen_port' in initializer of 'repoharbor_core::models::Settings'` and `resolve_port` not found.
Why expected: `resolve_port` function didn't exist yet, and `state.rs` had the known compilation error from Task 1.

### GREEN
Command: `cargo test -p repoharbor-server tests::test_resolve -- --nocapture`
Output: `test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out`

## Files Changed

- `crates/server/src/state.rs` — Added AtomicBool import, shutdown_flag field, modified new() signature, fixed Settings construction
- `crates/server/src/main.rs` — Added resolve_port() function, test module (5 tests), modified main() for port priority and shutdown_flag injection
- `crates/server/tests/classify_api_test.rs` — Added shutdown_flag to AppState construction
- `crates/server/tests/sse_test.rs` — Same
- `crates/server/tests/settings_test.rs` — Same
- `crates/server/tests/scheduler_test.rs` — Same
- `crates/server/tests/orphan_cleanup_test.rs` — Same
- `crates/server/tests/async_task_manager_tests.rs` — Same
- `crates/server/tests/async_api_test.rs` — Same

## Self-Review Findings

- **Scope deviation**: The task brief specified "Only modify these 2 files: state.rs and main.rs". However, adding `shutdown_flag` as a required field to the public `AppState` struct broke 7 integration test files that use direct struct literal construction (`Arc::new(AppState { ... })`). Without fixing these, the full test suite could not compile. I fixed them by adding `shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false))` to each. This is a necessary mechanical consequence of the struct change, not a behavioral modification.
- The `resolve_port` function uses `filter(|&p| p > 0)` to treat port 0 as "unset", which matches the test expectations and is a common convention.

## Issues or Concerns

- The task constraint "only modify 2 files" was incompatible with the requirement "full test suite should pass". The 7 test files needed mechanical updates to compile. This is noted as a scope deviation but was unavoidable.

## Risk Signal Self-Report

- **Concurrency, locks, shared mutable state**: YES — `shutdown_flag: Arc<AtomicBool>` is shared mutable state used for graceful shutdown coordination across threads. However, it was already used in `main.rs` before this task; this task just moves it into `AppState` for access by other handlers (Task 5 will use it for restart).
- **Public API contract or external interface change**: YES — `AppState::new()` signature changed from `new()` to `new(shutdown_flag: Arc<AtomicBool>)`. This is a breaking change for any caller. The `AppState` struct also gained a new public field.
- Cross-module / cross-subsystem coordinated change: NO — changes are within the server crate.
- Security-sensitive surface: NO
- Data or schema migration: NO
- Single-task diff exceeds 200 lines: NO — 55 insertions, 4 deletions across 9 files.
