# Comet Design Handoff

- Change: storage-space-analysis
- Phase: design
- Mode: compact
- Context hash: f8b1d4e7783e036b993aa5b70088570284eb95e498fab67f47267561d94d9416

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/storage-space-analysis/proposal.md

- Source: openspec/changes/storage-space-analysis/proposal.md
- Lines: 1-32
- SHA256: 087e08e52938cc159066a0de9cbdd89464d01e37ce3390cc8acc4e1157332aa2

```md
## Why

当前存储统计仅在 dock 级别通过实时文件系统遍历获取总占用，缺乏按同步项类型（source/release）、仓库维度的细分分析能力。列表端点（dock 列表、仓库列表、同步项列表）不支持按存储大小排序和区间筛选，用户无法快速定位存储占用大户。实时扫描对大列表性能不可接受，需要将存储大小持久化到 DB。

## What Changes

- 新增 `sync_items.storage_size` DB 字段，同步完成后自动扫描并持久化存储大小
- 新增多维度存储分析 API：按 dock、仓库、同步项类型（source/release）及其组合聚合存储占用
- 增强 dock 列表、仓库列表、同步项列表 API：支持 `sort_by=size` 排序和 `size_min`/`size_max` 区间筛选
- 增强存储统计仪表盘：展示 source/release 分类统计
- 前端列表组件增加大小列、排序控件和区间筛选输入

## Capabilities

### New Capabilities

- `storage-space-analysis`: 存储空间分析——按 dock、仓库、同步项类型（source/release）多维度聚合存储占用，列表端点支持按大小排序和区间筛选

### Modified Capabilities

- `sync-engine`: 同步完成后扫描同步项路径并更新 `storage_size` 字段
- `storage-stats-dashboard`: 存储统计增加 source/release 分类细分和多维度分析
- `web-ui`: dock 列表、仓库列表、同步项列表增加大小列、排序和区间筛选

## Impact

- **数据库**：`sync_items` 表新增 `storage_size` 字段（i64, 默认 0），需要 migration
- **后端代码**：sync-engine 同步后更新逻辑、新增分析 API、增强列表 API 排序/筛选参数
- **前端代码**：列表组件增加大小列和交互控件、存储仪表盘增加分类统计
- **API**：新增 `/api/stats/storage-analysis` 端点；增强 `/api/docks`、`/api/repositories`、`/api/sync-items` 查询参数
- **依赖**：无新增依赖
- **测试**：覆盖同步后大小更新、多维度分析查询、列表排序/筛选

```

## openspec/changes/storage-space-analysis/design.md

- Source: openspec/changes/storage-space-analysis/design.md
- Lines: 1-55
- SHA256: 3c58672c45f34f9a09b9f193c4d9f1a6cd77cb26fc6c5a081bf58213d8b8152f

```md
## Context

当前存储统计通过实时文件系统遍历（`count_files_and_size_unbounded()`）获取 dock 级别总占用，无 per-item 或 per-repo 细分。列表端点（dock/repo/sync-item）不支持排序或筛选。`sync_items` 表无 `storage_size` 字段。详见 proposal.md。

## Goals / Non-Goals

**Goals:**
- 将存储大小持久化到 DB，支持快速列表查询
- 提供多维度存储分析 API（dock/repo/type 组合）
- 增强 dock/repo/sync-item 列表支持按大小排序和区间筛选
- 前端列表展示大小列、排序控件和筛选输入

**Non-Goals:**
- 磁盘空间保护（`disk-space-protection` change 的范围）
- 文件系统级磁盘使用率查询（总量/已用/剩余）
- 存储大小实时刷新（接受同步后更新的延迟）
- 列表分页（本次不引入）

## Decisions

### Decision 1: 存储大小持久化到 sync_items.storage_size

**选择**: 在 `sync_items` 表新增 `storage_size` (i64, 默认 0) 字段，同步完成后扫描目标路径写入。

**理由**: 列表查询需要快速返回每项大小，实时扫描对大列表不可接受。同步后更新可保证数据最终一致。

**备选**: 独立 storage_cache 表 + TTL 过期。复杂度高，且同步后更新已足够新鲜。

### Decision 2: 列表排序/筛选通过 SQL 聚合实现

**选择**: dock 列表通过 `SELECT dock_id, SUM(storage_size) FROM sync_items GROUP BY dock_id` 聚合；repo 列表类似。排序和筛选在 SQL 层完成。

**理由**: 利用 DB 聚合避免应用层计算，性能最优。

**备选**: 应用层聚合。对少量 dock 可接受，但 SQL 层更高效且可扩展。

### Decision 3: 存储分析 API 独立端点

**选择**: 新增 `GET /api/stats/storage-analysis` 端点，支持 `group_by` 参数（dock/repository/dock_repository），返回多维度聚合结果。

**理由**: 与现有 `GET /api/stats/storage` 职责分离——后者保留实时文件系统遍历统计（文件数、cache 大小），前者从 DB 聚合 storage_size。

**备选**: 扩展现有 `/api/stats/storage`。混合实时扫描和 DB 聚合会混淆数据来源语义。

### Decision 4: 前端排序/筛选为客户端实现

**选择**: dock 列表和 repo 列表的排序和筛选通过 API 查询参数传递给后端，由后端 SQL 处理。前端仅提供 UI 控件（列头点击排序、输入框筛选）。

**理由**: dock 和 repo 数量可能较大，客户端排序不可靠。sync-item 列表同样由后端处理。

## Risks / Trade-offs

- [storage_size 可能短暂过时] → 同步后立即更新，可接受。用户可在存储仪表盘手动触发刷新（通过现有 `/api/stats/storage` 实时扫描）。
- [首次部署时 storage_size 全为 0] → 提供 migration 后的一次性扫描脚本或在下一次同步时自然更新。
- [删除文件后 storage_size 未更新] → 同步失败但有部分写入时仍更新 storage_size（spec 已覆盖）。手动删除文件不触发更新，可接受。

```

## openspec/changes/storage-space-analysis/tasks.md

- Source: openspec/changes/storage-space-analysis/tasks.md
- Lines: 1-45
- SHA256: 4126dffbf1841709ed9dc7a1f1368b122fdae51e6ff623f706fa62b4110c2d84

```md
## 1. 数据库 Migration

- [ ] 1.1 新增 `m20250908_storage_size` migration：为 `sync_items` 表添加 `storage_size` 列（i64, 默认 0），验证 `cargo test` 通过
- [ ] 1.2 更新 `SyncItem` entity 添加 `storage_size` 字段，验证编译通过

## 2. 后端：同步后更新存储大小

- [ ] 2.1 在 sync-engine 的同步完成逻辑中添加 storage_size 更新：同步完成后调用 `count_files_and_size_unbounded` 扫描目标路径并写入 DB，验证单元测试覆盖成功同步和失败同步两种场景
- [ ] 2.2 在 `InMemoryTaskManager` 和相关 task 执行流程中集成 storage_size 更新调用，验证编译通过

## 3. 后端：存储分析 API

- [ ] 3.1 新增 `GET /api/stats/storage-analysis` 端点，支持 `group_by`（dock/repository/dock_repository）和 `dock_id` 参数，从 DB 聚合 `storage_size` 按 `item_type` 分 source/release，验证 API 测试通过
- [ ] 3.2 更新 `frontend/src/api.ts` 和 `frontend/src/domain.ts` 添加 storage-analysis API 调用和类型定义，验证前端编译通过

## 4. 后端：列表端点增强

- [ ] 4.1 增强 `GET /api/docks` 支持 `sort_by=size`、`sort_order`、`size_min`、`size_max` 参数，通过 SQL 聚合 `sync_items.storage_size` 计算 dock 总大小，验证 API 测试覆盖排序和筛选
- [ ] 4.2 增强 `GET /api/repositories` 支持 `sort_by=size`、`sort_order`、`size_min`、`size_max` 参数，验证 API 测试通过
- [ ] 4.3 增强 `GET /api/sync-items` 支持 `sort_by=size`、`sort_order`、`size_min`、`size_max` 参数，直接使用 `storage_size` 字段排序和筛选，验证 API 测试通过
- [ ] 4.4 更新列表端点响应 DTO 添加 `total_size`（dock/repo）或 `storage_size`（sync-item）字段，验证响应包含大小数据

## 5. 后端：存储统计增强

- [ ] 5.1 增强 `GET /api/stats/storage` 响应添加 `source_size`、`release_size`、`source_count`、`release_count` 字段，从 DB 按 `item_type` 聚合 `storage_size`，验证 API 测试通过
- [ ] 5.2 增强 `GET /api/stats/storage?dock_id=<id>` 响应添加同样的 source/release 分类字段，验证 API 测试通过

## 6. 前端：列表组件增强

- [ ] 6.1 在 Dock 列表组件中添加 `total_size` 列（人类可读格式）、大小列头排序控件和大小区间筛选输入框，验证 UI 渲染正确
- [ ] 6.2 在仓库列表组件中添加 `total_size` 列、大小列头排序控件和大小区间筛选输入框，验证 UI 渲染正确
- [ ] 6.3 在同步项列表组件中添加 `storage_size` 列、大小列头排序控件和大小区间筛选输入框，验证 UI 渲染正确
- [ ] 6.4 更新 `frontend/src/api.ts` 中 `listDocks`、`listRepositories`、`listSyncItems` 函数支持 sort_by/sort_order/size_min/size_max 参数，验证前端编译通过

## 7. 前端：存储仪表盘增强

- [ ] 7.1 在 `StorageStatsView` 全局汇总区域添加 source_size 和 release_size 分类展示，验证 UI 渲染正确
- [ ] 7.2 在 dock 统计卡片展开内容中添加 source/release 分类细分展示，验证 UI 渲染正确

## 8. 集成测试

- [ ] 8.1 编写集成测试：同步完成后验证 `sync_items.storage_size` 被正确更新，验证 `cargo test` 通过
- [ ] 8.2 编写集成测试：`GET /api/stats/storage-analysis` 各 group_by 模式返回正确的聚合数据，验证测试通过
- [ ] 8.3 编写集成测试：dock/repo/sync-item 列表端点 sort_by=size 和 size_min/size_max 参数生效，验证测试通过
- [ ] 8.4 运行全量测试套件 `cargo test` 和 `npm run build`，验证全部通过无编译错误

```

## openspec/changes/storage-space-analysis/specs/storage-space-analysis/spec.md

- Source: openspec/changes/storage-space-analysis/specs/storage-space-analysis/spec.md
- Lines: 1-118
- SHA256: decbdfcf015e86015faa9e7777811067f255139f99f89bfd1c8f68acc9cc2075

[TRUNCATED]

```md
## Purpose

按多维度（dock、仓库、同步项类型 source/release）分析存储空间占用，支持列表端点按大小排序和区间筛选，存储大小在同步完成后持久化到 DB。

## ADDED Requirements

### Requirement: Storage size persistence

系统 SHALL 在 `sync_items` 表中持久化每个同步项的存储占用大小（`storage_size` 字段，i64，默认 0）。存储大小在同步完成后通过文件系统遍历计算并写入 DB。

#### Scenario: Sync item without sync history

- **WHEN** 一个同步项从未执行过同步
- **THEN** 该同步项的 `storage_size` 为 0

#### Scenario: Storage size updated after sync

- **WHEN** 一个同步项完成同步（成功或失败但有部分写入）
- **THEN** 系统遍历该同步项对应的目标路径计算总大小
- **AND** 将计算结果写入 `sync_items.storage_size` 字段

#### Scenario: Sync item path not exists

- **WHEN** 同步完成后目标路径不存在
- **THEN** `storage_size` 更新为 0

### Requirement: Multi-dimensional storage analysis API

系统 SHALL 提供 `GET /api/stats/storage-analysis` 端点，返回多维度存储占用分析结果，支持按 dock、仓库、同步项类型（source/release）及其组合聚合。

#### Scenario: Global storage breakdown

- **WHEN** 客户端请求 `GET /api/stats/storage-analysis`（无参数）
- **THEN** 系统返回全局汇总，包含 `total_size`、`source_size`（所有 item_type=repo 的同步项大小之和）、`release_size`（所有 item_type=release 的同步项大小之和）、`source_count`、`release_count`

#### Scenario: Per-dock storage breakdown

- **WHEN** 客户端请求 `GET /api/stats/storage-analysis?group_by=dock`
- **THEN** 系统返回按 dock 分组的存储占用列表，每项包含 `dock_id`、`dock_name`、`total_size`、`source_size`、`release_size`、`source_count`、`release_count`

#### Scenario: Per-repository storage breakdown

- **WHEN** 客户端请求 `GET /api/stats/storage-analysis?group_by=repository`
- **THEN** 系统返回按仓库分组的存储占用列表，每项包含 `repo_id`、`repo_owner`、`repo_name`、`total_size`、`source_size`、`release_size`、`source_count`、`release_count`

#### Scenario: Per-dock repository breakdown

- **WHEN** 客户端请求 `GET /api/stats/storage-analysis?group_by=dock_repository`
- **THEN** 系统返回按 dock 和仓库组合分组的存储占用列表，每项包含 `dock_id`、`dock_name`、`repo_id`、`repo_owner`、`repo_name`、`total_size`、`source_size`、`release_size`

#### Scenario: Filter by dock

- **WHEN** 客户端请求 `GET /api/stats/storage-analysis?dock_id=<id>`
- **THEN** 系统仅返回该 dock 范围内的分析数据

### Requirement: Dock list size sort and filter

系统 SHALL 在 `GET /api/docks` 端点支持按存储大小排序和区间筛选。排序和筛选基于 dock 下所有同步项的 `storage_size` 之和。

#### Scenario: Sort docks by size descending

- **WHEN** 客户端请求 `GET /api/docks?sort_by=size&sort_order=desc`
- **THEN** 系统返回的 dock 列表按存储总大小从大到小排列
- **AND** 每项包含 `total_size` 字段（该 dock 下所有同步项 storage_size 之和）

#### Scenario: Sort docks by size ascending

- **WHEN** 客户端请求 `GET /api/docks?sort_by=size&sort_order=asc`
- **THEN** 系统返回的 dock 列表按存储总大小从小到大排列

#### Scenario: Filter docks by size range

- **WHEN** 客户端请求 `GET /api/docks?size_min=1073741824&size_max=10737418240`
- **THEN** 系统仅返回存储总大小在 1GB 到 10GB 之间的 dock

#### Scenario: Dock list includes total_size field

- **WHEN** 客户端请求 `GET /api/docks`
- **THEN** 每项 dock 包含 `total_size` 字段，值为该 dock 下所有同步项 storage_size 之和


```

Full source: openspec/changes/storage-space-analysis/specs/storage-space-analysis/spec.md

## openspec/changes/storage-space-analysis/specs/storage-stats-dashboard/spec.md

- Source: openspec/changes/storage-space-analysis/specs/storage-stats-dashboard/spec.md
- Lines: 1-46
- SHA256: b56ea0999b3fba528db37b927b723eb91e5cef968f33a1dca075663011806657

```md
## MODIFIED Requirements

### Requirement: 全局存储统计 API

系统 SHALL 提供 `GET /api/stats/storage` 端点，返回全局存储统计汇总，包含：总 dock 数、总同步项数、总文件数、总占用大小、git cache 占用大小、源码(source)占用大小、制品(release)占用大小、源码同步项数、制品同步项数。source_size 和 release_size 从 DB 的 `sync_items.storage_size` 字段按 `item_type` 聚合获取。

#### Scenario: 获取全局统计

- **WHEN** 客户端请求 `GET /api/stats/storage`
- **THEN** 系统返回 JSON 包含 `total_docks`、`total_sync_items`、`total_files`、`total_size`（字节）、`cache_size`（字节）、`source_size`（字节，item_type=repo 的 storage_size 之和）、`release_size`（字节，item_type=release 的 storage_size 之和）、`source_count`、`release_count`

#### Scenario: 无任何数据时

- **WHEN** 数据库中无 dock 和同步项
- **THEN** 系统返回所有数值为 0 的统计

### Requirement: 单 dock 存储统计 API

系统 SHALL 提供 `GET /api/stats/storage?dock_id=<id>` 端点，返回指定 dock 的存储统计，包含：dock 名称、同步项数、文件数、占用大小、源码占用大小、制品占用大小、源码同步项数、制品同步项数。

#### Scenario: 获取单 dock 统计

- **WHEN** 客户端请求 `GET /api/stats/storage?dock_id=<id>` 且 dock 存在
- **THEN** 系统返回该 dock 的 `dock_name`、`sync_items_count`、`files_count`、`total_size`、`source_size`、`release_size`、`source_count`、`release_count`

#### Scenario: dock 不存在

- **WHEN** 客户端请求 `GET /api/stats/storage?dock_id=<nonexistent>`
- **THEN** 系统返回 404

## ADDED Requirements

### Requirement: 存储统计仪表盘 source/release 分类展示

前端 SHALL 在存储统计仪表盘中展示 source 和 release 的分类统计，包括全局分类汇总和各 dock 的分类细分。

#### Scenario: 全局分类汇总

- **WHEN** 用户查看存储统计仪表盘
- **THEN** 全局汇总区域展示 source_size 和 release_size 两个分类的大小
- **AND** 显示 source_count 和 release_count

#### Scenario: Dock 分类细分

- **WHEN** 用户展开某 dock 的统计卡片
- **THEN** 展示该 dock 的 source_size、release_size、source_count、release_count

```

## openspec/changes/storage-space-analysis/specs/sync-engine/spec.md

- Source: openspec/changes/storage-space-analysis/specs/sync-engine/spec.md
- Lines: 1-28
- SHA256: d84e8992196bbeceee9bc02f2cc4b7ba945b3fa9025e5632fc482ed492511acc

```md
## MODIFIED Requirements

### Requirement: Auto-sync repository

系统 SHALL 在用户触发同步操作时自动执行仓库同步，无需用户逐次确认文件变更。同步完成后系统 SHALL 更新 sync_items 表的 last_status、last_synced_at、last_commit，并 SHALL 遍历同步项目标路径计算存储大小并更新 `storage_size` 字段。

#### Scenario: Normal auto-sync

- **WHEN** 用户对一个 repo 类型的同步项触发同步
- **AND** 源仓库可正常访问
- **AND** 变更中不存在异常情况（大规模删除、许可证变更）
- **THEN** 系统自动执行 shallow clone、文件对比、写入目标目录
- **AND** 同步完成后更新 sync_items 表的 last_status、last_synced_at、last_commit
- **AND** 同步完成后遍历目标路径计算总大小并更新 storage_size 字段

#### Scenario: Subdirectory auto-sync

- **WHEN** 用户对一个 directory 类型的同步项触发同步（sourcePath 不为空）
- **THEN** 系统执行 `git clone --depth 1 --filter=blob:none --sparse --branch <branch>` 后执行 `git sparse-checkout set --no-cone <source_path>`
- **AND** 仅同步指定子目录的文件到目标位置
- **AND** 同步完成后遍历目标路径计算总大小并更新 storage_size 字段

#### Scenario: Storage size update after failed sync

- **WHEN** 同步任务以失败状态结束
- **AND** 目标路径中已有部分文件写入
- **THEN** 系统 SHALL 仍然遍历目标路径并更新 storage_size 字段
- **AND** storage_size 反映当前目标路径的实际占用大小

```

## openspec/changes/storage-space-analysis/specs/web-ui/spec.md

- Source: openspec/changes/storage-space-analysis/specs/web-ui/spec.md
- Lines: 1-68
- SHA256: afd9004dfb27cc783c6da0a070aa61e8f7ab1c7f1b64aa8d650ed62c3545755a

```md
## MODIFIED Requirements

### Requirement: Item list display

系统 SHALL 在主区域显示当前选中文件夹组中的同步项列表，每项显示名称、类型、状态、最后同步时间和存储大小。列表 SHALL 支持按存储大小排序和按大小区间筛选。

#### Scenario: Display items in folder group

- **WHEN** 用户在文件夹树中选择一个文件夹组
- **THEN** 主区域显示该文件夹组中的所有同步项
- **AND** 每项显示 sourceUrl、type、last_status、last_synced_at、storage_size

#### Scenario: Filter by status

- **WHEN** 用户点击状态过滤器选择"失败"
- **THEN** 项列表仅显示 last_status 为 failed 的项

#### Scenario: Sort items by size

- **WHEN** 用户点击列表的"大小"列头切换排序
- **THEN** 列表按 storage_size 从大到小或从小到大排列

#### Scenario: Filter items by size range

- **WHEN** 用户在大小筛选输入框中输入最小值和/或最大值
- **THEN** 列表仅显示 storage_size 在指定区间内的同步项

## ADDED Requirements

### Requirement: Dock list size column and sort

系统 SHALL 在 Dock 列表中显示每个 dock 的存储总大小列，并支持按大小排序。

#### Scenario: Dock list shows size column

- **WHEN** 用户查看 Dock 列表
- **THEN** 每个 dock 行显示 total_size 列（该 dock 下所有同步项 storage_size 之和）
- **AND** 大小以人类可读格式显示（如 1.2 GB、345 MB）

#### Scenario: Sort docks by size

- **WHEN** 用户点击 Dock 列表的"大小"列头切换排序
- **THEN** 列表按 total_size 从大到小或从小到大排列

#### Scenario: Filter docks by size range

- **WHEN** 用户在大小筛选输入框中输入最小值和/或最大值
- **THEN** 列表仅显示 total_size 在指定区间内的 dock

### Requirement: Repository list size column and sort

系统 SHALL 在仓库列表中显示每个仓库的存储总大小列，并支持按大小排序和区间筛选。

#### Scenario: Repository list shows size column

- **WHEN** 用户查看某 dock 下的仓库列表
- **THEN** 每个仓库行显示 total_size 列（该仓库所有同步项 storage_size 之和）
- **AND** 大小以人类可读格式显示

#### Scenario: Sort repositories by size

- **WHEN** 用户点击仓库列表的"大小"列头切换排序
- **THEN** 列表按 total_size 从大到小或从小到大排列

#### Scenario: Filter repositories by size range

- **WHEN** 用户在大小筛选输入框中输入最小值和/或最大值
- **THEN** 列表仅显示 total_size 在指定区间内的仓库

```
