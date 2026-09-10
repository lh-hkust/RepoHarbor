# Repository List UX Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Optimize the Repository list view with 5-column table, hot zones, hover action buttons, delete cascade with preview, and sync item pause/resume scheduling.

**Architecture:** Backend adds aggregated fields to RepositoryListItem via SQL GROUP BY, a new delete-preview endpoint, and enhanced cascade delete. Frontend decomposes the 783-line RepositoryView.tsx into 6 focused components (RepoToolbar, RepoTable, RepoRow, StatusPopover, SizePopover, RepoDeleteModal) with lazy-loaded Popovers and hover action buttons.

**Tech Stack:** Rust (Axum, SeaORM), React + TypeScript, Vite

## Global Constraints

- Language: zh-CN for i18n values, English for code identifiers
- Frontend sorting remains client-side
- "Sync All" only applies to source-type items; release items require individual preview
- Popover data is lazy-loaded on first click and cached in component state
- Database: SQLite, new columns use `DEFAULT 0` for boolean fields
- Existing modals (AddSyncItemModal, ConfirmDeleteModal) remain unchanged

---
```yaml
change: repo-list-ux
design-doc: docs/superpowers/specs/2026-09-10-repo-list-ux-design.md
base-ref: 040d6bf038b304aa04a2a5c1b3cd0da3671644e0
```

---

## Task 1: Add `paused` field to SyncItem model and database

**Files:**
- Modify: `crates/core/src/models.rs` (SyncItem struct ~line 182, ItemPatch struct ~line 432)
- Modify: `crates/core/src/db/repository/sync_item.rs` (update method ~line 257, insert method)
- Modify: `crates/core/src/db/repository/sync_item.rs` (migration / schema setup)

**Interfaces:**
- Produces: `SyncItem.paused: bool` field, `ItemPatch.paused: Option<bool>` field

- [x] **Step 1: Add `paused` field to SyncItem struct**

In `crates/core/src/models.rs`, add `paused: bool` to the `SyncItem` struct after `storage_size`:

```rust
pub struct SyncItem {
    // ... existing fields ...
    pub storage_size: i64,
    pub paused: bool,  // NEW
}
```

- [x] **Step 2: Add `paused` field to ItemPatch struct**

In `crates/core/src/models.rs`, add `paused: Option<bool>` to `ItemPatch`:

```rust
pub struct ItemPatch {
    // ... existing fields ...
    pub sync_frequency: Option<String>,
    pub paused: Option<bool>,  // NEW
}
```

- [x] **Step 3: Update SyncItem insert to include `paused` default false**

In `crates/core/src/db/repository/sync_item.rs`, find the `create`/`insert` method and ensure new sync items get `paused: false`. Add `paused` to the insert active model.

- [x] **Step 4: Update `update` method to handle `paused` patch**

In `crates/core/src/db/repository/sync_item.rs` ~line 257, add handling for `patch.paused`:

```rust
if let Some(paused) = patch.paused {
    item.paused = paused;
}
```

- [x] **Step 5: Add database migration for `paused` column**

In the database initialization or migration code, add:

```sql
ALTER TABLE sync_items ADD COLUMN paused BOOLEAN DEFAULT 0;
```

Look for existing migration patterns in `crates/core/src/db/` — if there's a migration runner, add there. If schema is created on startup, add the column to the CREATE TABLE statement.

- [x] **Step 6: Verify cargo check passes**

Run: `cargo check`
Expected: PASS (0 errors)

- [x] **Step 7: Commit**

```bash
git add -A && git commit -m "feat: add paused field to SyncItem model and database"
```

---

## Task 2: Add aggregated fields to RepositoryListItem

**Files:**
- Modify: `crates/core/src/models.rs` (RepositoryListItem struct ~line 27)
- Modify: `crates/core/src/db/repository/sync_item.rs` (get_repo_sizes method ~line 457)
- Modify: `crates/server/src/routes/repositories.rs` (list_repositories ~line 36)

**Interfaces:**
- Produces: `RepositoryListItem.sync_item_count: i64`, `dock_names: Vec<String>`, `aggregated_status: String`, `has_dirty_items: bool`
- Produces: new `get_repo_summaries()` method returning a struct with all aggregated fields

- [x] **Step 1: Add fields to RepositoryListItem struct**

In `crates/core/src/models.rs`, add 4 fields to `RepositoryListItem`:

```rust
pub struct RepositoryListItem {
    // ... existing fields ...
    pub total_size: i64,
    pub sync_item_count: i64,       // NEW
    pub dock_names: Vec<String>,    // NEW
    pub aggregated_status: String,  // NEW
    pub has_dirty_items: bool,      // NEW
}
```

- [x] **Step 2: Create `RepoSummary` struct for aggregated data**

In `crates/core/src/models.rs`, add:

```rust
#[derive(Debug, Clone, Default)]
pub struct RepoSummary {
    pub total_size: i64,
    pub sync_item_count: i64,
    pub dock_names: Vec<String>,
    pub has_dirty_items: bool,
    pub item_statuses: Vec<Option<String>>,  // for computing aggregated_status
}
```

- [x] **Step 3: Implement `get_repo_summaries()` method**

In `crates/core/src/db/repository/sync_item.rs`, add a new method that returns `HashMap<String, RepoSummary>`:

```rust
async fn get_repo_summaries(&self) -> Result<HashMap<String, RepoSummary>, DbError> {
    // Query: aggregate by repo_id with JOIN on docks for dock_names
    let stmt = Statement::from_sql_and_names(
        DatabaseBackend::Sqlite,
        r#"SELECT si.repo_id,
                  COALESCE(SUM(si.storage_size), 0) as total_size,
                  COUNT(*) as sync_item_count,
                  GROUP_CONCAT(DISTINCT d.name) as dock_names,
                  MAX(si.dirty) as has_dirty_items
           FROM sync_items si
           LEFT JOIN docks d ON si.dock_id = d.id
           WHERE si.repo_id IS NOT NULL
           GROUP BY si.repo_id"#,
    );
    // Parse results into RepoSummary structs
    // Also query individual item statuses for aggregated_status computation
}
```

Also query `SELECT repo_id, last_status FROM sync_items WHERE repo_id IS NOT NULL` to compute `aggregated_status`.

- [x] **Step 4: Implement `compute_aggregated_status()` helper**

In `crates/core/src/models.rs` or a utility module:

```rust
pub fn compute_aggregated_status(statuses: &[Option<String>]) -> String {
    if statuses.is_empty() {
        return "not_synced".to_string();
    }
    let has_failed = statuses.iter().any(|s| s.as_deref() == Some("failed"));
    let all_synced = statuses.iter().all(|s| s.as_deref() == Some("success"));
    if has_failed {
        "failed".to_string()
    } else if all_synced {
        "synced".to_string()
    } else {
        "partial".to_string()
    }
}
```

- [x] **Step 5: Update `list_repositories` handler to use summaries**

In `crates/server/src/routes/repositories.rs`, replace `get_repo_sizes()` with `get_repo_summaries()`:

```rust
pub async fn list_repositories(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListRepoQuery>,
) -> Result<Json<Vec<RepositoryListItem>>, ApiError> {
    let db = &*state.git_repo;
    let repos = if let Some(dock_id) = q.dock_id {
        db.list_by_dock(&dock_id).await?
    } else {
        db.list().await?
    };
    let summaries = state.sync_item_repo.get_repo_summaries().await?;

    let mut items: Vec<RepositoryListItem> = repos
        .into_iter()
        .map(|repo| {
            let s = summaries.get(&repo.id).cloned().unwrap_or_default();
            RepositoryListItem {
                id: repo.id,
                url: repo.url,
                protocol: repo.protocol,
                platform: repo.platform,
                owner: repo.owner,
                repo: repo.repo,
                repo_created_at: repo.repo_created_at,
                repo_updated_at: repo.repo_updated_at,
                created_at: repo.created_at,
                total_size: s.total_size,
                sync_item_count: s.sync_item_count,
                dock_names: s.dock_names,
                aggregated_status: compute_aggregated_status(&s.item_statuses),
                has_dirty_items: s.has_dirty_items,
            }
        })
        .collect();
    // ... existing filter/sort logic ...
}
```

- [x] **Step 6: Verify cargo check passes**

Run: `cargo check`
Expected: PASS (0 errors)

- [x] **Step 7: Commit**

```bash
git add -A && git commit -m "feat: add aggregated fields to RepositoryListItem"
```

---

## Task 3: Add delete-preview endpoint and enhance cascade delete

**Files:**
- Modify: `crates/server/src/routes/repositories.rs` (add `delete_preview` handler, enhance `delete_repository`)
- Modify: `crates/server/src/routes/mod.rs` (add route registration)
- Modify: `crates/core/src/repository.rs` (add trait methods if needed)
- Modify: `crates/core/src/db/repository/sync_item.rs` (add query methods)

**Interfaces:**
- Produces: `GET /api/repositories/:id/delete-preview` → `{ sync_item_count, task_count, total_size }`
- Produces: `DELETE /api/repositories/:id?delete_files=true|false` → `{ success, deleted_items, deleted_files }`

- [x] **Step 1: Add `delete_preview` handler**

In `crates/server/src/routes/repositories.rs`:

```rust
pub async fn delete_preview(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let sync_item_repo = &*state.sync_item_repo;
    let task_repo = &*state.task_repo;

    // Count sync items for this repo
    let items = sync_item_repo.list_by_repo(&id).await?;
    let sync_item_count = items.len() as i64;
    let total_size: i64 = items.iter().map(|i| i.storage_size).sum();

    // Count tasks for these sync items
    let item_ids: Vec<String> = items.iter().map(|i| i.id.clone()).collect();
    let task_count = if item_ids.is_empty() {
        0
    } else {
        task_repo.count_by_item_ids(&item_ids).await?
    };

    Ok(Json(serde_json::json!({
        "sync_item_count": sync_item_count,
        "task_count": task_count,
        "total_size": total_size,
    })))
}
```

- [x] **Step 2: Add `count_by_item_ids` method to task repository**

In the task repository trait and implementation, add:

```rust
async fn count_by_item_ids(&self, item_ids: &[String]) -> Result<i64, DbError>;
```

Implementation: `SELECT COUNT(*) FROM sync_tasks WHERE sync_item_id IN (?, ?, ...)`

- [x] **Step 3: Add `list_by_repo` method if not exists**

Check if `list_by_repo` already exists in the sync item repository. If not, add:

```rust
async fn list_by_repo(&self, repo_id: &str) -> Result<Vec<SyncItem>, DbError>;
```

- [x] **Step 4: Enhance `delete_repository` handler with cascade**

In `crates/server/src/routes/repositories.rs`, replace the simple delete:

```rust
#[derive(Deserialize)]
pub struct DeleteRepoQuery {
    pub delete_files: Option<bool>,
}

pub async fn delete_repository(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(q): Query<DeleteRepoQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let sync_item_repo = &*state.sync_item_repo;
    let task_repo = &*state.task_repo;
    let repo_db = &*state.git_repo;

    // 1. Check for running tasks
    let items = sync_item_repo.list_by_repo(&id).await?;
    let item_ids: Vec<String> = items.iter().map(|i| i.id.clone()).collect();
    if !item_ids.is_empty() {
        let running = task_repo.has_running_tasks(&item_ids).await?;
        if running {
            return Err(ApiError::Conflict("Cannot delete: sync tasks are still running".into()));
        }
    }

    // 2. Optionally delete local files
    let mut deleted_files = 0;
    if q.delete_files.unwrap_or(false) {
        for item in &items {
            // Delete local files using existing file deletion logic
            // (reference existing delete_item implementation)
        }
    }

    // 3. Delete sync_tasks
    let deleted_tasks = if !item_ids.is_empty() {
        task_repo.delete_by_item_ids(&item_ids).await?
    } else { 0 };

    // 4. Delete sync_items
    let deleted_items = sync_item_repo.delete_by_repo(&id).await?;

    // 5. Delete dock_repository associations
    // (use existing method or add one)

    // 6. Delete repository
    repo_db.delete(&id).await?;

    Ok(Json(serde_json::json!({
        "success": true,
        "deleted_items": deleted_items,
        "deleted_files": deleted_files,
    })))
}
```

- [x] **Step 5: Add `delete_by_repo` and `delete_by_item_ids` methods**

Add to the respective repositories:
- `sync_item_repo.delete_by_repo(repo_id) -> Result<i64, DbError>`
- `task_repo.delete_by_item_ids(item_ids) -> Result<i64, DbError>`
- `task_repo.has_running_tasks(item_ids) -> Result<bool, DbError>`

- [x] **Step 6: Register new route**

In `crates/server/src/routes/mod.rs`, add the delete-preview route:

```rust
.route(
    "/api/repositories/:id/delete-preview",
    get(repositories::delete_preview),
)
```

- [x] **Step 7: Verify cargo check passes**

Run: `cargo check`
Expected: PASS (0 errors)

- [x] **Step 8: Commit**

```bash
git add -A && git commit -m "feat: add delete-preview endpoint and enhance cascade delete"
```

---

## Task 4: Update frontend types and API functions

**Files:**
- Modify: `frontend/src/domain.ts` (RepositoryListItem ~line 8, SyncItem ~line 71)
- Modify: `frontend/src/api.ts` (add `getDeletePreview`, update `deleteRepository`)

**Interfaces:**
- Produces: Updated `RepositoryListItem` with 4 new fields, `SyncItem` with `paused` field
- Produces: `api.getDeletePreview(repoId)`, `api.deleteRepository(id, deleteFiles?)`

- [x] **Step 1: Update RepositoryListItem interface**

In `frontend/src/domain.ts`:

```typescript
export interface RepositoryListItem {
  id: string; url: string; protocol: string; platform: string;
  owner: string; repo: string;
  repo_created_at: string | null; repo_updated_at: string | null;
  created_at: string;
  total_size: number;
  sync_item_count: number;       // NEW
  dock_names: string[];           // NEW
  aggregated_status: string;      // NEW
  has_dirty_items: boolean;       // NEW
}
```

- [x] **Step 2: Update SyncItem interface**

In `frontend/src/domain.ts`, add `paused: boolean;` to the `SyncItem` interface:

```typescript
export interface SyncItem {
  // ... existing fields ...
  storage_size: number;
  paused: boolean;  // NEW
  created_at: string; updated_at: string;
}
```

- [x] **Step 3: Add `getDeletePreview` API function**

In `frontend/src/api.ts`, add to the `api` object:

```typescript
getDeletePreview: (repoId: string) =>
  req<any>(`/repositories/${repoId}/delete-preview`),
```

- [x] **Step 4: Update `deleteRepository` to support `delete_files` param**

In `frontend/src/api.ts`, update:

```typescript
deleteRepository: (id: string, deleteFiles?: boolean) =>
  req(`/repositories/${id}?${deleteFiles ? 'delete_files=true' : ''}`, { method: 'DELETE' }),
```

- [x] **Step 5: Verify TypeScript compilation**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (0 errors)

- [x] **Step 6: Commit**

```bash
git add -A && git commit -m "feat: update frontend types and API for repo-list-ux"
```

---

## Task 5: Add i18n keys

**Files:**
- Modify: `frontend/src/i18n.ts`

- [x] **Step 1: Add new translation keys**

In `frontend/src/i18n.ts`, add to both `en` and `zh` objects:

```typescript
// English
allDocks: 'All Docks',
syncItemCount: '{count} items',
syncHistory: 'Sync History',
sizeBreakdown: 'Size Breakdown',
syncAll: 'Sync All',
stopAll: 'Stop All',
pauseSchedule: 'Pause Schedule',
resumeSchedule: 'Resume Schedule',
paused: 'Paused',
deleteRepository: 'Delete Repository',
deleteRepoWarning: 'This will delete:',
syncItemsCount: '{count} sync items',
taskRecordsCount: '{count} task records',
configChanged: 'Config Changed',

// Chinese
allDocks: '全部渡口',
syncItemCount: '{count} 项',
syncHistory: '同步历史',
sizeBreakdown: '大小明细',
syncAll: '立即同步',
stopAll: '停止同步',
pauseSchedule: '暂停调度',
resumeSchedule: '恢复调度',
paused: '已暂停',
deleteRepository: '删除仓库',
deleteRepoWarning: '将删除以下内容：',
syncItemsCount: '{count} 个同步项',
taskRecordsCount: '{count} 条任务记录',
configChanged: '配置已变更',
```

- [x] **Step 2: Verify TypeScript compilation**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (0 errors)

- [x] **Step 3: Commit**

```bash
git add -A && git commit -m "feat: add i18n keys for repo-list-ux"
```

---

## Task 6: Create RepoToolbar component

**Files:**
- Create: `frontend/src/components/RepoToolbar.tsx`

**Interfaces:**
- Consumes: `docks: Dock[]`, `selectedDock`, `searchQuery`, `onDockChange`, `onSearchChange`
- Produces: Toolbar component with dock filter dropdown and search input

- [x] **Step 1: Create RepoToolbar component**

```tsx
import { useTranslation } from '../i18n';
import type { DockListItem } from '../domain';

interface RepoToolbarProps {
  docks: DockListItem[];
  selectedDock: string | null;
  searchQuery: string;
  onDockChange: (dockId: string | null) => void;
  onSearchChange: (query: string) => void;
  onAddRepo: () => void;
}

export function RepoToolbar({ docks, selectedDock, searchQuery, onDockChange, onSearchChange, onAddRepo }: RepoToolbarProps) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 mb-4">
      <input
        type="text"
        placeholder={t('searchRepos')}
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
        className="flex-1 px-3 py-2 border rounded dark:bg-gray-800 dark:border-gray-600"
      />
      <select
        value={selectedDock ?? ''}
        onChange={(e) => onDockChange(e.target.value || null)}
        className="px-3 py-2 border rounded dark:bg-gray-800 dark:border-gray-600"
      >
        <option value="">{t('allDocks')}</option>
        {docks.map((d) => (
          <option key={d.id} value={d.id}>{d.name}</option>
        ))}
      </select>
      <button
        onClick={onAddRepo}
        className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
      >
        {t('addRepo')}
      </button>
    </div>
  );
}
```

- [x] **Step 2: Verify TypeScript compilation**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (0 errors)

- [x] **Step 3: Commit**

```bash
git add -A && git commit -m "feat: create RepoToolbar component"
```

---

## Task 7: Create StatusPopover and SizePopover components

**Files:**
- Create: `frontend/src/components/StatusPopover.tsx`
- Create: `frontend/src/components/SizePopover.tsx`

**Interfaces:**
- Consumes: `repoId: string`, `onClose: () => void`
- Uses: `api.listSyncItems({ repo_id })` for lazy loading

- [x] **Step 1: Create StatusPopover component**

```tsx
import { useState, useEffect, useRef } from 'react';
import { api } from '../api';
import type { SyncItem } from '../domain';
import { useTranslation } from '../i18n';

interface StatusPopoverProps {
  repoId: string;
  anchorRef: React.RefObject<HTMLElement>;
  onClose: () => void;
}

export function StatusPopover({ repoId, anchorRef, onClose }: StatusPopoverProps) {
  const { t } = useTranslation();
  const [items, setItems] = useState<SyncItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.listSyncItems({ repo_id: repoId }).then((data) => {
      setItems(data);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [repoId]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node) &&
          anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onClose, anchorRef]);

  return (
    <div ref={popoverRef} className="absolute z-50 mt-2 w-80 bg-white dark:bg-gray-800 border rounded shadow-lg p-3">
      <div className="text-sm font-medium mb-2">{t('syncHistory')}</div>
      {loading ? (
        <div className="text-sm text-gray-500">{t('loading')}</div>
      ) : items && items.length > 0 ? (
        <div className="space-y-1">
          {items.map((item) => (
            <div key={item.id} className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 text-xs rounded bg-gray-200 dark:bg-gray-700">{item.item_type}</span>
                <span>{item.branch || '-'}</span>
              </span>
              <span className="flex items-center gap-1">
                <span className={`w-2 h-2 rounded-full ${
                  item.last_status === 'success' ? 'bg-green-500' :
                  item.last_status === 'failed' ? 'bg-red-500' : 'bg-gray-400'
                }`} />
                <span className="text-gray-500 text-xs">{item.last_synced_at || t('notSynced')}</span>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-sm text-gray-500">{t('noSyncItems')}</div>
      )}
    </div>
  );
}
```

- [x] **Step 2: Create SizePopover component**

```tsx
import { useState, useEffect, useRef } from 'react';
import { api } from '../api';
import type { SyncItem } from '../domain';
import { useTranslation } from '../i18n';

interface SizePopoverProps {
  repoId: string;
  anchorRef: React.RefObject<HTMLElement>;
  onClose: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function SizePopover({ repoId, anchorRef, onClose }: SizePopoverProps) {
  const { t } = useTranslation();
  const [items, setItems] = useState<SyncItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.listSyncItems({ repo_id: repoId }).then((data) => {
      setItems(data);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [repoId]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node) &&
          anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onClose, anchorRef]);

  const total = items?.reduce((sum, i) => sum + i.storage_size, 0) ?? 0;

  return (
    <div ref={popoverRef} className="absolute z-50 mt-2 w-72 bg-white dark:bg-gray-800 border rounded shadow-lg p-3">
      <div className="text-sm font-medium mb-2">{t('sizeBreakdown')}</div>
      {loading ? (
        <div className="text-sm text-gray-500">{t('loading')}</div>
      ) : items && items.length > 0 ? (
        <div className="space-y-1">
          {items.map((item) => (
            <div key={item.id} className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 text-xs rounded bg-gray-200 dark:bg-gray-700">{item.item_type}</span>
                <span>{item.branch || '-'}</span>
              </span>
              <span className="text-gray-500">{formatSize(item.storage_size)}</span>
            </div>
          ))}
          <div className="border-t pt-1 mt-1 flex justify-between font-medium text-sm">
            <span>{t('total')}</span>
            <span>{formatSize(total)}</span>
          </div>
        </div>
      ) : (
        <div className="text-sm text-gray-500">{t('noSyncItems')}</div>
      )}
    </div>
  );
}
```

- [x] **Step 3: Verify TypeScript compilation**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (0 errors)

- [x] **Step 4: Commit**

```bash
git add -A && git commit -m "feat: create StatusPopover and SizePopover components"
```

---

## Task 8: Create RepoDeleteModal component

**Files:**
- Create: `frontend/src/components/RepoDeleteModal.tsx`

**Interfaces:**
- Consumes: `repo: RepositoryListItem`, `onClose`, `onConfirm`
- Uses: `api.getDeletePreview(repoId)` for impact preview

- [x] **Step 1: Create RepoDeleteModal component**

```tsx
import { useState, useEffect } from 'react';
import { api } from '../api';
import { useTranslation } from '../i18n';
import type { RepositoryListItem } from '../domain';

interface RepoDeleteModalProps {
  repo: RepositoryListItem;
  onClose: () => void;
  onConfirm: (deleteFiles: boolean) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function RepoDeleteModal({ repo, onClose, onConfirm }: RepoDeleteModalProps) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<{ sync_item_count: number; task_count: number; total_size: number } | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.getDeletePreview(repo.id).then((data) => {
      setPreview(data);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [repo.id]);

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white dark:bg-gray-800 rounded-lg p-6 max-w-md w-full">
        <h3 className="text-lg font-medium mb-4">{t('deleteRepository')}</h3>
        <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">{repo.owner}/{repo.repo}</p>
        {loading ? (
          <div className="text-sm text-gray-500">{t('loading')}</div>
        ) : preview ? (
          <div className="mb-4">
            <p className="text-sm font-medium mb-2">{t('deleteRepoWarning')}</p>
            <ul className="text-sm space-y-1 ml-4">
              <li>• {t('syncItemsCount').replace('{count}', String(preview.sync_item_count))}</li>
              <li>• {t('taskRecordsCount').replace('{count}', String(preview.task_count))}</li>
              <li>• {formatSize(preview.total_size)}</li>
            </ul>
            <label className="flex items-center gap-2 mt-3 text-sm">
              <input type="checkbox" checked={deleteFiles} onChange={(e) => setDeleteFiles(e.target.checked)} />
              {t('alsoDeleteFiles')}
            </label>
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 border rounded hover:bg-gray-100 dark:hover:bg-gray-700">
            {t('cancel')}
          </button>
          <button
            onClick={() => onConfirm(deleteFiles)}
            className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700"
          >
            {t('delete')}
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [x] **Step 2: Verify TypeScript compilation**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (0 errors)

- [x] **Step 3: Commit**

```bash
git add -A && git commit -m "feat: create RepoDeleteModal component"
```

---

## Task 9: Create RepoRow component with hot zones and action buttons

**Files:**
- Create: `frontend/src/components/RepoRow.tsx`

**Interfaces:**
- Consumes: `repo: RepositoryListItem`, `onOpenDrawer`, `onAction(action, repo)`
- Produces: Table row with 5 columns, 3 hot zones, 3 hover action buttons

- [x] **Step 1: Create RepoRow component**

Create `frontend/src/components/RepoRow.tsx` with:
- 5 columns: Repository (platform badge + name + owner + sync_item_count) | Dock (dock_names) | Status (aggregated_status + dirty indicator) | Size (total_size) | Actions (3 hover buttons)
- Hot zones: repo name click → onOpenDrawer, status click → toggle StatusPopover, size click → toggle SizePopover
- Status and Size cells use `e.stopPropagation()` to prevent row click
- Action buttons: sync/stop, pause/resume, delete — all with `e.stopPropagation()`
- Action buttons `opacity: 0` by default, `opacity: 1` on `tr:hover`
- Platform badge: text badge with color based on `repo.platform`
- Dirty indicator: small "config changed" badge if `repo.has_dirty_items`

- [x] **Step 2: Verify TypeScript compilation**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (0 errors)

- [x] **Step 3: Commit**

```bash
git add -A && git commit -m "feat: create RepoRow component with hot zones and action buttons"
```

---

## Task 10: Create RepoTable component

**Files:**
- Create: `frontend/src/components/RepoTable.tsx`

**Interfaces:**
- Consumes: `repos: RepositoryListItem[]`, `sortBy`, `sortOrder`, `onSort`, `onOpenDrawer`, `onAction`
- Produces: Table with sortable headers and RepoRow children

- [x] **Step 1: Create RepoTable component**

Create `frontend/src/components/RepoTable.tsx` with:
- Table header with 5 columns, columns 1-4 clickable for sorting
- Sort indicator (▲/▼) on active sort column
- Sticky header (`position: sticky; top: 0`)
- Maps repos to RepoRow components
- Empty state when repos array is empty

- [x] **Step 2: Verify TypeScript compilation**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (0 errors)

- [x] **Step 3: Commit**

```bash
git add -A && git commit -m "feat: create RepoTable component"
```

---

## Task 11: Refactor RepositoryView to use new components

**Files:**
- Modify: `frontend/src/components/RepositoryView.tsx` (replace inline logic with new components)

- [x] **Step 1: Refactor RepositoryView**

Replace the 783-line RepositoryView with a container that:
- Renders RepoToolbar (search + dock filter + add button)
- Renders RepoTable (table with sortable headers + RepoRow children)
- Manages state: searchQuery, selectedDock, sortBy, sortOrder, selectedRepo (for drawer), deleteRepo (for modal)
- Handles action callbacks: sync/stop, pause/resume, delete
- Keeps existing drawer logic (extracted as RepoDrawer or inline)
- Keeps existing drag-and-drop handlers

- [x] **Step 2: Verify frontend build**

Run: `cd frontend && npm run build`
Expected: PASS (0 errors)

- [x] **Step 3: Commit**

```bash
git add -A && git commit -m "refactor: decompose RepositoryView into focused components"
```

---

## Task 12: Implement action button behaviors

**Files:**
- Modify: `frontend/src/components/RepositoryView.tsx` (action handlers)

- [x] **Step 1: Implement sync/stop action**

In RepositoryView, add handler:
- Sync: fetch sync items for repo, filter source-type, call `api.preview(itemIds)`
- Stop: fetch active tasks for repo's sync items, loop `api.cancelTask(taskId)`

- [x] **Step 2: Implement pause/resume action**

In RepositoryView, add handler:
- Fetch sync items for repo via `api.listSyncItems({ repo_id })`
- Loop through items and call `api.updateSyncItem(id, { paused: true/false })`
- Refresh repo list after

- [x] **Step 3: Implement delete action**

In RepositoryView, add handler:
- Open RepoDeleteModal
- On confirm: call `api.deleteRepository(id, deleteFiles)`
- Remove repo from list, close modal

- [x] **Step 4: Verify frontend build**

Run: `cd frontend && npm run build`
Expected: PASS (0 errors)

- [x] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: implement sync/stop, pause/resume, delete actions"
```

---

## Task 13: Backend build verification

- [x] **Step 1: Run cargo build**

Run: `cargo build`
Expected: PASS (0 errors)

- [x] **Step 2: Run cargo test**

Run: `cargo test`
Expected: All existing tests pass

- [x] **Step 3: Commit any fixes if needed**

```bash
git add -A && git commit -m "fix: backend build verification"
```

---

## Task 14: Frontend build verification

- [x] **Step 1: Run frontend build**

Run: `cd frontend && npm run build`
Expected: PASS (0 errors)

- [x] **Step 2: Run frontend type check**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS (0 errors)

- [x] **Step 3: Commit any fixes if needed**

```bash
git add -A && git commit -m "fix: frontend build verification"
```