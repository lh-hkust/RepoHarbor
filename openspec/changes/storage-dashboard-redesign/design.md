## Context

当前存储统计页面（由 `storage-stats` 和 `storage-space-analysis` 两个 change 构建）存在数据逻辑混乱和看板价值不足两类问题。

**数据逻辑现状**：
- `GET /api/stats/storage` 返回 `total_size`（dock 路径文件遍历总和）和 `cache_size`（Git Cache 目录），两者无关联但 UI 未区分
- dock 大小混用文件系统遍历（`count_files_and_size_unbounded`）和 DB 聚合（`get_storage_breakdown`），响应未区分
- `disk-space-protection` change 已实现 `GET /api/disk-usage` 端点（提供磁盘 total/used/available），可复用

**看板现状**：
- 前端 `StorageStatsView.tsx` 仅展示平铺卡片 + 基础排序/筛选
- 无图表、无趋势、无下钻交互

**已有基础设施**：
- `sync_items.storage_size` 字段已存在（storage-space-analysis）
- `GET /api/stats/storage-analysis` 端点已存在（支持 group_by=dock/repository/dock_repository）
- `GET /api/disk-usage` 端点已存在（disk-space-protection）
- `count_files_and_size_unbounded()` 函数已存在
- `formatSize()` 和 `SIZE_RANGES` 前端工具函数已存在

## Goals / Non-Goals

**Goals:**
- 修正数据逻辑：API 响应明确区分 `dock_path_size`（文件系统）vs `sync_items_size`（DB 聚合）
- 新增存储概览 API：仓库数、程序数据大小、磁盘使用量
- 新增存储趋势：每日快照采集 + 趋势查询 API
- 新增 Git 平台聚合 API
- 重构前端仪表盘：环形图、饼图、折线图、分层下钻

**Non-Goals:**
- 不修改同步引擎的 storage_size 计算逻辑（已在 storage-space-analysis 中实现）
- 不修改 disk-usage 端点（已在 disk-space-protection 中实现）
- 不修改列表端点的排序/筛选（已在 storage-space-analysis 中实现）
- 不实现实时监控（趋势数据为每日快照，非实时）

## Decisions

### 1. API 响应结构：嵌套对象区分双数据源

**决策**：重构 `GET /api/stats/storage` 响应，将 `total_size` 拆分为 `dock_path_size` 和 `sync_items_size` 两个嵌套对象。

**理由**：当前扁平结构 `total_size` + `source_size` + `release_size` 无法表达"total_size 包含非同步文件"的语义。嵌套对象让消费者一目了然。

**替代方案**：保留扁平结构但重命名字段（如 `fs_total_size` + `db_total_size`）。否决，因为嵌套对象更利于前端按区块渲染。

**BREAKING 影响**：前端 `StorageStatsView.tsx` 和 `domain.ts` 中的 `StorageStats` 接口需同步修改。由于前端和后端在同一仓库，可同步发布。

### 2. 趋势数据：每日快照 + storage_snapshots 表

**决策**：新建 `storage_snapshots` 表，每日凌晨定时采集各 dock 存储快照。

**理由**：
- 文件系统遍历耗时长（大仓库可能数十秒），不适合每次请求实时计算
- 趋势图需要历史数据点，DB 聚合的 storage_size 只反映当前状态
- 每日粒度足够展示趋势，无需更高频率

**替代方案**：
- 每次同步后记录快照。否决，同步频率不均匀，趋势图时间轴不规整
- 实时查询 + 前端缓存。否决，大仓库遍历阻塞 API

### 3. 图表库：recharts

**决策**：前端引入 recharts 作为图表库。

**理由**：
- React 生态最成熟的图表库
- 支持 Pie、Line、自定义交互
- 包体积可控（tree-shaking 后约 100KB）
- 纯 SVG 渲染，无 Canvas 依赖

**替代方案**：
- 手写 SVG。否决，维护成本高
- Chart.js + react-chartjs-2。否决，Canvas 渲染，交互不如 recharts 灵活

### 4. 程序数据大小计算

**决策**：遍历 `data_dir` 下除 `cache` 子目录外的所有文件，累加大小作为 `program_data_size`。

**理由**：`data_dir` 包含 DB 文件（repoharbor.db）、配置文件、日志目录。cache 目录单独统计为 `cache_size`。两者相加即为 RepoHarbor 总占用。

### 5. Git 平台聚合：从 repo URL 提取 host

**决策**：在 SQL 中从 `git_repositories.url` 字段提取 host（strip `https://` 或 `http://` 后取第一段）。

**理由**：复用 `resolve_dest_path` 中已有的 host 提取逻辑思路。在 SQL 层做聚合避免 N+1 查询。

## Risks / Trade-offs

- **[BREAKING API 变更]** → 前后端同仓库同步发布，影响可控。如有外部消费者需通知。
- **[趋势数据延迟]** 每日快照意味着趋势图最长有 1 天延迟 → 可接受，趋势分析不需要实时性
- **[storage_snapshots 表增长]** 每日每 dock 一条记录，长期运行后表会增长 → 提供 90 天默认保留策略，超期自动清理
- **[图表库依赖]** 新增 recharts 依赖 → 包体积增加约 100KB（gzip 后），可接受
- **[文件遍历性能]** 概览 API 需要遍历 data_dir 和 cache_dir → 复用已有的 `spawn_blocking` + `count_files_and_size_unbounded` 模式

## Migration Plan

1. **DB Migration**：创建 `storage_snapshots` 表
2. **后端 API 重构**：重构 `GET /api/stats/storage` 响应结构（BREAKING），新增 3 个端点
3. **定时任务**：注册每日快照采集任务到 scheduler
4. **前端重构**：更新 TypeScript 接口，重构 StorageStatsView，引入 recharts
5. **测试**：API 测试 + 前端类型检查
6. **回滚策略**：如需回滚，后端 API 可恢复旧响应结构（保留旧字段作为 alias），前端回退到上一个版本
