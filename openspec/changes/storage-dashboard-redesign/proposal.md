## Why

当前存储统计页面存在两类严重问题：

1. **数据逻辑混乱**：缓存大小（RepoHarbor git cache 目录）与"已用"（dock 路径文件遍历总和）混为一谈，用户无法理解数字含义；存储概览不是磁盘使用量而是 dock 路径总和；dock 大小计算混用文件系统遍历和 DB 聚合两种数据源但未区分展示。

2. **看板缺少价值**：无仓库数、无 RepoHarbor 总占用、无饼图/趋势图/分层下钻，仅有一组平铺卡片和基础排序。

## What Changes

- **BREAKING** 重构 `GET /api/stats/storage` 响应，明确区分 `dock_path_size`（文件系统遍历）和 `sync_items_size`（DB 聚合），移除语义不清的 `total_size` 字段
- 新增 `GET /api/stats/storage-overview` 端点：返回仓库数、RepoHarbor 程序数据大小（DB + 配置 + 日志 + 缓存）、磁盘使用量（总量/已用/可用）
- 新增 `GET /api/stats/storage-by-platform` 端点：按 Git 平台聚合存储占用
- 新增 `storage_snapshots` 表：每日定时记录各 dock 存储快照，支持趋势查询
- 新增 `GET /api/stats/storage-trend` 端点：返回按天/按 dock 的存储趋势数据
- 重构前端存储统计页面：环形磁盘使用图、dock 占用比例饼图、Git 平台占比饼图、source/release 占比、趋势折线图、分层交互下钻
- 修正前端标签：缓存 → "Git Cache 目录"，存储概览 → 明确区分"Dock 路径总占用"与"磁盘总容量"

## Capabilities

### New Capabilities

- `storage-overview`: 存储概览 API——返回仓库数、RepoHarbor 程序数据大小、磁盘使用量汇总
- `storage-trend`: 存储趋势——每日快照采集 + 按天/按 dock 趋势查询 API
- `storage-by-platform`: 按 Git 平台聚合存储占用 API

### Modified Capabilities

- `storage-stats-dashboard`: 重构存储统计 API 响应（区分 dock_path_size vs sync_items_size），重构前端仪表盘（饼图/趋势/下钻）
- `web-ui`: 存储统计页面交互重构，新增图表组件和分层下钻

## Impact

- **API**：重构 `GET /api/stats/storage`，新增 3 个端点
- **数据库**：新增 `storage_snapshots` 表
- **后端**：stats.rs 重构、新增定时快照采集任务、新增程序数据大小计算
- **前端**：StorageStatsView 完全重构，引入图表库
- **依赖**：前端可能需要引入图表库（如 recharts）
