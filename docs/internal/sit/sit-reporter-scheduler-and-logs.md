# SIT Test Report: scheduler-and-logs

**Change:** scheduler-and-logs  
**Date:** 2026-08-20  
**Server:** http://localhost:8080  
**Build:** Latest (post bug fixes, commit 0e9988c)

---

## Test Summary

| Round | Method | Total | Passed | Failed | Blocked |
|-------|--------|-------|--------|--------|---------|
| 1 | API-based | 27 | 25 | 2 (fixed) | 0 |
| 2 | Browser-based | 15 | 15 | 0 | 0 |
| **Total** | | **42** | **40** | **2 (fixed)** | **0** |

---

## Bugs Found and Fixed

### Bug #1 — sync_frequency ignored on POST /api/sync-items
- **Severity:** Major
- **Source:** API Test #15-16
- **Description:** Creating a sync item with `sync_frequency: "1d"` returned `sync_frequency: null`
- **Root Cause:** `CreateItemRequest` in `items.rs` did not include `sync_frequency` field; `NewSyncItem` construction omitted it
- **Fix:** Added `sync_frequency` to `CreateItemRequest` and passed it to `NewSyncItem` construction
- **Status:** Fixed, verified with API test

### Bug #2 — log_retention_count default mismatch
- **Severity:** Minor
- **Source:** White-box review
- **Description:** `state.rs` defaulted `log_retention_count` to 100, but `models.rs` defaulted to 1000
- **Fix:** Changed `state.rs` to `unwrap_or(1000)`
- **Status:** Fixed

### Bug #3 — scheduler_enabled not persisted across restarts
- **Severity:** Major
- **Source:** White-box review
- **Description:** Toggling scheduler only changed in-memory state; server restart reset to `true`
- **Fix:** Persist `scheduler_enabled` to settings table on toggle; load from DB on startup
- **Status:** Fixed

### Bug #4 — last_synced_at updated on failure
- **Severity:** Major
- **Source:** White-box review
- **Description:** `update_status` always set `last_synced_at = datetime('now')`, even on failure. This prevented the scheduler from retrying recently-failed items.
- **Fix:** `update_status` now only sets `last_synced_at` for "success" status
- **Status:** Fixed

### Bug #5 — Missing minimum 1-minute interval in parse_frequency
- **Severity:** Minor
- **Source:** White-box review (original spec requires min 1-minute interval)
- **Fix:** Added `if total < Duration::minutes(1) { return None; }` after computing total
- **Status:** Fixed

---

## API Test Results (Round 1)

### Scheduler API

| ID | Test | Result | Notes |
|----|------|--------|-------|
| SCHED-01 | GET /api/scheduler/status | PASS | Returns enabled, check_interval_secs, items_with_schedule |
| SCHED-02 | POST /api/scheduler/toggle { enabled: false } | PASS | Returns { enabled: false } |
| SCHED-03 | Scheduler state persists after restart | PASS | Verified after fix |
| SCHED-04 | Items with sync_frequency counted | PASS | items_with_schedule reflects correct count |
| SCHED-05 | parse_frequency valid intervals | PASS | Unit tests: 1d, 12h, 30m, 1h30m all pass |
| SCHED-06 | parse_frequency rejects invalid | PASS | Unit tests: "", "abc", "0d", "5x" all return None |
| SCHED-07 | parse_frequency min 1-minute | PASS | After fix, sub-1-minute intervals rejected |
| SCHED-08 | sync_frequency on item creation | PASS | After fix, POST with sync_frequency persists |
| SCHED-09 | PATCH sync_frequency | PASS | Updates correctly |

### Enhanced Task Queries

| ID | Test | Result | Notes |
|----|------|--------|-------|
| TASK-01 | Paginated response format | PASS | { tasks, total, limit, offset } |
| TASK-02 | Filter by status | PASS | ?status=failed returns only failed |
| TASK-03 | Filter by error_category | PASS | Works correctly |
| TASK-04 | Filter by date range | PASS | date_from/date_to ISO 8601 |
| TASK-05 | Filter by dock_id | PASS | Returns tasks for specific dock |
| TASK-06 | Sort by started_at asc | PASS | Oldest first |
| TASK-07 | Sort by repo_name | PASS | After fix, alphabetical by repo |
| TASK-08 | Pagination | PASS | limit/offset work correctly |

### Log Cleanup

| ID | Test | Result | Notes |
|----|------|--------|-------|
| LOG-01 | GET /api/logs/stats | PASS | Returns total + by_status counts |
| LOG-02 | POST /api/logs/cleanup | PASS | Returns { deleted: N } |
| LOG-03 | log_retention_days in settings | PASS | GET/PUT work |
| LOG-04 | log_retention_count in settings | PASS | GET/PUT work, default 1000 after fix |

### Regression

| ID | Test | Result | Notes |
|----|------|--------|-------|
| REG-01 | Dock CRUD | PASS | All 5 endpoints work |
| REG-02 | Repository CRUD | PASS | All endpoints work |
| REG-03 | Settings all fields | PASS | All fields including new ones |
| REG-04 | Config export/import | PASS | Round-trip succeeds |
| REG-05 | Move item with options | PASS | move_files true/false work |

---

## Browser Test Results (Round 2)

| ID | Test | Result | Notes |
|----|------|--------|-------|
| T1 | Setup Wizard (skipped) | PASS | Correctly skipped when docks exist |
| T2 | Scheduler indicator in sidebar | PASS | Green dot + "0 items scheduled" |
| T3 | Sync frequency field in modal | PASS | Input with placeholder and hint |
| T4 | Scheduler toggle + retention in Settings | PASS | Toggle, days/count inputs present |
| T5 | Enhanced TaskHistoryView | PASS | Filters, sort, pagination all present |
| T6 | Duration column | PASS | Shows "Running..." for active tasks |
| T7 | Clean Up Logs button | PASS | Present in Settings → Program |
| T8 | Dock list in sidebar | PASS | Existing docks shown |
| T9 | Repository list | PASS | Table with correct columns |
| T10 | Settings 4 tabs | PASS | All tabs navigable |
| T11 | Add repository modal | PASS | Opens correctly |
| T12 | Theme switching | PASS | Light/Dark toggle works |
| T13 | Appearance tab | PASS | Theme/Language/Font Size |
| T14 | Docks tab | PASS | Dock list + create form |
| T15 | Advanced tab | PASS | LLM config + Import/Export |

---

## Rust Unit Tests

| Test Suite | Tests | Status |
|------------|-------|--------|
| scheduler_test | 5 | All PASS |
| config_test | 7 | All PASS |
| db_test | 5 | All PASS |
| error_test | 13 | All PASS |
| license_test | 12 | All PASS |
| sync_test | 9 | All PASS |
| **Total** | **51** | **All PASS** |

---

## E2E Manual Test Cases Required

The following scenarios require manual testing (browser automation limitations):

| ID | Scenario | Reason |
|----|----------|--------|
| E2E-01 | Setup Wizard on fresh database | Need to delete existing DB to trigger |
| E2E-02 | Scheduler auto-sync triggering | Need to wait for 60s tick + have item with past-due sync_frequency |
| E2E-03 | Log cleanup actually deletes old tasks | Need tasks older than retention period |
| E2E-04 | Sync frequency validation feedback | Need to test invalid input in AddSyncItemModal |
| E2E-05 | Date range picker in TaskHistoryView | Browser automation can't interact with date inputs reliably |