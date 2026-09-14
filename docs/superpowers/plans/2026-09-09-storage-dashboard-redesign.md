---
change: storage-dashboard-redesign
design-doc: docs/superpowers/specs/2026-09-09-storage-dashboard-redesign-design.md
base-ref: 85af3a06b0ac17384244cbcbec773cc3e3fb7033
archived-with: 2026-09-14-storage-dashboard-redesign
---

# 存储仪表盘重构 — 实施计划

## 任务 1：AppState 修改 + Platform 修复

### 步骤 1.1：AppState 新增字段

**文件**：`crates/server/src/state.rs`

在 `AppState` 结构体中新增三个字段（在 `cache_dir` 之后）：

```rust
pub struct AppState {
    // ... 现有字段 ...
    pub cache_dir: std::path::PathBuf,
    pub data_dir: std::path::PathBuf,
    pub snapshot_in_progress: Arc<AtomicBool>,
    pub last_snapshot_at: Arc<std::sync::Mutex<Option<std::time::Instant>>>,
    pub scheduler_enabled: Arc<RwLock<bool>>,
    // ... 其余现有字段 ...
}
```

在两个 `Ok(Self { ... })` 返回处添加新字段：

**环境变量分支**（约第 140 行）：
```rust
return Ok(Self {
    // ... 现有字段 ...
    cache_dir,
    data_dir: data_dir.clone(),
    snapshot_in_progress: Arc::new(AtomicBool::new(false)),
    last_snapshot_at: Arc::new(std::sync::Mutex::new(None)),
    scheduler_enabled: Arc::new(RwLock::new(
        settings_map.get("scheduler_enabled").map(|v| v == "true").unwrap_or(true),
    )),
    // ... 其余现有字段 ...
});
```

**默认路径分支**（约第 302 行）：
```rust
Ok(Self {
    // ... 现有字段 ...
    cache_dir,
    data_dir: final_data_dir.clone(),
    snapshot_in_progress: Arc::new(AtomicBool::new(false)),
    last_snapshot_at: Arc::new(std::sync::Mutex::new(None)),
    scheduler_enabled: Arc::new(RwLock::new(
        settings_map.get("scheduler_enabled").map(|v| v == "true").unwrap_or(true),
    )),
    // ... 其余现有字段 ...
})
```

**验证**：`cargo build -p repoharbor-server` 编译通过。

### 步骤 1.2：新建 platform.rs 模块

**文件**：`crates/core/src/platform.rs`（新建）

```rust
pub fn detect_platform(url: &str) -> String {
    let host = extract_host(url);
    match host {
        "github.com" => "github",
        "gitee.com" => "gitee",
        "gitlab.com" => "gitlab",
        "codehub-g.huawei.com" => "codehub",
        "gitee.com" => "gitee",
        _ => "unknown",
    }
    .to_string()
}

fn extract_host(url: &str) -> &str {
    let url = url.trim();
    if url.starts_with("git@") {
        let after_at = &url[4..];
        if let Some(colon_pos) = after_at.find(':') {
            return &after_at[..colon_pos];
        }
        return after_at;
    }
    if let Some(rest) = url.strip_prefix("ssh://") {
        let rest = rest.trim_start_matches("git@");
        if let Some(slash_pos) = rest.find('/') {
            let host_part = &rest[..slash_pos];
            if let Some(colon_pos) = host_part.find(':') {
                return &host_part[..colon_pos];
            }
            return host_part;
        }
        return rest;
    }
    if let Some(rest) = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")) {
        if let Some(slash_pos) = rest.find('/') {
            let host_part = &rest[..slash_pos];
            if let Some(colon_pos) = host_part.find(':') {
                return &host_part[..colon_pos];
            }
            return host_part;
        }
        if let Some(colon_pos) = rest.find(':') {
            return &rest[..colon_pos];
        }
        return rest;
    }
    "unknown"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_https_github() {
        assert_eq!(detect_platform("https://github.com/user/repo.git"), "github");
    }

    #[test]
    fn test_https_no_git_suffix() {
        assert_eq!(detect_platform("https://github.com/user/repo"), "github");
    }

    #[test]
    fn test_https_trailing_slash() {
        assert_eq!(detect_platform("https://github.com/user/repo/"), "github");
    }

    #[test]
    fn test_ssh_format() {
        assert_eq!(detect_platform("git@github.com:user/repo.git"), "github");
    }

    #[test]
    fn test_ssh_with_port() {
        assert_eq!(detect_platform("ssh://git@github.com:22/user/repo.git"), "github");
    }

    #[test]
    fn test_https_with_port() {
        assert_eq!(detect_platform("https://github.com:443/user/repo.git"), "github");
    }

    #[test]
    fn test_gitee() {
        assert_eq!(detect_platform("https://gitee.com/user/repo.git"), "gitee");
    }

    #[test]
    fn test_gitlab() {
        assert_eq!(detect_platform("https://gitlab.com/user/repo.git"), "gitlab");
    }

    #[test]
    fn test_unknown_host() {
        assert_eq!(detect_platform("https://example.com/user/repo.git"), "unknown");
    }

    #[test]
    fn test_empty_url() {
        assert_eq!(detect_platform(""), "unknown");
    }
}
```

**文件**：`crates/core/src/lib.rs` — 添加 `pub mod platform;`

**验证**：`cargo test -p repoharbor-core -- platform` 全部通过。

### 步骤 1.3：修复硬编码 platform

**文件**：`crates/server/src/routes/items.rs`（约第 431 行）

将 `platform: "github".to_string()` 改为：
```rust
platform: repoharbor_core::platform::detect_platform(&url),
```

**文件**：`crates/core/src/db/repository/sync_item.rs`（约第 823 行）— 同样替换。

**文件**：`crates/core/src/db/repository/git_repo.rs`（约第 65 行）— 同样替换。

**验证**：`cargo build` 编译通过。

### 步骤 1.4：启动时批量修正 platform

**文件**：`crates/server/src/main.rs`

在 `cleanup_orphaned_tasks` 调用后（约第 36 行），添加：
```rust
repoharbor_server::platform_fixup::fixup_platforms(&state).await;
```

**文件**：`crates/server/src/platform_fixup.rs`（新建）
```rust
use crate::state::AppState;
use repoharbor_core::platform::detect_platform;

pub async fn fixup_platforms(state: &AppState) {
    let repos = match state.git_repo.list().await {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("platform fixup: failed to list repos: {}", e);
            return;
        }
    };
    let mut fixed = 0;
    for repo in repos {
        let detected = detect_platform(&repo.url);
        if repo.platform != detected {
            if let Err(e) = state.git_repo.update_platform(&repo.id, &detected).await {
                tracing::warn!("platform fixup: failed to update {}: {}", repo.id, e);
            } else {
                fixed += 1;
            }
        }
    }
    if fixed > 0 {
        tracing::info!("platform fixup: corrected {} repositories", fixed);
    }
}
```

**文件**：`crates/server/src/lib.rs` — 添加 `pub mod platform_fixup;`

需要在 `GitRepoRepository` trait 中添加 `update_platform` 方法，或在 `GitRepoRepo` 实现中添加。

**验证**：`cargo build` 编译通过。

---

## 任务 2：DB Migration

### 步骤 2.1：创建 storage_snapshots migration

**文件**：`crates/core/src/db/migration/m20250909_storage_snapshots.rs`（新建）

```rust
use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum StorageSnapshots {
    Table,
    Id,
    DockId,
    SnapshotDate,
    DockPathSize,
    SyncItemsSize,
    SourceSize,
    ReleaseSize,
    FilesCount,
    SyncItemsCount,
    CreatedAt,
}

pub struct M20250909StorageSnapshots;

impl MigrationName for M20250909StorageSnapshots {
    fn name(&self) -> &str {
        "m20250909_storage_snapshots"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20250909StorageSnapshots {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .create_table(
                Table::create()
                    .table(StorageSnapshots::Table)
                    .col(
                        ColumnDef::new(StorageSnapshots::Id)
                            .integer()
                            .not_null()
                            .auto_increment()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(StorageSnapshots::DockId).text().null())
                    .col(ColumnDef::new(StorageSnapshots::SnapshotDate).date().not_null())
                    .col(ColumnDef::new(StorageSnapshots::DockPathSize).big_integer().not_null())
                    .col(ColumnDef::new(StorageSnapshots::SyncItemsSize).big_integer().not_null())
                    .col(ColumnDef::new(StorageSnapshots::SourceSize).big_integer().default(0))
                    .col(ColumnDef::new(StorageSnapshots::ReleaseSize).big_integer().default(0))
                    .col(ColumnDef::new(StorageSnapshots::FilesCount).big_integer().not_null())
                    .col(ColumnDef::new(StorageSnapshots::SyncItemsCount).integer().default(0))
                    .col(
                        ColumnDef::new(StorageSnapshots::CreatedAt)
                            .timestamp()
                            .default(Expr::current_timestamp()),
                    )
                    .index(
                        Index::create()
                            .name("idx_storage_snapshots_dock_date")
                            .table(StorageSnapshots::Table)
                            .col(StorageSnapshots::DockId)
                            .col(StorageSnapshots::SnapshotDate)
                            .unique(),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(StorageSnapshots::Table).to_owned())
            .await
    }
}
```

**文件**：`crates/core/src/db/migration/mod.rs` — 注册新 migration：
```rust
pub mod m20250909_storage_snapshots;
pub use m20250909_storage_snapshots::M20250909StorageSnapshots;
// 在 migrations() vec 中添加 Box::new(M20250909StorageSnapshots)
```

**验证**：`cargo build` 编译通过。

### 步骤 2.2：创建 entity + repository

**文件**：`crates/core/src/db/entity/storage_snapshot.rs`（新建）

参照现有 entity 模式（如 `sync_item.rs`），定义 `Model`、`Entity`、`ActiveModel`。

**文件**：`crates/core/src/db/entity/mod.rs` — 添加 `pub mod storage_snapshot;`

**文件**：`crates/core/src/db/repository/storage_snapshot.rs`（新建）

实现 trait + impl：
- `upsert(snapshot: StorageSnapshot) -> Result<(), DbErr>`
- `query_trend(days: u32, dock_id: Option<&str>) -> Result<Vec<StorageSnapshot>, DbErr>`
- `delete_before_date(date: NaiveDate) -> Result<u64, DbErr>`
- `has_any_snapshot() -> Result<bool, DbErr>`

**文件**：`crates/core/src/db/repository/mod.rs` — 注册新模块。

**验证**：`cargo build` 编译通过。

---

## 任务 3：Backend API — 存储概览

### 步骤 3.1：实现 GET /api/stats/storage-overview

**文件**：`crates/server/src/routes/stats.rs`

添加 `StorageOverviewResponse` 结构体和 `get_storage_overview` handler。遍历 `data_dir`（排除 cache 子目录）计算 `program_data_size`，复用 `cache_dir` 计算 `cache_size`，复用 disk-usage 逻辑获取磁盘信息。遍历在 `tokio::task::spawn_blocking` 中执行。

**验证**：`cargo test -p repoharbor-server -- storage_overview`

### 步骤 3.2：注册路由

**文件**：`crates/server/src/routes/mod.rs`

在 `/api/stats/storage-analysis` 路由后添加：
```rust
.route("/api/stats/storage-overview", get(stats::get_storage_overview))
```

**验证**：`cargo build` 编译通过。

---

## 任务 4：Backend API — 存储趋势

### 步骤 4.1：快照采集 tokio 任务

**文件**：`crates/server/src/snapshot.rs`（新建）

实现 `collect_snapshot(state: &AppState)` 函数：
1. `state.snapshot_in_progress.store(true, Ordering::SeqCst)`
2. 轮询 `task_manager.running_count()`，5 分钟超时
3. 遍历所有 dock root_path（`spawn_blocking`），定期检查 `shutdown_flag`
4. DB 聚合 source_size, release_size
5. 事务写入 `storage_snapshots`（UPSERT by dock_id + date + 全局汇总行）
6. 清理 90 天前记录
7. `state.snapshot_in_progress.store(false, Ordering::SeqCst)`（finally 语义）

实现 `spawn_snapshot_task(state: Arc<AppState>)` 函数：
- 查询 `has_any_snapshot()`
- 无记录 → 30s 延迟后立即采集
- 有记录 → 等待下一个午夜
- 计算下一个午夜时间戳
- `tokio::spawn` + `tokio::select!` 等待关机信号

**文件**：`crates/server/src/lib.rs` — 添加 `pub mod snapshot;`

**文件**：`crates/server/src/main.rs` — 在 scheduler tokio::spawn 后添加：
```rust
let snapshot_state = state.clone();
let snapshot_shutdown = shutdown_flag.clone();
tokio::spawn(async move {
    repoharbor_server::snapshot::spawn_snapshot_task(snapshot_state, snapshot_shutdown).await;
});
```

**文件**：`crates/server/src/scheduler_loop.rs` — 在 `scheduler_tick` 开头（第 52 行后）添加：
```rust
if state.snapshot_in_progress.load(std::sync::atomic::Ordering::SeqCst) {
    return;
}
```

**验证**：`cargo build` 编译通过。

### 步骤 4.2：POST /api/stats/storage-snapshot

**文件**：`crates/server/src/routes/stats.rs`

实现 `trigger_snapshot` handler：
- 检查 `snapshot_in_progress`，如为 true 返回 409 Conflict
- 否则 `tokio::spawn` 采集任务，返回 202 Accepted

**验证**：`cargo test -p repoharbor-server -- trigger_snapshot`

### 步骤 4.3：GET /api/stats/storage-trend

**文件**：`crates/server/src/routes/stats.rs`

实现 `get_storage_trend` handler，支持 `days` 和 `dock_id` 参数。查询 `storage_snapshots` 表，计算 `growth_rate`（f64 转换、36h 陈旧检测、除零保护、>10% 异常标注）。

**验证**：`cargo test -p repoharbor-server -- storage_trend`

### 步骤 4.4：注册路由

**文件**：`crates/server/src/routes/mod.rs`

```rust
.route("/api/stats/storage-snapshot", post(stats::trigger_snapshot))
.route("/api/stats/storage-trend", get(stats::get_storage_trend))
```

**验证**：`cargo build` 编译通过。

### 步骤 4.5：启动行为

已在步骤 4.1 的 `spawn_snapshot_task` 中实现（`has_any_snapshot` 检查 + 30s 延迟 + `snapshot_in_progress` 互斥）。

**验证**：`cargo test -p repoharbor-server -- spawn_snapshot_task`

---

## 任务 5：Backend API — 按 Git 平台聚合

### 步骤 5.1：GET /api/stats/storage-by-platform

**文件**：`crates/server/src/routes/stats.rs`

实现 `get_storage_by_platform` handler，使用 raw SQL JOIN `sync_items` + `git_repositories` GROUP BY `platform`。

**验证**：`cargo test -p repoharbor-server -- storage_by_platform`

### 步骤 5.2：注册路由

```rust
.route("/api/stats/storage-by-platform", get(stats::get_storage_by_platform))
```

**验证**：`cargo build` 编译通过。

---

## 任务 6：Backend API — Top-N 仓库排行

### 步骤 6.1：GET /api/stats/storage-top-repos

**文件**：`crates/server/src/routes/stats.rs`

实现 `get_storage_top_repos` handler，JOIN `sync_items` + `git_repositories`，按 `storage_size` 降序，支持 `dock_id` 和 `limit` 参数。

**验证**：`cargo test -p repoharbor-server -- storage_top_repos`

### 步骤 6.2：注册路由

```rust
.route("/api/stats/storage-top-repos", get(stats::get_storage_top_repos))
```

**验证**：`cargo build` 编译通过。

---

## 任务 7：Backend API — 重构 GET /api/stats/storage（BREAKING）

### 步骤 7.1：重构响应结构体

**文件**：`crates/server/src/routes/stats.rs`

将 `DockStorageStats` 和 `StorageStatsResponse` 改为嵌套结构：

```rust
#[derive(Serialize)]
pub struct DockPathSize {
    pub files_count: u64,
    pub total_size: u64,
}

#[derive(Serialize)]
pub struct SyncItemsSize {
    pub total: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub source_count: i64,
    pub release_count: i64,
}

#[derive(Serialize)]
pub struct DockStorageStats {
    pub dock_id: String,
    pub dock_name: String,
    pub sync_items_count: i64,
    pub dock_path_size: DockPathSize,
    pub sync_items_size: SyncItemsSize,
    pub last_synced_at: Option<String>,
}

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
}
```

**验证**：`cargo build` 编译通过。

### 步骤 7.2：更新 handler 逻辑

**文件**：`crates/server/src/routes/stats.rs`

更新 `get_storage_stats` 按新结构填充数据。`total_repos` 从 `git_repo.list()` 获取。

**验证**：`cargo test -p repoharbor-server -- get_storage_stats`

### 步骤 7.3：更新集成测试

**文件**：`crates/server/tests/stats_test.rs`

更新所有测试断言以匹配新嵌套结构。

**验证**：`cargo test -p repoharbor-server` 全部通过。

---

## 任务 8：Frontend — 类型与 API 层

### 步骤 8.1：更新 domain.ts

**文件**：`frontend/src/domain.ts`

更新 `StorageStats` 和 `DockStorageStats` 接口为嵌套结构。新增：
- `StorageOverview` 接口
- `StorageTrendPoint` 接口（含 `growth_rate: number | null`、`anomaly: boolean`、`anomaly_type: string | null`）
- `StorageByPlatform` 接口
- `StorageTopRepo` 接口

**验证**：`npx tsc --noEmit`

### 步骤 8.2：更新 api.ts

**文件**：`frontend/src/api.ts`

新增方法：
- `getStorageOverview()`
- `getStorageTrend(days: number, dockId?: string)`
- `getStorageByPlatform(dockId?: string)`
- `getStorageTopRepos(limit?: number, dockId?: string)`
- `triggerStorageSnapshot()`

**验证**：`npx tsc --noEmit`

### 步骤 8.3：安装 recharts

```bash
cd frontend && npm install recharts
```

**验证**：`package.json` 中包含 recharts。

---

## 任务 9：Frontend — 图表色板与主题

### 步骤 9.1：CSS 变量

**文件**：`frontend/src/index.css`（或主 CSS 文件）

添加 Okabe-Ito 色板 CSS 变量（亮色 + 暗色两套）。

**验证**：浏览器 DevTools 中可访问 CSS 变量。

### 步骤 9.2：useChartTheme hook

**文件**：`frontend/src/hooks/useChartTheme.ts`（新建）

读取 CSS 变量返回色板数组和坐标轴颜色。

**验证**：`npx tsc --noEmit`

---

## 任务 10：Frontend — 仪表盘重构（Tab 布局）

### 步骤 10.1：Tab 布局 + 渐进式加载

**文件**：`frontend/src/components/StorageStatsView.tsx`

重构为 Tab 布局（概览 → 排行 → 趋势 → 平台），沿用 SettingsView 模式。渐进式加载：概览立即获取，其余后台预取。

**验证**：Tab 切换正常，骨架屏正确。

### 步骤 10.2：概览 Tab

实现视觉分区（顶部环形图 + 3 统计卡片，底部 dock 网格 + 缓存）。使用 recharts PieChart innerRadius 替代手写 DonutChart。添加 `role="img"` + `aria-label`。

**验证**：概览 Tab 渲染正确。

### 步骤 10.3：趋势 Tab

实现 recharts AreaChart（非 LineChart），支持时间范围选择器（7d/30d/90d/All，默认 30d）。异常点高亮。`growth_rate` null 显示 '—'。ResponsiveContainer 显式高度。

**验证**：面积图渲染正确。

### 步骤 10.4：平台 Tab

实现 recharts BarChart layout="vertical"（水平条形图，非 PieChart）。点击平台展示仓库列表。

**验证**：条形图渲染正确。

### 步骤 10.5：排行 Tab

实现 Top-N 列表 + 紧凑工具栏（搜索、平台筛选、排序、limit 选择器）。

**验证**：搜索/筛选/排序正常。

### 步骤 10.6：下钻交互

点击概览 dock 图 → `getStorageAnalysis(group_by=repository, dock_id)` → 仓库列表。点击仓库 → `getStorageAnalysis(group_by=dock_repository, dock_id)` → 详情。

**验证**：下钻流程正常。

### 步骤 10.7：dock 卡片双重大小

更新 dock 卡片展示 `dock_path_size`（"路径实际占用"）和 `sync_items_size`（"同步项累计大小"），差异时 tooltip 解释。

**验证**：双重大小正确展示。

### 步骤 10.8：刷新按钮

实现刷新按钮，手动更新当前 Tab 数据。

**验证**：刷新 loading 状态正常。

### 步骤 10.9：i18n

**文件**：`frontend/src/i18n.ts`

新增所有新 UI 文案 i18n 键（en + zh）。

**验证**：中英文切换正常。

---

## 任务 11：集成测试

### 步骤 11.1：更新 list_endpoints_test

**文件**：`crates/server/tests/list_endpoints_test.rs`

更新 `/api/stats/storage` 相关测试以匹配新响应结构。

**验证**：`cargo test -p repoharbor-server -- list_endpoints`

### 步骤 11.2：新增端点集成测试

**文件**：`crates/server/tests/stats_test.rs`（或新文件）

覆盖所有新端点：overview、trend、by-platform、top-repos、snapshot。

**验证**：`cargo test -p repoharbor-server` 全部通过。

### 步骤 11.3：全量测试

```bash
cargo test
```

**验证**：0 个测试失败。

---

## 执行顺序建议

1. **任务 1**（AppState + Platform）— 基础，其他任务依赖
2. **任务 2**（DB Migration）— 数据层基础
3. **任务 7**（重构 storage API）— BREAKING 变更，前后端同步
4. **任务 3**（存储概览 API）
5. **任务 4**（存储趋势 API + 快照采集）
6. **任务 5**（平台聚合 API）
7. **任务 6**（Top-N 排行 API）
8. **任务 8**（前端类型 + API 层）
9. **任务 9**（色板 + 主题）
10. **任务 10**（仪表盘重构）
11. **任务 11**（集成测试）
