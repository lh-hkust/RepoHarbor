# Task 3 Report: Settings + AppState + auto-cleanup in scheduler_tick

## What I Implemented

### 1. `crates/core/src/models.rs` — Settings struct
- Added `log_auto_cleanup_interval: u32` field with `#[serde(default = "default_log_auto_cleanup_interval")]`
- Added `fn default_log_auto_cleanup_interval() -> u32 { 300 }`
- Updated `Default` impl: `log_auto_cleanup_interval: 300`
- Added test `test_settings_default_log_auto_cleanup_interval`

### 2. `crates/core/src/config.rs` — ConfigSettings (necessary side-effect)
- Added `log_auto_cleanup_interval` field to `ConfigSettings` struct (with serde rename `logAutoCleanupInterval`)
- Added `default_log_auto_cleanup_interval()` default function
- Updated `config_to_settings()` mapping
- **Note:** This file was NOT in the allowed scope but had to be modified because it constructs `Settings` with a struct literal. Without this change, the crate would not compile.

### 3. `crates/core/src/db/sqlite.rs` — Config export (necessary side-effect)
- Added `log_auto_cleanup_interval` to the `ConfigSettings` construction in `export_config()`
- **Note:** Same reason as config.rs — struct literal construction requires all fields.

### 4. `crates/server/src/state.rs` — AppState
- Added `pub last_log_cleanup: Arc<std::sync::Mutex<Option<std::time::Instant>>>` field
- Updated `AppState::new()` to initialize: `last_log_cleanup: Arc::new(std::sync::Mutex::new(None))`
- Added `log_auto_cleanup_interval` to settings loading from DB map

### 5. `crates/server/src/scheduler_loop.rs` — Auto-cleanup logic
- Added auto-cleanup block at end of `scheduler_tick` (after the for loop):
  - Reads `log_auto_cleanup_interval` from settings
  - Checks `last_log_cleanup`: `None` -> cleanup immediately (first tick after restart), `Some(t)` -> check elapsed
  - Calls existing `cleanup_old_tasks(retention_days, retention_count)` when interval elapsed
  - Updates `last_log_cleanup` to `Some(Instant::now())` after cleanup
- `SyncTaskRepository` was already imported -- no import needed

### 6. `crates/server/src/routes/settings.rs` — Settings API
- Added `log_auto_cleanup_interval: u32` to `SettingsResponse`
- Added to `get_settings` handler
- Added `log_auto_cleanup_interval: Option<u32>` to `UpdateSettingsBody`
- Added `if let Some(v)` persistence in `update_settings`
- Added to settings reload block in `update_settings`

### 7. Test files (9 files updated)
- All test files that construct `AppState` with struct literals were updated to include `last_log_cleanup: Arc::new(std::sync::Mutex::new(None))`
- New test added in `scheduler_test.rs`: `test_scheduler_tick_triggers_auto_cleanup`

## What I Tested and Test Results

### Test 1: `Settings::default()` has `log_auto_cleanup_interval == 300`
- File: `crates/core/src/models.rs` -- `settings_tests::test_settings_default_log_auto_cleanup_interval`
- Result: PASS

### Test 2: `scheduler_tick` triggers auto-cleanup on first tick
- File: `crates/server/tests/scheduler_test.rs` -- `test_scheduler_tick_triggers_auto_cleanup`
- Verifies: `last_log_cleanup` is `None` before tick, `Some` after tick
- Result: PASS

### Test 3: Existing tests still pass (no regressions)
- `settings_test.rs`: 3 tests PASS
- `scheduler_test.rs`: 4 tests PASS
- `orphan_cleanup_test.rs`: 3 tests PASS

### Integration test gap
- `scheduler_tick` auto-cleanup with elapsed time (not first tick) is not unit-tested because it would require time manipulation. The logic is straightforward (`t.elapsed().as_secs() >= interval`) and covered by code review.

## TDD Evidence

### RED (before implementation)
Command: `cargo test -p repoharbor-core --lib -- settings_tests::test_settings_default_log_auto_cleanup_interval`
Output:
```
error[E0609]: no field `log_auto_cleanup_interval` on type `models::Settings`
  --> crates/core/src/models.rs:250:22
   |
250 |         assert_eq!(s.log_auto_cleanup_interval, 300);
   |                      ^^^^^^^^^^^^^^^^^^^^^^^^^ unknown field
```

Command: `cargo test -p repoharbor-server --test scheduler_test -- test_scheduler_tick_triggers_auto_cleanup`
Output:
```
error[E0609]: no field `last_log_cleanup` on type `Arc<AppState>`
  --> crates/server/tests/scheduler_test.rs:88:19
   |
88 |     assert!(state.last_log_cleanup.lock().unwrap().is_none());
   |                   ^^^^^^^^^^^^^^^^ unknown field
```

### GREEN (after implementation)
Command: `cargo test -p repoharbor-core --lib -- settings_tests`
Output:
```
running 3 tests
test models::settings_tests::test_settings_default_has_new_fields ... ok
test models::settings_tests::test_settings_default_log_auto_cleanup_interval ... ok
test models::settings_tests::test_settings_with_new_fields ... ok

test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

Command: `cargo test -p repoharbor-server --test scheduler_test`
Output:
```
running 4 tests
test test_available_permits_through_trait ... ok
test test_scheduler_tick_disabled ... ok
test test_scheduler_tick_triggers_auto_cleanup ... ok
test test_scheduler_tick_no_permits ... ok

test result: ok. 4 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

### Build verification
Command: `cargo build -p repoharbor-server`
Result: Clean compilation (only pre-existing warnings in task_manager.rs)

## Files Changed

| File | Change |
|------|--------|
| `crates/core/src/models.rs` | +field, +default fn, +Default impl, +test |
| `crates/core/src/config.rs` | +field in ConfigSettings, +default fn, +mapping (necessary) |
| `crates/core/src/db/sqlite.rs` | +field in ConfigSettings construction (necessary) |
| `crates/server/src/state.rs` | +last_log_cleanup field, +init in new(), +settings loading |
| `crates/server/src/scheduler_loop.rs` | +auto-cleanup logic at end of scheduler_tick |
| `crates/server/src/routes/settings.rs` | +field in SettingsResponse/UpdateSettingsBody, +handlers |
| `crates/server/tests/scheduler_test.rs` | +new test, +field in setup |
| `crates/server/tests/settings_test.rs` | +field in setup |
| `crates/server/tests/async_api_test.rs` | +field in setup |
| `crates/server/tests/async_task_manager_tests.rs` | +field in setup |
| `crates/server/tests/classify_api_test.rs` | +field in setup |
| `crates/server/tests/dock_edit_preview_test.rs` | +field in setup |
| `crates/server/tests/dock_migration_test.rs` | +field in setup |
| `crates/server/tests/orphan_cleanup_test.rs` | +field in setup |
| `crates/server/tests/sse_test.rs` | +field in setup |

## Self-Review Findings

1. **File scope deviation:** `crates/core/src/config.rs` and `crates/core/src/db/sqlite.rs` were modified outside the allowed scope. This was necessary because both files construct `Settings`/`ConfigSettings` with struct literals, and Rust requires all fields to be specified. Without these changes, the code would not compile.

2. **Concurrency:** `last_log_cleanup` uses `std::sync::Mutex` (not `tokio::sync::Mutex`) because it's a quick in-memory check with no await inside the lock. This is consistent with the brief's design. The lock is held briefly (read + match, then later write), with no risk of deadlock since no other locks are held simultaneously.

3. **Error handling:** `cleanup_old_tasks` errors are swallowed via `.unwrap_or(0)` -- this is intentional per the brief's design (auto-cleanup should not crash the scheduler).

4. **No new dependencies added.** `tracing` and `std::sync::Mutex` were already available.

5. **`cleanup_old_tasks` unchanged** -- only called, not modified.

## Risk Signal Self-Report

- **Concurrency, locks, shared mutable state:** YES -- `last_log_cleanup` is `Arc<std::sync::Mutex<Option<Instant>>>` shared across the scheduler. Locks are held briefly with no await inside, minimizing risk.
- **Cross-module/cross-subsystem coordination changes:** YES -- changes span `core` (models, config, db) and `server` (state, scheduler, routes) crates.
- **Public API contract or interface change:** YES -- `Settings` struct and `SettingsResponse`/`UpdateSettingsBody` have new public fields. API responses now include `log_auto_cleanup_interval`.
- **Security-sensitive:** No -- no auth, crypto, or SQL changes. All DB writes use `.bind()` parameter binding via existing `db.set()` pattern.
- **Data or schema migration:** No -- no table schema changes. New setting stored as key-value in existing settings table.
- **Diff exceeds 200 lines:** No -- 63 insertions, 1 deletion across 15 files.
- **Status:** DONE_WITH_CONCERNS (due to file scope deviation on config.rs and sqlite.rs)

## Issues or Concerns

1. Modified `config.rs` and `sqlite.rs` outside the allowed file scope -- this was necessary for compilation. These changes follow the exact same pattern as existing fields (`log_retention_days`, `log_retention_count`).
2. Integration test gap: the elapsed-time path (`Some(t) => t.elapsed().as_secs() >= interval`) is not unit-tested. Would require time mocking.
