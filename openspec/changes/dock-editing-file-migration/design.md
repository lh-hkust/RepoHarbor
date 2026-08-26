# Design: Dock Editing with File Migration (C1)

## Context

RepoHarbor's dock model stores `root_path` and `naming_strategy` as configuration that determines where sync item files are placed on disk. The current `update_dock` handler (`crates/server/src/routes/docks.rs:41-44`) is a trivial DB pass-through with no file system awareness. This design addresses the gap by adding preview, migration, and historical snapshot capabilities.

## Design Decisions

### D1: Attribute Classification

Dock attributes are classified by safety level:

| Attribute | Safety | Edit Flow |
|-----------|--------|-----------|
| `name` | Safe | Direct edit, no preview |
| `default_proxy` | Safe | Direct edit, no preview |
| `default_sync_frequency` | Safe | Direct edit, no preview |
| `naming_strategy` | Dangerous | Preview + migration choice (move / don't move) |
| `root_path` | Critical | Preview + migration choice (move / don't move) |

When only safe attributes change, the edit proceeds as a simple DB update (current behavior). When dangerous or critical attributes change, the edit flow includes a preview step.

**Key insight**: `resolve_dest_path` (`paths.rs:24-55`) is called dynamically at sync time using the dock's **current** `naming_strategy` from the DB. This means changing `naming_strategy` affects ALL items on the next sync, regardless of any flag. The only question is whether to migrate existing files NOW or leave them as orphans.

**Design choice**: Remove the pre-existing `apply_to` field (which was a no-op in `DockRepository::update`). Use only `move_files: Option<bool>`:
- `move_files=true`: Migrate files to new paths immediately. Next sync is incremental at new location.
- `move_files=false` (default): Don't migrate. Next sync uses new paths; old files become orphans (mirror mode deletes them, non-mirror leaves them).
- `move_files=null` (not provided): Same as false — no migration.

### D2: Edit Preview Endpoint

**`POST /api/docks/:id/edit-preview`** with JSON body:

```rust
#[derive(Deserialize)]
pub struct EditPreviewRequest {
    pub root_path: Option<String>,
    pub naming_strategy: Option<String>,
}
```

Returns a `DockEditPreview` struct:

```rust
pub struct DockEditPreviewItem {
    pub item_id: String,
    pub repo_full_name: String,       // "owner/repo"
    pub item_type: String,             // "repo" or "release"
    pub old_path: String,
    pub new_path: String,
    pub path_changed: bool,
    pub has_local_files: bool,         // old_path exists on disk
    pub file_count: u64,               // file count under old_path
    pub total_size: u64,               // total bytes under old_path
    pub is_custom_path: bool,          // item has local_path_override
}

pub struct DockEditPreview {
    pub dock_id: String,
    pub dock_name: String,
    pub old_root_path: String,
    pub new_root_path: String,
    pub old_naming_strategy: String,
    pub new_naming_strategy: String,
    pub root_path_changed: bool,
    pub naming_strategy_changed: bool,
    pub affected_items: Vec<DockEditPreviewItem>,
    pub items_needing_migration: usize,
    pub total_files_to_move: u64,
    pub total_size_to_move: u64,
    pub has_running_tasks: bool,
    pub running_item_ids: Vec<String>,
}
```

The preview computes `resolve_dest_path` for each sync item using both the old dock config (current DB values) and the new dock config (from request body). Items where `path_changed && has_local_files && !is_custom_path` need migration.

**Performance**: Directory walking for file counting uses `tokio::task::spawn_blocking` to avoid blocking the async runtime. A configurable limit caps the walk at 10,000 files per item — beyond that, `file_count` and `total_size` are reported as `0` with a `truncated: true` flag (not shown in UI, just prevents timeout).

### D3: File Migration — Operation Order and Safety

**Critical**: Operations are ordered to prevent data loss:

1. **Pre-validate UNIQUE constraint**: Query `SELECT 1 FROM docks WHERE root_path = ? AND id != ?` before starting migration. If conflict, return 409 immediately — no files touched.
2. **Pre-validate path safety**: Check no `new_path` is a descendant of any `old_path` (or vice versa). Check no `new_path` already exists (unless it's the same as `old_path`). Return 400 if any check fails.
3. **Acquire dock migration lock**: Set an in-memory flag `migration_in_progress: HashSet<String>` on `AppState` (or use `tokio::sync::Mutex`). Sync engine checks this before starting any sync under this dock; if set, the sync is queued.
4. **Re-check running tasks**: Under the lock, verify no tasks are running. If any are running, release lock and return 409.
5. **Migrate files**: For each affected item:
   - Compute `old_path = resolve_dest_path(old_dock, repo, item)`
   - Compute `new_path = resolve_dest_path(new_dock, repo, item)`
   - If `old_path == new_path` or `old_path` doesn't exist: skip (idempotent)
   - Create parent directories for `new_path`
   - Attempt `std::fs::rename(old_path, new_path)`
   - If rename fails (cross-filesystem), use `copy_dir_recursive` + `remove_dir_all`
6. **Update dock in DB**: Apply the `DockPatch` to the database.
7. **Reset `current_state`**: If `move_files=false` and paths changed, reset all affected sync items' `current_state` to `"idle"` to force a full re-sync at the new path on next sync.
8. **Release dock migration lock**.
9. **Return response** with migration summary.

**Idempotency**: `PATCH /api/docks/:id` with `move_files=true` is idempotent — it detects items already at the new path (old_path doesn't exist or new_path already exists) and skips them. This serves as a retry mechanism for failed migrations.

### D4: Recursive Directory Copy

The existing `move_item` pattern uses `std::fs::copy` as a fallback, but that only works for files. For directories, implement:

```rust
fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}
```

After successful copy, `fs::remove_dir_all(src)` cleans up the source.

### D5: Dock Migration Lock (Concurrency Protection)

Add an in-memory `dock_migration_locks: Arc<tokio::sync::Mutex<HashSet<String>>>` to `AppState`.

- Before migration: acquire lock, insert dock_id, release mutex.
- Sync engine (`task_manager.rs`): before starting a sync, check if dock_id is in the set. If yes, queue the task (don't start).
- After migration: acquire lock, remove dock_id, release mutex.
- On panic/error: use a `Drop` guard or `defer` pattern to ensure removal.

This eliminates the TOCTOU race between the running-task check and migration.

### D6: dock_snapshot on SyncTask

Add a `dock_snapshot` TEXT column (JSON) to the `sync_tasks` table:

```sql
ALTER TABLE sync_tasks ADD COLUMN dock_snapshot TEXT;
```

Define a typed struct:

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockSnapshot {
    pub root_path: String,
    pub naming_strategy: String,
}
```

The `SyncTask` struct gains `dock_snapshot: Option<String>` (JSON string of `DockSnapshot`).

**Population**: `SyncTaskRepository::create` in `sqlite.rs` does an internal dock lookup (by `task.dock_id`) and serializes the dock's `root_path` and `naming_strategy` into the `dock_snapshot` column. This adds one SELECT query per task creation, consistent with the existing pattern where `create` does a post-insert SELECT.

**Migration**: Existing sync_tasks rows have `dock_snapshot = NULL`. Frontend shows "path may differ" note when NULL.

### D7: Response Type

Define explicit response structs:

```rust
#[derive(Serialize)]
pub struct MigrationError {
    pub item_id: String,
    pub repo_full_name: String,
    pub old_path: String,
    pub new_path: String,
    pub error: String,
}

#[derive(Serialize)]
pub struct MigrationSummary {
    pub items_moved: usize,
    pub items_skipped: usize,      // already at new path or no local files
    pub items_failed: usize,
    pub errors: Vec<MigrationError>,
}

#[derive(Serialize)]
pub struct DockUpdateResponse {
    pub dock: Dock,
    pub migration_summary: Option<MigrationSummary>,  // None if no migration attempted
}
```

### D8: Frontend Edit Flow

1. User clicks "Edit" on a dock → form opens with current values
2. User changes root_path or naming_strategy → form shows "Preview Changes" button
3. User clicks "Preview Changes" → calls `POST /api/docks/:id/edit-preview`
4. Preview modal shows:
   - Affected items list (item name, old path → new path, file count, size)
   - Items with `local_path_override` shown as "not affected (custom path)"
   - Migration options: "Move files to new location" / "Don't move (old files become orphans)"
   - Running task warning if applicable
5. User confirms → calls `PATCH /api/docks/:id` with `move_files` field
6. Response includes `DockUpdateResponse` with migration summary
7. Toast shows: "Moved N items, M errors" or "Dock updated (no migration)"

**DockPatch changes**: Remove `apply_to` field (was a no-op). Add `move_files: Option<bool>`.

### D9: local_path_override Interaction

Sync items with `local_path_override` are NOT affected by root_path or naming_strategy changes — their paths are absolute and independent of the dock config. The preview marks these items as `is_custom_path: true` and excludes them from migration.

### D10: Error Handling Summary

| Scenario | Behavior |
|----------|----------|
| UNIQUE(root_path) conflict | 409 before any file operation |
| Path overlap (new inside old) | 400 before any file operation |
| Running task detected | 409 before any file operation |
| Single item migration fails | Continue with remaining items; collect error |
| All migrations fail | DB still updated; all errors in summary |
| DB update fails after migration | Files at new path, DB at old config — return 500 with detail (user can retry PATCH to update DB) |
| Sync starts during migration | Blocked by dock_migration_lock; queued |
