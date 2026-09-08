---
change: storage-space-analysis
design-doc: docs/superpowers/specs/2026-09-08-storage-space-analysis-design.md
base-ref: 974c734fbb8baeadc339c7dbc49bb2969674251e
---

# 存储空间分析 — 实施计划

> 本计划基于 [Design Doc](../specs/2026-09-08-storage-space-analysis-design.md) 和 [tasks.md](../../../openspec/changes/storage-space-analysis/tasks.md) 制定。
> 工作区：`.worktrees/storage-space-analysis`，分支：`comet/storage-space-analysis`

## 任务依赖图

```
1. DB Migration ──→ 2. 同步后更新存储大小 ──→ 3. 存储分析 API
                  │                         │
                  ├──→ 4. 列表端点增强 ──────┤
                  │                         │
                  └──→ 5. 存储统计增强       │
                                            │
                  3+4+5 ──────────────────→ 6. 前端列表组件
                                            │
                  5 ──────────────────────→ 7. 前端存储仪表盘
                                            │
                  3+4+5+6+7 ──────────────→ 8. 集成测试
```

---

## 阶段 1：数据库 Migration

### Task 1.1 — 新增 `m20250908_storage_size` migration

**文件**：`crates/core/src/db/migration/m20250908_storage_size.rs`（新建）
**修改**：`crates/core/src/db/migration/mod.rs`（注册）

**Consumes**：无
**Produces**：`sync_items.storage_size` 列（i64, 默认 0）

**实现步骤**：

1. 新建 `m20250908_storage_size.rs`，参照 `m20250904_dirty.rs` 模式：
   - `M20250908StorageSize` struct
   - `impl MigrationName` → `"m20250908_storage_size"`
   - `impl MigrationTrait` → `up()`: `alter_table + add_column(big_integer, not_null, default(0))`
   - `down()`: `alter_table + drop_column`
   - 使用 `sea_orm_migration::prelude::*` 和 `sea_orm_migration::sea_orm::*` 导入
   - 定义 `SyncItems` Iden 实体（`Iden::Table` + `Iden::StorageSize`）

2. 在 `mod.rs` 注册：
   ```rust
   pub mod m20250908_storage_size;
   pub use m20250908_storage_size::M20250908StorageSize;
   // 在 migrations() vec 中添加 Box::new(M20250908StorageSize)
   ```

**验证**：`cargo test -p repoharbor-core` 编译通过

**提交**：`feat: add storage_size migration for sync_items`

---

### Task 1.2 — 更新 SyncItem entity 和领域模型

**文件**：
- `crates/core/src/db/entity/sync_item.rs`（添加 `storage_size` 字段）
- `crates/core/src/models.rs`（`SyncItem` struct + `entity_to_sync_item` + `ItemFilter`）
- `crates/core/src/repository.rs`（`SyncItemRepository::update_status` 签名 + 新方法）
- `crates/core/src/db/repository/sync_item.rs`（实现更新）

**Consumes**：Task 1.1
**Produces**：`SyncItem.storage_size` 字段，`update_status(storage_size: Option<i64>)` 签名

**实现步骤**：

1. **entity** (`sync_item.rs`)：在 `dirty_old_path` 后添加 `pub storage_size: i64`

2. **领域模型** (`models.rs`)：
   - `SyncItem` struct 添加 `pub storage_size: i64`
   - `ItemFilter` 添加 `pub sort_by: Option<String>`, `pub sort_order: Option<String>`, `pub size_min: Option<i64>`, `pub size_max: Option<i64>`

3. **entity_to_sync_item** (`db/repository/sync_item.rs:30-75`)：
   - 添加 `storage_size: m.storage_size`

4. **create** (`db/repository/sync_item.rs:79-115`)：
   - ActiveModel 添加 `storage_size: Set(0)`

5. **update_status** 签名变更（`repository.rs:55-60` + `db/repository/sync_item.rs:245-271`）：
   ```rust
   async fn update_status(
       &self,
       id: &str,
       status: &str,
       commit: Option<&str>,
       storage_size: Option<i64>,  // 新增
   ) -> Result<(), DbError>;
   ```
   - 实现：`if let Some(size) = storage_size { active.storage_size = Set(size); }`

6. **list** 扩展（`db/repository/sync_item.rs:140-155`）：
   - 添加 `size_min`/`size_max` filter（`.gte`/`.lte`）
   - 添加 `sort_by=size` 排序逻辑（`.order_by(StorageSize, Asc/Desc)`）

7. **新仓储方法**（trait + impl）：
   - `get_dock_sizes() -> Result<HashMap<String, i64>, DbError>` — raw SQL `SELECT dock_id, SUM(storage_size) FROM sync_items WHERE dock_id IS NOT NULL GROUP BY dock_id`
   - `get_repo_sizes() -> Result<HashMap<String, i64>, DbError>` — 同上按 `repo_id`
   - `get_storage_breakdown(dock_id: Option<&str>) -> Result<StorageBreakdown, DbError>` — raw SQL 按 `item_type` 聚合 source/release

8. **新领域模型** (`models.rs`)：
   ```rust
   pub struct StorageBreakdown {
       pub total_size: i64,
       pub source_size: i64,
       pub release_size: i64,
       pub source_count: i64,
       pub release_count: i64,
   }
   ```

**验证**：`cargo test -p repoharbor-core` 编译通过

**提交**：`feat: update SyncItem entity and models for storage_size`

---

## 阶段 2：同步后更新存储大小

### Task 2.1 — 在同步完成逻辑中添加 storage_size 更新

**文件**：`crates/core/src/task_manager.rs`
**位置**：`execute_sync_phases()` line 986（成功路径）、`run_sync_worker()` line 803（失败路径）

**Consumes**：Task 1.2
**Produces**：同步完成后 `sync_items.storage_size` 被更新

**实现步骤**：

1. **成功路径**（line 986-988）：
   - `dest_dir` 已在 line 947 计算
   - 在 `update_status` 调用前，添加文件系统扫描：
     ```rust
     let scan_dir = dest_dir.clone();
     let (_, size) = tokio::task::spawn_blocking(move || {
         paths::count_files_and_size_unbounded(&scan_dir)
     }).await.unwrap_or((0, 0));
     ```
   - 修改 `update_status` 调用传入 `Some(size as i64)`
   - 注意：`dest_dir` 已被 move 到 `dest_dir_clone2`（line 970），需要在 apply 阶段后重新 clone 或调整变量使用

2. **失败路径**（line 803）：
   - 需要计算 `dest_dir`：使用 `paths::resolve_dest_path(&dock, &repo, &item)`
   - 需要 dock 和 repo 引用——检查 `run_sync_worker` 上下文中是否有这些值
   - 如果路径不存在，`count_files_and_size_unbounded` 返回 `(0, 0)`，安全
   - 修改 `update_status` 调用传入 `Some(size as i64)`

3. **更新所有 `update_status` 调用点**：
   - `execute_sync_phases` line 986 → `Some(size as i64)`
   - `run_sync_worker` line 803 → `Some(size as i64)`
   - 其他调用点（搜索 `update_status`）→ 传 `None`（不更新 storage_size）

**验证**：`cargo test -p repoharbor-core` 编译通过

**提交**：`feat: update storage_size after sync completion`

---

### Task 2.2 — 验证 task_manager 集成编译

**文件**：无新文件，验证编译

**Consumes**：Task 2.1
**Produces**：全 crate 编译通过

**实现步骤**：

1. `cargo build` 全工作区编译
2. 搜索所有 `.update_status(` 调用，确保签名匹配
3. 修复任何编译错误

**验证**：`cargo build` 通过

**提交**：与 2.1 合并提交

---

## 阶段 3：存储分析 API

### Task 3.1 — 新增 `GET /api/stats/storage-analysis` 端点

**文件**：
- `crates/server/src/routes/stats.rs`（新增 handler + 响应类型）
- `crates/server/src/routes/mod.rs`（注册路由）
- `crates/core/src/repository.rs`（trait 新方法，如 Task 1.2 已添加则跳过）
- `crates/core/src/db/repository/sync_item.rs`（实现 raw SQL 查询）

**Consumes**：Task 1.2
**Produces**：`GET /api/stats/storage-analysis` 端点

**实现步骤**：

1. **响应类型** (`stats.rs`)：
   ```rust
   #[derive(Serialize)]
   pub struct StorageAnalysisGlobal {
       pub total_size: i64,
       pub source_size: i64,
       pub release_size: i64,
       pub source_count: i64,
       pub release_count: i64,
   }

   #[derive(Serialize)]
   pub struct StorageAnalysisDockItem {
       pub dock_id: String,
       pub dock_name: String,
       pub total_size: i64,
       pub source_size: i64,
       pub release_size: i64,
       pub source_count: i64,
       pub release_count: i64,
   }

   #[derive(Serialize)]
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

   #[derive(Serialize)]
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

2. **Query 参数**：
   ```rust
   #[derive(Deserialize)]
   pub struct StorageAnalysisQuery {
       pub group_by: Option<String>,
       pub dock_id: Option<String>,
   }
   ```

3. **Handler** (`get_storage_analysis`)：
   - `group_by` 为 `None` → 全局聚合，返回 `StorageAnalysisGlobal`
   - `group_by=dock` → 按 dock 分组，LEFT JOIN docks，返回 `Vec<StorageAnalysisDockItem>`
   - `group_by=repository` → 按 repo 分组，LEFT JOIN git_repositories，返回 `Vec<StorageAnalysisRepoItem>`
   - `group_by=dock_repository` → 按 dock+repo 分组，返回 `Vec<StorageAnalysisDockRepoItem>`
   - `dock_id` 过滤：在 dock 模式下 `WHERE d.id = ?`，在其他模式下 `WHERE si.dock_id = ?`
   - 使用 `Statement::from_sql_and_values` 参数化查询

4. **路由注册** (`mod.rs`)：
   ```rust
   .route("/api/stats/storage-analysis", get(stats::get_storage_analysis))
   ```

5. **仓储层 raw SQL**（在 `SyncItemRepo` 中实现，或直接在 handler 中用 `state.sync_item_repo` 的 DB connection）：
   - 由于需要 raw SQL，在 `SyncItemRepo` 添加方法或暴露 `DatabaseConnection` 引用
   - 4 个查询模式按设计文档 Section 4.4 的 SQL 实现

**验证**：`cargo test -p repoharbor-server` 编译通过

**提交**：`feat: add storage-analysis API endpoint`

---

### Task 3.2 — 更新前端 API 类型和调用

**文件**：
- `frontend/src/api.ts`（添加 `getStorageAnalysis` 函数）
- `frontend/src/domain.ts`（添加类型定义）

**Consumes**：Task 3.1
**Produces**：前端可调用存储分析 API

**实现步骤**：

1. **`domain.ts`** 添加类型：
   ```typescript
   export interface StorageAnalysisGlobal {
     total_size: number;
     source_size: number;
     release_size: number;
     source_count: number;
     release_count: number;
   }
   export interface StorageAnalysisDockItem { ... }
   export interface StorageAnalysisRepoItem { ... }
   export interface StorageAnalysisDockRepoItem { ... }
   export type StorageAnalysisResponse =
     | StorageAnalysisGlobal
     | StorageAnalysisDockItem[]
     | StorageAnalysisRepoItem[]
     | StorageAnalysisDockRepoItem[];
   ```

2. **`api.ts`** 添加：
   ```typescript
   getStorageAnalysis: (params?: { group_by?: string; dock_id?: string }) => {
     const qs = new URLSearchParams();
     if (params?.group_by) qs.set('group_by', params.group_by);
     if (params?.dock_id) qs.set('dock_id', params.dock_id);
     const query = qs.toString();
     return req<StorageAnalysisResponse>(`/stats/storage-analysis${query ? `?${query}` : ''}`);
   },
   ```

**验证**：`npx tsc --noEmit` 通过（需 `npm install` 后）

**提交**：`feat: add storage-analysis API types and client`

---

## 阶段 4：列表端点增强

### Task 4.1 — 增强 `GET /api/docks` 支持大小排序和筛选

**文件**：
- `crates/server/src/routes/docks.rs`（`list_docks` handler + `ListDocksQuery`）
- `crates/core/src/models.rs`（`DockListItem` DTO）

**Consumes**：Task 1.2
**Produces**：dock 列表支持 `sort_by=size`、`size_min`、`size_max`

**实现步骤**：

1. **新 DTO** (`models.rs`)：
   ```rust
   #[derive(Debug, Clone, Serialize, Deserialize)]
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

2. **Query 参数** (`docks.rs`)：
   ```rust
   #[derive(Deserialize)]
   pub struct ListDocksQuery {
       pub sort_by: Option<String>,
       pub sort_order: Option<String>,
       pub size_min: Option<i64>,
       pub size_max: Option<i64>,
   }
   ```

3. **Handler** (`list_docks`)：
   - 获取所有 docks（`state.dock_repo.list()`）
   - 调用 `state.sync_item_repo.get_dock_sizes()` 获取 `HashMap<String, i64>`
   - 合并为 `Vec<DockListItem>`，`total_size` 从 map 获取，默认 0
   - 客户端排序：`sort_by=size` → 按 `total_size` 排序
   - 客户端筛选：`size_min`/`size_max` → `retain()`
   - 返回 `Json<Vec<DockListItem>>`

4. **更新 `list_docks` 签名**：添加 `Query(q): Query<ListDocksQuery>` 参数

**验证**：`cargo test -p repoharbor-server` 编译通过

**提交**：`feat: enhance list_docks with size sort and filter`

---

### Task 4.2 — 增强 `GET /api/repositories` 支持大小排序和筛选

**文件**：
- `crates/server/src/routes/repositories.rs`（`list_repositories` handler + `ListRepoQuery`）
- `crates/core/src/models.rs`（`RepositoryListItem` DTO）

**Consumes**：Task 1.2
**Produces**：仓库列表支持 `sort_by=size`、`size_min`、`size_max`

**实现步骤**：

1. **新 DTO** (`models.rs`)：
   ```rust
   #[derive(Debug, Clone, Serialize, Deserialize)]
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

2. **Query 参数扩展** (`repositories.rs`)：
   ```rust
   #[derive(Deserialize)]
   pub struct ListRepoQuery {
       pub dock_id: Option<String>,
       pub sort_by: Option<String>,
       pub sort_order: Option<String>,
       pub size_min: Option<i64>,
       pub size_max: Option<i64>,
   }
   ```

3. **Handler** (`list_repositories`)：
   - 获取 repos（按 `dock_id` 过滤或全部）
   - 调用 `state.sync_item_repo.get_repo_sizes()` 获取 `HashMap<String, i64>`
   - 合并为 `Vec<RepositoryListItem>`
   - 客户端排序和筛选（同 docks 模式）
   - 需要 `state.sync_item_repo` 访问——检查 `AppState` 是否已有

**验证**：`cargo test -p repoharbor-server` 编译通过

**提交**：`feat: enhance list_repositories with size sort and filter`

---

### Task 4.3 — 增强 `GET /api/sync-items` 支持大小排序和筛选

**文件**：
- `crates/server/src/routes/items.rs`（`list_items` handler + `ListItemsQuery`）

**Consumes**：Task 1.2
**Produces**：同步项列表支持 `sort_by=size`、`size_min`、`size_max`

**实现步骤**：

1. **Query 参数扩展** (`items.rs`)：
   ```rust
   #[derive(Deserialize)]
   pub struct ListItemsQuery {
       pub dock_id: Option<String>,
       pub repo_id: Option<String>,
       pub status: Option<String>,
       pub sort_by: Option<String>,
       pub sort_order: Option<String>,
       pub size_min: Option<i64>,
       pub size_max: Option<i64>,
   }
   ```

2. **Handler** (`list_items`)：
   - 构造 `ItemFilter` 传入所有新参数
   - `SyncItem` 已包含 `storage_size` 字段，直接返回
   - 无需新 DTO

3. **更新所有 `ItemFilter { ... }` 构造点**：
   - 搜索 `ItemFilter {` 找到所有使用点
   - 添加 `sort_by: None, sort_order: None, size_min: None, size_max: None`（使用 `..Default::default()` 如果已实现 Default）

**验证**：`cargo test -p repoharbor-server` 编译通过

**提交**：`feat: enhance list_sync_items with size sort and filter`

---

### Task 4.4 — 更新 DTO 确保响应包含大小数据

**文件**：无新文件，验证所有响应 DTO

**Consumes**：Task 4.1, 4.2, 4.3
**Produces**：所有列表端点响应包含大小字段

**实现步骤**：

1. 验证 `DockListItem` 包含 `total_size`
2. 验证 `RepositoryListItem` 包含 `total_size`
3. 验证 `SyncItem` 包含 `storage_size`（Task 1.2 已完成）
4. `cargo build` 全工作区编译通过

**验证**：`cargo build` 通过

**提交**：与 4.1-4.3 合并

---

## 阶段 5：存储统计增强

### Task 5.1 — 增强 `GET /api/stats/storage` 全局响应

**文件**：`crates/server/src/routes/stats.rs`

**Consumes**：Task 1.2
**Produces**：全局存储统计响应包含 source/release 分类

**实现步骤**：

1. **扩展 `StorageStatsResponse`**：
   ```rust
   pub struct StorageStatsResponse {
       // ... existing fields ...
       pub source_size: i64,
       pub release_size: i64,
       pub source_count: i64,
       pub release_count: i64,
       pub scanned_at: String,
   }
   ```

2. **扩展 `DockStorageStats`**：
   ```rust
   pub struct DockStorageStats {
       // ... existing fields ...
       pub source_size: i64,
       pub release_size: i64,
       pub source_count: i64,
       pub release_count: i64,
   }
   ```

3. **Handler 修改** (`get_storage_stats`)：
   - 全局路径：调用 `sync_item_repo.get_storage_breakdown(None)` 获取全局分类
   - 单 dock 路径：调用 `sync_item_repo.get_storage_breakdown(Some(&dock_id))` 获取该 dock 分类
   - `scanned_at` = `chrono::Utc::now().to_rfc3339()`
   - 在构造响应时填充新字段

**验证**：`cargo test -p repoharbor-server` 编译通过

**提交**：`feat: enhance storage stats with source/release breakdown`

---

### Task 5.2 — 增强单 dock 存储统计

**文件**：`crates/server/src/routes/stats.rs`

**Consumes**：Task 5.1
**Produces**：单 dock 统计响应包含 source/release 分类

**实现步骤**：

1. 在 `get_storage_stats` 的 `dock_id` 分支中（line 44-82）：
   - 添加 `get_storage_breakdown(Some(&dock_id))` 调用
   - 填充 `DockStorageStats` 的 source/release 字段
   - 填充 `StorageStatsResponse` 的全局 source/release 字段

2. 在全局分支中（line 84-133）：
   - 每个 dock 循环中添加 `get_storage_breakdown(Some(&dock.id))` 调用
   - 全局汇总：累加各 dock 的 source_size/release_size 等

**验证**：`cargo test -p repoharbor-server` 编译通过

**提交**：与 5.1 合并

---

## 阶段 6：前端列表组件增强

### Task 6.1 — Dock 列表添加大小列、排序和筛选

**文件**：`frontend/src/components/StorageStatsView.tsx`

**Consumes**：Task 4.1, 5.1
**Produces**：Dock 列表展示大小列，支持排序和筛选

**实现步骤**：

1. **新建 `frontend/src/utils/format.ts`**：
   ```typescript
   export function formatSize(bytes: number): string { ... }
   export const SIZE_RANGES = [ ... ];
   ```

2. **`StorageStatsView.tsx` 修改**：
   - 引入 `formatSize`, `SIZE_RANGES`
   - 在 per-dock 卡片中添加 `total_size` 显示（`formatSize(dock.total_size)`）
   - 添加排序下拉控件（大小降序/升序/名称）
   - 添加预设区间按钮组筛选
   - 状态管理：`sortBy`, `sizeRange` state
   - API 调用更新：`listDocks({ sort_by, sort_order, size_min, size_max })`

3. **修复 expandedDock bug**：展开 dock 卡片时显示该 dock 下各 sync item 的统计

**验证**：`npx tsc --noEmit` 通过

**提交**：`feat: add size column and sort/filter to dock list`

---

### Task 6.2 — 仓库列表添加大小列、排序和筛选

**文件**：`frontend/src/components/RepositoryView.tsx`

**Consumes**：Task 4.2
**Produces**：仓库列表展示大小列，支持排序和筛选

**实现步骤**：

1. **`RepositoryView.tsx` 修改**：
   - 引入 `formatSize`, `SIZE_RANGES`
   - 仓库卡片添加 `total_size` 列
   - 仓库列表列头添加排序控件（△/▼ 指示器）
   - 添加预设区间按钮组
   - 状态管理：`repoSortBy`, `repoSizeRange`
   - API 调用更新：`listRepositories(dockId, { sort_by, sort_order, size_min, size_max })`

**验证**：`npx tsc --noEmit` 通过

**提交**：`feat: add size column and sort/filter to repository list`

---

### Task 6.3 — 同步项列表添加大小列、排序和筛选

**文件**：`frontend/src/components/RepositoryView.tsx`

**Consumes**：Task 4.3
**Produces**：同步项列表展示大小列，支持排序和筛选

**实现步骤**：

1. **`RepositoryView.tsx` 修改**（同步项部分）：
   - 同步项卡片添加 `storage_size` 显示（`formatSize(item.storage_size)`）
   - 同步项列表添加排序控件
   - 添加预设区间按钮组
   - API 调用更新：`listSyncItems({ dock_id, sort_by, sort_order, size_min, size_max })`

**验证**：`npx tsc --noEmit` 通过

**提交**：`feat: add size column and sort/filter to sync-item list`

---

### Task 6.4 — 更新 `api.ts` 列表函数支持新参数

**文件**：`frontend/src/api.ts`、`frontend/src/domain.ts`

**Consumes**：Task 4.1-4.3
**Produces**：前端 API 函数支持 sort/filter 参数

**实现步骤**：

1. **`domain.ts` 更新**：
   - `SyncItem` 添加 `storage_size: number`
   - 新增 `DockListItem` 接口（含 `total_size`）
   - 新增 `RepositoryListItem` 接口（含 `total_size`）
   - `StorageStats` 添加 source/release 分类字段 + `scanned_at`
   - `DockStorageStats` 添加 source/release 分类字段

2. **`api.ts` 更新**：
   - `listDocks` 签名改为 `(params?: { sort_by?, sort_order?, size_min?, size_max? })`
   - `listRepositories` 签名改为 `(dockId?, params?: { ... })`
   - `listSyncItems` 签名改为 `(params?: { dock_id?, repo_id?, status?, sort_by?, sort_order?, size_min?, size_max? })`
   - 使用 `URLSearchParams` 构造查询字符串

**验证**：`npx tsc --noEmit` 通过

**提交**：`feat: update API functions with size sort/filter params`

---

## 阶段 7：前端存储仪表盘增强

### Task 7.1 — 全局汇总区域添加 source/release 分类展示

**文件**：`frontend/src/components/StorageStatsView.tsx`

**Consumes**：Task 5.1, 6.4
**Produces**：全局汇总区域展示 source_size / release_size 分类

**实现步骤**：

1. 在全局汇总区域（顶部）添加：
   - 源码占用（source_size）+ 源码项数（source_count）
   - 制品占用（release_size）+ 制品项数（release_count）
   - 数据来源标注："已跟踪同步项占用"
   - `scanned_at` 时间戳显示

2. i18n 键添加（`frontend/src/i18n.ts`）：
   - `sourceSize`, `releaseSize`, `sourceCount`, `releaseCount`, `scannedAt`, `trackedSize`

**验证**：`npx tsc --noEmit` 通过

**提交**：`feat: add source/release breakdown to storage stats dashboard`

---

### Task 7.2 — Dock 卡片展开添加 source/release 分类细分

**文件**：`frontend/src/components/StorageStatsView.tsx`

**Consumes**：Task 7.1
**Produces**：Dock 卡片展开时显示 source/release 分类细分

**实现步骤**：

1. 在 dock 卡片展开内容中添加：
   - 该 dock 的 source_size / release_size / source_count / release_count
   - 数据来自 `DockStorageStats` 的新字段

2. 确保 expandedDock 状态正确管理（修复已有 bug）

**验证**：`npx tsc --noEmit` 通过

**提交**：`feat: add source/release breakdown to dock cards`

---

## 阶段 8：集成测试

### Task 8.1 — 同步后 storage_size 更新测试

**目录**：`tests/integration/api/storage-space-analysis/`

**Consumes**：Task 2.1
**Produces**：验证同步完成后 `sync_items.storage_size` 正确更新

**实现步骤**：

1. 创建测试目录结构
2. 编写 Rust 集成测试：
   - 创建 dock + repo + sync_item
   - 执行同步（或 mock 同步完成路径）
   - 验证 `sync_items.storage_size` > 0
   - 验证失败同步场景
   - 验证路径不存在时 storage_size = 0

**验证**：`cargo test` 通过

**提交**：`test: add storage_size update integration tests`

---

### Task 8.2 — 存储分析 API 测试

**目录**：`tests/integration/api/storage-space-analysis/`

**Consumes**：Task 3.1
**Produces**：验证 `GET /api/stats/storage-analysis` 各模式返回正确数据

**实现步骤**：

1. 编写 API 测试：
   - `group_by` 为空 → 全局聚合
   - `group_by=dock` → 按 dock 分组
   - `group_by=repository` → 按 repo 分组
   - `group_by=dock_repository` → 按 dock+repo 分组
   - `dock_id` 过滤生效
   - 空数据库场景（全 0）

**验证**：`cargo test` 通过

**提交**：`test: add storage-analysis API tests`

---

### Task 8.3 — 列表端点排序和筛选测试

**目录**：`tests/integration/api/storage-space-analysis/`

**Consumes**：Task 4.1-4.3
**Produces**：验证列表端点 sort_by=size 和 size_min/size_max 生效

**实现步骤**：

1. 编写 API 测试：
   - `GET /api/docks?sort_by=size&sort_order=desc` → 按大小降序
   - `GET /api/docks?size_min=1000` → 筛选大于 1000 字节的 dock
   - `GET /api/repositories?sort_by=size` → 仓库按大小排序
   - `GET /api/sync-items?sort_by=size&size_max=5000` → 同步项筛选
   - 无数据时返回空列表

**验证**：`cargo test` 通过

**提交**：`test: add list endpoint sort/filter tests`

---

### Task 8.4 — 全量测试套件

**Consumes**：所有前序任务
**Produces**：全量测试通过，无编译错误

**实现步骤**：

1. `cargo test` — 全 Rust 测试
2. `npm run build` — 前端构建
3. `cargo build` — 全工作区编译
4. 修复任何编译错误或测试失败
5. 生成测试报告到 `tests/reports/storage-space-analysis/`

**验证**：`cargo test` + `npm run build` 全部通过

**提交**：`test: run full test suite for storage-space-analysis`

---

## 全局注意事项

1. **所有代码修改在 worktree 中进行**：`D:\GitRepo\l00511986\RepoMirror\.worktrees\storage-space-analysis`
2. **每个 Task 完成后**：勾选 `tasks.md` 中的对应项 + 提交
3. **编译验证**：后端 `cargo build`，前端 `npx tsc --noEmit` + `npm run build`
4. **ItemFilter Default**：`ItemFilter` 已有 `#[derive(Default)]`，新增字段自动为 `None`
5. **update_status 调用点**：搜索 `.update_status(` 确保所有调用点更新签名
6. **前端 npm install**：worktree 中可能需要先 `npm install` 安装依赖
