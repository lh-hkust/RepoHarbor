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
- 手写所有 SVG。否决，饼图和折线图维护成本高

### 4. 程序数据大小计算 + AppState data_dir 字段

**决策**：在 `AppState` 结构体新增 `data_dir: PathBuf` 字段。遍历 `data_dir` 下除 `cache` 子目录外的所有文件，累加大小作为 `program_data_size`。

**理由**：`data_dir` 包含 DB 文件（`repoharbor.db`）、配置文件、日志目录。cache 目录单独统计为 `cache_size`。两者相加即为 RepoHarbor 总占用。当前 `AppState` 仅有 `cache_dir`（`data_dir.join("cache")`），缺少 `data_dir` 导致存储概览 API 无法计算程序数据大小。

**实现**：`AppState::new()` 的两个初始化路径（环境变量分支 `REPOHARBOR_DATA_DIR` 和默认路径分支）均需填充 `data_dir` 字段。

### 5. Git 平台聚合：复用 `git_repositories.platform` 字段 + 修复填充逻辑

**决策**：使用 `git_repositories` 表已有的 `platform` 字段进行 `GROUP BY platform` 聚合，而非在 SQL 中从 URL 提取 host。同时修复 `platform` 字段填充逻辑（当前硬编码为 `"github"`），从 URL host 推导平台标识。

**理由**：
- `git_repositories.platform` 字段已存在于表结构和 entity 中
- 当前所有仓库创建点（`items.rs:431`、`sync_item.rs:823`、`git_repo.rs:65`）硬编码为 `"github"`，需修复为从 URL 提取
- SQL `GROUP BY platform` 比 SQL 字符串解析 URL 简单且高效
- 无需新增数据库列或 migration

**替代方案**：在 SQL 中从 `git_repositories.url` 提取 host（`SUBSTR` + `INSTR`）。否决，SQL 字符串解析复杂度高、可读性差、SQLite 字符串函数有限。

**平台检测逻辑**：从 URL strip `https://` 或 `http://`，取第一段作为 host，映射为平台标识（`github.com` → `"github"`，`gitee.com` → `"gitee"`，`gitlab.com` → `"gitlab"`，其他 → `"unknown"`）。

### 6. 前端 Tab 分区布局

**决策**：存储统计页面采用 4 个 Tab 分区：概览 Tab、趋势 Tab、平台 Tab、排行 Tab。每个 Tab 内图表不超过 3 个。Tab 切换时仅加载当前 Tab 数据。

**理由**：5 个图表同屏展示导致信息过载，用户难以聚焦。Tab 分区让用户按需查看，降低认知负荷。Tab 切换时按需加载减少初始 API 请求。

**替代方案**：单页滚动布局。否决，5 个图表 + 卡片滚动体验差。

### 7. 图表色板 CSS 变量 + useChartTheme hook

**决策**：定义 `--chart-color-1` 到 `--chart-color-8` CSS 变量作为图表色板。提供 `useChartTheme` hook，根据应用主题（亮色/暗色）返回对应色板数组和坐标轴颜色。

**理由**：当前缺少图表色板定义，各图表颜色不一致。暗色/亮色主题适配缺失。CSS 变量 + hook 方案与现有主题系统一致。

### 8. Top-N 仓库排行 API

**决策**：新增 `GET /api/stats/storage-top-repos` 端点，返回存储占用 Top-N 仓库排行。支持 `dock_id` 和 `limit` 参数。

**理由**：用户需要快速识别存储占用最大的仓库，以便优化清理。当前无排行功能。

### 9. 下钻复用已有 storage-analysis API

**决策**：分层下钻交互复用已有 `GET /api/stats/storage-analysis` 端点，不新增下钻专用 API。

**理由**：`storage-analysis` 已支持 `group_by=dock/repository/dock_repository` 和 `dock_id` 参数，可覆盖下钻数据需求。无需重复实现。

## Risks / Trade-offs

- **[BREAKING API 变更]** → 前后端同仓库同步发布，影响可控。不保留旧字段 alias，回滚时前后端同步回退。
- **[趋势数据延迟]** 每日快照意味着趋势图最长有 1 天延迟 → 可接受，趋势分析不需要实时性
- **[调度器暂停]** 快照采集时暂停同步调度器 → 采集在凌晨执行，对用户影响小。采集出错时调度器始终恢复。
- **[storage_snapshots 表增长]** 每日每 dock 一条记录 → 90 天自动清理策略
- **[图表库依赖]** 新增 recharts 依赖 → 包体积增加约 100KB（gzip 后），可接受
- **[文件遍历性能]** 概览 API 需要遍历 data_dir 和 cache_dir → 复用已有的 `spawn_blocking` + `count_files_and_size_unbounded` 模式
- **[platform 字段迁移]** 修复已有数据的 platform 字段 → 启动时批量更新，数据量小（仓库数通常 < 1000）

## Migration Plan

1. **AppState 修改**：新增 `data_dir` 字段到 `AppState` 结构体，更新所有初始化路径
2. **platform 修复**：新增 `detect_platform(url: &str) -> String` 函数，修复所有仓库创建点，启动时批量修正已有数据
3. **DB Migration**：创建 `storage_snapshots` 表
4. **后端 API 重构**：重构 `GET /api/stats/storage` 响应结构（BREAKING），新增 4 个端点（storage-overview、storage-trend、storage-by-platform、storage-top-repos）
5. **定时任务**：注册每日快照采集任务到 scheduler（含调度器暂停/恢复逻辑 + 90 天清理）
6. **前端重构**：更新 TypeScript 接口，重构 StorageStatsView 为 Tab 布局，引入 recharts，新增色板和 useChartTheme
7. **测试**：API 测试 + 前端类型检查
8. **回滚策略**：纯 BREAKING 变更，不保留旧字段 alias。回滚时前后端同步回退到上一个版本（同一仓库，可同步发布）
