---
comet_change: storage-stats
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-08-storage-stats
status: final
---

# storage-stats 技术设计

## Context

当前存储统计依赖 `count_files_and_size()`（`crates/core/src/paths.rs:166`），该函数遍历文件系统并在 10,000 文件时硬截断（截断时 size 归零）。全局统计场景下，中等仓库轻松超过 10K 文件，导致统计完全失真。`sync_tasks` 表记录了每次同步的 `files_added`/`files_modified`/`files_deleted`，但不记录文件大小。参见 proposal.md - Why。

## Goals / Non-Goals

**Goals:**

- 新增全局和单 dock 维度的存储统计 API
- 文件数和大小通过无截断文件系统遍历获取（`spawn_blocking` 异步执行）
- 同步项数和最近同步时间从 DB 查询
- 将 git cache 目录占用纳入统计
- 前端新增存储统计仪表盘视图

**Non-Goals:**

- 不修改 `count_files_and_size()` 函数及其 10K 截断行为（渡口编辑预览仍使用）
- 不修改数据库 schema
- 不实现统计缓存或增量更新机制
- 不实现按时间范围的统计趋势

## Decisions

### D1: 统计数据来源 — 无截断遍历

**选择**: 对 dock `root_path` 使用 `spawn_blocking` + `count_files_and_size_unbounded`（去掉 10K 上限的版本）获取文件数和大小

**理由**: `sync_tasks` 表只记录文件数不记录大小，无法从 DB 获取完整统计。无截断遍历提供准确的文件数和大小，`spawn_blocking` 避免阻塞异步运行时。

**替代方案**:
- (1) 纯 DB 聚合 — 无法获取文件大小
- (2) 混合方案（DB 文件数 + 遍历大小）— 两数据源可能不一致
- (3) 新增统计缓存表 — YAGNI

### D2: `count_files_and_size_unbounded` 实现

**选择**: 在 `paths.rs` 新增 `count_files_and_size_unbounded(path: &Path) -> (u64, u64)` 函数

**实现**: 复用 `count_files_and_size` 的递归遍历逻辑，去掉 10K 上限检查和 truncated 返回值。跳过符号链接（与原函数一致）。

### D3: API 路由设计

**选择**: `GET /api/stats/storage`（全局）和 `GET /api/stats/storage?dock_id=<id>`（单 dock）

**响应结构体**:
- 全局: `StorageStatsResponse { total_docks, total_sync_items, total_files, total_size, cache_size, docks: Vec<DockStorageStats> }`
- 单 dock: `DockStorageStats { dock_id, dock_name, sync_items_count, files_count, total_size, last_synced_at }`

### D4: DB 查询

- 同步项数: `SELECT COUNT(*) FROM sync_items WHERE dock_id = ?`
- 最近同步时间: `SELECT MAX(finished_at) FROM sync_tasks WHERE dock_id = ? AND status = 'completed'`
- 全局同步项数: `SELECT COUNT(*) FROM sync_items`

### D5: 前端组件结构

**选择**: 新增 `StorageStatsView.tsx` 组件，在 `Sidebar.tsx` 添加导航项

**布局**:
- 顶部：全局汇总卡片（总文件数、总大小、cache 大小）
- 下方：各 dock 统计卡片网格
- 点击 dock 卡片可展开显示该 dock 下各同步项的文件数和最近同步时间

### D6: cache 目录大小统计

**选择**: 对 `AppState.cache_dir` 使用 `spawn_blocking` + `count_files_and_size_unbounded`

**理由**: cache 目录为 shallow clone，通常较小；需纳入总占用统计但独立展示

## Risks / Trade-offs

- [大目录遍历耗时] → `spawn_blocking` 避免阻塞异步运行时；首版接受首次加载延迟，后续可加缓存
- [多 dock 遍历串行] → 首版串行遍历各 dock；后续可用 `futures::join_all` 并行化
- [cache 目录不存在] → 返回 0，不报错

## 测试策略

- `count_files_and_size_unbounded` 单元测试：空目录、小目录、含符号链接目录
- API 集成测试：全局统计（空数据/有数据）、单 dock 统计（存在/不存在）
- 前端组件渲染验证

## Spec Patch

1. `specs/storage-stats-dashboard/spec.md` — "文件数与大小从 DB 聚合" requirement：
   - 原文声称从 `sync_tasks` 表聚合文件数和大小
   - 修正为：文件数与大小从无截断文件系统遍历获取（`count_files_and_size_unbounded()`）；同步项数和最近同步时间从 DB 查询；遍历在 `spawn_blocking` 中执行

2. `specs/dock-edit-preview/spec.md` — "全局统计不使用文件系统遍历" scenario：
   - 原文声称全局统计使用 DB 聚合，不调用 `count_files_and_size()`
   - 修正为：全局统计使用 `count_files_and_size_unbounded()` 遍历获取，不截断
