# Task 8: Verify-fail fixes (integration code review issues)

## Base-ref
064296d

## Allowed files
- `crates/core/src/db/sqlite.rs`
- `crates/server/src/routes/tasks.rs`
- `frontend/src/i18n.ts`
- `frontend/src/components/SettingsView.tsx`
- `crates/core/tests/db_test.rs` (for regression tests)
- `crates/server/tests/task_log_test.rs` (for integration tests)

## Risk signals
- security-sensitive (SQL + data loss)
- public API

## Background
Verify phase integration code review found 2 CRITICAL + 4 IMPORTANT issues. All must be fixed.

## Issues to fix

### C1 (CRITICAL): Empty status array `[]` deletes ALL tasks

**File:** `crates/server/src/routes/tasks.rs` + `crates/core/src/db/sqlite.rs`
**Problem:** If API receives `{"status": []}`, `has_filter` is true (status.is_some()), but in SQLite impl, `!statuses.is_empty()` is false, so no `status IN (...)` clause is added. Result: `DELETE FROM sync_tasks WHERE 1=1` — deletes ALL tasks.
**Fix:** In the handler, normalize empty status array to None before checking has_filter:
```rust
if filter.status.as_ref().map_or(false, |s| s.is_empty()) {
    filter.status = None;
}
```
**Regression test:** Add test with `{"status": []}` verifying NOT all tasks are deleted.

### C2 (CRITICAL): end_date filter excludes same-day records

**File:** `crates/core/src/db/sqlite.rs`
**Problem:** `started_at` is stored as RFC3339 (e.g., `2026-09-02T14:30:00+00:00`). Frontend sends `YYYY-MM-DD` (e.g., `2026-09-02`). SQL `started_at <= ?` with value `2026-09-02` uses lexicographic comparison: `2026-09-02T14:30:00+00:00` > `2026-09-02`, so no records on the end date are matched.
**Fix:** Append `T23:59:59.999Z` to end_date before binding in both cleanup_tasks_with_filter and cleanup_tasks_preview (or in the shared helper after I4 extraction).

### I1 (IMPORTANT): Unit mismatch — backend stores seconds, UI label says hours

**File:** `frontend/src/i18n.ts` + `frontend/src/components/SettingsView.tsx`
**Problem:** Backend default is 300 seconds (5 min), but i18n label says "hours" and frontend fallback is `?? 24`.
**Fix:** 
- In i18n.ts: Change `logAutoCleanupInterval` label from "hours" to "seconds" in both EN and ZH sections
- In SettingsView.tsx: Change fallback from `?? 24` to `?? 300`

### I2 (IMPORTANT): dry_run with no filter gives misleading preview count

**File:** `crates/server/src/routes/tasks.rs`
**Problem:** When `dry_run=true` and no filter, handler calls `cleanup_tasks_preview` with empty filter → `SELECT COUNT(*) FROM sync_tasks WHERE 1=1` — counts ALL tasks. But actual cleanup (no filter) uses retention-based `cleanup_old_tasks`, which deletes far fewer.
**Fix:** When `dry_run=true` and `!has_filter`, return `{ would_delete: 0, message: "filter required for preview" }` instead of counting all tasks.

### I3 (IMPORTANT): Database errors silently swallowed

**File:** `crates/server/src/routes/tasks.rs`
**Problem:** All three branches use `.unwrap_or(0)`. If DB fails, API returns `200 OK` with `{ deleted: 0 }` — user sees no error.
**Fix:** Replace `.unwrap_or(0)` with proper error handling. Return `500 Internal Server Error` with error message when DB call fails. Use `Result<Json<serde_json::Value>, AppError>` or return error JSON.

### I4 (IMPORTANT): DRY violation — 60+ lines of SQL construction duplicated

**File:** `crates/core/src/db/sqlite.rs`
**Problem:** `cleanup_tasks_with_filter` and `cleanup_tasks_preview` have identical filter-to-SQL-clause logic.
**Fix:** Extract a helper method that builds the `(sql_string, binds)` tuple from `TaskCleanupFilter`. Both methods use this helper, only differing in the SQL operation prefix (`DELETE` vs `SELECT COUNT(*)`).

## TDD requirements
- Write regression tests FIRST (RED)
- Then implement fixes (GREEN)
- Run `cargo test` to verify all tests pass
- Run `cd frontend && npm run build` to verify frontend compiles

## Commit
```bash
git add -A
git commit -m "fix: resolve 6 code review issues (C1 C2 I1 I2 I3 I4)"
```
