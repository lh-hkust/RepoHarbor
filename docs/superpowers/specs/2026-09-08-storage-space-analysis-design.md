---
comet_change: storage-space-analysis
role: technical-design
canonical_spec: openspec
---

# 存储空间分析 — 技术设计文档

## 1. 上下文

当前系统仅在 dock 级别通过实时文件系统遍历（`count_files_and_size_unbounded()`）获取总占用，缺乏按同步项类型（source/release）、仓库维度的细分分析能力。列表端点（dock 列表、仓库列表、同步项列表）不支持按存储大小排序和区间筛选。实时扫描对大列表性能不可接受。

本设计将存储大小持久化到 `sync_items.storage_size` DB 字段，在同步完成后自动扫描并写入。基于此字段，提供多维度存储分析 API、增强列表端点排序/筛选能力、增强存储统计仪表盘。

### 关键代码位置

| 组件 | 文件 | 关键函数/位置 |
|------|------|-------------|
| 同步完成 DB 更新 | `crates/core/src/db/repository/sync_item.rs:245-271` | `SyncItemRepo::update_status()` |
| 同步执行 | `crates/core/src/task_manager.rs:823-988` | `execute_sync_phases()` |
| 同步 worker | `crates/core/src/task_manager.rs:687-818` | `run_sync_worker()` |
| 文件系统扫描 | `crates/core/src/paths.rs:240-265` | `count_files_and_size_unbounded()` |
| 路径解析 | `crates/core/src/paths.rs:105-139` | `resolve_dest_path()` |
| Dock 列表端点 | `crates/server/src/routes/docks.rs:52-55` | `list_docks()` |
| 仓库列表端点 | `crates/server/src/routes/repositories.rs:32-43` | `list_repositories()` |
| 同步项列表端点 | `crates/server/src/routes/items.rs:60-73` | `list_items()` |
| 存储统计端点 | `crates/server/src/routes/stats.rs:38-134` | `get_storage_stats()` |
| sync_item 实体 | `crates/core/src/db/entity/sync_item.rs` | SeaORM entity |
| Migration 模式 | `crates/core/src/db/migration/m20250904_dirty.rs` | `alter_table + add_column` |
| 前端存储统计 | `frontend/src/components/StorageStatsView.tsx` | 81 行 |
| 前端仓库视图 | `frontend/src/components/RepositoryView.tsx` | 678 行 |
| 前端 API | `frontend/src/api.ts` | 163 行 |
| 前端类型 | `frontend/src/domain.ts` | 270 行 |

## 2. 目标 / 非目标

**目标：**
- 将存储大小持久化到 `sync_items.storage_size`，支持快速列表查询
- 提供多维度存储分析 API（dock/repo/type 组合）
- 增强 dock/repo/sync-item 列表支持按大小排序和区间筛选
- 前端列表展示大小列、排序控件和筛选输入
- 增强存储统计仪表盘展示 source/release 分类统计

**非目标：**
- 磁盘空间保护（`disk-space-protection` change 的范围）
- 文件系统级磁盘使用率查询（总量/已用/剩余）
- 存储大小实时刷新（接受同步后更新的延迟）
- 列表分页（本次不引入）
- 存储分析功能开关（未来需求，不影响当前 schema）

## 3. 架构决策

### 决策 1：storage_size 作为列存储在 sync_items 表

`storage_size` 是 sync_item 的固有属性（同步后产生的大小），不是 dock/repo 的固有属性（dock/repo 大小是派生值）。将固有属性存在本表、派生值实时聚合，是最自然的数据模型。

- 仅在 `sync_items` 表新增 `storage_size` 列（i64, 默认 0）
- Dock/Repo 大小 = `SUM(storage_size) GROUP BY dock_id/repo_id`，查询时实时聚合
- 未来功能开关不影响此设计：开关关闭时 `storage_size` 不被更新但列始终存在

**备选**：也持久化到 docks/git_repositories 表 → 写放大 + 一致性风险
**备选**：独立 storage_sizes 表 → 1:1 关系过度设计，增加不必要的 JOIN

### 决策 2：混合 SQL 策略

不同端点使用不同的聚合策略，按数据特点和查询复杂度选择：

| 端点 | 策略 | 理由 |
|------|------|------|
| `GET /api/sync-items` | SeaORM `.order_by(StorageSize)` + `.filter(between)` | 直接列访问，无需聚合 |
| `GET /api/docks` | 两查询（实体 + 聚合）+ Rust 合并 + 客户端排序/筛选 | dock 数量小（<100），两查询比 JOIN+GROUP BY 更简单 |
| `GET /api/repositories` | 同上 | 同上 |
| `GET /api/stats/storage-analysis` | raw SQL GROUP BY + CASE WHEN | 多维度聚合需要完整 SQL 能力 |
| `GET /api/stats/storage` | 新增 DB 聚合查询（source/release 分类） | 与现有文件系统遍历并行 |

### 决策 3：存储分析 API 独立端点

`GET /api/stats/storage-analysis` 与 `GET /api/stats/storage` 职责分离：
- 后者：实时文件系统遍历统计（文件数、总大小、cache 大小）+ 新增 DB 聚合（source/release 分类）
- 前者：纯 DB 聚合，支持 `group_by` 多维度分析

### 决策 4：前端 Dock 列表增强 StorageStatsView

不新建独立 Dock 列表页面。Dock 列表就是 StorageStatsView 的 per-dock 卡片区域，增加大小列、排序控件和筛选。

### 决策 5：预设区间筛选替代自由输入

用预设区间按钮组 `[全部] [<100MB] [100MB-1GB] [1GB-10GB] [>10GB]` 替代字节输入框，更直观易用。同时保留 API 层的 `size_min`/`size_max` 参数以支持程序化查询。

## 4. 详细实现设计

### 4.1 数据库 Migration

**文件**：`crates/core/src/db/migration/m20250908_storage_size.rs`

遵循 `m20250904_dirty.rs` 模式：

```rust
pub struct M20250908StorageSize;

impl MigrationName for M20250908StorageSize {
    fn name(&self) -> &str { "m20250908_storage_size" }
}

#[async_trait::async_trait]
impl MigrationTrait for M20250908StorageSize {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager.alter_table(
            Table::alter().table(SyncItems::Table)
                .add_column(ColumnDef::new(SyncItems::StorageSize)
                    .big_integer().not_null().default(0))
                .to_owned()
        ).await
    }
    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager.alter_table(
            Table::alter().table(SyncItems::Table)
                .drop_column(SyncItems::StorageSize)
                .to_owned()
        ).await
    }
}
```

注册到 `Migrator`：
```rust
vec![
    Box::new(M20250902Initial),
    Box::new(M20250904Dirty),
    Box::new(M20250908StorageSize),  // 新增
]
```

**实体更新**（`crates/core/src/db/entity/sync_item.rs`）：
- 添加 `pub storage_size: i64` 字段

**领域模型更新**（`crates/core/src/models.rs`）：
- `SyncItem` struct 添加 `pub storage_size: i64`
- `entity_to_sync_item` 映射函数添加 `storage_size: model.storage_size`

### 4.2 同步引擎 — storage_size 更新

**修改 `SyncItemRepo::update_status()`**（`sync_item.rs:245-271`）：

```rust
async fn update_status(
    &self,
    id: &str,
    status: &str,
    commit: Option<&str>,
    storage_size: Option<i64>,  // 新增参数
) -> Result<(), DbError> {
    // ... existing find logic ...
    let mut active: sync_item::ActiveModel = existing.into();
    active.last_status = Set(Some(status.to_string()));
    active.updated_at = Set(Some(now.clone()));

    if let Some(size) = storage_size {
        active.storage_size = Set(size);
    }

    if status == "success" {
        active.last_synced_at = Set(Some(now));
        active.last_commit = Set(commit.map(|c| c.to_string()));
    } else {
        active.last_commit = Set(None);
    }

    active.update(&self.db).await?;
    Ok(())
}
```

**成功路径**（`execute_sync_phases()`, task_manager.rs:986）：

在调用 `update_status` 前，`dest_dir` 已在 line 947 计算好。添加：

```rust
let dest_dir_clone = dest_dir.clone();
let (_, size) = tokio::task::spawn_blocking(move || {
    paths::count_files_and_size_unbounded(&dest_dir_clone)
}).await.unwrap_or((0, 0));

let _ = item_db
    .update_status(item_id, "success", Some(&commit), Some(size as i64))
    .await;
```

**失败路径**（`run_sync_worker()`, task_manager.rs:803）：

```rust
let dock_ref = &dock;
let repo_ref = &repo;
let item_ref = &item;
let dest_dir = paths::resolve_dest_path(dock_ref, repo_ref, item_ref);
let (_, size) = tokio::task::spawn_blocking(move || {
    paths::count_files_and_size_unbounded(&dest_dir)
}).await.unwrap_or((0, 0));

let _ = item_db.update_status(&item_id, "failed", None, Some(size as i64)).await;
```

**调用点更新**：所有调用 `update_status` 的地方需要传入 `storage_size` 参数。对于非同步完成路径的调用（如手动状态重置），传入 `None` 表示不更新 storage_size。

### 4.3 列表端点增强

#### 4.3.1 `GET /api/sync-items`

**查询参数扩展**（`items.rs`）：

```rust
pub struct ListItemsQuery {
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub status: Option<String>,
    pub sort_by: Option<String>,    // 新增
    pub sort_order: Option<String>, // 新增
    pub size_min: Option<i64>,      // 新增
    pub size_max: Option<i64>,      // 新增
}
```

**`SyncItemRepo::list()` 扩展**（`sync_item.rs:140-155`）：

```rust
async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError> {
    let mut query = sync_item::Entity::find();
    // ... existing dock_id/repo_id/status filters ...

    // 大小区间筛选
    if let Some(min) = filter.size_min {
        query = query.filter(sync_item::Column::StorageSize.gte(min));
    }
    if let Some(max) = filter.size_max {
        query = query.filter(sync_item::Column::StorageSize.lte(max));
    }

    // 排序
    if filter.sort_by.as_deref() == Some("size") {
        let order = if filter.sort_order.as_deref() == Some("asc") {
            Order::Asc
        } else {
            Order::Desc
        };
        query = query.order_by(sync_item::Column::StorageSize, order);
    } else {
        query = query.order_by_desc(sync_item::Column::CreatedAt);
    }

    let rows = query.all(&self.db).await?;
    // ... map to SyncItem ...
}
```

**`ItemFilter` 扩展**（`models.rs`）：
```rust
pub struct ItemFilter {
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub status: Option<String>,
    pub sort_by: Option<String>,
    pub sort_order: Option<String>,
    pub size_min: Option<i64>,
    pub size_max: Option<i64>,
}
```

**响应**：`SyncItem` 已包含 `storage_size` 字段，无需新 DTO。

#### 4.3.2 `GET /api/docks`

**新查询参数**（`docks.rs`）：

```rust
pub struct ListDocksQuery {
    pub sort_by: Option<String>,
    pub sort_order: Option<String>,
    pub size_min: Option<i64>,
    pub size_max: Option<i64>,
}
```

**Handler 扩展**：

```rust
pub async fn list_docks(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListDocksQuery>,
) -> Result<Json<Vec<DockListItem>>, ApiError> {
    let dock_repo = &*state.dock_repo;
    let sync_item_repo = &*state.sync_item_repo;
    let docks = dock_repo.list().await?;

    // 聚合查询：每个 dock 的 storage_size 总和
    let size_map = sync_item_repo.get_dock_sizes().await?;

    // 合并
    let mut items: Vec<DockListItem> = docks.into_iter().map(|d| {
        let total_size = size_map.get(&d.id).copied().unwrap_or(0);
        DockListItem {
            id: d.id,
            name: d.name,
            root_path: d.root_path,
            naming_strategy: d.naming_strategy,
            default_proxy: d.default_proxy,
            default_sync_frequency: d.default_sync_frequency,
            scheduler_enabled: d.scheduler_enabled,
            created_at: d.created_at,
            total_size,
        }
    }).collect();

    // 客户端排序
    if q.sort_by.as_deref() == Some("size") {
        items.sort_by(|a, b| {
            let cmp = a.total_size.cmp(&b.total_size);
            if q.sort_order.as_deref() == Some("asc") { cmp } else { cmp.reverse() }
        });
    }

    // 客户端筛选
    if let Some(min) = q.size_min {
        items.retain(|i| i.total_size >= min);
    }
    if let Some(max) = q.size_max {
        items.retain(|i| i.total_size <= max);
    }

    Ok(Json(items))
}
```

**新 DTO**（`models.rs`）：
```rust
pub struct DockListItem {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub naming_strategy: String,
    pub default_proxy: Option<String>,
    pub default_sync_frequency: Option<String>,
    pub scheduler_enabled: bool,
    pub created_at: DateTime<Utc>,
    pub total_size: i64,
}
```

**新仓储方法**（`sync_item.rs`）：
```rust
async fn get_dock_sizes(&self) -> Result<HashMap<String, i64>, DbError> {
    let stmt = Statement::from_sql_and_values(
        DatabaseBackend::Sqlite,
        "SELECT dock_id, SUM(storage_size) as total FROM sync_items WHERE dock_id IS NOT NULL GROUP BY dock_id",
        []
    );
    let rows = self.db.query_all(stmt).await?;
    let mut map = HashMap::new();
    for row in rows {
        let dock_id: String = row.try_get("", "dock_id")?;
        let total: i64 = row.try_get("", "total").unwrap_or(0);
        map.insert(dock_id, total);
    }
    Ok(map)
}
```

#### 4.3.3 `GET /api/repositories`

**查询参数扩展**（`repositories.rs`）：

```rust
pub struct ListRepoQuery {
    pub dock_id: Option<String>,
    pub sort_by: Option<String>,
    pub sort_order: Option<String>,
    pub size_min: Option<i64>,
    pub size_max: Option<i64>,
}
```

Handler 模式与 docks 一致：两查询 + Rust 合并 + 客户端排序/筛选。

**新 DTO**（`models.rs`）：
```rust
pub struct RepositoryListItem {
    pub id: String,
    pub url: String,
    pub protocol: String,
    pub platform: String,
    pub owner: String,
    pub repo: String,
    pub repo_created_at: Option<DateTime<Utc>>,
    pub repo_updated_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub total_size: i64,
}
```

**新仓储方法**（`sync_item.rs`）：
```rust
async fn get_repo_sizes(&self) -> Result<HashMap<String, i64>, DbError> {
    // SELECT repo_id, SUM(storage_size) FROM sync_items WHERE repo_id IS NOT NULL GROUP BY repo_id
}
```

### 4.4 存储分析 API

**新端点**（`stats.rs`）：

```rust
pub struct StorageAnalysisQuery {
    pub group_by: Option<String>,
    pub dock_id: Option<String>,
}
```

**响应类型**：

```rust
pub struct StorageAnalysisGlobal {
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

pub struct StorageAnalysisDockItem {
    pub dock_id: String,
    pub dock_name: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

pub struct StorageAnalysisRepoItem {
    pub repo_id: String,
    pub repo_owner: String,
    pub repo_name: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

pub struct StorageAnalysisDockRepoItem {
    pub dock_id: String,
    pub dock_name: String,
    pub repo_id: String,
    pub repo_owner: String,
    pub repo_name: String,
    pub total_size: i64,
    pub source_size: i64,
    pub release_size: i64,
}
```

**SQL 查询**：

```sql
-- 无 group_by（全局）
SELECT
  COALESCE(SUM(CASE WHEN item_type='repo' THEN storage_size ELSE 0 END), 0) as source_size,
  COALESCE(SUM(CASE WHEN item_type='release' THEN storage_size ELSE 0 END), 0) as release_size,
  COALESCE(SUM(storage_size), 0) as total_size,
  COUNT(CASE WHEN item_type='repo' THEN 1 END) as source_count,
  COUNT(CASE WHEN item_type='release' THEN 1 END) as release_count
FROM sync_items
[WHERE dock_id = ?]

-- group_by=dock
SELECT d.id as dock_id, d.name as dock_name,
  COALESCE(SUM(CASE WHEN si.item_type='repo' THEN si.storage_size ELSE 0 END), 0) as source_size,
  COALESCE(SUM(CASE WHEN si.item_type='release' THEN si.storage_size ELSE 0 END), 0) as release_size,
  COALESCE(SUM(si.storage_size), 0) as total_size,
  COUNT(CASE WHEN si.item_type='repo' THEN 1 END) as source_count,
  COUNT(CASE WHEN si.item_type='release' THEN 1 END) as release_count
FROM docks d
LEFT JOIN sync_items si ON si.dock_id = d.id
[WHERE d.id = ?]
GROUP BY d.id

-- group_by=repository
SELECT r.id as repo_id, r.owner as repo_owner, r.name as repo_name,
  ...same aggregation...
FROM git_repositories r
LEFT JOIN sync_items si ON si.repo_id = r.id
GROUP BY r.id

-- group_by=dock_repository
SELECT d.id as dock_id, d.name as dock_name,
  r.id as repo_id, r.owner as repo_owner, r.name as repo_name,
  COALESCE(SUM(CASE WHEN si.item_type='repo' THEN si.storage_size ELSE 0 END), 0) as source_size,
  COALESCE(SUM(CASE WHEN si.item_type='release' THEN si.storage_size ELSE 0 END), 0) as release_size,
  COALESCE(SUM(si.storage_size), 0) as total_size
FROM docks d
JOIN sync_items si ON si.dock_id = d.id
JOIN git_repositories r ON si.repo_id = r.id
[WHERE d.id = ?]
GROUP BY d.id, r.id
```

**路由注册**（`mod.rs`）：
```rust
.route("/api/stats/storage-analysis", get(stats::get_storage_analysis))
```

### 4.5 统计端点增强

**`GET /api/stats/storage` 响应扩展**：

```rust
pub struct StorageStatsResponse {
    pub total_docks: usize,
    pub total_sync_items: i64,
    pub total_files: u64,
    pub total_size: u64,           // 文件系统遍历
    pub cache_size: u64,
    pub source_size: i64,          // 新增：DB 聚合
    pub release_size: i64,         // 新增：DB 聚合
    pub source_count: i64,         // 新增：DB 聚合
    pub release_count: i64,        // 新增：DB 聚合
    pub scanned_at: String,        // 新增：扫描时间戳
    pub docks: Vec<DockStorageStats>,
}

pub struct DockStorageStats {
    pub dock_id: String,
    pub dock_name: String,
    pub sync_items_count: i64,
    pub files_count: u64,
    pub total_size: u64,           // 文件系统遍历
    pub source_size: i64,          // 新增：DB 聚合
    pub release_size: i64,         // 新增：DB 聚合
    pub source_count: i64,         // 新增：DB 聚合
    pub release_count: i64,        // 新增：DB 聚合
    pub last_synced_at: Option<String>,
}
```

在 `get_storage_stats()` handler 中，新增 DB 聚合查询（全局和 per-dock），与现有文件系统遍历结果合并。

### 4.6 前端

#### 4.6.1 共享工具

**`frontend/src/utils/format.ts`**（新文件）：
```typescript
export function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

export const SIZE_RANGES = [
  { label: '全部', min: undefined, max: undefined },
  { label: '< 100MB', min: undefined, max: 104857600 },
  { label: '100MB - 1GB', min: 104857600, max: 1073741824 },
  { label: '1GB - 10GB', min: 1073741824, max: 10737418240 },
  { label: '> 10GB', min: 10737418240, max: undefined },
];
```

#### 4.6.2 `StorageStatsView.tsx` 增强

- **全局汇总区域**：增加 source_size / release_size / source_count / release_count 展示
- **per-dock 卡片**：增加 source/release 分类细分
- **排序控件**：下拉选择器（与 TaskHistoryView 一致），选项：大小（降序）、大小（升序）、名称
- **筛选控件**：预设区间按钮组
- **修复 expandedDock bug**：展开 dock 卡片时显示该 dock 下各 sync item 的统计信息
- **数据来源标注**：total_size 标注"文件系统实际占用"，source_size+release_size 标注"已跟踪同步项占用"
- **scanned_at 显示**：在汇总区域显示扫描时间

#### 4.6.3 `RepositoryView.tsx` 增强

- **仓库卡片**：增加 `total_size` 列（`formatSize()` 格式化）
- **仓库列表排序**：点击列头排序（带 ▲/▼ 指示器）
- **仓库列表筛选**：预设区间按钮组
- **同步项卡片**：增加 `storage_size` 显示
- **同步项列表排序/筛选**：同上模式
- API 调用更新：`listRepositories` 和 `listSyncItems` 传递 sort_by/sort_order/size_min/size_max 参数

#### 4.6.4 `api.ts` 更新

```typescript
listDocks: (params?: { sort_by?: string; sort_order?: string; size_min?: number; size_max?: number }) => {
  const qs = new URLSearchParams();
  if (params?.sort_by) qs.set('sort_by', params.sort_by);
  if (params?.sort_order) qs.set('sort_order', params.sort_order);
  if (params?.size_min) qs.set('size_min', String(params.size_min));
  if (params?.size_max) qs.set('size_max', String(params.size_max));
  const query = qs.toString();
  return req<DockListItem[]>(query ? `/docks?${query}` : '/docks');
},

listRepositories: (dockId?: string, params?: { sort_by?: string; sort_order?: string; size_min?: number; size_max?: number }) => {
  const qs = new URLSearchParams();
  if (dockId) qs.set('dock_id', dockId);
  if (params?.sort_by) qs.set('sort_by', params.sort_by);
  // ... same pattern
  return req<RepositoryListItem[]>(`/repositories${qs.toString() ? `?${qs}` : ''}`);
},

listSyncItems: (params?: { dock_id?: string; repo_id?: string; status?: string; sort_by?: string; sort_order?: string; size_min?: number; size_max?: number }) => {
  // ... same pattern
},

getStorageAnalysis: (params?: { group_by?: string; dock_id?: string }) => {
  const qs = new URLSearchParams();
  if (params?.group_by) qs.set('group_by', params.group_by);
  if (params?.dock_id) qs.set('dock_id', params.dock_id);
  const query = qs.toString();
  return req<StorageAnalysisResponse>(`/stats/storage-analysis${query ? `?${query}` : ''}`);
},
```

#### 4.6.5 `domain.ts` 更新

```typescript
export interface SyncItem {
  // ... existing fields ...
  storage_size: number;  // 新增
}

export interface DockListItem {
  // ... all Dock fields ...
  total_size: number;  // 新增
}

export interface RepositoryListItem {
  // ... all GitRepository fields ...
  total_size: number;  // 新增
}

export interface StorageStats {
  // ... existing fields ...
  source_size: number;
  release_size: number;
  source_count: number;
  release_count: number;
  scanned_at: string;
}

export interface DockStorageStats {
  // ... existing fields ...
  source_size: number;
  release_size: number;
  source_count: number;
  release_count: number;
}

// 新增类型
export type StorageAnalysisResponse =
  | StorageAnalysisGlobal
  | StorageAnalysisDockItem[]
  | StorageAnalysisRepoItem[]
  | StorageAnalysisDockRepoItem[];

export interface StorageAnalysisGlobal {
  total_size: number;
  source_size: number;
  release_size: number;
  source_count: number;
  release_count: number;
}

export interface StorageAnalysisDockItem {
  dock_id: string;
  dock_name: string;
  total_size: number;
  source_size: number;
  release_size: number;
  source_count: number;
  release_count: number;
}

export interface StorageAnalysisRepoItem {
  repo_id: string;
  repo_owner: string;
  repo_name: string;
  total_size: number;
  source_size: number;
  release_size: number;
  source_count: number;
  release_count: number;
}

export interface StorageAnalysisDockRepoItem {
  dock_id: string;
  dock_name: string;
  repo_id: string;
  repo_owner: string;
  repo_name: string;
  total_size: number;
  source_size: number;
  release_size: number;
}
```

#### 4.6.6 i18n 键新增

```
sourceSize: 'Source Size' / '源码占用'
releaseSize: 'Release Size' / '制品占用'
sourceCount: 'Source Items' / '源码项数'
releaseCount: 'Release Items' / '制品项数'
scannedAt: 'Scanned at' / '扫描时间'
trackedSize: 'Tracked' / '已跟踪'
untrackedSize: 'Untracked' / '未跟踪'
sortBySize: 'Sort by Size' / '按大小排序'
sizeFilter: 'Size Filter' / '大小筛选'
allSizes: 'All Sizes' / '全部大小'
```

## 5. 测试策略

### 5.1 后端单元测试

| 测试范围 | 测试内容 | 验证方式 |
|----------|---------|---------|
| DB Migration | storage_size 列正确添加，默认值 0 | `cargo test` migration 测试 |
| Sync Engine | 同步成功后 storage_size 正确更新 | mock 文件系统，验证 DB 值 |
| Sync Engine | 同步失败后 storage_size 反映实际路径 | 部分写入场景 |
| Sync Engine | 路径不存在时 storage_size 更新为 0 | 空路径场景 |
| SyncItemRepo | update_status 正确写入 storage_size | 直接 DB 验证 |
| Storage Analysis API | 各 group_by 模式返回正确聚合 | API 测试 |
| Storage Analysis API | dock_id 过滤生效 | API 测试 |
| List Endpoints | sort_by=size 升降序正确 | API 测试 |
| List Endpoints | size_min/size_max 筛选生效 | API 测试 |
| Stats Endpoint | source/release 分类字段正确 | API 测试 |

### 5.2 集成测试

**Round 1 — API 测试**：
- 目录：`tests/integration/api/storage-space-analysis/`
- 覆盖所有 API 端点正常流程和边界条件
- 测试场景：同步后大小更新、分析 API 各维度、列表排序筛选、统计端点增强

**Round 2 — 浏览器操作测试**：
- 目录：`tests/integration/browser/storage-space-analysis/`
- 测试场景：StorageStatsView 排序/筛选交互、RepositoryView 大小列显示、预设区间筛选

**测试报告**：
- 目录：`tests/reports/storage-space-analysis/`
- 包含 API 和浏览器两轮测试报告

## 6. 风险与缓解

| 风险 | 影响 | 缓解 |
|------|------|------|
| storage_size 可能过时 | 同步后更新，可接受 | 未来功能开关关闭时数据过时，重新打开后提供"全部重扫"端点 |
| 首次部署 storage_size 全为 0 | 已有数据暂无大小 | 下次同步自然更新，不提供回填脚本 |
| total_size 与 source_size+release_size 不一致 | UI 数据来源不同 | UI 标注"文件系统实际占用"vs"已跟踪同步项占用"，差值为"未跟踪/孤立文件" |
| update_status 签名变更 | 所有调用点需更新 | 非同步路径调用传 `None`，不影响 storage_size |
| raw SQL 注入风险 | 分析 API 使用参数化查询 | 使用 `Statement::from_sql_and_values`，参数化绑定 |
