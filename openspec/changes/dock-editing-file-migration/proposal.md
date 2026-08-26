# Proposal: Dock Editing with File Migration (C1)

## Why

Currently, editing a dock's `root_path` or `naming_strategy` performs a silent SQL UPDATE with no file migration guidance. This creates two safety issues:

1. **root_path change**: All sync items' destination paths change, but local files remain at the old path — creating orphan files and breaking future syncs (which will re-download to the new path).
2. **naming_strategy change**: Affects path computation for new sync items, but the user is not informed that existing items are unaffected.

Additionally, historical sync tasks store only `dock_id` (a reference), not a snapshot of the dock's configuration at sync time. If a dock's root_path or naming_strategy changes, historical tasks lose their ability to trace back to the original destination path.

## What Changes

1. **Edit preview endpoint**: `GET /api/docks/:id/edit-preview` — computes old vs new destination paths for all sync items under the dock, reports which items need file migration, total file count and size.
2. **File migration on root_path change**: When root_path changes, offer the user a choice: "move files" (batch rename/copy) or "don't move" (new path for future syncs only, old files become orphans).
3. **naming_strategy apply_to**: Use the existing `apply_to` field (`new_only` | `all`). `new_only` (default) only affects future sync items. `all` recomputes paths for existing items and offers file migration.
4. **Running task check**: Block root_path and naming_strategy(apply_to=all) edits when any sync item under the dock has a running task.
5. **dock_snapshot on SyncTask**: Add `dock_snapshot` JSON column to `sync_tasks` table, storing `{ root_path, naming_strategy }` at task creation time for historical traceability.
6. **Frontend edit modal**: When editing a dock with path/strategy changes, show a preview modal with affected items, file counts, and migration options.

## Capabilities

- Dock edit preview with file-level impact analysis
- Batch file migration for root_path changes
- naming_strategy apply_to (new_only vs all)
- Running task protection
- Historical task dock snapshot

## Impact

- **Backend**: New edit-preview endpoint, enhanced update_dock handler with migration logic, DB migration for dock_snapshot column
- **Frontend**: New edit preview modal, enhanced dock edit form with apply_to selector
- **Tests**: Unit tests for path computation, API tests for edit preview and migration, browser tests for edit flow
