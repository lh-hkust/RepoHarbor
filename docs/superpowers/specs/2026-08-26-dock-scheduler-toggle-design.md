# C3: Dock-Level Scheduler Toggle — Design Document

**Date:** 2026-08-26  
**Status:** Approved (revised after independent review)  
**Value Score:** 2.85 (P2)  

## Problem

Currently, the scheduler can only be toggled globally — all docks or no docks. Users who want to pause syncs for a specific dock (e.g., temporary maintenance, debugging, storage pressure) must manually disable each sync item's frequency one by one. This is tedious and error-prone.

## Solution

Add a `scheduler_enabled` boolean field to each dock. When disabled, the scheduler skips all sync items belonging to that dock. Toggling off also cancels currently running tasks for that dock.

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| UI placement | Toggle switch in dock row | Quick access, matches global toggle style |
| Toggle-off behavior | Cancel running tasks immediately | Aggressive stop; user wants immediate halt |
| API | Use existing `PATCH /api/docks/:id` | No new endpoint needed |
| Scheduler filter | SQL LEFT JOIN in `list_with_frequency()` | Most efficient, filtering at DB level; LEFT JOIN preserves legacy items with NULL dock_id |
| Config export/import | Out of scope | `scheduler_enabled` is a runtime setting, not a config property; not included in export/import |

## Architecture

### Layer 1: Database

**Migration `007_dock_scheduler_toggle.sql`:**
```sql
ALTER TABLE docks ADD COLUMN scheduler_enabled INTEGER NOT NULL DEFAULT 1;
```

**Fallback in `migrate.rs`:**
1. Add `run_data_migration_v7` function using `ensure_column_exists("docks", "scheduler_enabled", "INTEGER NOT NULL DEFAULT 1")`.
2. Register it in the `DATA_MIGRATIONS` const array (after v6).
3. Update the `CREATE TABLE IF NOT EXISTS docks` DDL in `migrate.rs` to include `scheduler_enabled INTEGER NOT NULL DEFAULT 1` for fresh database creation via fallback path.

### Layer 2: Backend Model (`crates/core/src/models.rs`)

**Dock struct** — add field:
```rust
pub scheduler_enabled: bool,
```

**DockPatch** — add optional field for partial updates:
```rust
pub scheduler_enabled: Option<bool>,
```

**DockSnapshot** — no change needed. `scheduler_enabled` is a dock-level runtime setting, not relevant to task snapshots.

### Layer 3: SQLite Layer (`crates/core/src/db/sqlite.rs`)

**`row_to_dock` mapper:** Read new column with default `true`:
```rust
scheduler_enabled: r.try_get::<i64, _>("scheduler_enabled").ok().unwrap_or(1) != 0,
```

**`DockRepository::create`:** No INSERT change needed. The migration's `DEFAULT 1` ensures new docks get `scheduler_enabled = 1` automatically. The `create()` signature (`name, root_path, naming_strategy`) stays the same.

**`DockRepository::update`:** Add `scheduler_enabled` to the existing unconditional UPDATE statement, following the `unwrap_or` pattern:
```rust
let scheduler_enabled = patch.scheduler_enabled.unwrap_or(existing.scheduler_enabled);
// ... then include scheduler_enabled in the UPDATE SQL
```
The existing `update` method reads the current dock, applies `unwrap_or` for each patch field, then writes ALL fields in a single UPDATE. `scheduler_enabled` follows the same pattern.

**`SyncItemRepository::list_with_frequency`:** Modify SQL to LEFT JOIN docks (preserving legacy items with NULL dock_id):
```sql
SELECT si.* FROM sync_items si
LEFT JOIN docks d ON si.dock_id = d.id
WHERE si.sync_frequency IS NOT NULL
  AND si.sync_frequency != ''
  AND (d.scheduler_enabled = 1 OR d.id IS NULL)
ORDER BY si.created_at DESC
```

The `LEFT JOIN` + `(d.scheduler_enabled = 1 OR d.id IS NULL)` condition ensures:
- Items belonging to enabled docks are included (as before).
- Items belonging to disabled docks are excluded.
- Legacy items with NULL/non-matching `dock_id` are still included (preserving current behavior).

### Layer 4: Task Cancellation (`crates/server/src/routes/docks.rs`)

**Integration point:** In the `update_dock` handler, within the `!dangerous_changed` early-return branch (around line 58-61), before calling `DockRepository::update`.

When `patch.scheduler_enabled == Some(false) && existing.scheduler_enabled == true`:

1. Query all sync items for the dock using the existing pattern:
```rust
let items = SyncItemRepository::list(db, ItemFilter { 
    dock_id: Some(id.clone()), 
    repo_id: None, 
    status: None 
}).await.unwrap_or_default();
```
2. For each item, find running task via new method: `task_manager.get_running_task_id_for_item(&item.id)`
3. If a task is running, cancel it: `task_manager.cancel(&task_id).await`

**New `TaskManager` trait method:** `get_running_task_id_for_item(item_id: &str) -> Option<String>`

Implementation: iterate `running` HashMap values, find the entry where `t.item_id == item_id`, return `Some(t.task_id)`. This is a straightforward addition alongside the existing `is_item_running` method (`task_manager.rs:518-524`).

**DockPatch construction:** Add `scheduler_enabled: None` to all existing `DockPatch` constructions in `docks.rs` (e.g., line 24-25 where `DockPatch { ..., move_files: None }` is constructed).

### Layer 5: Scheduler (`crates/server/src/scheduler_loop.rs`)

No changes needed to `scheduler_tick` itself — the filtering happens in `list_with_frequency()` at the SQL level. The global `scheduler_enabled` check remains as the master kill-switch on top of the per-dock toggle.

### Layer 6: Scheduler Status API (`crates/server/src/routes/scheduler.rs`)

**`get_status` handler:** Currently calls `list_with_frequency()` to count `items_with_schedule`. With the SQL change, this count will only include items from enabled docks. This is the desired behavior — the status shows "how many items are actively scheduled."

To show which docks are disabled, the handler should also call `DockRepository::list(db)` and filter for `scheduler_enabled == false`:

```rust
let docks = DockRepository::list(db).await.unwrap_or_default();
let disabled_dock_names: Vec<String> = docks.iter()
    .filter(|d| !d.scheduler_enabled)
    .map(|d| d.name.clone())
    .collect();
```

**`SchedulerStatus` struct** — add field:
```rust
pub docks_with_scheduler_disabled: Vec<String>,
```

**Frontend `SchedulerStatus` interface** (`domain.ts`) — add corresponding field:
```typescript
docks_with_scheduler_disabled: string[];
```

### Layer 7: Frontend

**`domain.ts`:**
```typescript
// Dock interface — add field
scheduler_enabled: boolean;

// DockPatch interface — add optional field
scheduler_enabled?: boolean;

// SchedulerStatus interface — add field
docks_with_scheduler_disabled: string[];
```

**`SettingsView.tsx`:** Add a toggle switch in each dock row, between `dock-row-info` and `dock-row-actions` divs:
```tsx
<label className="toggle-switch">
  <input type="checkbox" checked={dock.scheduler_enabled} onChange={async () => {
    await api.updateDock(dock.id, { scheduler_enabled: !dock.scheduler_enabled });
    await refresh();
  }} />
  <span className="toggle-slider" />
</label>
```

**`i18n.ts`:** Add keys:
- `dockSchedulerEnabled: 'Scheduler'` (en) / `dockSchedulerEnabled: '调度'` (zh)
- `dockSchedulerDisabled: 'Scheduler paused'` (en) / `dockSchedulerDisabled: '调度已暂停'` (zh)

## Error Handling

- **Invalid `scheduler_enabled` value:** SQLite stores as INTEGER (0 or 1); `row_to_dock` handles missing column gracefully with default `true` (1).
- **Task cancellation failure:** If `cancel()` fails (task already completed), log a warning but don't fail the dock update. The dock's `scheduler_enabled` is still set to `false`.
- **Concurrent toggle:** If two requests toggle the same dock simultaneously, the last write wins (standard SQLite behavior). No special handling needed.
- **TOCTOU in task cancellation:** There is a small window between `is_item_running` check and `cancel()` call where a task could complete. This is acceptable — `cancel()` will return an error for already-completed tasks, which is logged and ignored.
- **`DockSnapshot` consistency:** If a task is running when the dock is toggled off, the snapshot was taken at task creation time. The snapshot doesn't include `scheduler_enabled` (not needed — it's a dock-level runtime setting, not a per-task property).

## Testing

### Unit Tests
1. **Migration test:** Column `scheduler_enabled` exists after migration, defaults to `true` (1).
2. **Scheduler filter test:** `list_with_frequency()` returns no items for docks with `scheduler_enabled = false`, but still returns items with NULL `dock_id`.
3. **Task cancellation test:** When dock scheduler is toggled off, running tasks for that dock are cancelled.
4. **Dock update test:** `PATCH /api/docks/:id` with `{ scheduler_enabled: false }` updates the field correctly.
5. **Dock create test:** New docks default to `scheduler_enabled = true`.
6. **Scheduler status test:** `GET /api/scheduler/status` returns `docks_with_scheduler_disabled` list.

### Integration Tests
1. **API:** Create dock → toggle scheduler off → verify `GET /api/docks` shows `scheduler_enabled: false`.
2. **Scheduler:** Create dock with scheduled item → toggle dock scheduler off → wait for tick → verify no sync task started.
3. **Task cancellation:** Start sync task → toggle dock scheduler off → verify task cancelled.
4. **Browser:** Navigate to Settings → Docks → toggle switch visible and functional.

## Scope Boundaries

- **In scope:** `scheduler_enabled` field on docks, SQL LEFT JOIN filter in `list_with_frequency()`, task cancellation on toggle-off, UI toggle switch in dock row, `SchedulerStatus` extension.
- **Out of scope:** Per-item scheduler toggle (already exists via `sync_frequency`), bulk dock scheduler operations, scheduler history/audit log, config export/import of `scheduler_enabled`.
