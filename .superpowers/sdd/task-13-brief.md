# Task 13: 实现 SyncTaskRepository

## 参考文件
- **sea-orm 模式**: `crates/core/src/db/repository/dock.rs` (get-then-update), `crates/core/src/db/repository/sync_item.rs` (Task 12, entity_to_domain pattern)
- **SyncTaskRepository trait**: `crates/core/src/repository.rs` lines 66-103
- **sync_task 实体**: `crates/core/src/db/entity/sync_task.rs`
- **领域模型**: `crates/core/src/models.rs` — SyncTask (line 52), NewSyncTask (line 75), TaskFilter (line 89), TaskSort (line 100), TaskListResponse (line 115), TaskCleanupFilter (line 256), DockSnapshot (line 445)
- **旧实现**: `crates/core/src/db/sqlite.rs` lines 469-721 (SyncTaskRepository impl), lines 1024-1062 (row_to_sync_task), lines 1064-1134 (build_task_filter_where, build_cleanup_filter_where)

## SyncTaskRepository trait 方法 (15 个)
```rust
async fn create(&self, task: NewSyncTask) -> Result<SyncTask, DbError>;
async fn list_by_item(&self, item_id: &str, limit: i64) -> Result<Vec<SyncTask>, DbError>;
async fn list_filtered(&self, filter: TaskFilter, sort: TaskSort, limit: i64, offset: i64) -> Result<TaskListResponse, DbError>;
async fn count_filtered(&self, filter: TaskFilter) -> Result<i64, DbError>;
async fn cleanup_old_tasks(&self, retention_days: u32, retention_count: u32) -> Result<u64, DbError>;
async fn cleanup_tasks_with_filter(&self, filter: &TaskCleanupFilter) -> Result<u64, DbError>;
async fn cleanup_tasks_preview(&self, filter: &TaskCleanupFilter) -> Result<i64, DbError>;
async fn update_task_status(&self, id: &str, status: &str, finished_at: Option<&str>, files_added: Option<i64>, files_modified: Option<i64>, files_deleted: Option<i64>, error_message: Option<&str>, error_category: Option<&str>, commit: Option<&str>) -> Result<(), DbError>;
async fn set_cancel_requested(&self, id: &str) -> Result<(), DbError>;
async fn find_orphaned(&self) -> Result<Vec<SyncTask>, DbError>;
async fn mark_interrupted(&self, ids: &[String]) -> Result<(), DbError>;
async fn delete_by_item(&self, item_id: &str) -> Result<u64, DbError>;
async fn delete_by_dock(&self, dock_id: &str) -> Result<u64, DbError>;
async fn count_by_item(&self, item_id: &str) -> Result<i64, DbError>;
async fn count_by_dock(&self, dock_id: &str) -> Result<i64, DbError>;
```

## 领域模型
```rust
pub struct SyncTask {
    pub id: String,
    pub sync_item_id: String,
    pub dock_id: Option<String>,
    pub status: String,
    pub commit: Option<String>,
    pub files_added: i64,
    pub files_modified: i64,
    pub files_deleted: i64,
    pub error_message: Option<String>,
    pub error_category: Option<String>,
    pub started_at: DateTime<Utc>,      // RFC3339 格式
    pub finished_at: Option<DateTime<Utc>>, // RFC3339 格式
    pub created_at: DateTime<Utc>,      // "%Y-%m-%d %H:%M:%S" 格式
    pub source: String,
    pub cancel_requested: bool,
    pub progress_phase: Option<String>,
    pub progress_current: i64,
    pub progress_total: i64,
    pub dock_snapshot: Option<String>,  // JSON 字符串
}

pub struct NewSyncTask {
    pub sync_item_id: String,
    pub dock_id: Option<String>,
    pub status: String,
    pub commit: Option<String>,
    pub files_added: i64,
    pub files_modified: i64,
    pub files_deleted: i64,
    pub error_message: Option<String>,
    pub error_category: Option<String>,
    pub source: String,
}

pub struct TaskFilter {
    pub item_id: Option<String>,
    pub dock_id: Option<String>,   // 需要 JOIN sync_items
    pub repo_id: Option<String>,   // 需要 JOIN sync_items
    pub status: Option<String>,
    pub error_category: Option<String>,
    pub date_from: Option<DateTime<Utc>>,
    pub date_to: Option<DateTime<Utc>>,
}

pub struct TaskSort { pub field: String, pub direction: String }

pub struct TaskListResponse { pub tasks: Vec<SyncTask>, pub total: i64, pub limit: i64, pub offset: i64 }

pub struct TaskCleanupFilter {
    pub dock_id: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub status: Option<Vec<String>>,
    pub source: Option<String>,
}

pub struct DockSnapshot { pub root_path: String, pub naming_strategy: String }
```

## 实体模型 (sync_task.rs)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub sync_item_id: String,
    pub dock_id: Option<String>,
    pub status: String,
    pub commit: Option<String>,
    pub files_added: i64,
    pub files_modified: i64,
    pub files_deleted: i64,
    pub error_message: Option<String>,
    pub started_at: String,          // RFC3339
    pub finished_at: Option<String>, // RFC3339
    pub source: String,
    pub cancel_requested: bool,
    pub progress_phase: Option<String>,
    pub progress_current: i64,
    pub progress_total: i64,
    pub error_category: Option<String>,
    pub dock_snapshot: Option<String>,
    pub created_at: String,          // "%Y-%m-%d %H:%M:%S"
}
```

## 实现要点

### 结构体
```rust
pub struct SyncTaskRepo {
    db: DatabaseConnection,
}
```

### parse_created_at 辅助函数
从 dock.rs 复制（Task 16 统一清理重复）。

### entity_to_sync_task 转换函数
```rust
fn entity_to_sync_task(m: sync_task::Model) -> SyncTask {
    let started_at = chrono::DateTime::parse_from_rfc3339(&m.started_at)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .unwrap_or_else(|_| chrono::Utc::now());
    let finished_at = m.finished_at
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok())
        .map(|dt| dt.with_timezone(&chrono::Utc));
    let created_at = parse_created_at(&m.created_at);
    let source = if m.source.is_empty() { "manual".to_string() } else { m.source };

    SyncTask {
        id: m.id,
        sync_item_id: m.sync_item_id,
        dock_id: m.dock_id,
        status: m.status,
        commit: m.commit,
        files_added: m.files_added,
        files_modified: m.files_modified,
        files_deleted: m.files_deleted,
        error_message: m.error_message,
        error_category: m.error_category,
        started_at,
        finished_at,
        created_at,
        source,
        cancel_requested: m.cancel_requested,
        progress_phase: m.progress_phase,
        progress_current: m.progress_current,
        progress_total: m.progress_total,
        dock_snapshot: m.dock_snapshot,
    }
}
```

### create 方法
- 生成 UUID
- 如果 task.dock_id 存在，查询 dock 实体，创建 DockSnapshot JSON 字符串
- started_at = `chrono::Utc::now().to_rfc3339()`
- created_at = `chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()`
- progress_current/progress_total 默认 0
- cancel_requested 默认 false
- 插入后查询返回

```rust
let dock_snapshot = if let Some(ref dock_id) = task.dock_id {
    dock::Entity::find()
        .filter(dock::Column::Id.eq(dock_id.as_str()))
        .one(&self.db).await
        .ok().flatten()
        .map(|d| serde_json::to_string(&DockSnapshot {
            root_path: d.root_path,
            naming_strategy: d.naming_strategy,
        }).unwrap_or_default())
} else {
    None
};
```

### list_by_item 方法
- `sync_task::Entity::find().filter(Column::SyncItemId.eq(item_id)).order_by_desc(Column::StartedAt).limit(limit).all(&self.db)`

### list_filtered 方法（最复杂）
旧实现使用动态 SQL + JOIN。sea-orm 方案：

**两步查询法**（dock_id/repo_id 过滤时）:
1. 如果 filter.dock_id 或 filter.repo_id 存在，先查 sync_items 获取匹配的 item IDs
2. 然后查 sync_tasks，过滤 sync_item_id IN (matching_item_ids) + 其他过滤条件

**过滤条件构建**:
- item_id → `Column::SyncItemId.eq(item_id)`
- status → `Column::Status.eq(status)`
- error_category → `Column::ErrorCategory.eq(error_category)`
- date_from → `Column::StartedAt.gte(date_from.to_rfc3339())`
- date_to → `Column::StartedAt.lte(date_to.to_rfc3339())`

**排序**:
- "started_at" → `Column::StartedAt`
- "status" → `Column::Status`
- "files_added" → `Column::FilesAdded`
- "files_modified" → `Column::FilesModified`
- "files_deleted" → `Column::FilesDeleted`
- "repo_name" → 需要 JOIN git_repositories，复杂。对于此排序字段，可以查全部后应用层排序再分页（N+1 优化在 Task 19 处理）

**分页**: `.offset(offset).limit(limit)`

**返回 TaskListResponse**: 需要 total count（用 `count()` 查询）+ tasks（用 `find()` 查询）

### count_filtered 方法
与 list_filtered 相同的过滤逻辑，但只返回 count。

### cleanup_old_tasks 方法
两步清理:
1. 按日期删除: `started_at < cutoff` (cutoff = now - retention_days)
2. 按数量删除: 如果剩余 > retention_count，删除最老的 excess 条
```rust
let cutoff = chrono::Utc::now() - chrono::Duration::days(retention_days as i64);
let cutoff_str = cutoff.to_rfc3339();
// Step 1: delete by date
let result = sync_task::Entity::delete_many()
    .filter(sync_task::Column::StartedAt.lt(cutoff_str))
    .exec(&self.db).await?;
let mut deleted = result.rows_affected;
// Step 2: delete by count
let remaining = sync_task::Entity::find().count(&self.db).await? as i64;
if remaining > retention_count as i64 {
    let excess = remaining - retention_count as i64;
    // Get oldest excess IDs and delete them
    let old_tasks: Vec<String> = sync_task::Entity::find()
        .order_by_asc(sync_task::Column::StartedAt)
        .limit(excess as u64)
        .all(&self.db).await?
        .into_iter().map(|m| m.id).collect();
    sync_task::Entity::delete_many()
        .filter(sync_task::Column::Id.is_in(old_tasks))
        .exec(&self.db).await?;
    deleted += excess as u64;
}
Ok(deleted)
```

### cleanup_tasks_with_filter 方法
基于 TaskCleanupFilter 动态构建过滤条件:
- dock_id → `Column::DockId.eq(dock_id)`
- start_date → `Column::StartedAt.gte(start_date)`
- end_date → 如果长度 == 10（日期格式），追加 T23:59:59.999Z
- status → `Column::Status.is_in(statuses)`
- source → `Column::Source.eq(source)`
然后 `delete_many().filter(...).exec()` → 返回 rows_affected

### cleanup_tasks_preview 方法
与 cleanup_tasks_with_filter 相同的过滤，但用 `count()` 代替 `delete_many()`。

### update_task_status 方法
旧 SQL 用 COALESCE 保持未传入字段不变。sea-orm 用 get-then-update:
- 获取现有记录
- status: 总是更新
- finished_at: 直接设置（None 表示清除）
- files_added/modified/deleted: `unwrap_or(existing)`
- error_message/error_category: 直接设置（None 表示清除）
- commit: `unwrap_or(existing)`（COALESCE 语义）
- 用 ActiveModel update

### set_cancel_requested 方法
```rust
sync_task::Entity::update_many()
    .col_expr(sync_task::Column::CancelRequested, Expr::value(true))
    .filter(sync_task::Column::Id.eq(id))
    .exec(&self.db).await?;
```
如果 `update_many().col_expr()` API 不可用，用 get-then-update。

### find_orphaned 方法
```rust
sync_task::Entity::find()
    .filter(Condition::any()
        .add(sync_task::Column::Status.eq("pending"))
        .add(sync_task::Column::Status.eq("running")))
    .all(&self.db).await?
```

### mark_interrupted 方法
批量更新:
```rust
let now = chrono::Utc::now().to_rfc3339();
sync_task::Entity::update_many()
    .col_expr(sync_task::Column::Status, Expr::value("interrupted"))
    .col_expr(sync_task::Column::FinishedAt, Expr::value(now))
    .filter(sync_task::Column::Id.is_in(ids.to_vec()))
    .exec(&self.db).await?;
```
如果 `update_many().col_expr()` 不可用，循环 get-then-update。

### delete_by_item 方法
```rust
sync_task::Entity::delete_many()
    .filter(sync_task::Column::SyncItemId.eq(item_id))
    .exec(&self.db).await?
    .rows_affected
```

### delete_by_dock 方法（子查询）
旧 SQL: `DELETE FROM sync_tasks WHERE sync_item_id IN (SELECT id FROM sync_items WHERE dock_id = ?)`
两步法:
1. 查 sync_items WHERE dock_id = ? → 获取 item_ids
2. 删 sync_tasks WHERE sync_item_id IN (item_ids)

### count_by_item / count_by_dock 方法
- count_by_item: `sync_task::Entity::find().filter(Column::SyncItemId.eq(item_id)).count(&self.db)`
- count_by_dock: 两步法（同 delete_by_dock 但用 count）

## 需要的 imports
```rust
use async_trait::async_trait;
use sea_orm::*;
use crate::db::entity::sync_task;
use crate::db::entity::dock;
use crate::db::entity::sync_item;
use crate::error::DbError;
use crate::models::{SyncTask, NewSyncTask, TaskFilter, TaskSort, TaskListResponse, TaskCleanupFilter, DockSnapshot};
use crate::repository::SyncTaskRepository;
```

## 修改 repository/mod.rs
```rust
pub mod sync_task;
pub use sync_task::SyncTaskRepo;
```

## 验证
```bash
cargo build -p repoharbor-core
```
