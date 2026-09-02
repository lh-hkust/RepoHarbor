# Task 4 Report: API handler modification — rewrite `cleanup_logs` to accept filter parameters

## What I Implemented

### `crates/server/src/routes/tasks.rs`
- Added `LogCleanupRequest` struct with `#[derive(Debug, Default, serde::Deserialize)]` and fields: `dock_id`, `start_date`, `end_date`, `status: Option<Vec<String>>`, `source`, `dry_run: Option<bool>`.
- Rewrote `cleanup_logs` handler to accept `Option<Json<LogCleanupRequest>>` and implement three modes:
  1. **No body / no filter** → fallback to existing `cleanup_old_tasks(days, count)` strategy, returns `{"deleted": N}`.
  2. **Filter + `dry_run: true`** → calls `cleanup_tasks_preview(&filter)`, returns `{"would_delete": N}`.
  3. **Filter without dry_run** → calls `cleanup_tasks_with_filter(&filter)`, returns `{"deleted": N}`.
- `SyncTaskRepository` trait was already imported; no new imports needed.
- `cleanup_old_tasks` fallback path remains unchanged.

### `crates/server/tests/task_log_test.rs` (new file)
- Three integration tests following the existing test pattern (using `routes::create_router(state)` instead of the non-existent `app_with_state`):
  1. `test_cleanup_no_filter_fallback` — POST with empty body, asserts `deleted` key present.
  2. `test_cleanup_dry_run_returns_would_delete` — POST with `{"dry_run": true, "status": ["failed"]}`, asserts `would_delete` key present.
  3. `test_cleanup_with_filter_returns_deleted` — POST with `{"status": ["failed"]}`, asserts `deleted` key present.

## TDD Evidence

### RED Phase
- Wrote test file first with all 3 tests.
- Ran `cargo test -p repoharbor-server --test task_log_test`:
  - `test_cleanup_dry_run_returns_would_delete` **FAILED** — handler returned `{"deleted": 0}` instead of `{"would_delete": N}`.
  - `test_cleanup_no_filter_fallback` and `test_cleanup_with_filter_returns_deleted` passed coincidentally (old handler returned `{"deleted": 0}` for all inputs).
- Confirmed: test fails because feature is missing, not because of typos.

### GREEN Phase
- Implemented `LogCleanupRequest` struct and rewrote `cleanup_logs` handler.
- Fixed compilation error: added `Default` to derive list (needed for `unwrap_or_default()`).
- Ran tests: all 3 passed.
- Cleaned up unused import warning (`SyncTaskRepository` in test file).
- Final run: 3 passed, 0 failed, no warnings from our code.

### Build Verification
- `cargo build -p repoharbor-server` — clean compilation, no errors, no new warnings.

## Files Changed
- `crates/server/src/routes/tasks.rs` — +47 lines, -6 lines (handler rewrite + new struct)
- `crates/server/tests/task_log_test.rs` — +130 lines (new test file)

Total diff: ~177 lines (within 200-line limit).

## Self-Review Findings

1. **Security**: All filter parameters are passed through `TaskCleanupFilter` which uses `.bind()` parameter binding in the SQL layer (verified in Tasks 1+2). No string interpolation of user input.
2. **API contract change**: The `POST /api/logs/cleanup` endpoint now accepts an optional JSON body. Existing callers sending no body or empty body will still work (fallback path). This is backward-compatible.
3. **Error handling**: Uses `unwrap_or(0)` for DB operations, matching the existing handler's pattern. Errors are silently swallowed and return 0, which is consistent with the original code.
4. **No new dependencies**: No new crates added.
5. **No schema changes**: `sync_tasks` table untouched.
6. **`status` parameter**: Always `Vec<String>` (array format), as required.

## Risk Signal Self-Report

| Risk Signal | Hit? | Notes |
|---|---|---|
| Cross-module/cross-subsystem coordination | No | Changes confined to server API layer; consumes already-implemented core layer |
| Security-sensitive (auth, crypto, SQL, external input) | **Yes** | External JSON input handling; mitigated by parameter binding in SQL layer |
| Concurrency, locks, shared mutable state | No | Reads `state.settings` via RwLock, same as existing pattern |
| Data or schema migration | No | No schema changes |
| Public API contract or interface change | **Yes** | `POST /api/logs/cleanup` now accepts optional JSON body; backward-compatible |
| Diff exceeds 200 lines | No | ~177 lines total |
| Status is DONE_WITH_CONCERNS | No | |

## Concerns
- The `unwrap_or(0)` pattern silently swallows DB errors. This matches the existing handler's behavior but could hide issues in production. Not changing it to maintain consistency.
