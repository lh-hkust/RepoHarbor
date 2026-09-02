# Spec: Dock Editing with File Migration (C1)

## Overview

Enhance dock editing to provide file migration guidance when `root_path` or `naming_strategy` changes, and add `dock_snapshot` to sync tasks for historical traceability.

## ADDED Requirements

### REQ-1: Edit Preview

The system SHALL provide a `POST /api/docks/:id/edit-preview` endpoint that accepts a JSON body with optional `root_path` and `naming_strategy` fields and returns:
- List of affected sync items with old_path, new_path, path_changed, has_local_files, file_count, total_size, is_custom_path, truncated
- Summary: items_needing_migration, total_files_to_move, total_size_to_move
- Running task check: has_running_tasks, running_item_ids
- Items with `local_path_override` SHALL be marked as `is_custom_path: true` and excluded from migration

File counting SHALL use `tokio::task::spawn_blocking` to avoid blocking the async runtime. A 10,000-file cap per item prevents timeout on large directories.

### REQ-2: File Migration

When `move_files=true` in the PATCH request and root_path or naming_strategy changed:

**Operation order (prevents data loss):**
1. Pre-validate UNIQUE(root_path) constraint — 409 if conflict, no files touched
2. Pre-validate path safety — 400 if new_path is inside old_path or vice versa, or if new_path already exists
3. Acquire dock migration lock (in-memory mutex on AppState)
4. Re-check running tasks under lock — 409 if any running
5. For each affected item (idempotent — skip if old_path == new_path or old_path doesn't exist):
   - Create parent directories for new_path
   - Attempt `std::fs::rename(old_path, new_path)`
   - If rename fails (cross-filesystem), use `copy_dir_recursive` + `remove_dir_all`
6. Update dock in DB
7. Release dock migration lock
8. Return `DockUpdateResponse` with dock + migration summary

Migration errors SHALL be collected per-item; remaining items continue migration. The dock DB update SHALL proceed regardless of migration errors.

### REQ-3: No Migration (move_files=false or null)

When `move_files` is false or not provided and root_path or naming_strategy changed:
- Dock DB is updated
- Old files remain at old path (orphans)
- Affected sync items' `current_state` SHALL be reset to `"idle"` to force full re-sync at new path
- Next sync uses the new root_path/naming_strategy

### REQ-4: Running Task Protection

When root_path or naming_strategy changes, the system SHALL check for running tasks under the dock. If any running task exists, return 409 Conflict with running_item_ids. This check is performed under the dock migration lock to prevent TOCTOU races.

Safe attribute changes (name, default_proxy, default_sync_frequency) SHALL NOT require running task check or migration lock.

### REQ-5: Dock Migration Lock

The system SHALL maintain an in-memory `dock_migration_locks: HashSet<String>` on AppState:
- Before migration: insert dock_id, sync engine checks this before starting any sync under the dock
- After migration: remove dock_id (even on error, via Drop guard or explicit cleanup)
- Syncs started while lock is held are rejected with `DockMigrationInProgress` error; user can retry after migration completes

### REQ-6: dock_snapshot on SyncTask

- Add `dock_snapshot` TEXT column (JSON) to `sync_tasks` table
- Define `DockSnapshot` struct: `{"root_path": "...", "naming_strategy": "..."}`
- `SyncTaskRepository::create` SHALL look up the dock by `dock_id` and populate `dock_snapshot` at task creation time
- Existing rows have `dock_snapshot = NULL`
- Frontend displays historical path from snapshot; shows "path may differ" note when NULL

### REQ-7: UNIQUE(root_path) Constraint

If root_path is changed to a path already used by another dock, the system SHALL return 409 Conflict BEFORE any file operations. Pre-validation query: `SELECT 1 FROM docks WHERE root_path = ? AND id != ?`.

### REQ-8: Migration Idempotency

`PATCH /api/docks/:id` with `move_files=true` SHALL be idempotent:
- If old_path == new_path: skip (no change in naming)
- If old_path doesn't exist (already migrated): skip
- If new_path already exists and old_path doesn't: skip
This enables retry of failed migrations without side effects.

### REQ-9: Frontend Edit Flow

- When root_path or naming_strategy changes in the edit form, show "Preview Changes" button
- Preview modal shows affected items, migration options, and running task warnings
- On confirm, PATCH with `move_files` field
- Show migration result toast: "Moved N items, M errors" or "Dock updated (no migration)"
- `apply_to` field is removed from DockPatch (was a no-op)

### REQ-10: Response Type

The `PATCH /api/docks/:id` response SHALL return `DockUpdateResponse`:
```json
{
  "dock": { ... },
  "migration_summary": {
    "items_moved": 2,
    "items_skipped": 1,
    "items_failed": 0,
    "errors": []
  }
}
```
`migration_summary` is `null` when no migration was attempted (safe attribute changes only).

## Scenarios

### Scenario 1: root_path change with file migration

- Given: Dock "Main" with root_path `/mirrors/a`, 2 sync items with local files
- When: User edits root_path to `/mirrors/b`, chooses "Move files"
- Then: Files moved from `/mirrors/a/...` to `/mirrors/b/...`, dock updated, response shows items_moved=2

### Scenario 2: root_path change without file migration

- Given: Dock "Main" with root_path `/mirrors/a`, 2 sync items with local files
- When: User edits root_path to `/mirrors/b`, chooses "Don't move"
- Then: Dock updated, files remain at `/mirrors/a/...`, items' current_state reset to "idle", next sync targets `/mirrors/b/...`

### Scenario 3: naming_strategy change with migration

- Given: Dock with naming_strategy `{owner}/{repo}`, 3 sync items with files
- When: User changes to `{type}/{owner}/{repo}`, chooses "Move files"
- Then: Files migrated to new paths, dock updated, response shows items_moved=3

### Scenario 4: naming_strategy change without migration

- Given: Dock with naming_strategy `{owner}/{repo}`, 3 sync items
- When: User changes to `{type}/{owner}/{repo}`, chooses "Don't move"
- Then: Dock updated, no file migration, items' current_state reset to "idle", next sync uses new strategy

### Scenario 5: Running task blocks edit

- Given: Dock with 1 sync item currently syncing
- When: User tries to change root_path
- Then: 409 Conflict returned with running_item_ids

### Scenario 6: Safe attribute change (no preview needed)

- Given: Dock with name "Main", default_proxy=null
- When: User changes name to "Harbor" and default_proxy to "http://127.0.0.1:7890"
- Then: Dock updated directly, no preview, no running task check, migration_summary=null

### Scenario 7: local_path_override items excluded

- Given: Dock with 3 sync items, 1 has local_path_override="/custom/path"
- When: User changes root_path
- Then: Preview shows 2 affected items, 1 marked is_custom_path=true

### Scenario 8: UNIQUE(root_path) violation

- Given: Dock A with root_path `/mirrors/a`, Dock B with root_path `/mirrors/b`
- When: User edits Dock A's root_path to `/mirrors/b`
- Then: 409 Conflict returned BEFORE any file operations

### Scenario 9: dock_snapshot populated

- Given: Dock with root_path `/mirrors/a`
- When: A sync task is created
- Then: sync_tasks row has dock_snapshot = `{"root_path": "/mirrors/a", "naming_strategy": "{owner}/{repo}"}`

### Scenario 10: Migration error collection

- Given: Dock with 3 items, 1 has a locked file
- When: User changes root_path, moves files
- Then: 2 items migrated successfully, 1 error in migration_errors, dock still updated

### Scenario 11: Migration idempotency (retry)

- Given: Dock with 3 items, previous migration moved 2 (1 failed)
- When: User retries PATCH with move_files=true
- Then: 2 items skipped (already at new path), 1 retried

### Scenario 12: Path overlap validation

- Given: Dock with root_path `/mirrors/a`
- When: User changes root_path to `/mirrors/a/sub` (new inside old)
- Then: 400 Bad Request returned, no file operations

### Scenario 13: Concurrent sync blocked by migration lock

- Given: Dock migration in progress (lock held)
- When: Scheduler tries to start a sync under the dock
- Then: Sync is queued (not started) until lock released

### Scenario 14: Safe attribute change with running tasks

- Given: Dock with 1 sync item currently syncing
- When: User changes only the dock name
- Then: Dock updated successfully (no running task check for safe attributes)
