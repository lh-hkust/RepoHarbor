# Comet Design Handoff

- Change: storage-stats
- Phase: design
- Mode: compact
- Context hash: c89e2f6e2a4c3f84b101d3581cce7a5e7cd7f107c945f5a7bba0a9f5f63db1ac

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/storage-stats/proposal.md

- Source: openspec/changes/storage-stats/proposal.md
- Lines: 1-33
- SHA256: b13ab0d65f6d749ee4943903d78afc612b16906d1e77d001dfc5030ca719acc2

```md
## Why

当前存储统计存在三个问题：

1. **10K 截断**：文件数达到 10,000 时停止遍历，且截断时 size=0，统计完全失真
2. **O(N) 文件系统遍历**：每次请求都全盘扫描，大仓库响应慢
3. **仅用于渡口编辑预览**：无全局存储统计视图

当前统计数据依赖文件系统遍历，无法在合理时间内获取全局视图，需要一种不依赖文件系统遍历的快速统计方案。

## What Changes

- 新增全局存储统计能力：按 dock 聚合（每个 dock 的总文件数、总大小、同步项数）和按同步项聚合（每个同步项的累计文件数、最近同步时间），以及全局汇总
- 统计数据应可快速获取，无需每次遍历文件系统
- 现有的文件系统遍历统计方式应保留用于小目录场景（如编辑预览），但不再作为全局统计的数据来源
- git cache 目录占用应纳入存储统计
- 前端新增存储统计仪表盘组件

## Capabilities

### New Capabilities

- `storage-stats-dashboard`: 存储统计仪表盘——按 dock/同步项维度展示文件数和大小，统计数据可快速获取

### Modified Capabilities

- `dock-edit-preview`: 渡口编辑预览仍使用文件系统遍历统计（小目录场景），全局统计采用快速获取方案

## Impact

- **API**：新增全局存储统计端点、单 dock 统计端点
- **前端**：新增存储统计仪表盘组件
- **数据库**：无 schema 变更
- **依赖**：无新增依赖
```

## openspec/changes/storage-stats/design.md

- Source: openspec/changes/storage-stats/design.md
- Lines: 1-60
- SHA256: deb0d68273b3081fdabe5e78d2d77ee0d621c70f03520d43e037984326a8d3b9

```md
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
```

## openspec/changes/storage-stats/tasks.md

- Source: openspec/changes/storage-stats/tasks.md
- Lines: 1-23
- SHA256: b5d62bd29b3abb8424432db002080aeb763db3210388722e526051fcacd97a5f

```md
## 1. 后端 — 无截断遍历函数

- [ ] 1.1 在 `crates/core/src/paths.rs` 新增 `count_files_and_size_unbounded(path) -> (u64, u64)` 函数，与 `count_files_and_size` 逻辑相同但去掉 10K 上限和 truncated 标记；验证单元测试通过
- [ ] 1.2 在 `crates/core/src/paths.rs` 添加单元测试：空目录、小目录、含符号链接目录；验证 `cargo test` 通过

## 2. 后端 — 存储统计 API

- [ ] 2.1 在 `crates/server/src/routes/` 新增 `stats.rs` 模块，定义 `StorageStatsResponse` 和 `DockStorageStats` 响应结构体；验证编译通过
- [ ] 2.2 实现 `GET /api/stats/storage` 全局统计 handler：遍历所有 dock，对每个 dock `root_path` 调用 `count_files_and_size_unbounded`（spawn_blocking），聚合 DB 查询同步项数和最近同步时间，统计 cache 目录大小；验证 `cargo build` 通过
- [ ] 2.3 实现 `GET /api/stats/storage?dock_id=<id>` 单 dock 统计 handler：dock 不存在返回 404；验证 `cargo build` 通过
- [ ] 2.4 在 `crates/server/src/routes/mod.rs` 注册 stats 路由；验证 API 可访问
- [ ] 2.5 添加 API 集成测试：全局统计（空数据/有数据）、单 dock 统计（存在/不存在）；验证 `cargo test` 通过

## 3. 前端 — 存储统计仪表盘

- [ ] 3.1 在 `frontend/src/api.ts` 添加 `getStorageStats(dockId?)` API 调用函数；验证 TypeScript 编译通过
- [ ] 3.2 新增 `frontend/src/components/StorageStatsView.tsx` 组件：展示全局汇总（总文件数、总大小、cache 大小）和各 dock 统计卡片；验证组件渲染无报错
- [ ] 3.3 在 `frontend/src/components/Sidebar.tsx` 添加"存储统计"导航项，在 `App.tsx` 添加 `storage-stats` view 路由；验证导航切换正常
- [ ] 3.4 添加国际化文本：在 `frontend/src/i18n/` 的 en.ts 和 zh.ts 中添加存储统计相关翻译键值；验证中英文切换正常

## 4. 文档与集成验证

- [ ] 4.1 更新 `README.md` 和 `README.zh-CN.md`，在功能列表中添加存储统计仪表盘说明；验证文档内容正确
- [ ] 4.2 集成验证：`cargo build` + `cargo test` + 前端 `npm run build`（如可执行）全部通过
```

## openspec/changes/storage-stats/specs/dock-edit-preview/spec.md

- Source: openspec/changes/storage-stats/specs/dock-edit-preview/spec.md
- Lines: 1-14
- SHA256: 792bfd20701da9f2d4d8b4a154fbbee9a51c3c250f1caf17f6f138571bacda47

```md
## MODIFIED Requirements

### Requirement: 渡口编辑预览使用文件系统遍历统计

渡口编辑预览 SHALL 继续使用 `count_files_and_size()` 进行文件系统遍历统计（小目录场景，含 10K 截断），而全局存储统计 SHALL 使用无截断的 `count_files_and_size_unbounded()` 遍历获取。

#### Scenario: 编辑预览仍使用截断遍历

- **WHEN** 用户发起渡口编辑预览请求
- **THEN** 系统使用 `count_files_and_size()` 遍历目录获取文件数和大小（含 10K 截断行为）

#### Scenario: 全局统计使用无截断遍历

- **WHEN** 用户请求全局存储统计
- **THEN** 系统使用 `count_files_and_size_unbounded()` 遍历目录获取文件数和大小，不截断
```

## openspec/changes/storage-stats/specs/storage-stats-dashboard/spec.md

- Source: openspec/changes/storage-stats/specs/storage-stats-dashboard/spec.md
- Lines: 1-74
- SHA256: a5e325fd262e02c395308910b725e357a58e85413754a3824afd0ee8c8087503

```md
## Purpose

提供按 dock 和同步项维度聚合的存储统计能力，文件数和大小通过无截断文件系统遍历获取，同步项数和最近同步时间从 DB 查询。

## ADDED Requirements

### Requirement: 全局存储统计 API

系统 SHALL 提供 `GET /api/stats/storage` 端点，返回全局存储统计汇总，包含：总 dock 数、总同步项数、总文件数、总占用大小、git cache 占用大小。

#### Scenario: 获取全局统计

- **WHEN** 客户端请求 `GET /api/stats/storage`
- **THEN** 系统返回 JSON 包含 `total_docks`、`total_sync_items`、`total_files`、`total_size`（字节）、`cache_size`（字节）

#### Scenario: 无任何数据时

- **WHEN** 数据库中无 dock 和同步项
- **THEN** 系统返回所有数值为 0 的统计

### Requirement: 单 dock 存储统计 API

系统 SHALL 提供 `GET /api/stats/storage?dock_id=<id>` 端点，返回指定 dock 的存储统计，包含：dock 名称、同步项数、文件数、占用大小。

#### Scenario: 获取单 dock 统计

- **WHEN** 客户端请求 `GET /api/stats/storage?dock_id=<id>` 且 dock 存在
- **THEN** 系统返回该 dock 的 `dock_name`、`sync_items_count`、`files_count`、`total_size`

#### Scenario: dock 不存在

- **WHEN** 客户端请求 `GET /api/stats/storage?dock_id=<nonexistent>`
- **THEN** 系统返回 404

### Requirement: 文件数与大小从无截断遍历获取

文件数和大小 SHALL 通过无截断文件系统遍历获取（调用 `count_files_and_size_unbounded()`），而非从 DB 聚合或使用有 10K 截断的 `count_files_and_size()`。同步项数和最近同步时间从 DB 查询。遍历在 `spawn_blocking` 中执行以避免阻塞异步运行时。

#### Scenario: 大仓库统计不截断

- **WHEN** 某同步项对应目录包含超过 10,000 个文件
- **THEN** 统计 API 返回完整遍历结果，不截断

#### Scenario: 目录不存在

- **WHEN** 某同步项对应的本地目录不存在
- **THEN** 该同步项的文件数和大小均为 0

### Requirement: git cache 占用统计

系统 SHALL 将 git cache 目录占用纳入存储统计。cache 目录路径由应用配置的 `cache_dir` 决定。

#### Scenario: cache 目录存在

- **WHEN** cache 目录存在且包含文件
- **THEN** `cache_size` 反映 cache 目录的实际占用大小

#### Scenario: cache 目录不存在

- **WHEN** cache 目录不存在
- **THEN** `cache_size` 为 0

### Requirement: 存储统计仪表盘前端组件

前端 SHALL 新增存储统计仪表盘视图，在侧边栏导航中提供入口，展示按 dock 维度的存储统计卡片和全局汇总。

#### Scenario: 查看存储仪表盘

- **WHEN** 用户点击侧边栏"存储统计"导航项
- **THEN** 系统显示存储统计仪表盘，包含全局汇总（总文件数、总大小、cache 大小）和各 dock 的统计卡片

#### Scenario: 单 dock 详情

- **WHEN** 用户点击某 dock 的统计卡片
- **THEN** 系统展开显示该 dock 下各同步项的文件数和最近同步时间
```
