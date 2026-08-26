# Task 4 Report: 后端 — API checksum_action 参数与 400 校验

## What I Implemented

1. **`resolve_checksum_action` helper function** (`crates/core/src/task_manager.rs`): Extracted the effective action resolution logic into a pure, testable function. Takes `checksum_action: Option<ChecksumAction>` and `scheduled: Option<&str>`, returns the effective action (passed action takes priority, falls back to scheduled setting).

2. **`RunningTask` struct** (`crates/core/src/task_manager.rs`): Added `checksum_action: Option<ChecksumAction>` field. Updated all three `RunningTask` construction sites (`submit`, `submit_preview`, `submit_release`) to include the new field.

3. **`TaskManager` trait** (`crates/core/src/task_manager.rs`): Updated `submit_release` signature to accept `checksum_action: Option<ChecksumAction>` as third parameter.

4. **`InMemoryTaskManager::submit_release`**: Stores `checksum_action` in `RunningTask` (cloned to avoid move) and passes it to `run_release_worker`.

5. **`run_release_worker`**: Updated signature to accept `checksum_action: Option<ChecksumAction>` and pass to `execute_release_phases`.

6. **`execute_release_phases`**: Updated signature to accept `checksum_action: Option<ChecksumAction>`. Uses `resolve_checksum_action` to determine effective action (passed action → scheduled setting fallback). Scoped the `RwLockReadGuard` in a block to avoid `Send` issues across `.await`.

7. **`SyncReleasesRequest`** (`crates/server/src/routes/releases.rs`): Added `checksum_action: Option<String>` field. Handler parses the string into `ChecksumAction`, returning `400 BadRequest` for invalid values.

8. **Scheduler** (`crates/server/src/scheduler_loop.rs`): Updated `scheduler_tick` to call `submit_release` for `item_type == "release"` items (passing `None` for `checksum_action`, falling back to scheduled setting), and `submit` for other item types.

## TDD Evidence

### RED Phase
Wrote 4 failing tests for `resolve_checksum_action`:
- `test_resolve_checksum_action_uses_passed_action_first`
- `test_resolve_checksum_action_falls_back_to_scheduled`
- `test_resolve_checksum_action_none_when_no_scheduled`
- `test_resolve_checksum_action_invalid_scheduled_falls_back_to_skip`

All failed with `error[E0425]: cannot find function 'resolve_checksum_action' in this scope` — confirming the function didn't exist yet.

### GREEN Phase
Implemented `resolve_checksum_action` function. All 4 tests passed.

### Full Suite
All 114 tests across all crates pass (0 failures).

## Files Changed

- `crates/core/src/task_manager.rs` — Added `resolve_checksum_action`, updated `RunningTask`, `TaskManager` trait, `submit_release`, `run_release_worker`, `execute_release_phases`, added 4 unit tests
- `crates/server/src/routes/releases.rs` — Added `checksum_action` to `SyncReleasesRequest`, parse with 400 validation, pass to `submit_release`
- `crates/server/src/scheduler_loop.rs` — Route release items to `submit_release`
- `crates/server/tests/async_task_manager_tests.rs` — Updated `submit_release` call to new signature

## Self-Review Findings

1. **Borrow lifetime**: Initial implementation held `RwLockReadGuard` across `.await`, causing `Send` error. Fixed by scoping the guard in a block.
2. **Move semantics**: `checksum_action` was moved into `RunningTask` then used again in spawned task. Fixed by cloning before insert.
3. **API validation**: Invalid `checksum_action` values return `400 BadRequest` with descriptive message (not silently falling back to default).
4. **Scheduler fallback**: Scheduler passes `None` for `checksum_action`, which correctly falls back to the `scheduled_checksum_action` setting.
5. **Unused warnings**: Pre-existing `unused import` warnings in `items.rs` and `docks.rs` — not introduced by this task.

## Risk Signal Self-Report

- **Cross-module?** Yes — changes span `core` and `server` crates, touching trait interface, task manager, route handler, and scheduler.
- **Security?** Low — API input is validated; invalid `checksum_action` returns 400.
- **Concurrency?** Moderate — `checksum_action` is cloned before storing in `RunningTask` to avoid move; `RwLockReadGuard` is scoped to avoid `Send` issues.
- **API contract?** Yes — `submit_release` trait method signature changed (breaking change for any external implementors). `POST /api/releases/sync` now accepts optional `checksum_action` field.
- **Diff > 200 lines?** No — ~100 lines of changes across 4 files.

---

# Task 4 Reviewer Fix Report

## What Was Fixed

### Critical #1: `POST /api/sync/execute` missing `checksum_action` query parameter and 400 validation

**File:** `crates/server/src/routes/sync.rs`

- Added `ChecksumActionQuery` struct with `checksum_action: Option<String>` field
- Added `Query<ChecksumActionQuery>` extractor to the `execute` handler
- Parse `checksum_action` string to `ChecksumAction` enum; invalid values return 400 BadRequest
- Valid values: `overwrite`, `keep_existing`, `skip_mismatched`

### Important #2: `execute` handler doesn't route to `submit_release` for release items

**File:** `crates/server/src/routes/sync.rs`

- Added item type check: if `item.item_type == "release"`, calls `submit_release` with the parsed `checksum_action`
- Non-release items continue to use `submit` as before
- Pattern matches the scheduler's routing in `scheduler_loop.rs:67-78`

## Note on 400 Validation for Mismatches

The `CachedPreview` struct does not store `checksum_mismatches` (checksum mismatches are detected during actual sync, not during preview). Per the reviewer's guidance, the `checksum_action` parameter is accepted and validated, and is only used when the item is a release type. The 400 validation for "mismatch exists and no checksum_action provided" does not apply to the preview-execute flow since the preview doesn't contain mismatch info.

## Tests Added

**File:** `crates/server/tests/async_api_test.rs`

1. `test_execute_invalid_checksum_action_returns_400` — invalid `checksum_action=invalid` returns 400
2. `test_execute_valid_checksum_action_branch_item` — valid `checksum_action=overwrite` for branch item returns 202
3. `test_execute_release_item_with_checksum_action` — valid `checksum_action=keep_existing` for release item returns 202

## TDD Evidence

### RED Phase
- `test_execute_invalid_checksum_action_returns_400` FAILED (got 202, expected 400) — proving the feature was missing
- Other 2 tests passed (valid params were ignored by old code)

### GREEN Phase
- All 3 tests pass after implementation

## Test Results

- `cargo check -p repoharbor-server` — compilation OK (2 pre-existing warnings, no new warnings)
- `cargo test` — all tests PASS (0 failures)

## Commit

- SHA: `5145b55fe0ca44480367152a0386ca001af3a7d4`
- Subject: `fix: add checksum_action to execute endpoint and route release items to submit_release`
