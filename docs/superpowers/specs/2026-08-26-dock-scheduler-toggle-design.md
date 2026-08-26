# C3: Dock-Level Scheduler Toggle — Design Document

**Date:** 2026-08-26  
**Status:** Approved  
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
| Scheduler filter | SQL JOIN in `list_with_frequency()` | Most efficient, filtering at DB level |

## Architecture

### Layer 1: Database

**Migration `007_dock_scheduler_toggle.sql`:**
```sql
ALTER TABLE docks ADD COLUMN scheduler_enabled INTEGER NOT NULL DEFAULT 1;
```

**Fallback in `migrate.rs`:** Use `ensure_column_exists` to add `scheduler_enabled` to `docks` table for existing databases.

### Layer 2: Backend Model (`crates/core/src/models.rs`)

**Dock struct** — add field:
```rust
pub scheduler_enabled: bool,
```

**DockPatch** — add optional field for partial updates:
```rust
pub scheduler_enabled: Option<bool>,
```

**CreateDockRequest** (in `docks.rs`) — add optional field:
```rust
pub scheduler_enabled: Option<bool>,
```

### Layer 3: SQLite Layer (`crates/core/src/db/sqlite.rs`)

**`row_to_dock` mapper:** Read new column with default `true`:
```rust
scheduler_enabled: r.try_get::<i64, _>("scheduler_enabled").ok().unwrap_or(1) != 0,
```

**`DockRepository::create`:** Include `scheduler_enabled` in INSERT (default to true if not specified).

**`DockRepository::update`:** Add `scheduler_enabled` to UPDATE SQL when `patch.scheduler_enabled` is `Some`.

**`SyncItemRepository::list_with_frequency`:** Modify SQL to JOIN docks:
```sql
SELECT si.* FROM sync_items si
JOIN docks d ON si.dock_id = d.id
WHERE si.sync_frequency IS NOT NULL
  AND si.sync_frequency != ''
  AND d.scheduler_enabled = 1
ORDER BY si.created_at DESC
```

This ensures disabled docks' items are never considered by the scheduler — filtering at the database level for maximum efficiency.

### Layer 4: Task Cancellation (`crates/server/src/routes/docks.rs`)

When `PATCH /api/docks/:id` changes `scheduler_enabled` from `true` to `false`:

1. Query all sync items for the dock: `db.list_by_dock(dock_id)`
2. For each item, check if a task is running: `task_manager.is_item_running(item_id)`
3. If running, cancel the task: `task_manager.cancel_task(task_id)`

**New task_manager method needed:** `get_running_task_id_for_item(item_id: &str) -> Option<String>`

This method searches the running tasks map for a task associated with the given item_id and returns its task_id for cancellation.

### Layer 5: Scheduler (`crates/server/src/scheduler_loop.rs`)

No changes needed to `scheduler_tick` itself — the filtering happens in `list_with_frequency()` at the SQL level. The global `scheduler_enabled` check remains as the master kill-switch.

### Layer 6: Frontend

**`domain.ts`:**
```typescript
// Dock interface — add field
scheduler_enabled: boolean;

// DockPatch interface — add optional field
scheduler_enabled?: boolean;
```

**`SettingsView.tsx`:** Add a toggle switch in each dock row, between the dock info and the Edit/Delete buttons:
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

### Layer 7: Scheduler Status API (`crates/server/src/routes/scheduler.rs`)

Extend `SchedulerStatus` to include per-dock information:
```rust
pub struct SchedulerStatus {
    pub enabled: bool,
    pub check_interval_secs: u64,
    pub items_with_schedule: usize,
    pub docks_with_scheduler_disabled: Vec<String>,  // dock names
}
```

This lets the frontend show which docks have their scheduler disabled.

## Error Handling

- **Invalid `scheduler_enabled` value:** SQLite stores as INTEGER (0 or 1); `row_to_dock` handles missing column gracefully with default `true`.
- **Task cancellation failure:** If `cancel_task` fails (task already completed), log a warning but don't fail the dock update.
- **Concurrent toggle:** If two requests toggle the same dock simultaneously, the last write wins (standard SQLite behavior). No special handling needed.

## Testing

### Unit Tests
1. **Migration test:** Column `scheduler_enabled` exists after migration, defaults to `true` (1).
2. **Scheduler filter test:** `list_with_frequency()` returns no items for docks with `scheduler_enabled = false`.
3. **Task cancellation test:** When dock scheduler is toggled off, running tasks for that dock are cancelled.
4. **Dock update test:** `PATCH /api/docks/:id` with `{ scheduler_enabled: false }` updates the field correctly.
5. **Dock create test:** New docks default to `scheduler_enabled = true`.

### Integration Tests
1. **API:** Create dock → toggle scheduler off → verify `GET /api/docks` shows `scheduler_enabled: false`.
2. **Scheduler:** Create dock with scheduled item → toggle dock scheduler off → wait for tick → verify no sync task started.
3. **Task cancellation:** Start sync task → toggle dock scheduler off → verify task cancelled.
4. **Browser:** Navigate to Settings → Docks → toggle switch visible and functional.

## Scope Boundaries

- **In scope:** `scheduler_enabled` field on docks, SQL filter in `list_with_frequency()`, task cancellation on toggle-off, UI toggle switch in dock row.
- **Out of scope:** Per-item scheduler toggle (already exists via `sync_frequency`), bulk dock scheduler operations, scheduler history/audit log.
