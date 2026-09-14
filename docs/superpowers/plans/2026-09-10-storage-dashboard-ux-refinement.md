---
archived-with: 2026-09-14-storage-dashboard-ux-refinement
status: final
---
# 存储仪表盘 UX 精炼 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将存储仪表盘从 4 Tab 合并为 2 Tab，通过 DB 预计算消除 API 延迟，修复图表错位，新增趋势 Tab 双面积图。

**Architecture:** 后端新增 `docks.path_size`/`path_files_count` 字段 + 3 触发预计算 + 同步阻塞回退；前端合并 Tab、6 section 布局、useContainerWidth 替代 ResponsiveContainer、堆叠柱状图、双面积趋势图；独立脚本生成模拟快照数据插入已存在的 `storage_snapshots` 表。

**Tech Stack:** Rust + sea-orm + axum + tokio; React + recharts + TypeScript; SQLite

## Global Constraints

- 产物语言：zh-CN
- 不引入新图表库（继续使用 recharts + 手写 SVG）
- 不在业务代码中引入 fake/模拟逻辑
- 不修改同步引擎核心逻辑，仅在完成回调中添加预计算触发
- `storage_snapshots` 表和 `GET /api/stats/storage-trend` 端点已存在，无需新建
- `sync_items.storage_size` 字段已存在
- `useContainerWidth` hook 已存在于 `StorageStatsView.tsx:26-48`
- `.ss-donut-wrapper` 已有 `position: relative`（theme.css:1137）
- 30s TTL 内存缓存已存在于 `AppState`
- `walkdir::WalkDir` 已替代 `std::fs::read_dir`
- `rand` crate 不在项目依赖中，脚本需单独添加

---

```yaml
---
change: storage-dashboard-ux-refinement
design-doc: docs/superpowers/specs/2026-09-10-storage-dashboard-ux-refinement-design.md
base-ref: ddea5d72b1ae4539bd370dc94f148c31e05189be
---
```

### Task 1: DB Migration — docks 表新增预计算字段

**Files:**
- Create: `crates/core/src/db/migration/m20260910_dock_path_size.rs`
- Modify: `crates/core/src/db/migration/mod.rs:1-29`
- Modify: `crates/core/src/db/entity/dock.rs:1-20`
- Modify: `crates/core/src/models.rs:40-50`
- Modify: `crates/core/src/db/repository/dock.rs:29-40` (entity_to_dock)
- Test: `cargo build` 编译通过

**Interfaces:**
- Produces: `Dock.path_size: Option<i64>` 和 `Dock.path_files_count: Option<i64>` 字段，供 Task 2 使用

- [x] **Step 1: 创建 migration 文件**

创建 `crates/core/src/db/migration/m20260910_dock_path_size.rs`：

```rust
use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum Docks {
    Table,
    PathSize,
    PathFilesCount,
}

pub struct M20260910DockPathSize;

impl MigrationName for M20260910DockPathSize {
    fn name(&self) -> &str {
        "m20260910_dock_path_size"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260910DockPathSize {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(Docks::PathSize)
                            .big_integer()
                            .null(),
                    )
                    .add_column_if_not_exists(
                        ColumnDef::new(Docks::PathFilesCount)
                            .big_integer()
                            .null(),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .drop_column(Docks::PathSize)
                    .drop_column(Docks::PathFilesCount)
                    .to_owned(),
            )
            .await
    }
}
```

- [x] **Step 2: 注册 migration 到 Migrator**

修改 `crates/core/src/db/migration/mod.rs`，添加：

```rust
pub mod m20260910_dock_path_size;
pub use m20260910_dock_path_size::M20260910DockPathSize;
```

在 `MigratorTrait::migrations()` 的 `vec![]` 末尾添加：

```rust
Box::new(M20260910DockPathSize),
```

- [x] **Step 3: 更新 Dock entity**

修改 `crates/core/src/db/entity/dock.rs`，在 `Model` struct 中 `created_at` 之前添加：

```rust
pub path_size: Option<i64>,
pub path_files_count: Option<i64>,
```

- [x] **Step 4: 更新 Dock model**

修改 `crates/core/src/models.rs` 的 `Dock` struct，在 `created_at` 之前添加：

```rust
pub path_size: Option<i64>,
pub path_files_count: Option<i64>,
```

- [x] **Step 5: 更新 entity_to_dock 映射**

修改 `crates/core/src/db/repository/dock.rs` 的 `entity_to_dock` 函数：

```rust
fn entity_to_dock(m: dock::Model) -> Dock {
    Dock {
        id: m.id,
        name: m.name,
        root_path: m.root_path,
        naming_strategy: m.naming_strategy,
        default_proxy: m.default_proxy,
        default_sync_frequency: m.default_sync_frequency,
        scheduler_enabled: m.scheduler_enabled,
        path_size: m.path_size,
        path_files_count: m.path_files_count,
        created_at: parse_created_at(&m.created_at),
    }
}
```

- [x] **Step 6: 验证编译**

Run: `cargo build`
Expected: PASS, 无编译错误

- [x] **Step 7: Commit**

```bash
git add crates/core/src/db/migration/m20260910_dock_path_size.rs crates/core/src/db/migration/mod.rs crates/core/src/db/entity/dock.rs crates/core/src/models.rs crates/core/src/db/repository/dock.rs
git commit -m "feat: add path_size and path_files_count fields to docks table"
```

---

### Task 2: DockRepository trait 新增 update_path_size 方法

**Files:**
- Modify: `crates/core/src/repository.rs:8-20` (trait DockRepository)
- Modify: `crates/core/src/db/repository/dock.rs:42-128` (impl DockRepo)
- Test: `cargo build` 编译通过

**Interfaces:**
- Produces: `DockRepository::update_path_size(&self, dock_id: &str, path_size: i64, path_files_count: i64) -> Result<(), DbError>`，供 Task 3-5 调用

- [x] **Step 1: 在 trait 中声明方法**

修改 `crates/core/src/repository.rs` 的 `DockRepository` trait，在 `remove_all_repos` 之前添加：

```rust
async fn update_path_size(
    &self,
    dock_id: &str,
    path_size: i64,
    path_files_count: i64,
) -> Result<(), DbError>;
```

- [x] **Step 2: 在 DockRepo 中实现方法**

修改 `crates/core/src/db/repository/dock.rs` 的 `impl DockRepository for DockRepo`，在 `remove_all_repos` 之前添加：

```rust
async fn update_path_size(
    &self,
    dock_id: &str,
    path_size: i64,
    path_files_count: i64,
) -> Result<(), DbError> {
    dock::Entity::update_many()
        .filter(dock::Column::Id.eq(dock_id))
        .col_expr(dock::Column::PathSize, Expr::value(path_size))
        .col_expr(dock::Column::PathFilesCount, Expr::value(path_files_count))
        .exec(&self.db)
        .await?;
    Ok(())
}
```

- [x] **Step 3: 验证编译**

Run: `cargo build`
Expected: PASS

- [x] **Step 4: Commit**

```bash
git add crates/core/src/repository.rs crates/core/src/db/repository/dock.rs
git commit -m "feat: add update_path_size method to DockRepository trait"
```

---

### Task 3: 同步任务完成回调中复用已有调用写入 DB

**Files:**
- Modify: `crates/core/src/task_manager.rs:1075-1083`
- Test: `cargo build` 编译通过

**Interfaces:**
- Consumes: `DockRepository::update_path_size` from Task 2
- Consumes: `count_files_and_size_unbounded` from `paths.rs`（已存在）

- [x] **Step 1: 修改 task_manager.rs 复用已有调用结果**

在 `crates/core/src/task_manager.rs` 中，找到约 1075 行的：

```rust
let (_, size) = tokio::task::spawn_blocking(move || {
    crate::paths::count_files_and_size_unbounded(&scan_dir)
})
.await
.unwrap_or((0, 0));
```

改为（不丢弃 file_count）：

```rust
let (files, size) = tokio::task::spawn_blocking(move || {
    crate::paths::count_files_and_size_unbounded(&scan_dir)
})
.await
.unwrap_or((0, 0));
```

然后在 `update_status` 调用之后（约 1083 行后），添加写入 dock 预计算字段的逻辑。需要获取 `dock_id` 和 `dock_repo` 引用。根据上下文，`item` 有 `dock_id` 字段，`self` 有 `dock_repo`：

```rust
let _ = self.dock_repo.update_path_size(&item.dock_id, size as i64, files as i64).await;
```

注意：需要确认 `item.dock_id` 的实际字段名。如果 `item` 结构体中没有 `dock_id`，需要从 `item` 的其他字段或上下文中获取。检查 `SyncItem` 的定义确认字段名。

- [x] **Step 2: 验证编译**

Run: `cargo build`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/core/src/task_manager.rs
git commit -m "feat: reuse count_files_and_size_unbounded result to update dock path_size"
```

---

### Task 4: dock 创建/修改 API 中触发异步预计算

**Files:**
- Modify: `crates/server/src/routes/docks.rs:25-50` (create_dock)
- Modify: `crates/server/src/routes/docks.rs:116-150` (update_dock)
- Test: `cargo build` 编译通过

**Interfaces:**
- Consumes: `DockRepository::update_path_size` from Task 2
- Consumes: `paths::count_files_and_size_unbounded` from `paths.rs`

- [x] **Step 1: 在 create_dock 中添加异步预计算**

在 `crates/server/src/routes/docks.rs` 的 `create_dock` 函数中，在 `Ok(Json(dock))` 之前添加：

```rust
let dock_id = dock.id.clone();
let root_path = dock.root_path.clone();
let dock_repo = state.dock_repo.clone();
tokio::spawn(async move {
    let (files, size) = tokio::task::spawn_blocking(move || {
        paths::count_files_and_size_unbounded(std::path::Path::new(&root_path))
    }).await.unwrap_or((0, 0));
    let _ = dock_repo.update_path_size(&dock_id, size as i64, files as i64).await;
});
```

注意：`state.dock_repo` 是 `Arc<dyn DockRepository>`，可以直接 clone。需要确认 `AppState` 中 `dock_repo` 的类型。

- [x] **Step 2: 在 update_dock 中添加异步预计算（仅路径变更时）**

在 `update_dock` 函数中，当 `root_path_changed` 为 true 时，在返回响应之前添加：

```rust
if root_path_changed {
    let dock_id = id.clone();
    let new_path = new_root_path.clone();
    let dock_repo = state.dock_repo.clone();
    tokio::spawn(async move {
        let (files, size) = tokio::task::spawn_blocking(move || {
            paths::count_files_and_size_unbounded(std::path::Path::new(&new_path))
        }).await.unwrap_or((0, 0));
        let _ = dock_repo.update_path_size(&dock_id, size as i64, files as i64).await;
    });
}
```

- [x] **Step 3: 验证编译**

Run: `cargo build`
Expected: PASS

- [x] **Step 4: Commit**

```bash
git add crates/server/src/routes/docks.rs
git commit -m "feat: trigger async path_size calculation on dock create/update"
```

---

### Task 5: 修改 stats API 从 DB 读取 + 同步阻塞回退 + data_source 字段

**Files:**
- Modify: `crates/server/src/routes/stats.rs:15-50` (response structs)
- Modify: `crates/server/src/routes/stats.rs:57-180` (get_storage_stats)
- Modify: `crates/server/src/routes/stats.rs:229-330` (get_storage_overview)
- Test: `cargo build` 编译通过

**Interfaces:**
- Consumes: `Dock.path_size` / `Dock.path_files_count` from Task 1
- Consumes: `DockRepository::update_path_size` from Task 2
- Produces: `data_source: "db" | "fallback"` 字段在 API 响应中

- [x] **Step 1: 在 StorageStatsResponse 中添加 data_source 字段**

修改 `crates/server/src/routes/stats.rs` 的 `StorageStatsResponse` struct：

```rust
#[derive(Serialize)]
pub struct StorageStatsResponse {
    pub total_docks: usize,
    pub total_repos: usize,
    pub total_sync_items: i64,
    pub dock_path_size: DockPathSize,
    pub sync_items_size: SyncItemsSize,
    pub cache_size: u64,
    pub docks: Vec<DockStorageStats>,
    pub scanned_at: String,
    pub data_source: String,
}
```

- [x] **Step 2: 修改 get_storage_stats 优先读 DB**

在 `get_storage_stats` 函数中，对每个 dock 的路径大小计算逻辑改为：

```rust
let mut data_source = "db".to_string();
let (dock_files, dock_size) = if let (Some(ps), Some(fc)) = (dock.path_size, dock.path_files_count) {
    if ps > 0 {
        (fc as u64, ps as u64)
    } else {
        let path = PathBuf::from(&dock.root_path);
        let (f, s) = paths::count_files_and_size_unbounded(&path);
        let _ = state.dock_repo.update_path_size(&dock.id, s as i64, f as i64).await;
        data_source = "fallback".to_string();
        (f, s)
    }
} else {
    let path = PathBuf::from(&dock.root_path);
    let (f, s) = paths::count_files_and_size_unbounded(&path);
    let _ = state.dock_repo.update_path_size(&dock.id, s as i64, f as i64).await;
    data_source = "fallback".to_string();
    (f, s)
};
```

在构建最终 response 时设置 `data_source` 字段。

- [x] **Step 3: 修改 get_storage_overview 添加 data_source 字段**

对 `get_storage_overview` 做同样的 DB 优先读取 + 回退逻辑，并在响应中添加 `data_source` 字段。

- [x] **Step 4: 验证编译**

Run: `cargo build`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add crates/server/src/routes/stats.rs
git commit -m "feat: stats API reads from DB with fallback + data_source field"
```

---

### Task 6: 独立脚本 generate-mock-trend

**Files:**
- Create: `scripts/generate-mock-trend.rs`
- Create: `scripts/Cargo.toml`
- Modify: `Cargo.toml` (workspace level, add scripts as workspace member)
- Test: `cargo build -p generate-mock-trend` 编译通过

**Interfaces:**
- Consumes: `storage_snapshots` 表（已存在）
- Consumes: `docks` 表（已存在）
- Produces: 30×(dock数+1) 条 `storage_snapshots` 记录

- [x] **Step 1: 创建 scripts/Cargo.toml**

```toml
[package]
name = "generate-mock-trend"
version = "0.1.0"
edition = "2021"

[[bin]]
name = "generate-mock-trend"
path = "generate-mock-trend.rs"

[dependencies]
tokio = { version = "1", features = ["full"] }
sea-orm = { version = "2.0", features = ["runtime-tokio", "sqlx-sqlite", "macros"] }
chrono = { version = "0.4", features = ["serde"] }
rand = "0.8"
clap = { version = "4", features = ["derive"] }
```

- [x] **Step 2: 编写脚本**

创建 `scripts/generate-mock-trend.rs`，逻辑：
1. 解析 `--seed` 和 `--db` 参数
2. 连接 SQLite DB
3. 读取所有 docks 的 `path_size`、`path_files_count` 作为基准
4. 计算全局聚合值（所有 dock 之和）
5. 从今天向前 30 天，每天按 0.5%-2% 随机递减
6. 随机选 2-3 天作为异常点（增长率 >10%）
7. 先 DELETE 旧数据，再 INSERT 新数据
8. 为每个 dock_id（含 NULL 全局）各生成 30 条记录

- [x] **Step 3: 注册到 workspace**

修改根 `Cargo.toml`，在 `members` 中添加 `"scripts"`：

```toml
members = ["crates/core", "crates/server", "crates/desktop", "scripts"]
```

- [x] **Step 4: 验证脚本编译且不污染 server**

Run: `cargo build -p generate-mock-trend`
Expected: PASS

Run: `cargo build -p repoharbor-server`
Expected: PASS，server 二进制不包含脚本代码

- [x] **Step 5: Commit**

```bash
git add scripts/ Cargo.toml
git commit -m "feat: add generate-mock-trend script for 30-day mock snapshots"
```

---

### Task 7-15: 前端 Tab 合并、布局重构、图表修复、趋势 Tab

> 前端任务（tasks.md Group 4-6，共 16 个任务）涉及 `StorageStatsView.tsx`（~1258 行）、`theme.css`、`i18n.ts` 的大量修改。这些任务紧密关联，建议按以下顺序执行：
> - Task 7: Tab 合并 + 6 section 布局（4.1-4.6, 4.8）
> - Task 8: 下钻数据 + 空状态（4.7）
> - Task 9: i18n 翻译键（4.9）
> - Task 10: 图表 useContainerWidth + position:relative（5.1-5.2）
> - Task 11: 平台分布堆叠柱状图（5.3-5.4）
> - Task 12: 全局统一圆角（5.5）
> - Task 13: 趋势 Tab 范围选择器 + 双面积图（6.1-6.2）
> - Task 14: 趋势 Tab 绝对值明细 + 模拟数据标签（6.3-6.4）
> - Task 15: 布局密度 + 刷新按钮（6.5-6.7）

每个前端任务的具体实现步骤需要根据 `StorageStatsView.tsx` 的当前代码结构来编写。由于该文件有 1258 行，建议在执行时先读取相关代码段，再进行修改。

前端任务的关键修改点：
- `StorageStatsView.tsx:17` — Tab 类型从 4 个改为 2 个（`'overview' | 'trend'`）
- `StorageStatsView.tsx:229` — 移除 `ResponsiveContainer width={160}`，改用 `useContainerWidth`
- `StorageStatsView.tsx:1112` — `drillDownDock` 状态管理 + Tab 切换重置
- `theme.css` — 新增图表容器 `position: relative`、统一圆角 `--radius-sm`
- `i18n.ts` — 新增翻译键

---

### Task 16: 集成验证

**Files:**
- Test: 全项目

- [x] **Step 1: 运行脚本插入模拟数据**

Run: `cargo run -p generate-mock-trend -- --seed 42 --db <db_path>`
Expected: DB 中有 30×(dock数+1) 条 storage_snapshots 记录

- [x] **Step 2: 验证 API 响应**

Run: 启动服务，请求 `GET /api/stats/storage-trend?days=30`
Expected: 返回 30 个数据点

Run: 请求 `GET /api/stats/storage`
Expected: 首次 <1s，`data_source` 字段存在

- [x] **Step 3: 验证前端构建**

Run: `npm run build`
Expected: PASS

- [x] **Step 4: 验证后端构建**

Run: `cargo build`
Expected: PASS

- [x] **Step 5: Commit**

```bash
git add -A
git commit -m "chore: integration verification for storage-dashboard-ux-refinement"
```
