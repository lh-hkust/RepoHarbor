# Proposal: 存储仪表盘性能优化与布局修复

## 问题描述

合并 main 分支后，存储仪表盘出现以下回归问题：

### 性能问题
1. `/api/stats/storage` 和 `/api/stats/storage-overview` 接口响应时间 >20 秒，远超 <1s 要求
2. 页面加载缓慢，图表和数据区块因等待 API 响应而长时间空白

### 布局问题（概览 Tab）
3. 饼图不显示（因 diskUsage 数据未及时返回）
4. 平台分布图表不显示（因 platformData 未及时返回）
5. 缓存目录区域样式退化为旧样式（一根宽进度条撑满区域）
6. 程序数据区块缺失（因 overview 数据未及时返回）
7. 渡口列表缺失（因 stats 数据未及时返回）

### 布局问题（趋势 Tab）
8. "按仓库" scope 选择器被禁用（`disabled: true`）
9. 每日明细表缺少列：增长率、状态（mockup 有 7 列，代码仅 5 列）
10. scope 选择器切换时页面宽度发生变化

## 根因分析

### 根因 1：合并时丢失后端性能优化代码
git stash@{0} 包含以下关键优化，在合并 main → 功能分支时被 stash 而未恢复：
- `crates/core/src/paths.rs`：`count_files_and_size_unbounded` 从递归 `std::fs::read_dir` 改为 `walkdir::WalkDir`（性能提升）
- `crates/server/src/routes/disk_usage.rs`：磁盘用量从顺序执行改为并行 `JoinSet`（性能提升）
- `crates/server/src/state.rs`：添加 `storage_stats_cache` 和 `storage_overview_cache` 缓存字段（API 响应缓存）

**已恢复**：stash 已 apply 到工作区，但 `stats.rs` 路由处理器尚未使用缓存字段。

### 根因 2：stats.rs 路由处理器缺少缓存逻辑
`get_storage_stats` 和 `get_storage_overview` 每次请求都重新扫描磁盘，未使用 `state.rs` 中已添加的缓存字段。

### 根因 3：stats.rs 路由处理器顺序处理渡口
`get_storage_stats` 中渡口循环（line 144）顺序执行 `spawn_blocking`，每个渡口等待前一个完成。

### 根因 4：前端 scope 选择器禁用了"按仓库"
`StorageStatsView.tsx` line 698：`{ label: 'storageTrendByRepo', value: 'repo', disabled: true }`

### 根因 5：前端每日明细表缺少列
Mockup v4 定义 7 列（日期、路径占用、增长绝对值、增长率、文件数、文件增长、状态），代码仅 5 列。

### 根因 6：前端 scope 选择器 CSS 导致宽度变化
scope 选择器区域在切换选项时，内容宽度变化导致页面布局抖动。

## 修复目标

1. API 响应 <1s（通过 30s 缓存 + 并行处理）
2. 概览 Tab 所有图表和区块正常显示
3. 趋势 Tab scope 选择器全部可用
4. 每日明细表列与 Mockup v4 一致
5. scope 选择器切换时页面宽度稳定
