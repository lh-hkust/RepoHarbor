## Context

当前存储统计依赖 `count_files_and_size()`（`crates/core/src/paths.rs:166`），该函数遍历文件系统并在 10,000 文件时硬截断（截断时 size 归零）。全局统计场景下，中等仓库轻松超过 10K 文件，导致统计完全失真。`sync_tasks` 表已记录每次同步的 `files_added`/`files_modified`/`files_deleted`，可作为 O(1) 聚合数据源。参见 proposal.md - Why。

## Goals / Non-Goals

**Goals:**

- 新增全局和单 dock 维度的 DB 聚合统计 API，替代文件系统遍历
- 将 git cache 目录占用纳入统计
- 前端新增存储统计仪表盘视图

**Non-Goals:**

- 不修改 `count_files_and_size()` 函数及其 10K 截断行为（渡口编辑预览仍使用）
- 不修改数据库 schema（利用现有 `sync_tasks` 表字段聚合）
- 不实现统计缓存或增量更新机制（首版直接 DB 聚合查询）
- 不实现按时间范围的统计趋势

## Decisions

### D1: 统计数据来源 — DB 聚合 vs 文件系统遍历

**选择**: DB 聚合（从 `sync_tasks` 表 SUM 聚合）

**理由**: `sync_tasks` 表已有 `files_added`/`files_modified`/`files_deleted` 字段，SQL SUM 聚合为 O(1) 级别；文件系统遍历为 O(N)，大仓库耗时严重且有 10K 截断问题。

**替代方案**: (1) 文件系统遍历 + 提高截断上限 — 仍为 O(N)，不解决根本问题；(2) 新增统计缓存表 — 首版无需，YAGNI

### D2: 文件大小估算方式

**选择**: 使用 `sync_tasks.files_added + files_modified` 的累计值作为文件数；大小通过遍历 dock `root_path` 下各同步项目录的 `std::fs::metadata` 获取实际大小（spawn_blocking 异步执行）

**理由**: `sync_tasks` 表只记录文件数，不记录文件大小。文件数可精确聚合；大小需从文件系统获取但仅限已同步目录（不遍历子目录树，只取顶层 metadata 或使用 `count_files_and_size` 但无截断）。实际上，dock `root_path` 下每个同步项的目录大小可通过 `spawn_blocking` + 无截断的轻量遍历获取。

**修正**: 更简单的方案——直接对 dock `root_path` 使用 `spawn_blocking` + 无截断版本的 `count_files_and_size`（去掉 10K 上限），因为全局统计不需要截断。同时从 DB 聚合同步项数和最近同步时间。

**最终方案**:

- 文件数 + 大小: 对 dock `root_path` 使用 `spawn_blocking` 执行无截断遍历（复用 `count_files_and_size` 逻辑但去掉 10K 上限）
- 同步项数: DB 查询 `SELECT COUNT(*) FROM sync_items WHERE dock_id = ?`
- 最近同步时间: DB 查询 `SELECT MAX(finished_at) FROM sync_tasks WHERE dock_id = ? AND status = 'completed'`
- cache 大小: `spawn_blocking` 对 `cache_dir` 执行无截断遍历

### D3: API 路由设计

**选择**: `GET /api/stats/storage`（全局）和 `GET /api/stats/storage?dock_id=<id>`（单 dock）

**理由**: RESTful 风格，与现有 API 路由模式一致（`/api/docks`、`/api/tasks` 等）

### D4: 前端组件结构

**选择**: 新增 `StorageStatsView.tsx` 组件，在 `Sidebar.tsx` 添加导航项

**理由**: 与现有 `SettingsView.tsx`、`TaskHistoryView.tsx` 等视图组件模式一致

## Risks / Trade-offs

- [大目录遍历耗时] → 使用 `spawn_blocking` 避免阻塞异步运行时；首版接受首次加载延迟，后续可加缓存
- [DB 聚合文件数与实际文件数不一致] → DB 聚合仅反映历史同步操作累计，手动添加/删除的文件不在统计中；首版接受此偏差
- [cache 目录遍历耗时] → cache 目录通常较小（shallow clone），`spawn_blocking` 执行