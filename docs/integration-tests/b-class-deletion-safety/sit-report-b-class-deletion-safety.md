# SIT Test Report — B-Class Deletion Safety

> Change: B-class deletion cascade and safety improvements
> Date: 2026-08-25
> Server: http://127.0.0.1:18080

## Round 1: API-Based Tests

### B1. Dock Deletion Cascade

| ID | Test | Method | Result | Details |
|----|------|--------|--------|---------|
| B1-1 | Dock deletion preview (empty dock) | GET /api/docks/:id/deletion-preview | PASS | Returns sync_items_count=0, task_records_count=0, has_running_tasks=false |
| B1-2 | Dock deletion (empty dock) | DELETE /api/docks/:id | PASS | Returns {status:ok, deleted_items:0, deleted_tasks:0} |
| B1-3 | Dock deletion preview (with sync items) | GET /api/docks/:id/deletion-preview | PASS | Returns sync_items_count=1, correct dock name and root_path |
| B1-4 | Dock deletion cascade | DELETE /api/docks/:id (with 1 sync item) | PASS | Returns {deleted_items:1, deleted_tasks:0}; sync items gone after |
| B1-5 | Dock deletion with file cleanup | DELETE /api/docks/:id?delete_files=true | PASS | Local directory deleted from disk |
| B1-6 | Dock deletion without file cleanup | DELETE /api/docks/:id (no delete_files) | PASS | Local directory preserved on disk |
| B1-7 | Verify dock gone after delete | GET /api/docks/:id | PASS | 404 Not Found |

### B2. Sync Item Deletion Safety

| ID | Test | Method | Result | Details |
|----|------|--------|--------|---------|
| B2-1 | Item deletion preview | GET /api/sync-items/:id/deletion-preview | PASS | Returns item_type, branch, task_records_count, local_path, has_running_task |
| B2-2 | Item deletion (no running task) | DELETE /api/sync-items/:id | PASS | Returns {status:ok} |
| B2-3 | Item deletion with file cleanup | DELETE /api/sync-items/:id?delete_files=true | PASS | Local files deleted |

**Round 1 Summary: 10/10 PASS (100%)**

## Round 2: Browser-Based Tests

### B1. Dock Deletion Modal

| ID | Test | Steps | Result | Details |
|----|------|-------|--------|---------|
| B1-B1 | Dock delete modal appears | Settings > Docks > click Delete on dock | PASS | Modal shows "删除渡口" title |
| B1-B2 | Modal shows dock context | Observe modal content | PASS | Shows dock name "Default" and root_path |
| B1-B3 | Modal shows sync items count | Observe modal content | PASS | Shows "将删除 1 个同步项" |
| B1-B4 | File deletion checkbox | Observe modal content | PASS | Checkbox "同时删除本地文件" present, checked by default |
| B1-B5 | Cancel button works | Click Cancel | PASS | Modal closes |

### B2. Sync Item Deletion Modal

| ID | Test | Steps | Result | Details |
|----|------|-------|--------|---------|
| B2-B1 | Item delete modal appears | Repositories > click Delete on sync item | PASS | Modal shows "删除同步项" title |
| B2-B2 | Modal shows item context | Observe modal content | PASS | Shows "repo / main" and local path |
| B2-B3 | Modal shows task records info | Observe modal content | PASS | Shows "无任务记录需要删除" when no tasks |
| B2-B4 | Cancel button works | Click Cancel | PASS | Modal closes |

**Round 2 Summary: 9/9 PASS (100%)**

## Overall Summary

| Round | Total | Pass | Fail |
|-------|-------|------|------|
| Round 1 (API) | 10 | 10 | 0 |
| Round 2 (Browser) | 9 | 9 | 0 |
| **Total** | **19** | **19** | **0** |

## Implementation Summary

### B1: Dock Deletion Cascade
- **Backend**: `delete_dock` handler now checks for running tasks, cascades delete (sync_tasks → sync_items → dock_repositories → dock), supports `?delete_files=true` for local file cleanup
- **Backend**: New `GET /api/docks/:id/deletion-preview` endpoint returns counts and running status
- **Frontend**: `ConfirmDeleteModal` replaces native `confirm()` with context-aware modal showing item counts, task records, and file cleanup option

### B2: Sync Item Deletion Safety
- **Backend**: `delete_item` handler now checks `is_item_running()`, returns 409 Conflict if running, cascades delete task records, supports `?delete_files=true`
- **Backend**: New `GET /api/sync-items/:id/deletion-preview` endpoint returns running status, task count, and local path
- **Frontend**: `ConfirmDeleteModal` (type="item") shows item type, branch, local path, and file cleanup option

### B3: Release Cleanup Confirmation
- **Deferred**: Requires changes to sync preview flow (showing files to be cleaned). Better suited as C-class item with Comet proposal.
