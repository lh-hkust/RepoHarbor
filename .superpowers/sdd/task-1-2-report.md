# Task 1+2 Report: TaskCleanupFilter struct + trait methods + SQLite implementation

## What I Implemented

1. **`TaskCleanupFilter` struct** (`crates/core/src/models.rs:216-222`): Added after `Settings` struct, before `#[cfg(test)]` module. Fields: `dock_id`, `start_date`, `end_date`, `status` (Vec<String>), `source` — all `Option`. Derives `Debug, Clone, Default, Serialize, Deserialize`.

2. **Trait method signatures** (`crates/core/src/repository.rs:52-53`): Added `cleanup_tasks_with_filter` and `cleanup_tasks_preview` to `SyncTaskRepository` trait, right after `cleanup_old_tasks`.

3. **SQLite implementations** (`crates/core/src/db/sqlite.rs:279-337`): Both methods build dynamic SQL with `WHERE 1=1` + conditional clauses. All user input bound via `.bind()` — no string interpolation of values. `cleanup_tasks_with_filter` executes DELETE and returns `rows_affected`. `cleanup_tasks_preview` executes `SELECT COUNT(*)` and returns count without deleting.

4. **5 unit tests** (`crates/core/tests/db_test.rs:219-297`): Tests for filter-by-dock, filter-by-status, filter-by-source, no-match, and preview-without-delete.

## What I Tested and Test Results

- `cargo test -p repoharbor-core --test db_test` — **17/17 passing** (12 existing + 5 new)
- `cargo build -p repoharbor-core` — **clean compilation** (3 pre-existing warnings in `task_manager.rs`, none from this change)

## TDD Evidence

### RED

Command: `cargo test -p repoharbor-core --test db_test`

Output (before implementation):
```
error[E0422]: cannot find struct, variant or union type `TaskCleanupFilter` in this scope
error[E0782]: expected a type, found a trait (cleanup_tasks_with_filter / cleanup_tasks_preview not found)
error: could not compile `repoharbor-core` (test "db_test") due to 10 previous errors
```

Failure was expected: `TaskCleanupFilter` struct, `cleanup_tasks_with_filter` trait method, and `cleanup_tasks_preview` trait method did not exist yet.

### GREEN

Command: `cargo test -p repoharbor-core --test db_test`

Output (after implementation):
```
running 17 tests
test test_cleanup_tasks_with_filter_no_match ... ok
test test_cleanup_tasks_with_filter_by_source ... ok
test test_cleanup_tasks_with_filter_by_dock ... ok
test test_cleanup_tasks_with_filter_by_status ... ok
test test_cleanup_tasks_preview_returns_count_without_deleting ... ok
... (all 17 tests pass)

test result: ok. 17 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.68s
```

## Files Changed

| File | Lines Added | Description |
|------|-------------|-------------|
| `crates/core/src/models.rs` | +9 | `TaskCleanupFilter` struct |
| `crates/core/src/repository.rs` | +2 | Two trait method signatures |
| `crates/core/src/db/sqlite.rs` | +59 | Two SQLite implementations |
| `crates/core/tests/db_test.rs` | +79 | 5 unit tests |
| **Total** | **+149** | |

## Self-Review Findings

1. **Crate path fix**: The brief used `repoharbor_core::models::TaskCleanupFilter` in SQLite impl signatures. Inside the crate, this must be `crate::models::TaskCleanupFilter`. Fixed.

2. **Test fix for UNIQUE constraint**: The brief's `test_cleanup_tasks_with_filter_by_dock` called `setup_item()` twice on the same DB. `setup_item()` always creates a dock with `root_path="/tmp/test"`, and `docks.root_path` has a UNIQUE constraint. Fixed by manually creating the second dock/item with different paths (`"/tmp/test2"`, `"https://github.com/user/repo2"`).

3. **No deviations from spec**: All SQL uses `.bind()` parameter binding. No changes to `sync_tasks` schema. `cleanup_old_tasks` unchanged. No new dependencies.

## Risk Signal Self-Report

- **SQL / external input handling**: Dynamic SQL construction with user-provided filter values. All values use `.bind()` parameter binding (no string interpolation of values). SQL structure (clause names, placeholders) is built from static strings only. This is safe but flagged as security-sensitive.
- **Public API contract / interface change**: Added two new methods to `SyncTaskRepository` trait. This is an additive change (no existing methods modified), but any struct implementing `SyncTaskRepository` must now implement these two methods.

No other risk signals hit. Diff is 149 lines (under 200). No concurrency, no schema migration, no cross-module coordination.

## Issues or Concerns

None. Implementation matches the brief. The two deviations (crate path and test fix for UNIQUE constraint) are minor corrections that don't affect the design.
