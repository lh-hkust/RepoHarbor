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
