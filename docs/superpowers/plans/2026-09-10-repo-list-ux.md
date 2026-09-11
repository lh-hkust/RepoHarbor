---
archived-with: 2026-09-11-repo-list-ux
status: final
---
# 仓库列表 UX 优化实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**目标：** 优化仓库列表视图，实现 5 列表格、热区点击、hover 操作按钮、带预览的级联删除、同步项暂停/恢复调度。

**架构：** 后端通过 SQL GROUP BY 为 RepositoryListItem 添加聚合字段，新增 delete-preview 端点，增强级联删除。前端将 783 行的 RepositoryView.tsx 拆分为 6 个专注组件（RepoToolbar、RepoTable、RepoRow、StatusPopover、SizePopover、RepoDeleteModal），支持懒加载 Popover 和 hover 操作按钮。

**技术栈：** Rust (Axum, SeaORM), React + TypeScript, Vite

## 全局约束

- 语言：zh-CN 用于 i18n 值，英文用于代码标识符
- 前端排序保持客户端实现
- "立即同步" 仅适用于 source 类型项；release 项需单独预览
- Popover 数据首次点击时懒加载并缓存在组件 state 中
- 数据库：SQLite，新列使用 `DEFAULT 0` 表示布尔值
- 现有弹窗（AddSyncItemModal、ConfirmDeleteModal）保持不变

---
```yaml
change: repo-list-ux
design-doc: docs/superpowers/specs/2026-09-10-repo-list-ux-design.md
base-ref: 040d6bf038b304aa04a2a5c1b3cd0da3671644e0
```

---

## 任务 1：为 SyncItem 模型和数据库添加 `paused` 字段

**文件：**
- 修改：`crates/core/src/models.rs`（SyncItem 结构体 ~行 182，ItemPatch 结构体 ~行 432）
- 修改：`crates/core/src/db/repository/sync_item.rs`（update 方法 ~行 257，insert 方法）
- 修改：`crates/core/src/db/repository/sync_item.rs`（迁移 / schema 设置）

**接口：**
- 产出：`SyncItem.paused: bool` 字段，`ItemPatch.paused: Option<bool>` 字段

- [x] **步骤 1：为 SyncItem 结构体添加 `paused` 字段**

在 `crates/core/src/models.rs` 中，于 `SyncItem` 结构体的 `storage_size` 之后添加 `paused: bool`：

```rust
pub struct SyncItem {
    // ... existing fields ...
    pub storage_size: i64,
    pub paused: bool,  // NEW
}
```

- [x] **步骤 2：为 ItemPatch 结构体添加 `paused` 字段**

在 `crates/core/src/models.rs` 中，为 `ItemPatch` 添加 `paused: Option<bool>`：

```rust
pub struct ItemPatch {
    // ... existing fields ...
    pub sync_frequency: Option<String>,
    pub paused: Option<bool>,  // NEW
}
```

- [x] **步骤 3：更新 SyncItem insert 以包含 `paused` 默认 false**

在 `crates/core/src/db/repository/sync_item.rs` 中，找到 `create`/`insert` 方法，确保新同步项的 `paused` 默认为 `false`。将 `paused` 添加到 insert active model 中。

- [x] **步骤 4：更新 `update` 方法以处理 `paused` patch**

在 `crates/core/src/db/repository/sync_item.rs` ~行 257，添加 `patch.paused` 处理：

```rust
if let Some(paused) = patch.paused {
    item.paused = paused;
}
```

- [x] **步骤 5：为 `paused` 列添加数据库迁移**

在数据库初始化或迁移代码中添加：

```sql
ALTER TABLE sync_items ADD COLUMN paused BOOLEAN DEFAULT 0;
```

查找 `crates/core/src/db/` 中的现有迁移模式 — 如有迁移运行器则添加到其中。如 schema 在启动时创建，则将列添加到 CREATE TABLE 语句中。

- [x] **步骤 6：验证 cargo check 通过**

运行：`cargo check`
预期：PASS（0 错误）

- [x] **步骤 7：提交**

```bash
git add -A && git commit -m "feat: add paused field to SyncItem model and database"
```

---

## 任务 2：为 RepositoryListItem 添加聚合字段

**文件：**
- 修改：`crates/core/src/models.rs`（RepositoryListItem 结构体 ~行 27）
- 修改：`crates/core/src/db/repository/sync_item.rs`（get_repo_sizes 方法 ~行 457）
- 修改：`crates/server/src/routes/repositories.rs`（list_repositories ~行 36）

**接口：**
- 产出：`RepositoryListItem.sync_item_count: i64`、`dock_names: Vec<String>`、`aggregated_status: String`、`has_dirty_items: bool`
- 产出：新的 `get_repo_summaries()` 方法返回包含所有聚合字段的结构体

- [x] **步骤 1：为 RepositoryListItem 结构体添加字段**

在 `crates/core/src/models.rs` 中，为 `RepositoryListItem` 添加 4 个字段：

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

- [x] **步骤 2：创建 `RepoSummary` 结构体用于聚合数据**

在 `crates/core/src/models.rs` 中添加：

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

- [x] **步骤 3：实现 `get_repo_summaries()` 方法**

在 `crates/core/src/db/repository/sync_item.rs` 中添加返回 `HashMap<String, RepoSummary>` 的新方法：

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

同时查询 `SELECT repo_id, last_status FROM sync_items WHERE repo_id IS NOT NULL` 以计算 `aggregated_status`。

- [x] **步骤 4：实现 `compute_aggregated_status()` 辅助函数**

在 `crates/core/src/models.rs` 或工具模块中：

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

- [x] **步骤 5：更新 `list_repositories` handler 使用 summaries**

在 `crates/server/src/routes/repositories.rs` 中，将 `get_repo_sizes()` 替换为 `get_repo_summaries()`：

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

- [x] **步骤 6：验证 cargo check 通过**

运行：`cargo check`
预期：PASS（0 错误）

- [x] **步骤 7：提交**

```bash
git add -A && git commit -m "feat: add aggregated fields to RepositoryListItem"
```

---

## 任务 3：添加 delete-preview 端点并增强级联删除

**文件：**
- 修改：`crates/server/src/routes/repositories.rs`（添加 `delete_preview` handler，增强 `delete_repository`）
- 修改：`crates/server/src/routes/mod.rs`（添加路由注册）
- 修改：`crates/core/src/repository.rs`（如需要添加 trait 方法）
- 修改：`crates/core/src/db/repository/sync_item.rs`（添加查询方法）

**接口：**
- 产出：`GET /api/repositories/:id/delete-preview` → `{ sync_item_count, task_count, total_size }`
- 产出：`DELETE /api/repositories/:id?delete_files=true|false` → `{ success, deleted_items, deleted_files }`

- [x] **步骤 1：添加 `delete_preview` handler**

在 `crates/server/src/routes/repositories.rs` 中：

```rust
pub async fn delete_preview(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let sync_item_repo = &*state.sync_item_repo;
    let task_repo = &*state.task_repo;

    let items = sync_item_repo.list_by_repo(&id).await?;
    let sync_item_count = items.len() as i64;
    let total_size: i64 = items.iter().map(|i| i.storage_size).sum();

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

- [x] **步骤 2：为 task repository 添加 `count_by_item_ids` 方法**

在 task repository trait 和实现中添加：

```rust
async fn count_by_item_ids(&self, item_ids: &[String]) -> Result<i64, DbError>;
```

实现：`SELECT COUNT(*) FROM sync_tasks WHERE sync_item_id IN (?, ?, ...)`

- [x] **步骤 3：如不存在则添加 `list_by_repo` 方法**

检查 sync item repository 是否已存在 `list_by_repo`。如不存在则添加：

```rust
async fn list_by_repo(&self, repo_id: &str) -> Result<Vec<SyncItem>, DbError>;
```

- [x] **步骤 4：增强 `delete_repository` handler 实现级联删除**

在 `crates/server/src/routes/repositories.rs` 中替换简单删除：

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

    // 1. 检查运行中的任务
    let items = sync_item_repo.list_by_repo(&id).await?;
    let item_ids: Vec<String> = items.iter().map(|i| i.id.clone()).collect();
    if !item_ids.is_empty() {
        let running = task_repo.has_running_tasks(&item_ids).await?;
        if running {
            return Err(ApiError::Conflict("Cannot delete: sync tasks are still running".into()));
        }
    }

    // 2. 可选删除本地文件
    let mut deleted_files = 0;
    if q.delete_files.unwrap_or(false) {
        for item in &items {
            // 使用现有文件删除逻辑
        }
    }

    // 3. 删除 sync_tasks
    let deleted_tasks = if !item_ids.is_empty() {
        task_repo.delete_by_item_ids(&item_ids).await?
    } else { 0 };

    // 4. 删除 sync_items
    let deleted_items = sync_item_repo.delete_by_repo(&id).await?;

    // 5. 删除 dock_repository 关联
    // 6. 删除 repository
    repo_db.delete(&id).await?;

    Ok(Json(serde_json::json!({
        "success": true,
        "deleted_items": deleted_items,
        "deleted_files": deleted_files,
    })))
}
```

- [x] **步骤 5：添加 `delete_by_repo` 和 `delete_by_item_ids` 方法**

添加到相应的 repository：
- `sync_item_repo.delete_by_repo(repo_id) -> Result<i64, DbError>`
- `task_repo.delete_by_item_ids(item_ids) -> Result<i64, DbError>`
- `task_repo.has_running_tasks(item_ids) -> Result<bool, DbError>`

- [x] **步骤 6：注册新路由**

在 `crates/server/src/routes/mod.rs` 中添加 delete-preview 路由：

```rust
.route(
    "/api/repositories/:id/delete-preview",
    get(repositories::delete_preview),
)
```

- [x] **步骤 7：验证 cargo check 通过**

运行：`cargo check`
预期：PASS（0 错误）

- [x] **步骤 8：提交**

```bash
git add -A && git commit -m "feat: add delete-preview endpoint and enhance cascade delete"
```

---

## 任务 4：更新前端类型定义和 API 函数

**文件：**
- 修改：`frontend/src/domain.ts`（RepositoryListItem ~行 8，SyncItem ~行 71）
- 修改：`frontend/src/api.ts`（添加 `getDeletePreview`，更新 `deleteRepository`）

**接口：**
- 产出：更新后的 `RepositoryListItem` 包含 4 个新字段，`SyncItem` 包含 `paused` 字段
- 产出：`api.getDeletePreview(repoId)`，`api.deleteRepository(id, deleteFiles?)`

- [x] **步骤 1：更新 RepositoryListItem 接口**

在 `frontend/src/domain.ts` 中：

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

- [x] **步骤 2：更新 SyncItem 接口**

在 `frontend/src/domain.ts` 中，为 `SyncItem` 接口添加 `paused: boolean;`：

```typescript
export interface SyncItem {
  // ... existing fields ...
  storage_size: number;
  paused: boolean;  // NEW
  created_at: string; updated_at: string;
}
```

- [x] **步骤 3：添加 `getDeletePreview` API 函数**

在 `frontend/src/api.ts` 中，添加到 `api` 对象：

```typescript
getDeletePreview: (repoId: string) =>
  req<any>(`/repositories/${repoId}/delete-preview`),
```

- [x] **步骤 4：更新 `deleteRepository` 以支持 `delete_files` 参数**

在 `frontend/src/api.ts` 中更新：

```typescript
deleteRepository: (id: string, deleteFiles?: boolean) =>
  req(`/repositories/${id}?${deleteFiles ? 'delete_files=true' : ''}`, { method: 'DELETE' }),
```

- [x] **步骤 5：验证 TypeScript 编译**

运行：`cd frontend && npx tsc --noEmit`
预期：PASS（0 错误）

- [x] **步骤 6：提交**

```bash
git add -A && git commit -m "feat: update frontend types and API for repo-list-ux"
```

---

## 任务 5：添加 i18n 键

**文件：**
- 修改：`frontend/src/i18n.ts`

- [x] **步骤 1：添加新翻译键**

在 `frontend/src/i18n.ts` 中，同时添加到 `en` 和 `zh` 对象：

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

- [x] **步骤 2：验证 TypeScript 编译**

运行：`cd frontend && npx tsc --noEmit`
预期：PASS（0 错误）

- [x] **步骤 3：提交**

```bash
git add -A && git commit -m "feat: add i18n keys for repo-list-ux"
```

---

## 任务 6：创建 RepoToolbar 组件

**文件：**
- 创建：`frontend/src/components/RepoToolbar.tsx`

**接口：**
- 消费：`docks: Dock[]`、`selectedDock`、`searchQuery`、`onDockChange`、`onSearchChange`
- 产出：带渡口筛选下拉框和搜索输入框的工具栏组件

- [x] **步骤 1：创建 RepoToolbar 组件**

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

- [x] **步骤 2：验证 TypeScript 编译**

运行：`cd frontend && npx tsc --noEmit`
预期：PASS（0 错误）

- [x] **步骤 3：提交**

```bash
git add -A && git commit -m "feat: create RepoToolbar component"
```

---

## 任务 7：创建 StatusPopover 和 SizePopover 组件

**文件：**
- 创建：`frontend/src/components/StatusPopover.tsx`
- 创建：`frontend/src/components/SizePopover.tsx`

**接口：**
- 消费：`repoId: string`、`onClose: () => void`
- 使用：`api.listSyncItems({ repo_id })` 进行懒加载

- [x] **步骤 1：创建 StatusPopover 组件**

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

- [x] **步骤 2：创建 SizePopover 组件**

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

- [x] **步骤 3：验证 TypeScript 编译**

运行：`cd frontend && npx tsc --noEmit`
预期：PASS（0 错误）

- [x] **步骤 4：提交**

```bash
git add -A && git commit -m "feat: create StatusPopover and SizePopover components"
```

---

## 任务 8：创建 RepoDeleteModal 组件

**文件：**
- 创建：`frontend/src/components/RepoDeleteModal.tsx`

**接口：**
- 消费：`repo: RepositoryListItem`、`onClose`、`onConfirm`
- 使用：`api.getDeletePreview(repoId)` 获取影响范围预览

- [x] **步骤 1：创建 RepoDeleteModal 组件**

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

- [x] **步骤 2：验证 TypeScript 编译**

运行：`cd frontend && npx tsc --noEmit`
预期：PASS（0 错误）

- [x] **步骤 3：提交**

```bash
git add -A && git commit -m "feat: create RepoDeleteModal component"
```

---

## 任务 9：创建 RepoRow 组件（含热区和操作按钮）

**文件：**
- 创建：`frontend/src/components/RepoRow.tsx`

**接口：**
- 消费：`repo: RepositoryListItem`、`onOpenDrawer`、`onAction(action, repo)`
- 产出：5 列表格行，3 个热区，3 个 hover 操作按钮

- [x] **步骤 1：创建 RepoRow 组件**

创建 `frontend/src/components/RepoRow.tsx`，包含：
- 5 列：Repository（平台 badge + 名称 + owner + sync_item_count）| Dock（dock_names）| Status（aggregated_status + dirty 指示器）| Size（total_size）| Actions（3 个 hover 按钮）
- 热区：仓库名点击 → onOpenDrawer，状态点击 → 切换 StatusPopover，大小点击 → 切换 SizePopover
- Status 和 Size 单元格使用 `e.stopPropagation()` 阻止行点击事件
- 操作按钮：sync/stop、pause/resume、delete — 均使用 `e.stopPropagation()`
- 操作按钮默认 `opacity: 0`，`tr:hover` 时 `opacity: 1`
- 平台 badge：根据 `repo.platform` 显示带颜色的文本 badge
- Dirty 指示器：`repo.has_dirty_items` 为 true 时显示 "config changed" badge

- [x] **步骤 2：验证 TypeScript 编译**

运行：`cd frontend && npx tsc --noEmit`
预期：PASS（0 错误）

- [x] **步骤 3：提交**

```bash
git add -A && git commit -m "feat: create RepoRow component with hot zones and action buttons"
```

---

## 任务 10：创建 RepoTable 组件

**文件：**
- 创建：`frontend/src/components/RepoTable.tsx`

**接口：**
- 消费：`repos: RepositoryListItem[]`、`sortBy`、`sortOrder`、`onSort`、`onOpenDrawer`、`onAction`
- 产出：带可排序表头和 RepoRow 子组件的表格

- [x] **步骤 1：创建 RepoTable 组件**

创建 `frontend/src/components/RepoTable.tsx`，包含：
- 5 列表头，列 1-4 可点击排序
- 活跃排序列显示排序指示器（▲/▼）
- Sticky 表头（`position: sticky; top: 0`）
- 将 repos 映射为 RepoRow 组件
- repos 数组为空时显示空状态

- [x] **步骤 2：验证 TypeScript 编译**

运行：`cd frontend && npx tsc --noEmit`
预期：PASS（0 错误）

- [x] **步骤 3：提交**

```bash
git add -A && git commit -m "feat: create RepoTable component"
```

---

## 任务 11：重构 RepositoryView 使用新组件

**文件：**
- 修改：`frontend/src/components/RepositoryView.tsx`（用新组件替换内联逻辑）

- [x] **步骤 1：重构 RepositoryView**

将 783 行的 RepositoryView 替换为容器组件，包含：
- 渲染 RepoToolbar（搜索 + 渡口筛选 + 添加按钮）
- 渲染 RepoTable（带可排序表头的表格 + RepoRow 子组件）
- 管理 state：searchQuery、selectedDock、sortBy、sortOrder、selectedRepo（用于抽屉）、deleteRepo（用于弹窗）
- 处理 action 回调：sync/stop、pause/resume、delete
- 保留现有抽屉逻辑
- 保留现有拖拽处理器

- [x] **步骤 2：验证前端构建**

运行：`cd frontend && npm run build`
预期：PASS（0 错误）

- [x] **步骤 3：提交**

```bash
git add -A && git commit -m "refactor: decompose RepositoryView into focused components"
```

---

## 任务 12：实现操作按钮行为

**文件：**
- 修改：`frontend/src/components/RepositoryView.tsx`（action handlers）

- [x] **步骤 1：实现 sync/stop 操作**

在 RepositoryView 中添加 handler：
- 同步：获取仓库的同步项，筛选 source 类型，调用 `api.preview(itemIds)`
- 停止：获取仓库同步项的活跃任务，循环 `api.cancelTask(taskId)`

- [x] **步骤 2：实现 pause/resume 操作**

在 RepositoryView 中添加 handler：
- 通过 `api.listSyncItems({ repo_id })` 获取仓库同步项
- 循环调用 `api.updateSyncItem(id, { paused: true/false })`
- 刷新仓库列表

- [x] **步骤 3：实现 delete 操作**

在 RepositoryView 中添加 handler：
- 打开 RepoDeleteModal
- 确认时调用 `api.deleteRepository(id, deleteFiles)`
- 从列表中移除仓库，关闭弹窗

- [x] **步骤 4：验证前端构建**

运行：`cd frontend && npm run build`
预期：PASS（0 错误）

- [x] **步骤 5：提交**

```bash
git add -A && git commit -m "feat: implement sync/stop, pause/resume, delete actions"
```

---

## 任务 13：后端构建验证

- [x] **步骤 1：运行 cargo build**

运行：`cargo build`
预期：PASS（0 错误）

- [x] **步骤 2：运行 cargo test**

运行：`cargo test`
预期：所有现有测试通过

- [x] **步骤 3：如有需要提交修复**

```bash
git add -A && git commit -m "fix: backend build verification"
```

---

## 任务 14：前端构建验证

- [x] **步骤 1：运行前端构建**

运行：`cd frontend && npm run build`
预期：PASS（0 错误）

- [x] **步骤 2：运行前端类型检查**

运行：`cd frontend && npx tsc --noEmit`
预期：PASS（0 错误）

- [x] **步骤 3：如有需要提交修复**

```bash
git add -A && git commit -m "fix: frontend build verification"
```
