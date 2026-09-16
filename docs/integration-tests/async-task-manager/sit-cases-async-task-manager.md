# SIT Test Cases: Async Task Manager

**Change**: async-task-manager  
**Branch**: `feature/async-task-manager`  
**Server**: http://127.0.0.1:18080  
**Date**: 2026-08-25  

## Test Data (Pre-existing)

| Entity | ID | Notes |
|--------|----|-------|
| Dock "Test Dock" | `7e51f505-2273-4847-81a8-53c2592b8eb3` | root_path: C:\temp\test-dock-browser |
| Dock "Test Dock 2" | `1bccff47-17d6-48d0-b22b-5815daad7b5e` | root_path: C:\temp\test-dock-browser-2 |
| Repo "Lithe-IDEA" | `c7a739ec-eaa4-4f77-8873-1a35286e5537` | github.com/1lck/Lithe-IDEA |
| Repo "Hello-World" | `481b9e1b-76d7-454a-a4f9-96ac949d8297` | github.com/octocat/Hello-World |
| Repo "weekly" | `2696abb2-f182-4985-bb1b-706294d05ea0` | github.com/ruanyf/weekly |
| SyncItem (release) | `96ad93db-0e53-4ce3-95b1-d0f2efa2e551` | Lithe-IDEA releases, current_state=idle |
| SyncItem (repo) | `1fa5ef52-1c33-48cd-96ba-e7d1dcebfd12` | Lithe-IDEA repo sync, current_state=idle |

---

## Round 1: API-Based Integration Tests

### A. New Async Task Endpoints

#### A1: POST /api/sync/preview — Preview Sync Changes
- **A1.1**: Preview with valid sync_item_ids → expect 200, returns array of `{task_id, sync_item_id}`
- **A1.2**: Preview with empty array `[]` → expect 200 with empty array
- **A1.3**: Preview with invalid sync_item_id → expect 404 or 400
- **A1.4**: Preview with missing body → expect 400

#### A2: POST /api/sync/execute — Execute Sync
- **A2.1**: Execute with valid sync_item_ids → expect 200, returns array of `{task_id, sync_item_id}`
- **A2.2**: Execute same item twice (concurrent) → second call expect 409 Conflict
- **A2.3**: Execute with empty array → expect 200 with empty array
- **A2.4**: Execute with invalid sync_item_id → expect 404 or 400

#### A3: GET /api/sync-tasks — List Sync Tasks
- **A3.1**: List all tasks → expect 200, returns `{tasks, total, limit, offset}`
- **A3.2**: List with limit param `?limit=5` → expect 200, returns max 5 tasks
- **A3.3**: List with offset param `?offset=10` → expect 200, returns tasks from offset 10

#### A4: POST /api/tasks/:id/cancel — Cancel Task
- **A4.1**: Cancel a running task → expect 200
- **A4.2**: Cancel an already-completed task → expect 409 or 400
- **A4.3**: Cancel with invalid task_id → expect 404

#### A5: GET /api/tasks/:id/events — SSE Event Stream
- **A5.1**: Subscribe to a running task → expect `text/event-stream`, receive `phase_change` and `task_completed` events
- **A5.2**: Subscribe to a completed task → expect immediate `task_completed` event or stream close
- **A5.3**: Subscribe with invalid task_id → expect 404
- **A5.4**: Verify SSE heartbeat (30s interval) → expect `:heartbeat` comment

#### A6: GET /api/scheduler/status — Scheduler Status
- **A6.1**: Get status → expect 200, returns `{enabled, check_interval_secs, items_with_schedule}`

#### A7: POST /api/scheduler/toggle — Toggle Scheduler
- **A7.1**: Toggle scheduler off → expect 200, `enabled=false`
- **A7.2**: Toggle scheduler on → expect 200, `enabled=true`

### B. Regression — Existing Endpoints

#### B1: Dock CRUD
- **B1.1**: GET /api/docks → 200, array of docks
- **B1.2**: GET /api/docks/:id → 200, single dock
- **B1.3**: POST /api/docks → 201, create dock (cleanup after)
- **B1.4**: PATCH /api/docks/:id → 200, update dock
- **B1.5**: DELETE /api/docks/:id → 200 (use temp dock)

#### B2: Repository CRUD
- **B2.1**: GET /api/repositories → 200, array
- **B2.2**: GET /api/repositories/:id → 200, single
- **B2.3**: POST /api/repositories → 201, create (cleanup after)
- **B2.4**: DELETE /api/repositories/:id → 200 (use temp repo)

#### B3: Sync Item CRUD
- **B3.1**: GET /api/sync-items → 200, array with `current_state` field
- **B3.2**: GET /api/sync-items/:id → 200, single with `current_state`
- **B3.3**: POST /api/sync-items → 201, create (cleanup after)
- **B3.4**: PATCH /api/sync-items/:id → 200, update
- **B3.5**: DELETE /api/sync-items/:id → 200 (use temp item)
- **B3.6**: POST /api/sync-items/:id/move → 200, move item

#### B4: Config & Settings
- **B4.1**: GET /api/config → 200
- **B4.2**: GET /api/config/export → 200
- **B4.3**: GET /api/settings → 200
- **B4.4**: PUT /api/settings → 200, update

#### B5: Filesystem
- **B5.1**: GET /api/fs/browse?path=C:\temp → 200
- **B5.2**: POST /api/fs/validate → 200
- **B5.3**: GET /api/fs/canonical?path=C:\temp → 200

#### B6: Releases
- **B6.1**: GET /api/releases/list → 200

#### B7: Logs
- **B7.1**: GET /api/logs/stats → 200
- **B7.2**: POST /api/logs/cleanup → 200

#### B8: Scheduler
- **B8.1**: GET /api/scheduler/status → 200 (same as A6)
- **B8.2**: POST /api/scheduler/toggle → 200 (same as A7)

---

## Round 2: Browser-Based UI Integration Tests

### C. Async Sync Flow (New Feature)

#### C1: Preview → Execute → SSE Subscription
- **C1.1**: Navigate to Repository View, click "Preview" → verify preview results displayed
- **C1.2**: Click "Sync" → verify task starts, SSE events received, progress badge shows "syncing"
- **C1.3**: Wait for task completion → verify badge updates to "idle" or "success"
- **C1.4**: Verify `current_state` field updates in sync-items list

#### C2: Cancel Running Task
- **C2.1**: Start a long-running sync (repo sync of large repo)
- **C2.2**: Click "Cancel" button → verify task cancelled, badge returns to "idle"
- **C2.3**: Verify `last_status` shows "cancelled"

#### C3: 409 Conflict Handling
- **C3.1**: Start a sync for an item
- **C3.2**: While first sync is running, attempt to sync same item again
- **C3.3**: Verify 409 error is handled gracefully (user notification, no crash)

#### C4: State Badge Display
- **C4.1**: Verify "queued" badge style (orange/amber)
- **C4.2**: Verify "syncing" badge style (blue, animated)
- **C4.3**: Verify "idle" badge style (gray)
- **C4.4**: Verify "error" badge style (red)

### D. Regression — Existing UI

#### D1: Dock Management
- **D1.1**: Navigate to Dock list → verify docks displayed
- **D1.2**: Create new Dock via UI → verify created
- **D1.3**: Delete Dock via UI → verify deleted

#### D2: Repository Management
- **D2.1**: Navigate to Repository list → verify repos displayed
- **D2.2**: Add repository via UI → verify added

#### D3: Sync Item Management
- **D3.1**: Navigate to sync items → verify items with current_state displayed
- **D3.2**: Create sync item via UI → verify created
- **D3.3**: Edit sync item via UI → verify updated

#### D4: Settings
- **D4.1**: Navigate to Settings → verify settings form loads
- **D4.2**: Update settings → verify saved

#### D5: Config Import/Export
- **D5.1**: Export config → verify file downloaded
- **D5.2**: Import config → verify config loaded
