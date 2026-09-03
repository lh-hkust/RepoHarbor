# Task 12: 实现 SyncItemRepository

## 参考文件
- **sea-orm 模式**: `crates/core/src/db/repository/dock.rs` (Task 9, get-then-update pattern)
- **SyncItemRepository trait**: `crates/core/src/repository.rs` lines 29-43
- **sync_item 实体**: `crates/core/src/db/entity/sync_item.rs`
- **领域模型**: `crates/core/src/models.rs` — SyncItem (line 146), NewSyncItem (line 259), ItemFilter (line 274), ItemPatch (line 297), ReleaseFilter (line 120)
- **旧实现**: `crates/core/src/db/sqlite.rs` lines 183-288 (SyncItemRepository impl), lines 607-647 (row_to_sync_item)

## SyncItemRepository trait 方法 (12 个)
```rust
async fn create(&self, item: NewSyncItem) -> Result<SyncItem, DbError>;
async fn get(&self, id: &str) -> Result<Option<SyncItem>, DbError>;
async fn find_by_repo_dock_type(&self, repo_id: &str, dock_id: &str, item_type: &str) -> Result<Option<SyncItem>, DbError>;
async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError>;
async fn update(&self, id: &str, patch: ItemPatch) -> Result<SyncItem, DbError>;
async fn delete(&self, id: &str) -> Result<(), DbError>;
async fn delete_by_dock(&self, dock_id: &str) -> Result<u64, DbError>;
async fn count_by_dock(&self, dock_id: &str) -> Result<i64, DbError>;
async fn move_item(&self, id: &str, target_dock_id: &str, move_files: bool) -> Result<(), DbError>;
async fn update_status(&self, id: &str, status: &str, commit: Option<&str>) -> Result<(), DbError>;
async fn list_with_frequency(&self) -> Result<Vec<SyncItem>, DbError>;
async fn update_current_state(&self, id: &str, state: &str) -> Result<(), DbError>;
```

## 领域模型
```rust
pub struct SyncItem {
    pub id: String,
    pub repo_id: String,
    pub dock_id: String,
    pub item_type: String,
    pub branch: String,
    pub source_path: String,
    pub mirror: bool,
    pub proxy: Option<String>,
    pub exclude_patterns: Vec<String>,       // JSON 列
    pub release_filter: Option<ReleaseFilter>, // JSON 列
    pub local_path_override: Option<String>,
    pub sync_frequency: Option<String>,
    pub last_status: Option<String>,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub last_commit: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub current_state: String,
}

pub struct NewSyncItem {
    pub repo_id: String,
    pub dock_id: String,
    pub item_type: String,
    pub branch: String,
    pub source_path: String,
    pub mirror: bool,
    pub proxy: Option<String>,
    pub exclude_patterns: Vec<String>,
    pub release_filter: Option<ReleaseFilter>,
    pub local_path_override: Option<String>,
    pub sync_frequency: Option<String>,
}

pub struct ItemFilter {
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub status: Option<String>,  // 应用层过滤，不下推 SQL
}

pub struct ItemPatch {
    pub mirror: Option<bool>,
    pub proxy: Option<String>,
    pub exclude_patterns: Option<Vec<String>>,
    pub branch: Option<String>,
    pub release_filter: Option<Option<ReleaseFilter>>,  // 双重 option
    pub local_path_override: Option<Option<String>>,     // 双重 option
    pub sync_frequency: Option<String>,
}
```

## 实体模型 (sync_item.rs)
```rust
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub source_url: String,           // 旧字段，create 时设为 ""
    pub repo_url: String,             // 旧字段，create 时设为 ""
    pub branch: String,
    pub source_path: String,
    pub item_type: String,
    pub mirror: bool,
    pub proxy: Option<String>,
    pub exclude_patterns: String,     // JSON 字符串
    pub release_filter: Option<String>, // JSON 字符串
    pub last_status: Option<String>,
    pub last_synced_at: Option<String>,
    pub last_commit: Option<String>,
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub local_path_override: Option<String>,
    pub sync_frequency: Option<String>,
    pub updated_at: Option<String>,
    pub current_state: String,
    pub created_at: String,
}
```

## 实现要点

### 结构体
```rust
pub struct SyncItemRepo {
    db: DatabaseConnection,
}
```

### parse_created_at 辅助函数
从 dock.rs 复制（Task 16 统一清理重复）：
```rust
fn parse_created_at(s: &str) -> chrono::DateTime<chrono::Utc> {
    chrono::DateTime::parse_from_rfc3339(s)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .or_else(|_| {
            chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S")
                .map(|ndt| ndt.and_utc())
        })
        .unwrap_or_else(|_| chrono::Utc::now())
}
```

### entity_to_sync_item 转换函数（最关键）
```rust
fn entity_to_sync_item(m: sync_item::Model) -> SyncItem {
    let exclude_patterns: Vec<String> = serde_json::from_str(&m.exclude_patterns).unwrap_or_default();
    let release_filter: Option<ReleaseFilter> = m.release_filter
        .filter(|s| !s.is_empty())
        .and_then(|s| serde_json::from_str(&s).ok());
    let last_synced_at = m.last_synced_at
        .and_then(|s| chrono::NaiveDateTime::parse_from_str(&s, "%Y-%m-%d %H:%M:%S").ok())
        .map(|ndt| ndt.and_utc());
    let updated_at = m.updated_at
        .as_ref()
        .and_then(|s| chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S").ok())
        .map(|ndt| ndt.and_utc())
        .unwrap_or_else(|| chrono::Utc::now());
    let current_state = if m.current_state.is_empty() { "idle".to_string() } else { m.current_state };

    SyncItem {
        id: m.id,
        repo_id: m.repo_id.unwrap_or_default(),
        dock_id: m.dock_id.unwrap_or_default(),
        item_type: m.item_type,
        branch: m.branch,
        source_path: m.source_path,
        mirror: m.mirror,
        proxy: m.proxy,
        exclude_patterns,
        release_filter,
        local_path_override: m.local_path_override,
        sync_frequency: m.sync_frequency,
        last_status: m.last_status,
        last_synced_at,
        last_commit: m.last_commit,
        created_at: parse_created_at(&m.created_at),
        updated_at,
        current_state,
    }
}
```

### create 方法
- 生成 UUID
- 序列化 `exclude_patterns` 为 JSON 字符串: `serde_json::to_string(&item.exclude_patterns).unwrap_or_default()`
- 序列化 `release_filter`: `item.release_filter.as_ref().map(|f| serde_json::to_string(f).unwrap_or_default())`
- `source_url` 和 `repo_url` 设为空字符串（旧字段）
- `current_state` 设为 `"idle"`
- `created_at` 设为 `chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()`
- 插入后调用 `self.get(&id)` 返回

### list 方法
- 动态过滤 `dock_id` 和 `repo_id`（在 SQL 层）
- `status` 在应用层过滤（与旧实现一致）：先查全部，再 `items.retain(|i| i.last_status.as_deref() == Some(status))`
- ORDER BY created_at DESC
- 使用 `sync_item::Entity::find()` + `.filter()` + `.order_by_desc(Column::CreatedAt)`

### update 方法（最复杂）
- 先 get 现有记录
- 用 ItemPatch 的值覆盖（unwrap_or 现有值）
- **exclude_patterns**: `patch.exclude_patterns.map(|p| serde_json::to_string(&p).unwrap_or_default()).unwrap_or_else(|| serde_json::to_string(&item.exclude_patterns).unwrap_or_default())`
- **release_filter 双重 option**:
  - `Some(Some(f))` → `Some(serde_json::to_string(f).unwrap_or_default())`
  - `Some(None)` → `None`（清除）
  - `None` → 保持现有值
- **local_path_override 双重 option**:
  - `Some(Some(s))` → `Some(s)`
  - `Some(None)` → `None`（清除）
  - `None` → 保持现有值
- `updated_at` 设为 now
- 用 ActiveModel update（参考 dock.rs 的 update 方法）
- 返回更新后的 SyncItem

### update_status 方法（条件逻辑）
- 如果 `status == "success"`:
  - 设置 last_status = status, last_synced_at = now, last_commit = commit, updated_at = now
- 否则:
  - 设置 last_status = status, last_commit = None, updated_at = now
- 使用 get-then-update 模式或 update_many

### list_with_frequency 方法（JOIN 查询）
旧 SQL:
```sql
SELECT si.* FROM sync_items si
LEFT JOIN docks d ON si.dock_id = d.id
WHERE si.sync_frequency IS NOT NULL AND si.sync_frequency != ''
  AND (d.scheduler_enabled = 1 OR d.id IS NULL)
ORDER BY si.created_at DESC
```

**两步查询法**（无需定义 Relation）:
1. 查询所有 scheduler_enabled = true 的 dock IDs
2. 查询 sync_items: `sync_frequency IS NOT NULL AND sync_frequency != '' AND (dock_id IS NULL OR dock_id IN (enabled_dock_ids))`
3. ORDER BY created_at DESC

```rust
let enabled_docks: Vec<String> = dock::Entity::find()
    .filter(dock::Column::SchedulerEnabled.eq(true))
    .all(&self.db).await?
    .into_iter().map(|d| d.id).collect();

let mut query = sync_item::Entity::find()
    .filter(sync_item::Column::SyncFrequency.is_not_null())
    .filter(sync_item::Column::SyncFrequency.ne(""));
if !enabled_docks.is_empty() {
    query = query.filter(
        Condition::any()
            .add(sync_item::Column::DockId.is_null())
            .add(sync_item::Column::DockId.is_in(enabled_docks))
    );
} else {
    query = query.filter(sync_item::Column::DockId.is_null());
}
let rows = query.order_by_desc(sync_item::Column::CreatedAt).all(&self.db).await?;
```

### 其他简单方法
- **get**: `sync_item::Entity::find().filter(Column::Id.eq(id)).one(&self.db)`
- **find_by_repo_dock_type**: 三个 filter 条件
- **delete**: `sync_item::Entity::delete_many().filter(Column::Id.eq(id)).exec(&self.db)`
- **delete_by_dock**: `sync_item::Entity::delete_many().filter(Column::DockId.eq(dock_id)).exec(&self.db)` → 返回 rows_affected
- **count_by_dock**: `sync_item::Entity::find().filter(Column::DockId.eq(dock_id)).count(&self.db)` → 返回 i64
- **move_item**: get-then-update，设置 dock_id = target_dock_id, updated_at = now
- **update_current_state**: get-then-update，设置 current_state = state, updated_at = now

## 需要的 imports
```rust
use async_trait::async_trait;
use sea_orm::*;
use crate::db::entity::sync_item;
use crate::db::entity::dock;
use crate::error::DbError;
use crate::models::{SyncItem, NewSyncItem, ItemFilter, ItemPatch, ReleaseFilter};
use crate::repository::SyncItemRepository;
```

## 修改 repository/mod.rs
```rust
pub mod sync_item;
pub use sync_item::SyncItemRepo;
```

## 验证
```bash
cargo build -p repoharbor-core
```
