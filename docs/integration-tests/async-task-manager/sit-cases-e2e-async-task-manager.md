# E2E Test Cases: Async Task Manager (Manual Testing Required)

**Change**: async-task-manager  
**Branch**: `feature/async-task-manager`  
**Date**: 2026-08-25  

## Scope

These E2E test cases cover scenarios that could not be fully verified during automated SIT testing due to practical limitations (e.g., sync operations completing too quickly to trigger race conditions). These require manual execution with specific test data.

---

## E2E-1: 409 Conflict — Concurrent Sync on Same Item

**Prerequisite**: A sync item configured for a large repository (e.g., `https://github.com/torvalds/linux` or any repo with 10,000+ files) that takes at least 30 seconds to sync.

**Steps**:
1. Open RepoHarbor at http://127.0.0.1:18080
2. Navigate to the repository with the large sync item
3. Click "立即同步" (Sync Now) on the sync item
4. While the sync is running (badge shows "syncing"), click "立即同步" again on the same item
5. Observe the behavior

**Expected Results**:
- The second click should show a toast notification: "正在同步中，请稍候"
- The sync item should continue syncing without interruption
- No crash, no white screen, no duplicate task

**Verification**:
- Check `GET /api/sync-tasks` to confirm only one task is running for the sync item
- Check that the sync item's `current_state` remains "syncing" throughout

---

## E2E-2: Cancel Long-Running Sync — UI Refresh Verification

**Prerequisite**: A sync item configured for a medium-to-large repository that takes at least 10 seconds to sync.

**Steps**:
1. Open RepoHarbor at http://127.0.0.1:18080
2. Navigate to the repository with the sync item
3. Click "立即同步" (Sync Now)
4. Wait for the "syncing" badge to appear (should be immediate after fix)
5. Click "取消" (Cancel) while the sync is running
6. Observe the UI

**Expected Results**:
- The "取消" (Cancel) button click should immediately:
  - Remove the "syncing" badge
  - Change the button text back to "立即同步" (Sync Now)
  - Hide the Cancel button
  - Show "idle" state
- The `last_status` should eventually show "cancelled" after the backend processes the cancel

**Verification**:
- Check `GET /api/sync-items` to confirm `current_state: "idle"` and `last_status: "cancelled"`
- The UI should not require a manual page refresh

---

## E2E-3: SSE Event Stream — Reconnect After Network Interruption

**Prerequisite**: A sync item for a repository that takes at least 30 seconds to sync.

**Steps**:
1. Start a sync on the sync item
2. While the sync is running, temporarily disable network connectivity (e.g., turn off Wi-Fi)
3. Wait 5 seconds
4. Re-enable network connectivity
5. Observe the UI

**Expected Results**:
- The SSE connection should detect the network error and close
- The UI should show an error toast: "同步失败" (Sync Failed)
- After network is restored, the sync item should show its actual state on next refresh
- No stuck "syncing" state

---

## E2E-4: Scheduler Automatic Sync — Scheduled Item

**Prerequisite**: A sync item with `sync_frequency` set to a short interval (e.g., "1m" for 1 minute).

**Steps**:
1. Set a sync item's `sync_frequency` to "1m" (1 minute) via the Edit UI
2. Navigate away from the repository view
3. Wait 2 minutes
4. Navigate back to the repository
5. Check the sync item's `last_synced_at`

**Expected Results**:
- The scheduler should have automatically triggered a sync within the 2-minute window
- `last_synced_at` should be updated to a recent timestamp
- `last_status` should show "success" (or "failed" if the repo is unreachable)

**Verification**:
- Check `GET /api/scheduler/status` to confirm `items_with_schedule: 1`
- Check `GET /api/sync-tasks` for a task with `source: "scheduled"`

---

## E2E-5: Concurrency Limit — Multiple Items Syncing Simultaneously

**Prerequisite**: At least 5 sync items configured for different repositories, all set to "repo" type sync.

**Steps**:
1. Open RepoHarbor
2. Navigate to a repository with multiple sync items
3. Quickly click "立即同步" on 5 different sync items in succession
4. Observe the behavior

**Expected Results**:
- Up to 4 items (concurrency limit) should show "syncing" state simultaneously
- The 5th item should show "queued" state (badge-queued)
- When any of the first 4 items completes, the 5th item should transition from "queued" to "syncing"
- All items should eventually complete and return to "idle" state

**Verification**:
- Check `GET /api/sync-tasks` to confirm at most 4 tasks with `status: "running"` at any time
- Check that the 5th task has `status: "queued"` initially

---

## E2E-6: Server Restart — Orphaned Task Cleanup

**Prerequisite**: A sync item currently in "syncing" state (started but not yet completed).

**Steps**:
1. Start a sync on a sync item
2. While the sync is running, kill the server process (Ctrl+C or taskkill)
3. Restart the server
4. Navigate to the repository view
5. Check the sync item's state

**Expected Results**:
- On server restart, `cleanup_orphaned_tasks()` should reset the sync item's `current_state` to "idle"
- The sync item should show "idle" state in the UI
- The task should be marked as "interrupted" in the task history
- No stuck "syncing" state

**Verification**:
- Check `GET /api/sync-items` to confirm `current_state: "idle"`
- Check `GET /api/sync-tasks` for a task with `status: "interrupted"`
