---
comet_change: repo-list-ux
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-11-repo-list-ux
status: final
---

# Design: Repository List UX Optimization

**Change ID:** `repo-list-ux`
**Phase:** 1 of 3 (Repository Section UX)
**Date:** 2026-09-10
**Status:** Draft

## Overview

Optimize the Repository list view with better filtering, sorting, column information density, click hot zones, and action buttons. This is Phase 1 of a 3-phase UX improvement plan for the Repository section.

**Phase 2** (`sync-item-ux`): Branch auto-query, drawer compact display, dirty state clarification.
**Phase 3** (`sync-items-flat-view`): Flat sync item management new tab.

## Goals

- Users can filter repos by dock via a top-level dropdown
- Search matches repo name, owner, URL, platform, and dock names
- Every sortable column header is clickable with asc/desc toggle
- Each row shows: platform badge, repo name + owner, sync item count, dock names, sync status, size
- 3 hot zones per row: repo name (open drawer), status (Popover sync history), size (Popover size breakdown)
- 3 hover action buttons per row: sync/stop toggle, pause/resume toggle, delete
- Delete repository shows impact scope (sync item count, task count, total size) with optional local file deletion
- New `paused` field on SyncItem for persistent pause (keeps local files, stops scheduled syncs)

## Non-Goals

- Edit repository URL/protocol (deferred to future change)
- Pagination or virtual scrolling (repo count typically <100, scroll is sufficient)
- Per-column filter triggers on row cells (top-level filters handle this)
- Platform icon library (use text badges instead)

## Architecture

### Component Decomposition

Current `RepositoryView.tsx` (783 lines) is split into focused components:

```
RepositoryView (container, ~100 lines)
  ├── RepoToolbar (~80 lines)
  │   ├── DockFilter (dock dropdown)
  │   └── SizeRangeFilter (reuse existing SIZE_RANGES)
  ├── RepoTable (~120 lines)
  │   └── RepoRow (~100 lines)
  │       ├── StatusPopover (~60 lines)
  │       └── SizePopover (~60 lines)
  ├── RepoDrawer (sync item drawer, ~200 lines, extracted from current code)
  ├── RepoDeleteModal (~50 lines)
  └── (existing modals unchanged: AddSyncItemModal, ConfirmDeleteModal, etc.)
```

Each file <200 lines, single responsibility. Existing modals remain unchanged.

### Data Flow

```
ConfigContext
  └── RepositoryView
        ├── RepoToolbar ← docks, selectedDock, searchQuery, sortBy, sortOrder, sizeRange
        ├── RepoTable ← repositories (filtered+sorted), repoDockNames, repoAggregatedStatus
        │   └── RepoRow ← repo, dockNames, aggregatedStatus, onOpenDrawer, onStatusClick, onSizeClick, onAction
        │       ├── StatusPopover ← lazy-load api.listSyncItems({ repo_id }), cached
        │       └── SizePopover ← same lazy-load, cached
        ├── RepoDrawer ← selectedRepo, syncItems, syncTasks
        └── RepoDeleteModal ← repo, deletePreview data
```

## Frontend Design

### Table Columns (5 columns)

| # | Column | Content | Hot Zone? | Click Behavior |
|---|--------|---------|-----------|----------------|
| 1 | Repository | Platform badge + repo name + owner (subtext) + sync item count badge | Yes | Open drawer |
| 2 | Dock | Comma-separated dock names | No | Display only |
| 3 | Sync Status | Status dot + label | Yes | Popover: per-sync-item last_status + last_synced_at |
| 4 | Size | `formatSize(total_size)` | Yes | Popover: per-sync-item storage_size breakdown |
| 5 | Actions | 3 hover buttons | No | Button actions |

**Row click**: Entire row click opens drawer (preserves current behavior). Status/Size columns use `e.stopPropagation()` to show Popovers instead.

### Table Header Sorting

Columns 1-4 clickable, toggle asc/desc on click. Current sort column shows arrow indicator.

| Column | Sort Key | Sort Logic |
|--------|----------|------------|
| Repository | `name` | Alphabetical by repo name (case-insensitive) |
| Dock | `dock` | Alphabetical by first dock name |
| Sync Status | `status` | Priority: synced(0) > partial(1) > failed(2) > not_synced(3) |
| Size | `size` | Numeric by total_size |

Sorting is client-side (same as current). Status priority computed from `aggregated_status` field.

### Toolbar

```
[Search: repo name / platform / dock name...]  [Dock: All ▾]  [Size: All]  [+ Add Repository]
```

- **Search**: Expanded to match `repo`, `owner`, `url`, `platform`, and dock names (case-insensitive `includes`)
- **Dock filter**: Dropdown populated from `docks` list. Selecting a dock calls `api.listRepositories(dockId)`. Default "All Docks".
- **Sticky header**: `position: sticky; top: 0` on table header row

### Hot Zones

**Status Popover** (clicking sync status cell):
- Lazy-loads `api.listSyncItems({ repo_id })` on first click
- Caches result in component state (keyed by repo_id)
- Shows loading spinner during fetch
- Displays each sync item's: type badge, branch, last_status dot + label, last_synced_at
- Closes on outside click or Escape

**Size Popover** (clicking size cell):
- Same lazy-load and cache mechanism
- Displays each sync item's: type badge, branch, storage_size
- Shows total at bottom
- Closes on outside click or Escape

### Action Buttons (hover display)

3 buttons appear on row hover:

| Button | Icon | Behavior |
|--------|------|----------|
| Sync/Stop | ↻ / ⏸ | When idle: batch submit all source-type sync items via `api.preview(itemIds)`. When syncing: cancel all active tasks via loop `api.cancelTask(taskId)`. Release-type items are NOT batch-synced (they require individual preview confirmation). |
| Pause/Resume | 🔒 / 🔓 | Toggle `paused` field on all sync items for this repo via `api.updateSyncItem(id, { paused: true/false })`. Paused items: scheduler skips, local files preserved, still searchable. |
| Delete | ✕ | Open RepoDeleteModal |

**Visibility**: `opacity: 0` by default, `opacity: 1` on `tr:hover`. Buttons have `e.stopPropagation()` to prevent row click.

### Delete Repository Modal

```
┌─────────────────────────────────────┐
│  Delete Repository                  │
├─────────────────────────────────────┤
│  This will delete:                  │
│  • 3 sync items                     │
│  • 12 task records                   │
│  • 5.2 GB local files               │
│                                     │
│  ☐ Also delete local files          │
│                                     │
│  [Cancel]           [Confirm Delete] │
└─────────────────────────────────────┘
```

- Fetches impact data from `GET /api/repositories/:id/delete-preview`
- Checkbox "Also delete local files" (unchecked = delete records only)
- "Confirm Delete" calls `DELETE /api/repositories/:id?delete_files=true|false`

### Platform Badge

Text badge (not icon): `GitHub` / `GitLab` / `Gitee` / etc. Derived from `repo.platform` field. Styled as small colored badge.

### Dirty State Indicator

If any sync item in a repo has `dirty=true`, show a small "config changed" indicator next to the sync status. This surfaces the dirty state at the repo level without requiring the user to open the drawer.

## Backend Design

### 1. RepositoryListItem Enhancement

Add 4 fields to `RepositoryListItem`:

**Rust** (`crates/core/src/models.rs`):
```rust
pub struct RepositoryListItem {
    // ... existing fields ...
    pub total_size: i64,
    pub sync_item_count: i64,       // NEW
    pub dock_names: Vec<String>,    // NEW
    pub aggregated_status: String,  // NEW: "synced" | "partial" | "failed" | "not_synced"
    pub has_dirty_items: bool,      // NEW: true if any sync item has dirty=true
}
```

**TypeScript** (`frontend/src/domain.ts`):
```typescript
export interface RepositoryListItem extends GitRepository {
  total_size: number;
  sync_item_count: number;       // NEW
  dock_names: string[];           // NEW
  aggregated_status: string;      // NEW
  has_dirty_items: boolean;       // NEW
}
```

**Query** (`crates/core/src/db/sync_item.rs`):
Modify `get_repo_sizes()` to also compute count and dock names, or add a new `get_repo_summary()` method:
```sql
SELECT si.repo_id,
       SUM(si.storage_size) as total_size,
       COUNT(*) as sync_item_count,
       GROUP_CONCAT(DISTINCT d.name) as dock_names,
       MAX(si.dirty) as has_dirty_items
FROM sync_items si
LEFT JOIN docks d ON si.dock_id = d.id
WHERE si.repo_id IS NOT NULL
GROUP BY si.repo_id
```

Aggregated status computed in Rust by checking each sync item's `last_status`:
- No sync items → "not_synced"
- Any item `last_status === 'failed'` → "failed"
- All items `last_status === 'success'` → "synced"
- Otherwise (mix of success + null) → "partial"

`has_dirty_items` computed via `MAX(dirty)` in SQL (1 if any item is dirty, 0 otherwise).

### 2. SyncItem Paused Field

Add `paused: bool` to SyncItem:

**Rust** (`crates/core/src/models.rs`):
```rust
pub struct SyncItem {
    // ... existing fields ...
    pub paused: bool,  // NEW, default: false
}
```

**Database**: `ALTER TABLE sync_items ADD COLUMN paused BOOLEAN DEFAULT 0;`

**TypeScript** (`frontend/src/domain.ts`):
```typescript
export interface SyncItem {
  // ... existing fields ...
  paused: boolean;  // NEW
}
```

**ItemPatch** (`crates/core/src/models.rs`):
```rust
pub struct ItemPatch {
    // ... existing fields ...
    pub paused: Option<bool>,  // NEW
}
```

**Scheduler**: In the scheduler logic, skip items where `paused = true`. The existing `scheduler_enabled` on Dock is a dock-level toggle; `paused` is an item-level toggle.

### 3. Delete Preview Endpoint

`GET /api/repositories/:id/delete-preview`

**Route** (`crates/server/src/routes/mod.rs`):
```rust
.route("/api/repositories/:id/delete-preview", get(repositories::delete_preview))
```

**Handler** (`crates/server/src/routes/repositories.rs`):
Returns:
```json
{
  "sync_item_count": 3,
  "task_count": 12,
  "total_size": 5242880000
}
```

Queries:
- `SELECT COUNT(*) FROM sync_items WHERE repo_id = ?`
- `SELECT COUNT(*) FROM sync_tasks WHERE sync_item_id IN (SELECT id FROM sync_items WHERE repo_id = ?)`
- `SELECT SUM(storage_size) FROM sync_items WHERE repo_id = ?`

### 4. Enhanced Delete Repository

`DELETE /api/repositories/:id?delete_files=true|false`

Enhanced `delete_repository` handler:

1. Check for running sync tasks on any sync item belonging to this repo → return 409 Conflict if running
2. If `delete_files=true`: delete local files for each sync item (compute paths, remove directories)
3. Delete all sync_tasks for sync items belonging to this repo
4. Delete all sync_items belonging to this repo
5. Delete all dock_repository associations for this repo
6. Delete the git_repositories row
7. Trigger dock storage size update

### 5. Pause/Resume Endpoint

No new endpoint needed. Use existing `PATCH /api/sync-items/:id` with `{ paused: true/false }` in the ItemPatch.

For repo-level pause/resume, the frontend loops through all sync items for the repo and calls `PATCH /api/sync-items/:id` for each. Alternatively, a new batch endpoint could be added, but the frontend loop is sufficient for typical repo sizes (<20 sync items).

## i18n Keys (New)

| Key | English | Chinese |
|-----|---------|---------|
| `allDocks` | All Docks | 全部渡口 |
| `syncItemCount` | {count} items | {count} 项 |
| `syncHistory` | Sync History | 同步历史 |
| `sizeBreakdown` | Size Breakdown | 大小明细 |
| `syncAll` | Sync All | 立即同步 |
| `stopAll` | Stop All | 停止同步 |
| `pauseSchedule` | Pause Schedule | 暂停调度 |
| `resumeSchedule` | Resume Schedule | 恢复调度 |
| `paused` | Paused | 已暂停 |
| `deleteRepository` | Delete Repository | 删除仓库 |
| `deleteRepoWarning` | This will delete: | 将删除以下内容： |
| `syncItemsCount` | {count} sync items | {count} 个同步项 |
| `taskRecordsCount` | {count} task records | {count} 条任务记录 |
| `configChanged` | Config Changed | 配置已变更 |

## Technical Constraints

- Frontend sorting remains client-side (aggregated status is computed client-side from sync items)
- "Sync All" only applies to source-type items; release items require individual preview confirmation
- "Stop All" loops through active task IDs and calls `cancelTask` for each (no batch cancel API)
- Popover data is lazy-loaded on first click and cached in component state
- Drag-and-drop (repo → dock) must still work with the new row structure (handlers passed as props to RepoRow)

## Testing

- Unit tests: `statusPriority()` function, aggregated status computation
- Integration tests: delete cascade (sync items, tasks, associations, files), pause/resume scheduling
- E2E tests: filter by dock, sort by each column, status Popover, size Popover, sync all, pause/resume, delete with/without files
