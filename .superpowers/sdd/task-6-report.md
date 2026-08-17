# Task 6 Report: SqliteRepository Implementation

## Status: DONE_WITH_CONCERNS

## Summary
Implemented `SqliteRepository` with all CRUD operations for all 6 repository traits. Created test utilities and 5 database tests. All 37 tests pass (5 db + 7 config + 13 error + 12 license).

## Files Changed
1. **Created:** `crates/core/src/db.rs` — Full SqliteRepository implementation (264 lines)
2. **Created:** `crates/core/tests/common.rs` — Test utilities (setup_test_db, create_test_git_repo, commit_file)
3. **Created:** `crates/core/tests/db_test.rs` — 5 database tests (root CRUD, sync item CRUD, destination count, settings upsert, cascade delete)
4. **Modified:** `crates/core/migrations/001_initial.sql` — Fixed SQL syntax issues (see below)

## Issues Found and Fixed

### Issue 1: `UNIQUE` as column constraint causes syntax error
The original migration used `path TEXT NOT NULL UNIQUE` (column-level UNIQUE constraint). This caused `near "created_at": syntax error` in SQLite when executed via sqlx. Fixed by using table-level `UNIQUE(path)` constraint instead.

### Issue 2: `commit` is a SQLite reserved word
The `run_logs` table had a column named `commit` (unquoted). This caused `near "commit": syntax error`. Fixed by quoting the column name as `"commit"`.

### Issue 3: `DEFAULT (datetime('now'))` syntax
The original migration used `DEFAULT (datetime('now'))`. Changed to `DEFAULT CURRENT_TIMESTAMP` which is standard SQL.

## TDD Process
1. RED: Wrote `common.rs` and `db_test.rs` first. Confirmed compilation failure (SqliteRepository not found).
2. GREEN: Wrote `db.rs` implementation. Fixed compilation errors (trait method disambiguation with fully-qualified syntax). Fixed runtime errors (migration SQL issues).
3. Verified: All 37 tests pass with `cargo test -p repomirror-core`.

## Risk Signals
- **Cross-module changes:** Modified `crates/core/migrations/001_initial.sql` (outside db.rs, common.rs, db_test.rs) — necessary to fix SQL syntax errors
- **Concurrency/shared mutable state:** `SqliteRepository` holds a `SqlitePool` (connection pool)
- **Data/schema migration:** Migration file modified; existing databases may need re-migration
- **Public API contract change:** New public types: `SqliteRepository` struct, `pub fn pool()`, `pub async fn new()`
- **Single-task diff > 200 lines:** db.rs is ~264 lines

## Test Results
- 5/5 db tests pass
- 7/7 config tests pass
- 13/13 error tests pass
- 12/12 license tests pass
- Total: 37/37 tests pass
