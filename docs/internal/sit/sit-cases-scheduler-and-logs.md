# SIT Test Cases: scheduler-and-logs

**Change:** scheduler-and-logs  
**Date:** 2026-08-20  
**Scope:** Sync scheduler, enhanced task history, log cleanup, setup wizard

---

## Feature A: Sync Scheduler

| ID | Test Case | Method | Expected Result |
|----|-----------|--------|-----------------|
| SCHED-01 | GET /api/scheduler/status returns enabled state | API | `{ enabled: true, check_interval_secs: 60, items_with_schedule: N }` |
| SCHED-02 | POST /api/scheduler/toggle { enabled: false } | API | Returns `{ enabled: false }` |
| SCHED-03 | Scheduler state persists after server restart | API | After restart, GET /api/scheduler/status returns last toggled state |
| SCHED-04 | Items with sync_frequency are counted | API | items_with_schedule reflects count of items with non-null sync_frequency |
| SCHED-05 | Scheduler indicator visible in sidebar | Browser | Green dot when enabled, gray when paused |
| SCHED-06 | Click scheduler indicator toggles it | Browser | Dot changes color, tooltip updates |
| SCHED-07 | Scheduler toggle in Settings → Program | Browser | Checkbox toggles scheduler on/off |
| SCHED-08 | parse_frequency rejects sub-1-minute intervals | Unit | `parse_frequency("0m")` returns None |
| SCHED-09 | parse_frequency accepts valid intervals | Unit | "1d", "12h", "30m", "1h30m" all parse correctly |
| SCHED-10 | sync_frequency set on item creation | API | POST /api/sync-items with sync_frequency persists it |
| SCHED-11 | sync_frequency field in AddSyncItemModal | Browser | Text input with placeholder "1d, 12h, 30m, 1h30m" |

## Feature B: Enhanced Task History

| ID | Test Case | Method | Expected Result |
|----|-----------|--------|-----------------|
| TASK-01 | GET /api/sync-tasks returns paginated response | API | `{ tasks: [...], total: N, limit: 20, offset: 0 }` |
| TASK-02 | Filter by status | API | `?status=failed` returns only failed tasks |
| TASK-03 | Filter by error_category | API | `?error_category=network` returns only network errors |
| TASK-04 | Filter by date range | API | `?date_from=...&date_to=...` returns tasks in range |
| TASK-05 | Filter by dock_id | API | `?dock_id=...` returns tasks for that dock |
| TASK-06 | Sort by started_at ascending | API | `?sort_by=started_at&sort_dir=asc` returns oldest first |
| TASK-07 | Sort by repo_name | API | `?sort_by=repo_name&sort_dir=asc` returns alphabetical by repo |
| TASK-08 | Pagination | API | `?limit=2&offset=0` returns 2 tasks, total unchanged |
| TASK-09 | Status filter dropdown in UI | Browser | All/Success/Failed/Running options |
| TASK-10 | Error category filter in UI | Browser | All/Network/Auth/Not Found/Git Error/API Rate Limit/Unknown |
| TASK-11 | Date range inputs in UI | Browser | From/To date pickers |
| TASK-12 | Sort controls in UI | Browser | Sort by: Started/Status/Repository, Order: Desc/Asc |
| TASK-13 | Pagination controls in UI | Browser | Back/Next buttons, "Showing X-Y of Z" |
| TASK-14 | Duration column in UI | Browser | Shows duration for completed tasks, "Running..." for active |
| TASK-15 | Error category badge on failed tasks | Browser | Colored badge showing error category |

## Feature C: Log Cleanup

| ID | Test Case | Method | Expected Result |
|----|-----------|--------|-----------------|
| LOG-01 | GET /api/logs/stats returns counts | API | `{ total: N, by_status: { success: N, failed: N, running: N } }` |
| LOG-02 | POST /api/logs/cleanup deletes old tasks | API | Returns `{ deleted: N }` where N is count of removed tasks |
| LOG-03 | log_retention_days in settings | API | GET/PUT /api/settings includes log_retention_days |
| LOG-04 | log_retention_count in settings | API | GET/PUT /api/settings includes log_retention_count |
| LOG-05 | Cleanup respects retention_days | API | Tasks older than log_retention_days are deleted |
| LOG-06 | Cleanup respects retention_count | API | If remaining > log_retention_count, oldest are deleted |
| LOG-07 | Log retention inputs in Settings UI | Browser | Number inputs for days and count |
| LOG-08 | Clean Up Logs button in Settings UI | Browser | Button triggers cleanup, shows result |

## Feature D: Setup Wizard

| ID | Test Case | Method | Expected Result |
|----|-----------|--------|-----------------|
| WIZ-01 | Wizard appears on first run (no docks) | Browser | 4-step wizard modal shown |
| WIZ-02 | Wizard skipped when docks exist | Browser | Main UI shown directly |
| WIZ-03 | wizard_completed in settings after completion | API | Settings contain wizard_completed = "true" |
| WIZ-04 | Wizard creates first dock | Browser | After completion, dock appears in sidebar |
| WIZ-05 | Wizard doesn't appear again after completion | Browser | Reloading page shows main UI, no wizard |

## Regression Tests

| ID | Test Case | Method | Expected Result |
|----|-----------|--------|-----------------|
| REG-01 | Dock CRUD | API | Create/Read/Update/Delete docks work |
| REG-02 | Repository CRUD | API | Create/Read/Delete repos work |
| REG-03 | Sync Item CRUD + move | API | Create/Update/Delete/Move items work |
| REG-04 | Settings all fields | API | All settings fields readable/writable |
| REG-05 | Config export/import round-trip | API | Export → Import succeeds without errors |
| REG-06 | Settings 4-tab navigation | Browser | Program/Docks/Appearance/Advanced tabs work |
| REG-07 | Theme switching | Browser | Light/Dark/System themes work |
| REG-08 | Language switching | Browser | English/Chinese UI switches |
| REG-09 | Add repository modal | Browser | Modal opens, URL validation works |
| REG-10 | Move item with options | API | move_files: true/false both work |