# E2E Manual Test Cases: scheduler-and-logs

**Change:** scheduler-and-logs  
**Date:** 2026-08-21  
**Scope:** Features that cannot be fully validated by automated API/browser tests

---

## Functional Scope

The following features were implemented in the scheduler-and-logs change and have passed automated SIT (42/42). The scenarios below require manual verification due to browser automation limitations or environmental dependencies.

| Feature | Automated Coverage | Manual Gap |
|---------|-------------------|------------|
| Setup Wizard | Skipped when docks exist | Need fresh DB to trigger wizard flow |
| Scheduler auto-sync | API toggle/status verified | Need to observe actual auto-sync after 60s tick |
| Log cleanup | API endpoint verified | Need to confirm old tasks are actually deleted from DB |
| Sync frequency validation | Unit tests for parse_frequency | Need to verify UI feedback on invalid input |
| Date range picker | API filter verified | Browser automation can't reliably interact with date inputs |

---

## Test Cases

### E2E-01: Setup Wizard on Fresh Database

**Precondition:** Stop the server. Delete or rename the existing database file.

| Step | Action | Expected Result |
|------|--------|-----------------|
| 1 | Start the server (`cargo run -p repoharbor-server`) | Server starts without error |
| 2 | Open `http://localhost:8080` in browser | Setup Wizard appears (4-step: Welcome → Storage Path → Create Dock → Get Started) |
| 3 | Click "Next" on Welcome step | Storage Path step appears |
| 4 | Enter a valid local path (e.g., `D:\mirrors`) | Path is accepted |
| 5 | Click "Next" | Create Dock step appears |
| 6 | Enter dock name (e.g., "Test Harbor") and click "Create" | Dock is created, "Get Started" step appears |
| 7 | Click "Get Started" | Wizard closes, main UI is shown with the new dock in sidebar |
| 8 | Refresh the page | Wizard does NOT reappear (wizard_completed is persisted) |

**Cleanup:** None needed — this creates a fresh database.

---

### E2E-02: Scheduler Auto-Sync Triggering

**Precondition:** Server running with at least one sync item that has a valid `sync_frequency` set (e.g., `"1m"`).

| Step | Action | Expected Result |
|------|--------|-----------------|
| 1 | Ensure scheduler is enabled: `GET /api/scheduler/status` → `enabled: true` | Scheduler is on |
| 2 | Set a sync item's frequency to `"1m"` via `PATCH /api/sync-items/:id` | Item updated |
| 3 | Note the current time and the item's `last_synced_at` value | Baseline recorded |
| 4 | Wait 60+ seconds (one scheduler tick) | — |
| 5 | Check task history: `GET /api/sync-tasks?item_id=...` | A new sync task appears (status: success or failed, depending on network) |
| 6 | Disable scheduler: `POST /api/scheduler/toggle { "enabled": false }` | Scheduler off |
| 7 | Wait another 60+ seconds | — |
| 8 | Check task history again | No new task created (scheduler is disabled) |

**Note:** The scheduler checks every 60 seconds. Items with `last_synced_at + duration <= now` will be auto-synced.

---

### E2E-03: Log Cleanup Actually Deletes Old Tasks

**Precondition:** Server running with some sync task history.

| Step | Action | Expected Result |
|------|--------|-----------------|
| 1 | Check current task count: `GET /api/logs/stats` | Note the `total` count |
| 2 | Set `log_retention_count` to a small number (e.g., 2): `PUT /api/settings { "log_retention_count": 2 }` | Setting saved |
| 3 | Trigger cleanup: `POST /api/logs/cleanup` | Response: `{ "deleted": N }` where N > 0 if there were more than 2 tasks |
| 4 | Check task count again: `GET /api/logs/stats` | Total should be ≤ 2 |
| 5 | Reset `log_retention_count` to 1000: `PUT /api/settings { "log_retention_count": 1000 }` | Setting restored |

**Alternative (retention by days):** Set `log_retention_days` to 0 and trigger cleanup — all tasks older than today should be deleted.

---

### E2E-04: Sync Frequency Validation Feedback

**Precondition:** Server running, at least one dock exists.

| Step | Action | Expected Result |
|------|--------|-----------------|
| 1 | Click "+ 仓库" to add a repository | AddSyncItemModal opens |
| 2 | Enter a valid GitHub URL and select a dock | Item form is shown |
| 3 | In the "Sync Frequency" field, type `"0m"` and submit | Item is created but `sync_frequency` is null (sub-1-minute rejected) |
| 4 | Edit the item, type `"abc"` in sync_frequency | Invalid format — `sync_frequency` is not saved (null) |
| 5 | Edit the item, type `"1h30m"` | Valid — `sync_frequency` saved as `"1h30m"` |
| 6 | Edit the item, type `"5x"` | Invalid — `sync_frequency` is not saved (null) |
| 7 | Edit the item, type `"30m"` | Valid — `sync_frequency` saved as `"30m"` |

**Note:** Currently the server silently rejects invalid frequencies (stores null). UI feedback for invalid input may be added in a future iteration.

---

### E2E-05: Date Range Picker in TaskHistoryView

**Precondition:** Server running with some sync task history.

| Step | Action | Expected Result |
|------|--------|-----------------|
| 1 | Open the app in browser | Main UI shown |
| 2 | Navigate to a sync item's task history panel | TaskHistoryView is displayed |
| 3 | Locate the date range inputs (Date From / Date To) | Inputs are visible |
| 4 | Click the "Date From" input | Date picker appears |
| 5 | Select a date in the past | Input shows the selected date |
| 6 | Click the "Date To" input and select today | Input shows today's date |
| 7 | Observe the task list | Only tasks within the date range are shown |
| 8 | Clear the date inputs | All tasks are shown again |

---

## Feature Implementation Status

| Feature | Status | Notes |
|---------|--------|-------|
| Sync scheduler (background loop) | Implemented | 60s polling, per-item frequency |
| Scheduler toggle (persisted) | Implemented | API + UI |
| parse_frequency | Implemented | 1d/12h/30m/1h30m, min 1min |
| Enhanced task history (filter/sort/page) | Implemented | API + UI |
| Error categorization | Implemented | 6 categories, per-task |
| Duration column | Implemented | finished_at - started_at |
| Log cleanup (dual strategy) | Implemented | retention_days + retention_count |
| Setup wizard | Implemented | 4-step, wizard_completed persisted |
| Sync frequency on item creation | Implemented | Bug fixed, verified |
| Sort by repository name | Implemented | Bug fixed, verified |
| Duration filter | Not implemented | Deferred to future iteration |
| Sort by disk space | Not implemented | SyncTask has no space field |
| Log verbosity levels | Not implemented | Deferred |
| Auto-start with OS | Not implemented | Platform-specific, deferred |
| Port number in Settings UI | Not implemented | CLI --port only |
| Default storage path strategy | Not implemented | Deferred |