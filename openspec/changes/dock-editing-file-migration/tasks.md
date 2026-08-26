# Tasks: Dock Editing with File Migration (C1)

## 1. Backend Models & DB Migration

- [ ] 1.1 Add `DockEditPreview`, `DockEditPreviewItem`, `DockSnapshot`, `MigrationError`, `MigrationSummary`, `DockUpdateResponse` structs to `models.rs`
- [ ] 1.2 Add `dock_snapshot: Option<String>` field to `SyncTask` struct in `models.rs`
- [ ] 1.3 Add `move_files: Option<bool>` to `DockPatch` struct; remove `apply_to` field (was no-op)
- [ ] 1.4 Add `EditPreviewRequest` struct for POST body
- [ ] 1.5 Create DB migration `006_dock_snapshot.sql` — `ALTER TABLE sync_tasks ADD COLUMN dock_snapshot TEXT`
- [ ] 1.6 Update `SyncTaskRepository::create` in `sqlite.rs` to lookup dock by `dock_id` and populate `dock_snapshot` JSON
- [ ] 1.7 Update `SyncTaskRepository` SELECT queries to include `dock_snapshot` column
- [ ] 1.8 Remove `apply_to` from `DockRepository::update` in `sqlite.rs` (was already ignored, now formally removed from struct)

## 2. File Migration Utilities

- [ ] 2.1 Implement `copy_dir_recursive(src, dst)` in `paths.rs` or a new `fs_utils.rs` — recursive directory copy for cross-filesystem fallback
- [ ] 2.2 Implement `count_files_and_size(path)` — walk directory tree, count files and total size, with 10,000 file cap
- [ ] 2.3 Implement `is_path_descendant(child, parent)` — check if a path is inside another

## 3. Dock Migration Lock

- [ ] 3.1 Add `dock_migration_locks: Arc<Mutex<HashSet<String>>>` to `AppState`
- [ ] 3.2 Implement `acquire_migration_lock(dock_id)` / `release_migration_lock(dock_id)` helpers
- [ ] 3.3 Update sync engine (`task_manager.rs`) to check dock_migration_locks before starting sync; queue if locked

## 4. Edit Preview Endpoint

- [ ] 4.1 Implement `dock_edit_preview` handler in `docks.rs` — `POST /api/docks/:id/edit-preview`
- [ ] 4.2 Compute old_path and new_path for each sync item using `resolve_dest_path`
- [ ] 4.3 Count files and total size under each old_path using `spawn_blocking` (with 10K cap)
- [ ] 4.4 Check for running tasks under the dock
- [ ] 4.5 Mark items with `local_path_override` as `is_custom_path: true`
- [ ] 4.6 Register route in `mod.rs`

## 5. Enhanced update_dock Handler

- [ ] 5.1 Pre-validate UNIQUE(root_path) constraint (query before migration)
- [ ] 5.2 Pre-validate path safety (no new_path inside old_path, no new_path already exists)
- [ ] 5.3 Acquire dock migration lock
- [ ] 5.4 Re-check running tasks under lock (409 Conflict if any)
- [ ] 5.5 If `move_files=true`: batch file migration (rename with copy_dir_recursive fallback)
- [ ] 5.6 Migration is idempotent: skip items where old_path == new_path or old_path doesn't exist
- [ ] 5.7 Collect migration errors per item, continue on failure
- [ ] 5.8 Update dock in DB
- [ ] 5.9 If `move_files=false` and paths changed: reset affected items' `current_state` to "idle"
- [ ] 5.10 Release dock migration lock
- [ ] 5.11 Return `DockUpdateResponse` with dock + migration summary
- [ ] 5.12 When only safe attributes change: skip all migration logic (simple DB update, return `DockUpdateResponse` with `migration_summary: None`)

## 6. Frontend: Edit Preview Modal

- [ ] 6.1 Create `DockEditPreviewModal` component
- [ ] 6.2 Show affected items list (name, old path → new path, file count, size)
- [ ] 6.3 Migration options: "Move files" / "Don't move (orphans)"
- [ ] 6.4 Running task warning display
- [ ] 6.5 local_path_override items shown as "not affected (custom path)"
- [ ] 6.6 Call `PATCH /api/docks/:id` with `move_files` on confirm

## 7. Frontend: Enhanced Dock Edit Form

- [ ] 7.1 When root_path or naming_strategy changes, show "Preview Changes" button
- [ ] 7.2 Call edit-preview endpoint (POST) on click
- [ ] 7.3 Show preview modal with results
- [ ] 7.4 On confirm, send PATCH with `move_files`
- [ ] 7.5 Show migration result toast (files moved, errors)
- [ ] 7.6 Remove `apply_to` from frontend `DockPatch` interface

## 8. Frontend: API & Domain Types

- [ ] 8.1 Add `DockEditPreview`, `DockEditPreviewItem`, `DockUpdateResponse`, `MigrationSummary`, `MigrationError` types to `domain.ts`
- [ ] 8.2 Add `dockEditPreview` function to `api.ts` (POST)
- [ ] 8.3 Update `updateDock` in `api.ts` to return `DockUpdateResponse`
- [ ] 8.4 Add `move_files` to `DockPatch` interface; remove `apply_to`
- [ ] 8.5 Add i18n keys for edit preview, migration options, migration result (en + zh)

## 9. Task History: dock_snapshot Display

- [ ] 9.1 Parse `dock_snapshot` JSON in frontend task history
- [ ] 9.2 Show historical dock root_path in task detail (if snapshot exists)
- [ ] 9.3 Show "path may differ" note when no snapshot (old tasks)

## 10. Unit Tests

- [ ] 10.1 Test edit preview with no changes (empty affected items)
- [ ] 10.2 Test edit preview with root_path change (items affected, paths computed)
- [ ] 10.3 Test edit preview with naming_strategy change (all items affected — paths computed dynamically)
- [ ] 10.4 Test edit preview with local_path_override items (marked is_custom_path)
- [ ] 10.5 Test running task blocking (409 Conflict)
- [ ] 10.6 Test file migration: rename success
- [ ] 10.7 Test file migration: cross-filesystem fallback (copy_dir_recursive + delete)
- [ ] 10.8 Test migration error collection (one item fails, others succeed)
- [ ] 10.9 Test UNIQUE(root_path) constraint pre-validation (409 before file ops)
- [ ] 10.10 Test path overlap validation (400 Bad Request)
- [ ] 10.11 Test migration idempotency (skip items already at new path)
- [ ] 10.12 Test dock_snapshot populated on SyncTask creation
- [ ] 10.13 Test current_state reset when move_files=false and paths changed
- [ ] 10.14 Test safe attribute change (no migration, no lock, no running task check)
- [ ] 10.15 Test concurrent sync blocked by migration lock

## 11. Integration Tests

- [ ] 11.1 API: edit preview returns correct affected items
- [ ] 11.2 API: update dock with move_files=true migrates files
- [ ] 11.3 API: update dock with move_files=false (no migration, current_state reset)
- [ ] 11.4 API: running task blocks edit (409)
- [ ] 11.5 API: safe attribute changes don't require preview
- [ ] 11.6 API: UNIQUE(root_path) violation returns 409
- [ ] 11.7 API: migration idempotency (second PATCH skips already-migrated items)
- [ ] 11.8 Browser: edit dock root_path with file migration
- [ ] 11.9 Browser: edit dock naming_strategy with move_files
- [ ] 11.10 Browser: running task warning in preview
- [ ] 11.11 Browser: migration result toast
- [ ] 11.12 Regression: existing dock edit still works for safe attributes
