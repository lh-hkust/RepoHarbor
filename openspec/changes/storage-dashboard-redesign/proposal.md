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
