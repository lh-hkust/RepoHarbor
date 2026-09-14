# Comet Design Handoff

- Change: storage-dashboard-redesign
- Phase: design
- Mode: compact
- Context hash: 8cbb9d2b4ea28e0f457a9bc23695d0d66d552762c44c8d480b48d4b9b8bc8f23

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/storage-dashboard-redesign/proposal.md

- Source: openspec/changes/storage-dashboard-redesign/proposal.md
- Lines: 1-41
- SHA256: da1966a6657f6bd97b42a6702bae1a7edfaffa942713b45b532d2979aea10d4f

```md
## Why

当前存储统计页面存在两类严重问题：

1. **数据逻辑混乱**：缓存大小（RepoHarbor git cache 目录）与"已用"（dock 路径文件遍历总和）混为一谈，用户无法理解数字含义；存储概览不是磁盘使用量而是 dock 路径总和；dock 大小计算混用文件系统遍历和 DB 聚合两种数据源但未区分展示；AppState 缺少 `data_dir` 字段导致程序数据大小无法计算。

2. **看板缺少价值**：无仓库数、无 RepoHarbor 总占用、无饼图/趋势图/分层下钻、无 Top-N 仓库排行、无增长率/异常标注，仅有一组平铺卡片和基础排序；5 个图表同屏展示导致信息过载。

## What Changes

- **BREAKING** 重构 `GET /api/stats/storage` 响应，明确区分 `dock_path_size`（文件系统遍历）和 `sync_items_size`（DB 聚合），移除语义不清的 `total_size` 字段，不保留旧字段 alias
- 新增 `GET /api/stats/storage-overview` 端点：返回仓库数、RepoHarbor 程序数据大小（DB + 配置 + 日志 + 缓存）、磁盘使用量（总量/已用/可用）。需在 AppState 新增 `data_dir` 字段
- 新增 `GET /api/stats/storage-by-platform` 端点：按 Git 平台聚合存储占用，复用 `git_repositories.platform` 字段（需修复 platform 检测逻辑，当前硬编码为 "github"）
- 新增 `storage_snapshots` 表：每日定时记录各 dock 存储快照，支持趋势查询。采集时暂停同步调度器确保数据一致性
- 新增 `GET /api/stats/storage-trend` 端点：返回按天/按 dock 的存储趋势数据，包含增长率、异常标注等衍生指标
- 新增 `GET /api/stats/storage-top-repos` 端点：返回存储占用 Top-N 仓库排行
- 重构前端存储统计页面：采用 Tab 分区布局（概览 Tab / 趋势 Tab / 平台 Tab / 排行 Tab），环形磁盘使用图、dock 占用比例饼图、Git 平台占比饼图、source/release 占比、趋势折线图（含增长率/异常标注）、分层交互下钻（复用已有 `GET /api/stats/storage-analysis` 端点）
- 修正前端标签：缓存 → "Git Cache 目录"，存储概览 → 明确区分"Dock 路径总占用"与"磁盘总容量"
- 新增图表色板 CSS 变量和暗色/亮色主题适配（`useChartTheme` hook）

## Capabilities

### New Capabilities

- `storage-overview`: 存储概览 API——返回仓库数、RepoHarbor 程序数据大小、磁盘使用量汇总
- `storage-trend`: 存储趋势——每日快照采集（暂停同步调度器确保一致性）+ 按天/按 dock 趋势查询 API（含增长率/异常标注）
- `storage-by-platform`: 按 Git 平台聚合存储占用 API（复用 `git_repositories.platform` 字段）

### Modified Capabilities

- `storage-stats-dashboard`: 重构存储统计 API 响应（区分 dock_path_size vs sync_items_size），重构前端仪表盘（Tab 分区布局、饼图/趋势/排行/下钻），新增 Top-N 仓库排行端点
- `web-ui`: 存储统计页面交互重构，Tab 分区布局，图表色板 CSS 变量，暗色/亮色主题适配，分层下钻

## Impact

- **API**：重构 `GET /api/stats/storage`（BREAKING，不保留旧字段），新增 4 个端点（storage-overview、storage-trend、storage-by-platform、storage-top-repos）
- **数据库**：新增 `storage_snapshots` 表；修复 `git_repositories.platform` 字段填充逻辑
- **后端**：AppState 新增 `data_dir` 字段；stats.rs 重构；新增定时快照采集任务（采集时暂停同步调度器）；新增程序数据大小计算；修复 platform 检测逻辑
- **前端**：StorageStatsView 完全重构为 Tab 布局，引入 recharts（仅饼图和折线图，环形图保留手写 SVG），新增图表色板和主题适配
- **依赖**：前端引入 recharts（tree-shaking 后约 100KB gzip）
- **回滚策略**：纯 BREAKING 变更，不保留旧字段 alias。回滚时前后端同步回退到上一个版本（同一仓库，可同步发布）

```

## openspec/changes/storage-dashboard-redesign/design.md

- Source: openspec/changes/storage-dashboard-redesign/design.md
- Lines: 1-150
- SHA256: 35f90cedeab7aa88abf8b29c093f06b9bcd62065f6f54014e2a224934a0b9f81

[TRUNCATED]

```md
## Context

当前存储统计页面（由 `storage-stats` 和 `storage-space-analysis` 两个 change 构建）存在数据逻辑混乱和看板价值不足两类问题。

**数据逻辑现状**：
- `GET /api/stats/storage` 返回 `total_size`（dock 路径文件遍历总和）和 `cache_size`（Git Cache 目录），两者无关联但 UI 未区分
- dock 大小混用文件系统遍历（`count_files_and_size_unbounded`）和 DB 聚合（`get_storage_breakdown`），响应未区分
- `disk-space-protection` change 已实现 `GET /api/disk-usage` 端点（提供磁盘 total/used/available），可复用
- `AppState` 结构体缺少 `data_dir` 字段，仅有 `cache_dir`，导致程序数据大小无法计算
- `git_repositories.platform` 字段已存在但硬编码为 `"github"`，未从 URL 提取真实平台

**看板现状**：
- 前端 `StorageStatsView.tsx` 仅展示平铺卡片 + 基础排序/筛选
- 无图表、无趋势、无下钻交互、无 Top-N 排行

**已有基础设施**：
- `sync_items.storage_size` 字段已存在（storage-space-analysis）
- `GET /api/stats/storage-analysis` 端点已存在（支持 group_by=dock/repository/dock_repository），可复用于下钻
- `GET /api/disk-usage` 端点已存在（disk-space-protection）
- `count_files_and_size_unbounded()` 函数已存在
- `formatSize()` 和 `SIZE_RANGES` 前端工具函数已存在
- `DonutChart` 手写 SVG 组件已存在（StorageStatsView.tsx 中）

## Goals / Non-Goals

**Goals:**
- 修正数据逻辑：API 响应明确区分 `dock_path_size`（文件系统）vs `sync_items_size`（DB 聚合）
- AppState 新增 `data_dir` 字段
- 新增存储概览 API：仓库数、程序数据大小、磁盘使用量
- 新增存储趋势：每日快照采集（暂停调度器确保一致性）+ 趋势查询 API（含增长率/异常标注）
- 修复 `git_repositories.platform` 字段填充逻辑，新增按 Git 平台聚合 API
- 新增 Top-N 仓库排行 API
- 重构前端仪表盘：Tab 分区布局（概览/趋势/平台/排行），图表色板，暗色/亮色主题适配

**Non-Goals:**
- 不修改同步引擎的 storage_size 计算逻辑（已在 storage-space-analysis 中实现）
- 不修改 disk-usage 端点（已在 disk-space-protection 中实现）
- 不修改列表端点的排序/筛选（已在 storage-space-analysis 中实现）
- 不实现实时监控（趋势数据为每日快照，非实时）
- 不新增 `git_repositories.host` 字段（复用已有 `platform` 字段）

## Decisions

### 1. API 响应结构：嵌套对象区分双数据源

**决策**：重构 `GET /api/stats/storage` 响应，将 `total_size` 拆分为 `dock_path_size` 和 `sync_items_size` 两个嵌套对象。

**理由**：当前扁平结构 `total_size` + `source_size` + `release_size` 无法表达"total_size 包含非同步文件"的语义。嵌套对象让消费者一目了然。

**替代方案**：保留扁平结构但重命名字段（如 `fs_total_size` + `db_total_size`）。否决，因为嵌套对象更利于前端按区块渲染。

**BREAKING 影响**：前端 `StorageStatsView.tsx` 和 `domain.ts` 中的 `StorageStats` 接口需同步修改。由于前端和后端在同一仓库，可同步发布。不保留旧字段 alias。

### 2. 趋势数据：每日快照 + storage_snapshots 表 + 调度器暂停

**决策**：新建 `storage_snapshots` 表，每日凌晨定时采集各 dock 存储快照。采集时暂停同步调度器，确保文件系统遍历和 DB 聚合在同一时间点完成。

**理由**：
- 文件系统遍历耗时长（大仓库可能数十秒），不适合每次请求实时计算
- 趋势图需要历史数据点，DB 聚合的 storage_size 只反映当前状态
- 每日粒度足够展示趋势，无需更高频率
- 暂停调度器避免文件系统遍历和 DB 聚合在不同时间点执行，导致两数据源不一致

**替代方案**：
- 每次同步后记录快照。否决，同步频率不均匀，趋势图时间轴不规整
- 实时查询 + 前端缓存。否决，大仓库遍历阻塞 API
- 不暂停调度器。否决，文件系统遍历期间同步可能修改文件，导致 dock_path_size 和 sync_items_size 时间不一致

### 3. 图表库：recharts 仅用于饼图和折线图，环形图保留手写 SVG

**决策**：前端引入 recharts 作为饼图和折线图的图表库。环形图（磁盘使用率）保留现有手写 SVG `DonutChart` 组件，不引入 recharts。

**理由**：
- recharts 是 React 生态最成熟的图表库，支持 Pie、Line、自定义交互
- 包体积可控（tree-shaking 后约 100KB gzip）
- 纯 SVG 渲染，无 Canvas 依赖
- 现有 `DonutChart` 已满足环形图需求，无需替换

**替代方案**：
- 全部使用 recharts。否决，DonutChart 已存在且工作正常，替换增加不必要的变更

```

Full source: openspec/changes/storage-dashboard-redesign/design.md

## openspec/changes/storage-dashboard-redesign/tasks.md

- Source: openspec/changes/storage-dashboard-redesign/tasks.md
- Lines: 1-68
- SHA256: 7e6a9cf818250178fa71758c1a331523c109c9fab7ca73eea0d5bfc798c4541a

```md
## 1. AppState 修改 + Platform 修复

- [ ] 1.1 在 `AppState` 结构体新增 `data_dir: PathBuf` 字段（`crates/server/src/state.rs`）。更新 `AppState::new()` 的两个初始化路径（环境变量分支和默认路径分支）填充 `data_dir`。验证：`cargo build` 编译通过。
- [ ] 1.2 新增 `detect_platform(url: &str) -> String` 函数（`crates/core/src/paths.rs`），从 URL host 部分推导平台标识（`github.com` → `"github"`，`gitee.com` → `"gitee"`，`gitlab.com` → `"gitlab"`，其他 → `"unknown"`）。验证：`cargo test` 新增单元测试覆盖各平台 URL 和异常 URL。
- [ ] 1.3 修复所有仓库创建点使用 `detect_platform` 替代硬编码 `"github"`：`crates/server/src/routes/items.rs:431`、`crates/core/src/db/repository/sync_item.rs:823`、`crates/core/src/db/repository/git_repo.rs:65`。验证：`cargo build` 编译通过。
- [ ] 1.4 在系统启动时批量修正已有 `git_repositories` 记录中 `platform = "github"` 但 URL host 非 github.com 的记录。验证：`cargo test` 新增测试覆盖迁移逻辑。

## 2. DB Migration

- [ ] 2.1 创建 `storage_snapshots` 表的 migration 文件（`m20250909_storage_snapshots.rs`），包含 id（自增主键）、dock_id（TEXT NULL）、snapshot_date（DATE）、dock_path_size（BIGINT）、sync_items_size（BIGINT）、source_size（BIGINT DEFAULT 0）、release_size（BIGINT DEFAULT 0）、files_count（BIGINT）、sync_items_count（INTEGER DEFAULT 0）、created_at（TIMESTAMP）。验证：`cargo build` 编译通过，migration 在启动时自动执行。
- [ ] 2.2 创建 `storage_snapshots` entity 模型（`crates/core/src/db/entity/storage_snapshot.rs`）和 repository trait + 实现（`crates/core/src/db/repository/storage_snapshot.rs`），包含 upsert、query_trend、delete_before_date 方法。验证：`cargo build` 编译通过。

## 3. Backend API — 存储概览

- [ ] 3.1 实现 `GET /api/stats/storage-overview` 端点（`crates/server/src/routes/stats.rs`），从 `AppState.data_dir` 遍历除 cache 外内容计算 `program_data_size`，从 `AppState.cache_dir` 计算 `cache_size`，复用已有 `GET /api/disk-usage` 逻辑获取磁盘使用量。遍历在 `spawn_blocking` 中执行。验证：`cargo test` 新增 API 测试通过。
- [ ] 3.2 注册 `/api/stats/storage-overview` 路由到 `crates/server/src/routes/mod.rs`。验证：`cargo build` 编译通过，端点可访问。

## 4. Backend API — 存储趋势

- [ ] 4.1 实现每日定时快照采集任务（在 scheduler 或启动时注册），采集流程：暂停同步调度器（`scheduler_enabled = false`）→ 等待正在执行的同步任务完成 → 遍历所有 dock 的 root_path + DB 聚合 → 写入 `storage_snapshots` 表 → 清理 90 天前记录 → 恢复调度器（`scheduler_enabled = true`）。确保采集出错时调度器始终恢复。验证：手动触发 `POST /api/stats/storage-snapshot` 后表中有记录，调度器恢复为 true。
- [ ] 4.2 实现 `POST /api/stats/storage-snapshot` 端点（手动触发采集，同样暂停/恢复调度器）。验证：`cargo test` 新增 API 测试通过。
- [ ] 4.3 实现 `GET /api/stats/storage-trend` 端点，支持 `days` 和 `dock_id` 参数，从 `storage_snapshots` 表查询趋势数据。响应包含 `growth_rate`（与前一日增长率百分比，首日为 null）和 `anomaly`/`anomaly_type`（增长率绝对值超过 10% 时标注）。验证：`cargo test` 新增 API 测试覆盖全局趋势、单 dock 趋势、空数据、增长率计算、异常标注场景。
- [ ] 4.4 注册 `/api/stats/storage-snapshot` 和 `/api/stats/storage-trend` 路由。验证：`cargo build` 编译通过。

## 5. Backend API — 按 Git 平台聚合

- [ ] 5.1 实现 `GET /api/stats/storage-by-platform` 端点，使用 raw SQL 从 `sync_items` JOIN `git_repositories` 按 `git_repositories.platform` 字段 `GROUP BY` 聚合 storage_size。支持 `dock_id` 可选参数。验证：`cargo test` 新增 API 测试覆盖全局聚合、单 dock 聚合、空数据、unknown 平台分组场景。
- [ ] 5.2 注册 `/api/stats/storage-by-platform` 路由。验证：`cargo build` 编译通过。

## 6. Backend API — Top-N 仓库排行

- [ ] 6.1 实现 `GET /api/stats/storage-top-repos` 端点，从 `sync_items` JOIN `git_repositories` 按 storage_size 降序排列，支持 `dock_id` 和 `limit`（默认 10，可选 10/20/50）参数。每项返回 `repo_name`、`dock_id`、`dock_name`、`platform`、`storage_size`、`sync_items_count`、`source_count`、`release_count`。验证：`cargo test` 新增 API 测试覆盖全局排行、单 dock 排行、空数据、limit 参数场景。
- [ ] 6.2 注册 `/api/stats/storage-top-repos` 路由。验证：`cargo build` 编译通过。

## 7. Backend API — 重构 GET /api/stats/storage（BREAKING）

- [ ] 7.1 重构 `StorageStatsResponse` 和 `DockStorageStats` 结构体，将 `total_size` 拆分为 `dock_path_size`（嵌套对象：files_count + total_size）和 `sync_items_size`（嵌套对象：total + source_size + release_size + source_count + release_count）。新增 `total_repos` 字段。不保留旧字段 alias。验证：`cargo build` 编译通过。
- [ ] 7.2 更新 `get_storage_stats` handler 逻辑，按新结构填充数据。验证：`cargo test` 更新现有 stats 测试以匹配新响应结构。
- [ ] 7.3 更新 `crates/server/tests/stats_test.rs` 中所有现有测试以匹配新 API 响应结构。验证：`cargo test` 全部通过。

## 8. Frontend — 类型与 API 层

- [ ] 8.1 更新 `frontend/src/domain.ts` 中的 `StorageStats` 和 `DockStorageStats` 接口，匹配新后端响应结构（嵌套 dock_path_size 和 sync_items_size）。新增 `StorageOverview`、`StorageTrend`、`StorageTrendPoint`（含 growth_rate/anomaly/anomaly_type）、`StorageByPlatform`、`StorageTopRepo` 接口。验证：TypeScript 类型检查通过。
- [ ] 8.2 更新 `frontend/src/api.ts`，新增 `getStorageOverview`、`getStorageTrend`、`getStorageByPlatform`、`getStorageTopRepos`、`triggerStorageSnapshot` 方法。验证：TypeScript 类型检查通过。
- [ ] 8.3 安装 recharts 依赖（`npm install recharts`）。验证：`package.json` 中包含 recharts。

## 9. Frontend — 图表色板与主题

- [ ] 9.1 在 CSS 中定义图表色板 CSS 变量（`--chart-color-1` 到 `--chart-color-8`），包含亮色和暗色两套色板。验证：CSS 变量在浏览器中可访问。
- [ ] 9.2 实现 `useChartTheme` hook（`frontend/src/hooks/useChartTheme.ts`），根据当前应用主题返回对应的色板数组和坐标轴颜色。验证：TypeScript 类型检查通过，主题切换时色板更新。

## 10. Frontend — 仪表盘重构（Tab 布局）

- [ ] 10.1 重构 `StorageStatsView.tsx` 为 Tab 分区布局：概览 Tab、趋势 Tab、平台 Tab、排行 Tab。Tab 切换时仅加载当前 Tab 数据。默认展示概览 Tab。验证：Tab 切换正常，骨架屏加载状态正确。
- [ ] 10.2 概览 Tab：展示 dock 数、仓库数、同步文件数、Git Cache 目录大小、磁盘使用环形图（保留手写 DonutChart 组件）、dock 占用比例饼图（recharts PieChart）、source/release 占比可视化。磁盘使用率 >80% 显示警告色。验证：概览 Tab 渲染正确。
- [ ] 10.3 趋势 Tab：实现各 dock 按天趋势折线图（recharts LineChart），数据从 `getStorageTrend` API 获取。支持选择时间范围（7天/30天/90天）。折线图上标注增长率超过 10% 的异常点。验证：折线图渲染正确，时间范围切换正常，异常点标注正确。
- [ ] 10.4 平台 Tab：实现 Git 平台占比饼图（recharts PieChart），数据从 `getStorageByPlatform` API 获取。点击某平台展示该平台下仓库列表。验证：饼图渲染正确，点击交互正常。
- [ ] 10.5 排行 Tab：实现 Top-N 仓库排行列表，数据从 `getStorageTopRepos` API 获取。支持选择 Top 10/20/50。每项包含仓库名、所属 dock、存储大小、同步项数。验证：排行列表渲染正确，limit 切换正常。
- [ ] 10.6 实现分层交互下钻：点击概览 Tab 的 dock 饼图 → 展示该 dock 下各仓库占用列表（数据来自 `GET /api/stats/storage-analysis?group_by=repository&dock_id=<id>`）；点击仓库 → 展示该仓库文件数和同步项大小（数据来自 `GET /api/stats/storage-analysis?group_by=dock_repository&dock_id=<id>`）。验证：下钻交互流程正常。
- [ ] 10.7 更新 dock 卡片展示双重大小：`dock_path_size`（标注"路径实际占用"）和 `sync_items_size`（标注"同步项累计大小"），差异时 tooltip 解释。验证：卡片正确展示双重大小。
- [ ] 10.8 实现刷新按钮，手动更新当前 Tab 的所有数据和图表。验证：刷新按钮 loading 状态正常，数据更新。
- [ ] 10.9 更新 `frontend/src/i18n.ts`，新增所有新 UI 文案的 i18n 键（en + zh），包括 Tab 名称、排行表头、异常标注等。验证：中英文切换正常。

## 11. 集成测试

- [ ] 11.1 更新 `crates/server/tests/list_endpoints_test.rs` 中涉及 `/api/stats/storage` 的测试以匹配新响应结构。验证：`cargo test` 全部通过。
- [ ] 11.2 新增集成测试覆盖所有新端点：`/api/stats/storage-overview`、`/api/stats/storage-trend`、`/api/stats/storage-by-platform`、`/api/stats/storage-top-repos`、`/api/stats/storage-snapshot`。验证：`cargo test` 全部通过。
- [ ] 11.3 运行全量测试套件 `cargo test`，确认 0 个测试失败。验证：全部测试通过。

```

## openspec/changes/storage-dashboard-redesign/specs/storage-by-platform/spec.md

- Source: openspec/changes/storage-dashboard-redesign/specs/storage-by-platform/spec.md
- Lines: 1-44
- SHA256: b1ef938504ab5c237537afbea40997f83f363b887ca810f61ac465ac590a7114

```md
## Purpose

提供按 Git 平台聚合存储占用的 API，支持仪表盘展示各 Git 平台（如 github.com、gitee.com、gitlab.com 等）的存储占用比例。平台信息从 `git_repositories.platform` 字段获取（而非在 SQL 中从 URL 提取 host）。

## ADDED Requirements

### Requirement: 修复 git_repositories.platform 字段填充逻辑

系统 SHALL 修复 `git_repositories.platform` 字段的填充逻辑，当前所有仓库创建时硬编码为 `"github"`。修复后 SHALL 从仓库 URL 中提取平台标识（如 `github.com` → `"github"`，`gitee.com` → `"gitee"`，`gitlab.com` → `"gitlab"`，无法识别的 URL → `"unknown"`）。

#### Scenario: 从 URL 提取平台

- **WHEN** 系统创建新 `git_repositories` 记录
- **THEN** `platform` 字段从 URL host 部分推导（`https://github.com/...` → `"github"`，`https://gitee.com/...` → `"gitee"`）
- **AND** 无法识别的 URL host 填充为 `"unknown"`

#### Scenario: 已有数据迁移

- **WHEN** 系统启动且 `git_repositories` 表中存在 `platform = "github"` 但 URL host 非 github.com 的记录
- **THEN** 系统修正这些记录的 `platform` 字段

### Requirement: 按 Git 平台聚合存储占用 API

系统 SHALL 提供 `GET /api/stats/storage-by-platform` 端点，返回按 Git 平台分组的存储占用列表。平台从 `git_repositories.platform` 字段获取，通过 SQL `GROUP BY platform` 聚合，无需在 SQL 中解析 URL。

#### Scenario: 查询全局平台聚合

- **WHEN** 客户端请求 `GET /api/stats/storage-by-platform`
- **THEN** 系统返回按平台分组的列表，每项包含 `platform`（如 `"github"`）、`total_size`（该平台下所有同步项 storage_size 之和）、`source_size`、`release_size`、`source_count`、`release_count`、`repo_count`

#### Scenario: 查询指定 dock 的平台聚合

- **WHEN** 客户端请求 `GET /api/stats/storage-by-platform?dock_id=<id>`
- **THEN** 系统仅返回该 dock 范围内的平台聚合数据

#### Scenario: 无同步项时

- **WHEN** 数据库中无同步项
- **THEN** 系统返回空数组

#### Scenario: 未知平台分组

- **WHEN** 某仓库的 `platform` 字段为 `"unknown"`
- **THEN** 该仓库的同步项归入 `"unknown"` 平台分组

```

## openspec/changes/storage-dashboard-redesign/specs/storage-overview/spec.md

- Source: openspec/changes/storage-dashboard-redesign/specs/storage-overview/spec.md
- Lines: 1-51
- SHA256: e831864f62c1309a64b9c0a404e5001a8ccf1d3fc057e30f4d83d1c14bfc83f2

```md
## Purpose

提供存储概览 API，返回仓库数、RepoHarbor 程序数据大小（DB + 配置 + 日志 + 缓存）、磁盘使用量（总量/已用/可用），作为存储统计仪表盘的概览数据源。

## ADDED Requirements

### Requirement: AppState 暴露 data_dir

系统 SHALL 在 `AppState` 结构体中新增 `data_dir: PathBuf` 字段，与已有的 `cache_dir` 并列。`data_dir` 是程序数据根目录（包含 DB 文件、配置、日志、cache 子目录），`cache_dir` 是 `data_dir.join("cache")`。`AppState::new()` 的所有初始化路径（环境变量分支和默认路径分支）SHALL 填充 `data_dir` 字段。

#### Scenario: AppState 包含 data_dir

- **WHEN** 系统初始化 `AppState`
- **THEN** `AppState` 包含 `data_dir` 字段，值为程序数据根目录路径
- **AND** `cache_dir` 等于 `data_dir.join("cache")`

#### Scenario: 存储概览端点访问 data_dir

- **WHEN** `GET /api/stats/storage-overview` handler 需要计算 `program_data_size`
- **THEN** 从 `AppState.data_dir` 获取程序数据根目录路径
- **AND** 遍历 `data_dir` 下除 `cache` 外的所有内容计算 `program_data_size`

### Requirement: 存储概览 API

系统 SHALL 提供 `GET /api/stats/storage-overview` 端点，返回全局存储概览汇总，包含：仓库数、RepoHarbor 程序数据大小、磁盘使用量。

#### Scenario: 获取存储概览

- **WHEN** 客户端请求 `GET /api/stats/storage-overview`
- **THEN** 系统返回 JSON 包含 `total_repos`（仓库总数）、`program_data_size`（程序数据大小，字节）、`cache_size`（Git Cache 目录大小，字节）、`disk_total_bytes`（磁盘总量）、`disk_used_bytes`（磁盘已用）、`disk_available_bytes`（磁盘剩余空间）

#### Scenario: 程序数据大小计算

- **WHEN** 系统计算 `program_data_size`
- **THEN** 遍历 `data_dir` 下除 `cache` 子目录外的所有文件和子目录，累加文件大小
- **AND** 包含数据库文件大小（`repoharbor.db`）、配置文件大小、日志目录大小
- **AND** 不包含 cache 目录大小（`cache_size` 单独返回）
- **AND** 遍历在 `spawn_blocking` 中执行以避免阻塞异步运行时

#### Scenario: 磁盘使用量语义

- **WHEN** 系统获取磁盘使用量
- **THEN** `disk_total_bytes` 为 `data_dir` 所在磁盘的总量
- **AND** `disk_used_bytes` 为操作系统报告的磁盘已用空间（包含所有程序和用户数据，非仅 RepoHarbor 数据）
- **AND** `disk_available_bytes` 为磁盘剩余可用空间
- **AND** `disk_used_bytes` 不等于 `program_data_size + cache_size`（前者是整个磁盘已用，后者仅 RepoHarbor 占用）

#### Scenario: 无任何数据时

- **WHEN** 数据库中无 dock 和同步项
- **THEN** `total_repos` 为 0，`program_data_size` 和 `cache_size` 反映实际目录大小，`disk_*` 字段反映实际磁盘状态

```

## openspec/changes/storage-dashboard-redesign/specs/storage-stats-dashboard/spec.md

- Source: openspec/changes/storage-dashboard-redesign/specs/storage-stats-dashboard/spec.md
- Lines: 1-153
- SHA256: 3a50d7abc7a8bc47117dd4d82e447f022d876b8cea84bb3f9a1a20e3c682bd36

[TRUNCATED]

```md
## MODIFIED Requirements

### Requirement: 全局存储统计 API

系统 SHALL 提供 `GET /api/stats/storage` 端点，返回全局存储统计汇总。响应 SHALL 明确区分两种大小：`dock_path_size`（所有 dock root_path 文件系统遍历总和）和 `sync_items_size`（所有同步项 DB 聚合的 storage_size 之和）。响应 SHALL 包含：总 dock 数、总仓库数、总同步项数、dock_path_size 下的总文件数和总大小、sync_items_size 下的 source_size、release_size、source_count、release_count、git cache 目录大小。

#### Scenario: 获取全局统计

- **WHEN** 客户端请求 `GET /api/stats/storage`
- **THEN** 系统返回 JSON 包含 `total_docks`（u64）、`total_repos`（u64）、`total_sync_items`（u64）、`dock_path_size`（对象，包含 `total_files`: u64 和 `total_size`: u64）、`sync_items_size`（对象，包含 `total`: i64、`source_size`: i64、`release_size`: i64、`source_count`: i64、`release_count`: i64）、`cache_size`（u64，字节，Git Cache 目录大小）、`scanned_at`（ISO 8601 时间戳）

#### Scenario: 无任何数据时

- **WHEN** 数据库中无 dock 和同步项
- **THEN** 系统返回所有数值为 0 的统计

### Requirement: 单 dock 存储统计 API

系统 SHALL 提供 `GET /api/stats/storage?dock_id=<id>` 端点，返回指定 dock 的存储统计。响应 SHALL 明确区分 `dock_path_size`（文件系统遍历）和 `sync_items_size`（DB 聚合）。

#### Scenario: 获取单 dock 统计

- **WHEN** 客户端请求 `GET /api/stats/storage?dock_id=<id>` 且 dock 存在
- **THEN** 系统返回该 dock 的 `dock_name`（String）、`dock_path_size`（对象，包含 `files_count`: u64 和 `total_size`: u64）、`sync_items_size`（对象，包含 `total`: i64、`source_size`: i64、`release_size`: i64、`source_count`: i64、`release_count`: i64）、`sync_items_count`（i64）、`last_synced_at`（Option<String>）

#### Scenario: dock 不存在

- **WHEN** 客户端请求 `GET /api/stats/storage?dock_id=<nonexistent>`
- **THEN** 系统返回 404

### Requirement: 文件数与大小从无截断遍历获取

`dock_path_size` 中的文件数和大小 SHALL 通过无截断文件系统遍历获取（调用 `count_files_and_size_unbounded()`）。`sync_items_size` 中的大小 SHALL 从 DB 的 `sync_items.storage_size` 字段聚合获取。两种数据源 SHALL 在响应中明确区分标注。遍历在 `spawn_blocking` 中执行以避免阻塞异步运行时。

#### Scenario: 大仓库统计不截断

- **WHEN** 某同步项对应目录包含超过 10,000 个文件
- **THEN** `dock_path_size` 返回完整遍历结果，不截断

#### Scenario: 目录不存在

- **WHEN** 某 dock 的 root_path 不存在
- **THEN** 该 dock 的 `dock_path_size.files_count` 和 `dock_path_size.total_size` 为 0
- **AND** `sync_items_size` 仍然从 DB 聚合返回

#### Scenario: dock 路径包含非同步文件

- **WHEN** dock 的 root_path 下存在不属于任何同步项的文件
- **THEN** `dock_path_size.total_size` 包含这些文件的大小
- **AND** `sync_items_size.total` 仅包含已同步项的 storage_size 之和
- **AND** 两个数值可能不同

### Requirement: git cache 占用统计

系统 SHALL 将 git cache 目录占用纳入存储统计，并在响应中标注为 `cache_size`。cache 目录路径由应用配置的 `cache_dir` 决定。前端 SHALL 将此字段标注为"Git Cache 目录"而非"缓存占用"。

#### Scenario: cache 目录存在

- **WHEN** cache 目录存在且包含文件
- **THEN** `cache_size` 反映 cache 目录的实际占用大小

#### Scenario: cache 目录不存在

- **WHEN** cache 目录不存在
- **THEN** `cache_size` 为 0

### Requirement: 存储统计仪表盘前端组件

前端 SHALL 提供存储统计仪表盘视图，采用 Tab 分区布局展示全局存储概览和各 dock 的存储统计。仪表盘 SHALL 包含 4 个 Tab（按操作优先级排序）：概览 Tab（磁盘使用环形图 + 关键统计 + dock 卡片）、排行 Tab（Top-N 仓库排行 + 搜索/筛选/排序）、趋势 Tab（按天存储面积图 + 时间范围选择器 + 异常标注）、平台 Tab（Git 平台水平条形图）。数据加载采用渐进式策略（概览阻塞渲染，其他后台预取）。全部图表使用 recharts 库渲染（环形图用 PieChart innerRadius，平台用 BarChart，趋势用 AreaChart）。

#### Scenario: 查看存储仪表盘

- **WHEN** 用户点击侧边栏"存储统计"导航项
- **THEN** 系统显示存储统计仪表盘，默认展示概览 Tab
- **AND** 概览区展示全局汇总（dock 数、仓库数、同步文件数、Git Cache 目录大小、磁盘使用环形图）和各 dock 的统计卡片

#### Scenario: 单 dock 详情

- **WHEN** 用户点击某 dock 的统计卡片或饼图
- **THEN** 系统进入该 dock 的二级详情页面

```

Full source: openspec/changes/storage-dashboard-redesign/specs/storage-stats-dashboard/spec.md

## openspec/changes/storage-dashboard-redesign/specs/storage-trend/spec.md

- Source: openspec/changes/storage-dashboard-redesign/specs/storage-trend/spec.md
- Lines: 1-110
- SHA256: 9eba1a7c639fa6c28108676c0b25ecf242297c8b16322ced31ad797a29ffe4fa

[TRUNCATED]

```md
## Purpose

提供存储趋势数据采集和查询能力，每日定时记录各 dock 存储快照，支持按天/按 dock 的趋势查询，作为存储统计仪表盘趋势折线图的数据源。趋势数据包含增长率、异常标注等衍生指标。

## ADDED Requirements

### Requirement: 存储快照定时采集

系统 SHALL 每日定时采集各 dock 的存储快照并持久化到 `storage_snapshots` 表。快照包含：dock_id、采集日期、dock_path_size（文件系统遍历）、sync_items_size（DB 聚合）、source_size、release_size、files_count、sync_items_count。采集过程 SHALL 设置 `snapshot_in_progress` 标志（非阻塞，不修改 `scheduler_enabled`），同步调度器的 `scheduler_tick()` SHALL 同时检查 `scheduler_enabled` 和 `!snapshot_in_progress` 后再处理同步项。采集时间 SHALL 对齐午夜（计算下一个午夜时间戳，`sleep_until` 后以 24 小时间隔循环），防止数周后间隔漂移。

#### Scenario: 每日自动采集

- **WHEN** 到达每日采集时间（午夜 00:00，对齐本地时区）
- **THEN** 系统设置 `snapshot_in_progress = true`（不修改 `scheduler_enabled`）
- **AND** 等待所有正在执行的同步任务完成，最多等待 5 分钟（超时后记录警告并继续采集）
- **AND** 遍历所有 dock 的 root_path 计算文件数和大小（定期检查 `shutdown_flag`）
- **AND** 从 DB 聚合 source_size 和 release_size
- **AND** 将结果在事务中写入 `storage_snapshots` 表（遍历完成 + 聚合后原子写入）
- **AND** 设置 `snapshot_in_progress = false`（无论成功/失败/异常）

#### Scenario: 首次启动采集

- **WHEN** 系统启动且 `storage_snapshots` 表中无任何记录
- **THEN** 延迟 30 秒后立即执行一次采集
- **AND** 然后开始午夜对齐的 24 小时循环
- **AND** 如已有快照记录，等待下一个午夜 tick

#### Scenario: 手动触发采集

- **WHEN** 客户端请求 `POST /api/stats/storage-snapshot`
- **THEN** 系统检查 `snapshot_in_progress`，如为 true 则返回 409 Conflict
- **AND** 如为 false 则立即执行一次采集（同样设置/清除 `snapshot_in_progress`）
- **AND** 返回采集结果

#### Scenario: dock 不存在时跳过

- **WHEN** 某 dock 的 root_path 不存在
- **THEN** 该 dock 的 dock_path_size 和 files_count 为 0
- **AND** 仍然记录该 dock 的 sync_items_size（从 DB 获取）

#### Scenario: 采集原子性

- **WHEN** 采集过程中某 dock 遍历失败
- **THEN** 该 dock 的快照记录 dock_path_size 和 files_count 为 0
- **AND** 不影响其他 dock 的采集
- **AND** 采集完成后 `snapshot_in_progress` 始终恢复为 false（即使采集出错）

#### Scenario: 关机安全

- **WHEN** 服务器在快照采集期间收到关机信号
- **THEN** 文件系统遍历定期检查 `shutdown_flag`，收到后尽快退出
- **AND** DB 写入使用事务，未完成的遍历不会写入部分快照
- **AND** `snapshot_in_progress` 在退出前重置为 false

### Requirement: 存储趋势查询 API

系统 SHALL 提供 `GET /api/stats/storage-trend` 端点，返回按天/按 dock 的存储趋势数据，包含增长率等衍生指标。

#### Scenario: 查询全局趋势

- **WHEN** 客户端请求 `GET /api/stats/storage-trend?days=30`
- **THEN** 系统返回最近 30 天每日的全局汇总趋势，每项包含 `date`、`total_dock_path_size`、`total_sync_items_size`、`total_source_size`、`total_release_size`、`total_files_count`、`total_sync_items_count`、`growth_rate`（与前一日的增长率百分比，首日为 null）

#### Scenario: 查询单 dock 趋势

- **WHEN** 客户端请求 `GET /api/stats/storage-trend?dock_id=<id>&days=30`
- **THEN** 系统返回该 dock 最近 30 天的每日趋势数据，包含增长率

#### Scenario: 趋势异常标注

- **WHEN** 某日增长率绝对值超过 10%（异常增长或异常缩减）
- **THEN** 该日趋势数据包含 `anomaly: true` 标注
- **AND** `anomaly_type` 字段标注 `"growth"` 或 `"shrink"`

#### Scenario: 增长率陈旧检测

- **WHEN** 前一日快照不存在或距当前时间超过 36 小时（陈旧数据）
- **THEN** 该日 `growth_rate` 为 null（不计算多日增量作为日增长率）
- **AND** `anomaly` 为 false，`anomaly_type` 为 null
- **AND** 前一快照 `total_size == 0` 时 `growth_rate` 也为 null（避免除零）

```

Full source: openspec/changes/storage-dashboard-redesign/specs/storage-trend/spec.md

## openspec/changes/storage-dashboard-redesign/specs/web-ui/spec.md

- Source: openspec/changes/storage-dashboard-redesign/specs/web-ui/spec.md
- Lines: 1-86
- SHA256: 091e61b84915568eb87ae4f90f4fa5698e4fb2e280f671c9ecb3981ca84ab912

[TRUNCATED]

```md
## ADDED Requirements

### Requirement: 存储统计页面 Tab 分区布局

前端 SHALL 在存储统计页面采用 Tab 分区布局，将仪表盘内容分为 4 个 Tab：概览、排行、趋势、平台（按操作优先级排序）。Tab 标签 SHALL 包含图标和文字标签。概览 Tab 分为两个视觉区域：顶部区域（首屏可见，展示磁盘使用环形图 + 3 个关键统计卡片）和底部区域（滚动展示 dock 卡片网格 + 缓存信息）。数据加载 SHALL 采用渐进式策略：概览数据立即获取（阻塞渲染），排行/趋势/平台数据在概览渲染后后台预取，切换 Tab 时有缓存数据则立即显示。

#### Scenario: Tab 切换

- **WHEN** 用户点击不同 Tab 标签
- **THEN** 页面切换到对应 Tab 内容
- **AND** 如已有缓存数据则立即显示（无加载闪烁）
- **AND** 如数据正在预取中则显示骨架屏加载状态
- **AND** 如预取已完成则直接展示数据

#### Scenario: 默认 Tab

- **WHEN** 用户打开存储统计页面
- **THEN** 默认展示概览 Tab
- **AND** 概览数据立即获取，排行/趋势/平台数据后台预取

#### Scenario: 概览 Tab 视觉分区

- **WHEN** 用户查看概览 Tab
- **THEN** 顶部区域展示磁盘使用环形图 + 3 个关键统计卡片（总大小、dock 数、文件数）
- **AND** 底部区域展示 dock 卡片网格和缓存信息（需滚动查看）

### Requirement: 存储统计页面图表组件

前端 SHALL 在存储统计页面中集成图表组件，全部使用 recharts 库渲染以确保视觉一致性。磁盘使用环形图使用 recharts `PieChart` + `innerRadius`（迁移自原手写 SVG DonutChart）。Git 平台分布使用 recharts 水平 `BarChart`（4+ 类别时条形图优于饼图）。存储趋势使用 recharts `AreaChart`（面积图更适合表达累积量）。所有图表 SHALL 包裹在显式高度的容器中（如 `<div style={{ height: 300 }}>`）以防止 ResponsiveContainer 0px 渲染 bug。图表 SHALL 支持点击交互触发下钻。图表容器 SHALL 添加 `role="img"` 和 `aria-label` 属性以支持无障碍访问。

#### Scenario: 图表渲染

- **WHEN** 用户打开存储统计页面的某个 Tab
- **THEN** 页面渲染该 Tab 对应的图表
- **AND** 图表数据从 API 异步加载
- **AND** 加载中显示骨架屏

#### Scenario: 图表点击下钻

- **WHEN** 用户点击环形图、条形图或面积图中的某一部分
- **THEN** 触发下钻交互
- **AND** 展示该部分的详细信息

#### Scenario: 图表空数据

- **WHEN** API 返回空数据
- **THEN** 图表区域显示"暂无数据"提示
- **AND** 不渲染空图表

#### Scenario: Tooltip 格式化

- **WHEN** 用户悬停图表数据点
- **THEN** Tooltip 显示使用 `formatBytes()` 格式化后的存储值（如 "1.50 GB"）

### Requirement: 图表色板与主题适配

前端 SHALL 定义统一的图表色板 CSS 变量（`--chart-color-1` 到 `--chart-color-8`），使用 Okabe-Ito 色盲安全色板。前端 SHALL 提供 `useChartTheme` hook，根据当前应用主题（亮色/暗色）返回对应的色板数组和坐标轴颜色。

#### Scenario: 亮色主题图表

- **WHEN** 应用主题为亮色
- **THEN** 图表使用 Okabe-Ito 亮色色板（`#E69F00, #56B4E9, #009E73, #F0E442, #0072B2, #D55E00, #CC79A7, #000000`）
- **AND** 坐标轴文字和网格线使用深色

#### Scenario: 暗色主题图表

- **WHEN** 应用主题为暗色
- **THEN** 图表使用暗色变体色板（更亮变体以增加对比度）
- **AND** 坐标轴文字和网格线使用浅色

#### Scenario: 主题切换

- **WHEN** 用户切换应用主题
- **THEN** 所有图表自动更新为对应主题的色板
- **AND** 无需重新加载数据

### Requirement: 存储统计页面刷新

前端 SHALL 在存储统计页面提供刷新按钮，手动更新当前 Tab 的所有数据和图表。


```

Full source: openspec/changes/storage-dashboard-redesign/specs/web-ui/spec.md
