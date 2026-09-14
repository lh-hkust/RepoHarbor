# Comet Design Handoff

- Change: storage-dashboard-ux-refinement
- Phase: design
- Mode: compact
- Context hash: e19b215ad1b054c2405b712e714bdd035d0f54c966c2eef4d12c5ba5a6f2d286

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/storage-dashboard-ux-refinement/proposal.md

- Source: openspec/changes/storage-dashboard-ux-refinement/proposal.md
- Lines: 1-34
- SHA256: d69ea8f3386aa6ffc561d23190652df522e1e119ea1401e2951416af5eb757ed

```md
## Why

存储仪表盘经过第一轮重构后，实际使用中暴露出三类系统性问题：(1) 页面布局稀疏、组件错位、Tab 信息密度不均，导致视觉体验差且信息价值低；(2) 平台维度图表仅展示总占用大小，缺少源码/制品分维度对比；(3) API 响应时间仍超过 3 秒（用户要求 <1 秒），根因是每次请求都实时遍历文件系统，未利用同步任务已计算的数据。

## What Changes

- **BREAKING** 合并 4 个 Tab（概览/趋势/平台/排行）为 2 个 Tab（总览/趋势），解决信息稀疏和 Tab 切换碎片化问题
- 重构渡口卡片布局：从 2 栏正方形卡片改为自适应单栏列表式卡片，消除奇数渡口留白
- 修复组件错位：甜甜圈图 `position: absolute` 浮动（`.ss-donut-wrapper` 已有 `position: relative`，需确保新增图表容器同样设置）、分布图 `ResponsiveContainer` 固定 `width={160}` 无法自适应等根因，引入统一的图表容器宽度 hook
- 修复下钻页面无数据 + Tab 切换不重置路由状态的问题
- 平台维度图表从单维饼图改为多维堆叠柱状图（源码大小/制品大小分色显示）
- **BREAKING** 将 dock 路径大小和同步项大小的计算从请求时实时遍历改为同步任务完成时预计算并写入 DB，API 直接读取 DB 聚合结果。新建 dock 或修改 dock 路径时也触发异步预计算
- 复用已存在的 `storage_snapshots` DB 表（`m20250909` 迁移已创建）和已存在的 `GET /api/stats/storage-trend` 端点，从 DB 读取趋势数据；提供独立脚本 `scripts/generate-mock-trend` 为每个 dock 和全局各生成 30 天模拟快照数据插入 DB，不在业务代码中引入 fake 逻辑
- API 响应时间目标：首次请求 <1 秒（DB 聚合），缓存命中 <50ms

## Capabilities

### New Capabilities

- `storage-mock-trend`: 存储趋势数据能力——通过 `storage_snapshots` DB 表 + 独立脚本生成模拟数据，趋势 API 从 DB 读取，业务代码无 fake 逻辑

### Modified Capabilities

- `storage-stats-dashboard`: 重构前端布局（Tab 合并 4→2、渡口卡片自适应、图表容器统一宽度 hook、下钻路由状态修复），平台图表改为多维堆叠柱状图，API 从实时遍历改为 DB 预计算读取
- `web-ui`: 存储统计页面布局重构，图表色板和多维可视化增强

## Impact

- **API**：`GET /api/stats/storage` 和 `GET /api/stats/storage-overview` 从实时文件遍历改为 DB 读取 + `data_source` 字段；`GET /api/stats/storage-trend` 已存在，从 `storage_snapshots` 表读取趋势数据
- **数据库**：`docks` 表新增 `path_size` 和 `path_files_count` 字段；`storage_snapshots` 表已存在（`m20250909` 迁移）；`sync_items.storage_size` 字段已存在，按 `item_type` 聚合获取 source_size/release_size
- **后端**：`DockRepository` trait 新增 `update_path_size` 方法；stats.rs 改为 DB 聚合查询 + 同步阻塞回退；同步任务完成时复用 `task_manager.rs:1075` 已有 `count_files_and_size_unbounded` 调用结果；dock 创建/修改时触发异步预计算；趋势 API 从 DB 读取
- **脚本**：新增 `scripts/generate-mock-trend` 独立脚本（单独 `[[bin]]` target + `rand` 依赖），不编译进业务二进制
- **前端**：StorageStatsView 从 4 Tab 合并为 2 Tab；渡口卡片布局重构 + 后移 + 路径显示；分布图改用堆叠柱状图；修复图表容器宽度问题（移除 `width={160}` 硬编码）；"按仓库"趋势选项因 schema 限制置灰
- **回滚策略**：DB schema 变更通过 migration 实现；API 响应结构保持兼容

```

## openspec/changes/storage-dashboard-ux-refinement/design.md

- Source: openspec/changes/storage-dashboard-ux-refinement/design.md
- Lines: 1-163
- SHA256: 515b81e0e25220794903d0a54377f8b9ac2b8fe9ecb0afd20a842640091dacb6

[TRUNCATED]

```md
## Context

存储仪表盘第一轮重构（`storage-dashboard-redesign` change）已完成 build 阶段，引入了 4 Tab 布局、recharts 图表、实时文件遍历统计。实际使用中暴露出布局稀疏、组件错位、API 响应慢等问题。当前代码状态：`StorageStatsView.tsx`（~1200 行）、`stats.rs`（~600 行）、`disk_usage.rs`（~240 行），已实现 `useContainerWidth` hook 和 30s TTL 内存缓存，已用 `walkdir` 替代 `std::fs::read_dir`。

## Goals / Non-Goals

**Goals:**
- 将 4 Tab 合并为 2 Tab，提高信息密度
- 修复所有组件错位问题（甜甜圈中心浮动、分布图宽度为 0）
- API 响应时间 <1 秒（DB 聚合），缓存命中 <50ms
- 平台分布图从单维饼图改为多维堆叠柱状图
- 提供 30 天模拟趋势数据用于演示
- 修复下钻页面无数据和 Tab 切换不重置状态的问题

**Non-Goals:**
- 不重写整个 StorageStatsView 组件，在现有基础上增量修改
- 不引入新的图表库（继续使用 recharts + 手写 SVG）
- 不修改同步引擎核心逻辑，仅在同步完成后触发预计算
- 不实现真实趋势数据采集（使用模拟数据）

## Decisions

### D1: Tab 合并策略 — 4→2（总览+趋势）

**决策**：将概览/平台/排行 3 个 Tab 合并为"总览"Tab，趋势 Tab 保留。

**理由**：概览、平台、排行三个 Tab 各自信息量不足以独占一个 Tab，导致每个 Tab 都显得稀疏。合并后总览 Tab 包含：存储概览（磁盘环形图+程序数据）、渡口列表、平台分布图、Top-N 仓库排行，信息密度适中。

**替代方案**：完全合并为 1 个 Tab → 页面过长，滚动体验差。

### D2: 渡口卡片布局 — 自适应单栏列表式

**决策**：渡口卡片从 2 栏正方形网格改为单栏自适应列表式卡片，宽度填满容器。

**理由**：2 栏布局在奇数渡口时留白，且正方形卡片宽高比不合理导致内容稀疏。单栏列表式卡片高度自适应内容，宽度填满容器，无留白问题。

### D3: 图表容器宽度 — 统一 useContainerWidth hook

**决策**：所有 recharts 图表统一使用 `useContainerWidth` hook 获取容器像素宽度，传入 `width` prop，弃用 `ResponsiveContainer` 的固定 `width={160}` 硬编码模式。

**理由**：当前代码在 `StorageStatsView.tsx:229` 使用 `ResponsiveContainer width={160} height={160}`，硬编码宽度导致图表无法自适应容器。`useContainerWidth` 通过 `ResizeObserver` 获取真实像素宽度，确保图表正确渲染并自适应。

### D4: 甜甜圈中心定位 — position: relative 容器

**决策**：所有包含绝对定位子元素的图表容器 MUST 设置 `position: relative`。

**理由**：CSS `position: absolute; inset: 0` 的元素会浮到最近的 `position: relative` 祖先，如果图表容器没有 `position: relative`，中心文字会浮到页面级位置。

**现状**：`.ss-donut-wrapper` 已在 `theme.css:1137-1139` 设置了 `position: relative`，甜甜圈中心定位问题已修复。其他新增图表容器需确保同样设置。

### D5: API 数据来源 — DB 预计算 + 主动触发 + 同步阻塞回退

**决策**：`docks` 表新增 `path_size`（u64）和 `path_files_count`（u64）字段。三个时机触发预计算：
1. **同步任务完成时**：调用 `count_files_and_size_unbounded` 计算并写入 DB。注意：`task_manager.rs:1075` 已调用此函数获取 `(file_count, size)` 但当前丢弃了 `file_count`（使用 `(_, size)` 模式），需复用此调用结果同时获取两者写入 DB
2. **用户新建 dock 时**：dock 创建后立即触发异步计算（`tokio::spawn`），不阻塞创建 API 响应
3. **用户修改 dock 路径时**：路径变更后触发异步计算

API 请求时优先读取 DB 字段。字段为 NULL 或 0 时**同步阻塞回退**到实时遍历并写入 DB，前端显示加载指示。

`source_size` 和 `release_size` 从 DB 的 `sync_items.storage_size` 字段按 `item_type` 聚合获取（source 对应 `item_type = "source"`，release 对应 `item_type = "release"`），无需文件系统遍历。

API 响应 SHALL 包含 `data_source: "db" | "fallback"` 字段标识数据来源。

**理由**：实时遍历 21K 文件需 4-5 秒，DB 读取 <100ms。三个触发时机确保 path_size 几乎不会为 NULL/0，回退遍历仅作为安全网。同步阻塞回退（而非异步）确保用户最终能拿到数据，加载指示告知用户等待。复用 task_manager.rs:1075 已有调用避免冗余文件遍历。

**替代方案**：(1) 定时后台扫描 → 数据可能过时；(2) 完全依赖 DB 聚合 → 无法获取真实文件数；(3) 异步回退 → 用户需轮询，体验差。

### D6: 平台分布图 — 堆叠柱状图

**决策**：平台分布从饼图改为堆叠柱状图（BarChart + stacked），每个平台一根柱子，分两段颜色显示 source_size 和 release_size。

**理由**：饼图只能展示一个维度（总占用），堆叠柱状图可同时展示总量和源码/制品占比，信息密度更高。

### D7: 模拟趋势数据 — 独立脚本生成 + DB 插入（不在业务代码中引入 fake 代码）

**决策**：不新增 mock-trend API 端点，不在业务代码中引入任何 fake/模拟逻辑。改为：
1. 复用已存在的 `storage_snapshots` DB 表（`m20250909_storage_snapshots` 迁移已创建）：记录每日存储快照（日期、dock_id、path_size、source_size、release_size、file_count、sync_item_count）
2. 编写独立脚本 `scripts/generate-mock-trend.rs`（或 SQL 脚本）：读取当前真实存储数据作为基准点，向前 30 天按每日 0.5%-2% 随机增长率递减，生成快照记录插入 `storage_snapshots` 表，随机插入 2-3 个异常点。脚本 SHALL 为每个 dock 生成 30 条记录（dock_id = 具体 dock ID），同时生成 30 条全局记录（dock_id = NULL），确保 D12 趋势 Tab 的"全局"/"按渡口"范围选择器均有数据支持。"按仓库"维度因 schema 限制暂不支持（storage_snapshots 表无 repo_id 字段），前端范围选择器中"按仓库"选项 SHALL 置灰或隐藏。
3. 趋势 API（`GET /api/stats/storage-trend`，已存在于 `stats.rs:326`）正常从 `storage_snapshots` 表读取数据，无任何特殊 mock 逻辑
4. 未来真实趋势数据采集：每日定时任务写入 `storage_snapshots` 表，与模拟数据共存

```

Full source: openspec/changes/storage-dashboard-ux-refinement/design.md

## openspec/changes/storage-dashboard-ux-refinement/tasks.md

- Source: openspec/changes/storage-dashboard-ux-refinement/tasks.md
- Lines: 1-57
- SHA256: 9aebcc679eab6aa5dc725e5b94a6670c6cdcebecb6a5f02ef8484ac2efc46725

```md
## 1. DB Migration — docks 表预计算字段

- [ ] 1.1 创建 migration 脚本 `m20260910_dock_path_size`：`docks` 表新增 `path_size`（BIGINT NULL）和 `path_files_count`（BIGINT NULL），验证 `cargo build` 通过且 migration 可执行
- [ ] 1.2 更新 `Dock` entity（`crates/core/src/db/entity/dock.rs`）添加 `path_size` 和 `path_files_count` 字段，验证编译通过
- [ ] 1.3 更新 dock 相关 DB 查询以 SELECT 新字段，验证编译通过

## 2. 后端：DB 预计算逻辑（D5）

- [ ] 2.1 在 `DockRepository` trait（`crates/core/src/repository.rs:8`）新增 `update_path_size` 方法，接收 `(dock_id, path_size, path_files_count)` 写入 DB。在同步任务完成回调（`task_manager.rs:1075`）中**复用已有的 `count_files_and_size_unbounded` 调用结果**（当前代码使用 `(_, size)` 丢弃了 file_count，改为同时获取两者），调用 `update_path_size` 写入 `docks.path_size` 和 `docks.path_files_count`，验证同步完成后 DB 中字段已更新
- [ ] 2.2 在 dock 创建 API（`docks.rs:25` `create_dock`）中触发异步预计算（`tokio::spawn`），不阻塞创建 API 响应，验证新建 dock 后 path_size 异步更新
- [ ] 2.3 在 dock 路径修改 API（`docks.rs:116` `update_dock`）中触发异步预计算，验证修改路径后 path_size 异步更新
- [ ] 2.4 修改 `get_storage_stats`（`stats.rs:59`）：dock 路径大小和文件数从 DB `docks.path_size` / `docks.path_files_count` 读取，字段为 NULL 或 0 时同步阻塞回退到实时遍历并写入 DB，`source_size` 和 `release_size` 从 `sync_items.storage_size` 按 `item_type` 聚合获取，响应添加 `data_source: "db" | "fallback"` 字段，验证 API 返回正确数据
- [ ] 2.5 修改 `get_storage_overview`（`stats.rs:229`）：program_data_size 和 cache_size 从 DB 预计算字段读取，回退逻辑同上，响应添加 `data_source: "db" | "fallback"` 字段，验证 API 返回正确数据

## 3. 后端：模拟趋势数据脚本（D7）

> **注意**：`storage_snapshots` 表和 `GET /api/stats/storage-trend` API 已存在（来自 `storage-dashboard-redesign` change），无需新建。

- [ ] 3.1 编写独立脚本 `scripts/generate-mock-trend.rs`（在 `Cargo.toml` 中配置为独立 `[[bin]]` target，脚本 `Cargo.toml` 中单独添加 `rand` 依赖，当前主 crate 无 `rand`）：读取当前真实存储数据作为基准，为**每个 dock** 和**全局**（dock_id=NULL）各生成 30 天快照记录，按每日 0.5%-2% 随机增长率递减，随机插入 2-3 个异常点，支持 `--seed` 参数，使用 `INSERT OR REPLACE` 或先清除旧数据再插入以避免唯一索引冲突，验证运行后 DB 中有 30×(dock数+1) 条记录
- [ ] 3.2 验证 `cargo build` 不编译脚本代码进 server 二进制，`stats.rs` 中无任何模拟数据生成逻辑

## 4. 前端：Tab 合并与布局重构（D1, D2, D8, D9, D10, D11）

- [ ] 4.1 将 4 个 Tab 合并为 2 个 Tab（总览/趋势），总览 Tab 按 6 section 顺序排列：磁盘概览→关键统计→缓存/程序数据→平台分布→Top-5 仓库→渡口列表，验证页面显示 2 个 Tab 且默认选中"总览"
- [ ] 4.2 磁盘概览与关键统计宽度不对称（CSS grid 2fr 3fr），磁盘概览不显示文件夹路径，验证布局正确
- [ ] 4.3 关键统计上下排列隐式分组（上排计数：渡口/仓库/同步项；下排计量：总大小/缓存/程序数据），不写组标签，验证分组正确
- [ ] 4.4 渡口列表后移至最后一个 section，Top-N（默认 5）+ "展开全部"链接，单栏列表式卡片，显示 dock 路径，验证渡口列表不挤占前面区域
- [ ] 4.5 缓存目录区域显示缓存路径 + 占同分区比例；程序数据区域显示数据目录路径 + 占同分区比例，验证路径信息正确显示
- [ ] 4.6 实现 Tab 切换时重置下钻状态：切换 Tab 时清空 `selectedDockId`，验证从下钻状态切换 Tab 再切回后显示默认列表视图
- [ ] 4.7 下钻页面加载并显示该 dock 下各同步项的文件数、最近同步时间、source_size 和 release_size 细分数据；dock 无同步项时显示空状态提示"暂无同步项数据"，验证点击渡口卡片后展开正确数据
- [ ] 4.8 Top-5 仓库排行的"查看全部"链接改为内联展开全部仓库列表（不跳转到独立 Tab，原排行 Tab 已合并），验证点击后展开列表
- [ ] 4.9 添加 i18n 翻译键（`frontend/src/i18n.ts`）：新增统计项名称（同步项数、程序数据大小等）、趋势 Tab 标签（模拟数据、范围选择器选项）、空状态提示文案，验证所有新增文案有对应翻译

## 5. 前端：图表修复（D3, D4, D6, D13）

- [ ] 5.1 所有 recharts 图表统一使用 `useContainerWidth` hook 获取容器像素宽度并传入 `width` prop，移除 `ResponsiveContainer width={160}` 硬编码模式（当前代码 `StorageStatsView.tsx:229` 使用固定 `width={160}`），验证所有图表在容器内正确渲染且自适应宽度
- [ ] 5.2 确认所有包含绝对定位子元素的图表容器有 `position: relative` CSS 属性（`.ss-donut-wrapper` 已在 `theme.css:1137` 设置，其他新增图表容器需补充），验证甜甜圈中心文字相对于图定位且滚动时跟随
- [ ] 5.3 平台分布图从饼图改为堆叠柱状图（BarChart + stacked），每个平台一根柱子分两段颜色显示 source_size 和 release_size，验证图例标注源码和制品颜色含义
- [ ] 5.4 全局存储概览区域展示 source_size 和 release_size 分类汇总及 source_count / release_count，验证概览区域显示分类数据
- [ ] 5.5 所有矩形/条形元素（柱状图条、温度计、统计卡片）统一使用 `--radius-sm`（6px）圆角，验证全局圆角一致

## 6. 前端：趋势 Tab + 布局密度优化（D12）

- [ ] 6.1 趋势 Tab 实现范围选择器（全局/按渡口 + 二级下拉），"按仓库"选项因 `storage_snapshots` 表无 `repo_id` 字段暂不支持，SHALL 置灰或隐藏；时间范围按钮（7/30/90天/全部），验证选择器切换正确加载对应数据
- [ ] 6.2 趋势 Tab 实现双面积图：存储大小趋势（路径总占用+源码+制品多系列）和数量趋势（文件数+同步项数多系列），验证两个图正确渲染不同颜色线
- [ ] 6.3 趋势 Tab 增长率摘要使用绝对值（+20 GB, +0.67 GB/天），每日明细表包含增长绝对值列和文件增长列，数据带单位，验证表格内容正确
- [ ] 6.4 趋势 Tab 明确标注"模拟数据"标签（如 banner 或角标），验证用户可区分模拟数据和真实数据
- [ ] 6.5 程序数据、缓存说明等小型信息卡片以 2-3 列网格排列在同一行，验证不各自独占整行
- [ ] 6.6 磁盘使用温度计图表与相邻组件共享行空间，验证不独占宽行且无超过 20% 宽度的空白区域
- [ ] 6.7 总览 Tab 添加"刷新"按钮，触发实时遍历更新 DB 中 path_size 字段并刷新统计，验证点击后数据更新

## 7. 集成验证

- [ ] 7.1 启动服务，运行 `scripts/generate-mock-trend --seed 42` 插入模拟趋势数据，验证 `GET /api/stats/storage-trend?days=30` 返回 30 个数据点且包含异常标注
- [ ] 7.2 验证 `GET /api/stats/storage` 首次响应 <1 秒（DB 聚合），30 秒内二次响应 <50ms（缓存命中），`data_source` 字段正确标识数据来源
- [ ] 7.3 前端端到端验证：2 Tab 布局、6 section 顺序、统计隐式分组、渡口列表后移 + Top-N 折叠 + 路径显示、图表正确渲染、下钻 Tab 切换重置 + 空状态、平台堆叠柱状图、趋势 Tab 双面积图 + 范围选择器（"按仓库"置灰）+ 绝对值明细 + "模拟数据"标签、全局统一圆角、"查看全部"内联展开、"刷新"按钮、i18n 翻译完整
- [ ] 7.4 验证 `cargo build` 和 `npm run build` 均无错误

```

## openspec/changes/storage-dashboard-ux-refinement/specs/storage-mock-trend/spec.md

- Source: openspec/changes/storage-dashboard-ux-refinement/specs/storage-mock-trend/spec.md
- Lines: 1-108
- SHA256: 5c720c1d944882159ab2c747452a5a9e942ed846a2daf634f404b19f1380a792

[TRUNCATED]

```md
## Purpose

提供存储趋势数据能力：通过 DB 快照表 + 独立脚本生成模拟数据，使趋势 API 无需任何 fake 逻辑即可返回 30 天趋势数据。未来真实快照采集可复用同一 DB 表。

## ADDED Requirements

### Requirement: storage_snapshots DB 表

系统 SHALL 复用已存在的 `storage_snapshots` 表（由 `m20250909_storage_snapshots` 迁移创建），记录每日存储快照。表结构包含：`id`（主键自增）、`snapshot_date`（TEXT，非空）、`dock_id`（TEXT，nullable — NULL 表示全局快照）、`dock_path_size`（BIGINT，字节）、`sync_items_size`（BIGINT，字节）、`source_size`（BIGINT，字节）、`release_size`（BIGINT，字节）、`files_count`（BIGINT）、`sync_items_count`（INTEGER）、`created_at`（TEXT）。系统 SHALL 在 `dock_id` + `snapshot_date` 上创建唯一索引，防止同日同 dock 重复快照。

#### Scenario: 表已存在

- **WHEN** 系统执行 DB migration
- **THEN** `storage_snapshots` 表已存在（`m20250909_storage_snapshots` 迁移已创建），无需新建

#### Scenario: 全局快照 vs 按 dock 快照

- **WHEN** 脚本生成模拟数据
- **THEN** 为每个 dock 生成 30 条记录（`dock_id` = 具体 dock ID）
- **AND** 为全局生成 30 条记录（`dock_id` = NULL）
- **AND** 趋势 API 的"全局"范围选择器读取 `dock_id IS NULL` 的记录
- **AND** 趋势 API 的"按渡口"范围选择器读取 `dock_id = <选定 dock ID>` 的记录

### Requirement: 趋势数据 API 从 DB 读取

系统 SHALL 提供 `GET /api/stats/storage-trend` 端点，从 `storage_snapshots` 表读取趋势数据。API SHALL 支持 `?dock_id=<id>` 和 `?days=<N>` 查询参数。API 代码中 SHALL 不包含任何模拟数据生成逻辑。

#### Scenario: 获取 30 天趋势

- **WHEN** 客户端请求 `GET /api/stats/storage-trend?days=30`
- **THEN** 系统从 `storage_snapshots` 表查询最近 30 天的快照记录
- **AND** 返回每日数据点，包含 `date`、`path_size`、`source_size`、`release_size`、`file_count`、`sync_item_count`
- **AND** 计算每日 `growth_rate` 和 `anomaly` 标注

#### Scenario: 指定 dock 的趋势

- **WHEN** 客户端请求 `GET /api/stats/storage-trend?dock_id=<id>&days=30`
- **THEN** 系统返回该 dock 的 30 天趋势数据

#### Scenario: 无快照数据时

- **WHEN** `storage_snapshots` 表中无数据
- **THEN** 系统返回空数组，不生成任何模拟数据
- **AND** 前端趋势 Tab 显示空状态提示"暂无趋势数据，请运行数据生成脚本"

#### Scenario: 模拟数据标注

- **WHEN** 用户查看趋势 Tab
- **THEN** 页面显示"模拟数据"标签（banner 或角标）
- **AND** 用户可明确区分模拟数据和真实数据

#### Scenario: 时间范围选择

- **WHEN** 用户点击时间范围按钮（7天/30天/90天/全部）
- **THEN** 面积图和明细表更新为对应天数的数据
- **AND** 默认选中 30 天

#### Scenario: 异常点定义

- **WHEN** 某日增长率绝对值 >10%
- **THEN** 该数据点标注为异常
- **AND** 明细表状态列显示"异常"标识

### Requirement: 独立脚本生成模拟快照数据

系统 SHALL 提供独立脚本 `scripts/generate-mock-trend.rs`（或等效 SQL 脚本），脚本 SHALL 不被编译进业务二进制。脚本 SHALL：读取当前真实存储数据作为基准点，向前 30 天按每日 0.5%-2% 随机增长率递减，生成 30 条快照记录插入 `storage_snapshots` 表。脚本 SHALL 随机插入 2-3 个异常点（增长率绝对值 >10%）。脚本 SHALL 支持 `--seed <N>` 参数确保可复现。

#### Scenario: 脚本生成 30 天模拟数据

- **WHEN** 运行 `scripts/generate-mock-trend --seed 42`
- **THEN** 脚本读取当前真实存储数据作为基准
- **AND** 生成 30 条 `storage_snapshots` 记录插入 DB
- **AND** 最后一条记录的值接近当前真实存储数据
- **AND** 至少 2 条记录对应异常增长/缩减

#### Scenario: 脚本可复现

- **WHEN** 使用相同 `--seed` 参数多次运行脚本
- **THEN** 生成的模拟数据完全一致


```

Full source: openspec/changes/storage-dashboard-ux-refinement/specs/storage-mock-trend/spec.md

## openspec/changes/storage-dashboard-ux-refinement/specs/storage-stats-dashboard/spec.md

- Source: openspec/changes/storage-dashboard-ux-refinement/specs/storage-stats-dashboard/spec.md
- Lines: 1-156
- SHA256: 0e1f52e066552aac3e8ddefa2a97adcd5719f05dc339e6cf39d61f946121d7b5

[TRUNCATED]

```md
## MODIFIED Requirements

### Requirement: 全局存储统计 API

系统 SHALL 提供 `GET /api/stats/storage` 端点，返回全局存储统计汇总。dock 路径大小和文件数 SHALL 从 DB 中预计算的 `docks.path_size` 和 `docks.path_files_count` 字段读取，而非请求时实时遍历文件系统。source_size 和 release_size 从 DB 的 `sync_items.storage_size` 字段按 `item_type` 聚合获取。API 响应时间 SHALL 在 1 秒以内（DB 聚合查询）。系统 SHALL 对统计结果进行 30 秒 TTL 内存缓存，缓存命中时响应时间 SHALL 在 50ms 以内。

#### Scenario: 获取全局统计

- **WHEN** 客户端请求 `GET /api/stats/storage`
- **THEN** 系统返回 JSON 包含 `total_docks`、`total_sync_items`、`dock_path_size`（files_count + total_size，从 DB 预计算字段读取）、`sync_items_size`（source_size + release_size，从 DB 聚合）、`cache_size`（字节）、`docks` 数组
- **AND** 响应时间在 1 秒以内

#### Scenario: 缓存命中

- **WHEN** 客户端在 30 秒内再次请求 `GET /api/stats/storage`
- **THEN** 系统返回缓存的统计结果
- **AND** 响应时间在 50ms 以内

#### Scenario: 无任何数据时

- **WHEN** 数据库中无 dock 和同步项
- **THEN** 系统返回所有数值为 0 的统计

### Requirement: 文件数与大小从 DB 预计算获取

文件数和大小 SHALL 从 DB 中预计算的 `docks.path_size` 和 `docks.path_files_count` 字段获取，而非请求时实时遍历文件系统。三个时机 SHALL 触发预计算：(1) 同步任务完成时；(2) 用户新建 dock 时（异步，不阻塞创建 API）；(3) 用户修改 dock 路径时（异步）。首次启动或预计算字段为空时，系统 SHALL 同步阻塞回退到实时遍历并写入 DB，前端显示加载指示。

#### Scenario: 同步完成后预计算

- **WHEN** 某同步项的同步任务完成
- **THEN** 系统重新计算该 dock 的路径总大小和文件总数
- **AND** 将结果写入 `docks.path_size` 和 `docks.path_files_count` 字段

#### Scenario: 新建 dock 时触发异步预计算

- **WHEN** 用户创建新 dock
- **THEN** dock 创建 API 立即返回成功
- **AND** 系统异步触发 `count_files_and_size_unbounded` 计算路径大小
- **AND** 计算完成后将结果写入 DB

#### Scenario: 修改 dock 路径时触发异步预计算

- **WHEN** 用户修改 dock 的 `root_path`
- **THEN** 系统异步触发路径大小重新计算
- **AND** 计算完成后更新 DB 中的 `path_size` 和 `path_files_count`

#### Scenario: 首次请求同步阻塞回退到实时遍历

- **WHEN** DB 中 dock 的 `path_size` 字段为 NULL 或 0
- **THEN** 系统 SHALL 同步阻塞回退到实时文件系统遍历计算大小
- **AND** 将计算结果写入 DB 供后续请求使用
- **AND** API 响应包含 `data_source: "fallback"` 字段，前端显示加载指示

#### Scenario: 大仓库统计不截断

- **WHEN** 某同步项对应目录包含超过 10,000 个文件
- **THEN** 统计 API 返回完整遍历结果，不截断

### Requirement: 存储统计仪表盘前端组件

前端 SHALL 将存储统计仪表盘从 4 个 Tab（概览/趋势/平台/排行）合并为 2 个 Tab（总览/趋势），解决信息稀疏和 Tab 切换碎片化问题。总览 Tab SHALL 按以下顺序从上到下排列：(1) 磁盘概览（环形图 + 已用/可用/总量，**不显示文件夹路径**）；(2) 紧凑统计网格（上排计数：渡口数/仓库数/同步项数；下排计量：总大小/缓存大小/程序数据大小，隐式分组无标签）；(3) 缓存目录 + 程序数据（两列并排，各显示路径和占同分区比例）；(4) 平台分布堆叠柱状图；(5) Top-5 仓库排行（紧凑列表 + 查看全部链接）；(6) 渡口列表（Top-N + 展开全部，单栏列表式卡片，显示路径）。趋势 Tab SHALL 包含存储趋势面积图和模拟数据标注。

#### Scenario: 查看 2 Tab 布局

- **WHEN** 用户点击侧边栏"存储统计"导航项
- **THEN** 系统显示 2 个 Tab（总览/趋势），默认选中"总览"Tab
- **AND** 总览 Tab 按上述 6 个 section 顺序排列

#### Scenario: 渡口列表后移

- **WHEN** 用户查看总览 Tab
- **THEN** 渡口列表位于页面最后一个 section
- **AND** 渡口列表不挤占前面的磁盘概览、缓存目录、平台分布等区域

#### Scenario: 路径与分区信息展示

- **WHEN** 用户查看磁盘概览区域
- **THEN** 磁盘概览不显示文件夹路径（显示整盘存储情况）
- **AND** 缓存目录区域显示缓存路径和占同分区比例
- **AND** 程序数据区域显示数据目录路径和占同分区比例

```

Full source: openspec/changes/storage-dashboard-ux-refinement/specs/storage-stats-dashboard/spec.md

## openspec/changes/storage-dashboard-ux-refinement/specs/web-ui/spec.md

- Source: openspec/changes/storage-dashboard-ux-refinement/specs/web-ui/spec.md
- Lines: 1-30
- SHA256: ab71ce2b6d25c963a089b6a40a380ac3bf68d1abaeededf78ee9c8d1602193f1

```md
## ADDED Requirements

### Requirement: 存储统计页面布局密度规范

存储统计页面 SHALL 遵循布局密度规范：所有内容区域 SHALL 填满容器宽度，不出现大面积留白。多个小型信息卡片（如程序数据、缓存说明）SHALL 合并为紧凑的网格布局，而非各自占据独立大块区域。磁盘使用温度计图表 SHALL 与相邻组件共享行空间，不独占宽行。

#### Scenario: 总览页面无大面积留白

- **WHEN** 用户查看存储统计总览 Tab
- **THEN** 所有内容区域填满容器宽度
- **AND** 不出现超过容器宽度 20% 的连续空白区域

#### Scenario: 小型信息卡片紧凑排列

- **WHEN** 页面包含程序数据、缓存说明等小型信息卡片
- **THEN** 这些卡片以 2-3 列网格排列在同一行
- **AND** 不各自独占整行

#### Scenario: 温度计图表共享行空间

- **WHEN** 用户查看磁盘使用温度计图表
- **THEN** 温度计图表与相邻组件（如缓存目录、程序数据）共享同一行
- **AND** 不独占整行宽度
- **AND** 温度计宽度不超过行宽度的 50%

#### Scenario: 全局统一圆角

- **WHEN** 用户查看页面中的矩形/条形元素（柱状图条、温度计、统计卡片）
- **THEN** 所有元素使用统一的 `--radius-sm`（6px）圆角
- **AND** 不混用圆角和直角

```
