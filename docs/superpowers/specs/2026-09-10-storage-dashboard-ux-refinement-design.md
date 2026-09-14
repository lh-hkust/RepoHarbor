---
comet_change: storage-dashboard-ux-refinement
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-14-storage-dashboard-ux-refinement
status: final
---

# 存储仪表盘 UX 精炼 — 技术设计文档

## 1. 上下文

存储仪表盘第一轮重构（`storage-dashboard-redesign`）已完成，引入了 4 Tab 布局、recharts 图表、实时文件遍历统计、每日快照采集。实际使用中暴露出布局稀疏、组件错位、API 响应慢等问题。

**已有基础设施（来自上一轮重构）**：
- `storage_snapshots` 表（`m20250909_storage_snapshots` 迁移）：含 dock_id, snapshot_date, dock_path_size, sync_items_size, source_size, release_size, files_count, sync_items_count, created_at + 唯一索引
- `GET /api/stats/storage-trend` 端点（`stats.rs:326`）：已从 `storage_snapshots` 表读取趋势数据
- `sync_items.storage_size` 字段（`m20250908` 迁移）：同步项大小
- `useContainerWidth` hook（`StorageStatsView.tsx:26-48`）：通过 ResizeObserver 获取容器宽度
- 30s TTL 内存缓存（`AppState.storage_stats_cache` / `storage_overview_cache`）
- `walkdir::WalkDir` 替代 `std::fs::read_dir`（`paths.rs` `count_files_and_size_unbounded`）
- `tokio::join!` + `spawn_blocking` 并行 I/O

**当前问题**：
- 4 Tab 信息密度不均（趋势 Tab 仅 1 个图表，60% 空白）
- 甜甜圈中心浮动（`.ss-donut-wrapper` 已有 `position: relative`，但新增图表容器可能缺失）
- 分布图 `ResponsiveContainer` 使用固定 `width={160}` 硬编码，无法自适应容器宽度
- 渡口卡片 2 栏奇数留白
- API 响应 4-5s（首次，实时遍历 21K 文件）
- 下钻页面无数据 + Tab 切换不重置状态
- 平台分布仅显示总占用（单维饼图）

### 关键代码位置

| 组件 | 文件 | 行数 | 关键位置 |
|------|------|------|---------|
| 前端存储统计 | `frontend/src/components/StorageStatsView.tsx` | 1193 | 4 Tab 定义 1180-1185; OverviewTab 182-490; TrendTab 492-664; PlatformTab 666-841; RankingTab 843-1016; useContainerWidth 26-48; drillDownDock 1112 |
| 存储统计 API | `crates/server/src/routes/stats.rs` | 558 | get_storage_stats; get_storage_overview; get_storage_trend:326 |
| AppState | `crates/server/src/state.rs` | 406 | storage_stats_cache; storage_overview_cache |
| 文件遍历 | `crates/core/src/paths.rs` | 748 | count_files_and_size_unbounded |
| 任务管理器 | `crates/core/src/task_manager.rs` | 2047 | execute_sync_phases:852-1085; update_status:1081; run_sync_worker:692-850; execute_release_phases:1855-1939 |
| 磁盘使用 | `crates/server/src/routes/disk_usage.rs` | 237 | JoinSet 并行 dock 扫描 |
| 路由注册 | `crates/server/src/routes/mod.rs` | ~140 | /api/stats/storage, /api/stats/storage-overview, /api/stats/storage-trend:136 |
| DB 迁移 | `crates/core/src/db/migration/` | — | m20250909_storage_snapshots.rs（已有）; 需新增 docks 表迁移 |
| Dock 实体 | `crates/core/src/db/entity/dock.rs` | ~15 | 8 字段，无 path_size |
| SyncItem 实体 | `crates/core/src/db/entity/sync_item.rs` | ~29 | storage_size: i64（已有） |
| 前端 i18n | `frontend/src/i18n.ts` | ~900 | en/zh 键值对 |
| 前端样式 | `frontend/src/styles/theme.css` | — | .ss-donut-wrapper, .ss-dock-grid 等 |

## 2. 目标 / 非目标

**目标**：
- 合并 4 Tab 为 2 Tab（总览 + 趋势），提高信息密度
- 修复所有组件错位（甜甜圈中心浮动、分布图宽度 0）
- API 响应 <1s（DB 预计算），缓存命中 <50ms
- 平台分布从单维饼图改为多维堆叠柱状图
- 提供 30 天模拟趋势数据（独立脚本插入 DB，业务代码零 fake）
- 修复下钻无数据 + Tab 切换不重置
- 总览 Tab 布局：宏观→微观，渡口列表后移，路径/分区信息展示
- 趋势 Tab：双面积图 + 范围选择器 + 绝对值明细

**非目标**：
- 不重写 StorageStatsView 组件，在现有基础上增量修改
- 不引入新图表库（继续使用 recharts + 手写 SVG）
- 不修改同步引擎核心逻辑，仅在完成回调中添加预计算触发
- 不在业务代码中引入 fake/模拟逻辑

## 3. 架构决策

### D1: Tab 合并 4→2（总览 + 趋势）

将概览/平台/排行 3 Tab 合并为"总览"Tab，趋势 Tab 保留。合并后总览 Tab 包含 6 个 section，信息密度适中。

### D2: 渡口卡片单栏列表式

从 2 栏正方形网格改为单栏自适应列表式卡片，宽度填满容器，消除奇数留白。

### D3: useContainerWidth 统一宽度

所有 recharts 图表统一使用 `useContainerWidth` hook，弃用 `ResponsiveContainer width={160}` 硬编码模式。

### D4: position: relative 容器

所有包含绝对定位子元素的图表容器设置 `position: relative`。`.ss-donut-wrapper` 已在 `theme.css:1137` 设置，其他新增图表容器需补充。

### D5: DB 预计算 + 3 触发 + 同步阻塞回退

`docks` 表新增 `path_size`（BIGINT NULL）和 `path_files_count`（BIGINT NULL）。三个触发时机：
1. 同步任务完成时 → 复用 `task_manager.rs:1075` 已有 `count_files_and_size_unbounded` 调用结果（当前丢弃 file_count，改为同时获取），调用 `DockRepository::update_path_size` 写入 DB
2. 用户新建 dock 时 → `tokio::spawn` 异步计算，不阻塞 API
3. 用户修改 dock 路径时 → 异步计算

`source_size` 和 `release_size` 从 `sync_items.storage_size` 按 `item_type` 聚合获取，无需文件遍历。

API 优先读 DB，NULL/0 时同步阻塞回退遍历 + 加载指示，响应含 `data_source: "db" | "fallback"`。

**实现位置**：
- 同步完成回调：`task_manager.rs` `execute_sync_phases`（1081 行 `update_status` 后）
- 新建 dock：dock 创建 API（`routes/docks.rs`）
- 修改路径：dock 更新 API（`routes/docks.rs`）
- stats API：`stats.rs` `get_storage_stats` / `get_storage_overview`

### D6: 平台分布堆叠柱状图

从饼图改为 BarChart + stacked，每个平台一根柱子，分两段颜色显示 source_size 和 release_size。

### D7: 独立脚本生成模拟趋势数据

**关键发现**：`storage_snapshots` 表和 `GET /api/stats/storage-trend` 端点已存在！无需新增 DB 表或 API。

仅需编写独立脚本 `scripts/generate-mock-trend.rs`：
- 读取当前真实存储数据作为基准
- 为**每个 dock**（dock_id = 具体 ID）和**全局**（dock_id = NULL）各生成 30 天记录
- 向前 30 天按每日 0.5%-2% 随机增长率递减
- 随机插入 2-3 个异常点
- 支持 `--seed` 参数确保可复现
- 使用 `INSERT OR REPLACE` 或先清除旧数据避免唯一索引冲突
- 不编译进业务二进制，脚本 `Cargo.toml` 单独添加 `rand` 依赖

### D8: Tab 切换重置下钻

切换 Tab 时清空 `selectedDockId`，切回时显示默认列表视图。

### D9: 布局顺序宏观→微观

总览 Tab 6 section 顺序：磁盘概览→关键统计→缓存/程序数据→平台分布→Top-5 仓库→渡口列表（后移）。

### D10: 路径与分区信息展示

磁盘概览不显示路径（整盘存储）；缓存/程序/渡口显示路径和占同分区比例。

### D11: 关键统计隐式分组

上下排列分计数（渡口/仓库/同步项）和计量（总大小/缓存/程序数据），不写组标签。磁盘概览与关键统计宽度不对称（2:3）。

### D12: 趋势 Tab 双面积图 + 范围选择器

- 顶部范围选择器（全局/按渡口 + 二级下拉），"按仓库"因 `storage_snapshots` 表无 `repo_id` 字段暂不支持，置灰或隐藏
- 双面积图：存储大小趋势（路径+源码+制品多系列）、数量趋势（文件+同步项多系列）
- 增长率摘要用绝对值
- 每日明细表含增长绝对值、文件增长列，带单位

### D13: 全局统一圆角

所有矩形/条形元素统一 `--radius-sm`（6px）圆角。

## 4. 实现方案

### 4.1 DB Migration（Task Group 1）

仅需 1 个新迁移：`m20260910_dock_path_size.rs`
- `docks` 表新增 `path_size`（BIGINT NULL）和 `path_files_count`（BIGINT NULL）
- 更新 `Dock` entity 添加对应字段
- `storage_snapshots` 表已存在，无需迁移

### 4.2 后端 DB 预计算（Task Group 2）

**同步完成回调**（`task_manager.rs:1075`）：
```
// 复用已有调用（当前使用 (_, size) 丢弃 file_count）
let (files, size) = tokio::task::spawn_blocking(move || {
    crate::paths::count_files_and_size_unbounded(&scan_dir)
}).await.unwrap_or((0, 0));
// 写入 dock 的 path_size 和 path_files_count
dock_db.update_path_size(dock_id, size, files).await;
```

**新建/修改 dock**（`routes/docks.rs`）：
```
// dock 创建/修改 API 返回后
tokio::spawn(async move {
    let (files, size) = paths::count_files_and_size_unbounded(&path);
    dock_db.update_path_size(dock_id, size, files).await;
});
```

**stats API**（`stats.rs`）：
```
// 优先读 DB
let path_size = dock.path_size.unwrap_or(0);
if path_size == 0 {
    // 同步阻塞回退
    let (files, size) = paths::count_files_and_size_unbounded(&dock.root_path);
    // 写入 DB
    dock_db.update_path_size(dock.id, size, files).await;
    response.data_source = "fallback";
} else {
    response.data_source = "db";
}
```

### 4.3 趋势数据脚本（Task Group 3）

**已有**：`storage_snapshots` 表 + `GET /api/stats/storage-trend` API。

**新增**：`scripts/generate-mock-trend.rs`（独立二进制，不编译进 server）
- 读取 `docks` 表获取当前 path_size
- 用 `rand::thread_rng` + `--seed` 参数生成 30 天递减数据
- INSERT INTO `storage_snapshots`
- 脚本在 `Cargo.toml` 中配置为 `[[bin]]` 独立 target

### 4.4 前端 Tab 合并与布局（Task Group 4）

- 4 Tab → 2 Tab：移除 platform/ranking tab，内容合并到 overview
- 6 section 按顺序排列
- 渡口列表后移 + Top-N 折叠
- 路径显示（缓存/程序/渡口）
- Tab 切换重置 drillDownDock
- 磁盘概览/关键统计宽度不对称（CSS grid 2fr 3fr）
- 统计隐式分组（上下排列，无标签）

### 4.5 前端图表修复（Task Group 5）

- 所有图表用 `useContainerWidth`，移除 `ResponsiveContainer width={160}` 硬编码
- `.ss-donut-wrapper` 已有 `position: relative`（`theme.css:1137`），新增图表容器需补充
- 平台分布改 BarChart stacked
- 全局统一 `--radius-sm` 圆角

### 4.6 前端趋势 Tab + 密度（Task Group 6）

- 范围选择器（全局/按渡口，"按仓库"置灰）
- 双面积图（recharts AreaChart 多系列）
- 增长率摘要用绝对值
- 每日明细表增加绝对值/文件增长列
- "模拟数据"标签
- 小卡片 2-3 列网格

## 5. 风险与缓解

| 风险 | 缓解 |
|------|------|
| DB 字段与实际不一致 | "刷新"按钮触发实时遍历 |
| Tab 合并后页面过长 | section 分隔 + 渡口 Top-N 折叠 |
| 模拟数据误导 | 趋势 Tab "模拟数据"标签 |
| 回退遍历阻塞 | 3 触发时机确保极少回退；加载指示 |
| 脚本数据不可复现 | `--seed` 参数 |
| 脚本 INSERT 冲突唯一索引 | `INSERT OR REPLACE` 或先清除旧数据 |
| "查看全部"链接无目标 | 内联展开全部仓库列表，不跳转独立 Tab |
| 下钻无数据 | 空状态提示"暂无同步项数据" |
| 按仓库趋势不支持 | 范围选择器"按仓库"置灰，仅支持全局/按渡口 |
| rand 依赖缺失 | 脚本单独 `[[bin]]` target + 独立 `Cargo.toml` 添加 rand |

## 6. 验证计划

1. `cargo build` + `npm run build` 无错误
2. 运行 `scripts/generate-mock-trend --seed 42`，验证 DB 有 30×(dock数+1) 条快照（每 dock + 全局各 30 条）
3. `GET /api/stats/storage-trend?days=30` 返回 30 个数据点
4. `GET /api/stats/storage` 首次 <1s，30s 内二次 <50ms，`data_source` 正确
5. 前端 2 Tab、6 section 顺序、渡口后移 + Top-N + 路径、图表正确、下钻重置 + 空状态、堆叠柱状图、趋势 Tab 双面积图 + 范围选择器（"按仓库"置灰）+ "模拟数据"标签、"查看全部"内联展开、"刷新"按钮、i18n 翻译完整、全局统一圆角
