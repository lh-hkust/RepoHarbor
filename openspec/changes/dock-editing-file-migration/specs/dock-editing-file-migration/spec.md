# Spec: Dock Editing with File Migration (C1)

## Overview

Enhance dock editing to provide file migration guidance when `root_path` or `naming_strategy` changes, and add `dock_snapshot` to sync tasks for historical traceability.

## ADDED Requirements

### Requirement: Edit Preview

The system SHALL provide a `POST /api/docks/:id/edit-preview` endpoint that accepts a JSON body with optional `root_path` and `naming_strategy` fields and returns:
- List of affected sync items with old_path, new_path, path_changed, has_local_files, file_count, total_size, is_custom_path, truncated
- Summary: items_needing_migration, total_files_to_move, total_size_to_move
- Running task check: has_running_tasks, running_item_ids
- Items with `local_path_override` SHALL be marked as `is_custom_path: true` and excluded from migration

File counting SHALL use `tokio::task::spawn_blocking` to avoid blocking the async runtime. A 10,000-file cap per item prevents timeout on large directories.

#### Scenario: root_path change with file migration
- **GIVEN** Dock "Main" with root_path `/mirrors/a`, 2 sync items with local files
- **WHEN** User edits root_path to `/mirrors/b`, chooses "Move files"
- **THEN** Files moved from `/mirrors/a/...` to `/mirrors/b/...`, dock updated, response shows items_moved=2

#### Scenario: root_path change without file migration
- **GIVEN** Dock "Main" with root_path `/mirrors/a`, 2 sync items with local files
- **WHEN** User edits root_path to `/mirrors/b`, chooses "Don't move"
- **THEN** Dock updated, files remain at `/mirrors/a/...`, items' current_state reset to "idle", next sync targets `/mirrors/b/...`

#### Scenario: naming_strategy change with migration
- **GIVEN** Dock with naming_strategy `{owner}/{repo}`, 3 sync items with files
- **WHEN** User changes to `{type}/{owner}/{repo}`, chooses "Move files"
- **THEN** Files migrated to new paths, dock updated, response shows items_moved=3

#### Scenario: naming_strategy change without migration
- **GIVEN** Dock with naming_strategy `{owner}/{repo}`, 3 sync items
- **WHEN** User changes to `{type}/{owner}/{repo}`, chooses "Don't move"
- **THEN** Dock updated, no file migration, items' current_state reset to "idle", next sync uses new strategy

#### Scenario: local_path_override items excluded
- **GIVEN** Dock with 3 sync items, 1 has local_path_override="/custom/path"
- **WHEN** User changes root_path
- **THEN** Preview shows 2 affected items, 1 marked is_custom_path=true

### Requirement: File Migration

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

#### Scenario: Migration error collection
- **GIVEN** Dock with 3 items, 1 has a locked file
- **WHEN** User changes root_path, moves files
- **THEN** 2 items migrated successfully, 1 error in migration_errors, dock still updated

#### Scenario: Migration idempotency (retry)
- **GIVEN** Dock with 3 items, previous migration moved 2 (1 failed)
- **WHEN** User retries PATCH with move_files=true
- **THEN** 2 items skipped (already at new path), 1 retried

#### Scenario: Path overlap validation
- **GIVEN** Dock with root_path `/mirrors/a`
- **WHEN** User changes root_path to `/mirrors/a/sub` (new inside old)
- **THEN** 400 Bad Request returned, no file operations

### Requirement: No Migration (move_files=false or null)

When `move_files` is false or not provided and root_path or naming_strategy changed:
- Dock DB is updated
- Old files remain at old path (orphans)
- Affected sync items' `current_state` SHALL be reset to `"idle"` to force full re-sync at new path
- Next sync uses the new root_path/naming_strategy

#### Scenario: State reset on no-migration edit
- **GIVEN** Dock with root_path `/mirrors/a`, 2 sync items with current_state "synced"
- **WHEN** User edits root_path to `/mirrors/b` without move_files
- **THEN** Dock updated, items' current_state reset to "idle", files remain at `/mirrors/a/...`, next sync targets `/mirrors/b/...`

### Requirement: Running Task Protection

When root_path or naming_strategy changes, the system SHALL check for running tasks under the dock. If any running task exists, return 409 Conflict with running_item_ids. This check is performed under the dock migration lock to prevent TOCTOU races.

Safe attribute changes (name, default_proxy, default_sync_frequency) SHALL NOT require running task check or migration lock.

#### Scenario: Running task blocks edit
- **GIVEN** Dock with 1 sync item currently syncing
- **WHEN** User tries to change root_path
- **THEN** 409 Conflict returned with running_item_ids

#### Scenario: Safe attribute change with running tasks
- **GIVEN** Dock with 1 sync item currently syncing
- **WHEN** User changes only the dock name
- **THEN** Dock updated successfully (no running task check for safe attributes)

### Requirement: Dock Migration Lock

The system SHALL maintain an in-memory `dock_migration_locks: HashSet<String>` on AppState:
- Before migration: insert dock_id, sync engine checks this before starting any sync under the dock
- After migration: remove dock_id (even on error, via Drop guard or explicit cleanup)
- Syncs started while lock is held are rejected with `DockMigrationInProgress` error; user can retry after migration completes

#### Scenario: Concurrent sync blocked by migration lock
- **GIVEN** Dock migration in progress (lock held)
- **WHEN** Scheduler tries to start a sync under the dock
- **THEN** Sync is rejected with DockMigrationInProgress error; user can retry after migration completes

### Requirement: dock_snapshot on SyncTask

- Add `dock_snapshot` TEXT column (JSON) to `sync_tasks` table
- Define `DockSnapshot` struct: `{"root_path": "...", "naming_strategy": "..."}`
- `SyncTaskRepository::create` SHALL look up the dock by `dock_id` and populate `dock_snapshot` at task creation time
- Existing rows have `dock_snapshot = NULL`
- Frontend displays historical path from snapshot; shows "path may differ" note when NULL

#### Scenario: dock_snapshot populated
- **GIVEN** Dock with root_path `/mirrors/a`
- **WHEN** A sync task is created
- **THEN** sync_tasks row has dock_snapshot = `{"root_path": "/mirrors/a", "naming_strategy": "{owner}/{repo}"}`

### Requirement: UNIQUE(root_path) Constraint

If root_path is changed to a path already used by another dock, the system SHALL return 409 Conflict BEFORE any file operations. Pre-validation query: `SELECT 1 FROM docks WHERE root_path = ? AND id != ?`.

#### Scenario: UNIQUE(root_path) violation
- **GIVEN** Dock A with root_path `/mirrors/a`, Dock B with root_path `/mirrors/b`
- **WHEN** User edits Dock A's root_path to `/mirrors/b`
- **THEN** 409 Conflict returned BEFORE any file operations

### Requirement: Migration Idempotency

`PATCH /api/docks/:id` with `move_files=true` SHALL be idempotent:
- If old_path == new_path: skip (no change in naming)
- If old_path doesn't exist (already migrated): skip
- If new_path already exists and old_path doesn't: skip
This enables retry of failed migrations without side effects.

#### Scenario: Retry after partial failure
- **GIVEN** Dock with 3 items, previous migration moved 2 (1 failed with locked file)
- **WHEN** User retries PATCH with move_files=true
- **THEN** 2 items skipped (old_path doesn't exist), 1 item retried (old_path still exists)

#### Scenario: No-op when paths unchanged
- **GIVEN** Dock with root_path `/mirrors/a`, 2 items already at `/mirrors/a/...`
- **WHEN** User sends PATCH with same root_path and move_files=true
- **THEN** All items skipped (old_path == new_path), migration_summary shows items_moved=0, items_skipped=2

### Requirement: Frontend Edit Flow

The frontend SHALL provide the following edit flow:
- When root_path or naming_strategy changes in the edit form, the frontend SHALL show a "Preview Changes" button
- The preview modal SHALL display affected items, migration options, and running task warnings
- On confirm, the frontend SHALL send a PATCH request with the `move_files` field
- The frontend SHALL show a migration result toast: "Moved N items, M errors" or "Dock updated (no migration)"
- The `apply_to` field MUST be removed from DockPatch (was a no-op)

#### Scenario: Preview then confirm with move_files
- **GIVEN** User editing dock form, changed root_path from `/mirrors/a` to `/mirrors/b`
- **WHEN** User clicks "Preview Changes" then confirms with "Move files"
- **THEN** PATCH request sent with move_files=true, result toast shows "Moved N items, M errors"

### Requirement: Response Type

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

#### Scenario: Safe attribute change (no preview needed)
- **GIVEN** Dock with name "Main", default_proxy=null
- **WHEN** User changes name to "Harbor" and default_proxy to "http://127.0.0.1:7890"
- **THEN** Dock updated directly, no preview, no running task check, migration_summary=null
