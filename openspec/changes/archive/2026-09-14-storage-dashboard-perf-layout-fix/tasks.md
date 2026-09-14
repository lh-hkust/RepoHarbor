# Tasks: 存储仪表盘性能优化与布局修复

## Task 1: 后端 API 缓存（stats.rs）
- [x] 恢复 stash 中的 state.rs 缓存字段（已完成）
- [x] 在 `get_storage_stats` 中添加 30s TTL 缓存逻辑
- [x] 在 `get_storage_overview` 中添加 30s TTL 缓存逻辑
- 验证：`cargo build` 通过

## Task 2: 后端并行处理（stats.rs）
- [x] 将 `get_storage_stats` 中渡口顺序循环改为并行 `JoinSet`
- [x] 将 `get_storage_overview` 中渡口计数改为并行
- 验证：`cargo build` 通过

## Task 3: 前端 scope 选择器修复（StorageStatsView.tsx）
- [x] 启用"按仓库" scope 选项（移除 `disabled: true`）
- [x] 添加 scope === 'repo' 时的仓库选择器 UI
- [x] 修复 scope 选择器切换时页面宽度变化（CSS）
- 验证：`npm run build` 通过

## Task 4: 前端每日明细表补全列（StorageStatsView.tsx）
- [x] 添加"增长率"列（`row.growth_rate`）
- [x] 添加"状态"列（异常标记）
- 验证：`npm run build` 通过

## Task 5: 重建并验证
- [x] `npm run build`（前端构建）
- [x] `cargo build`（后端构建，嵌入最新前端）
- [x] 启动服务器，浏览器验证所有问题已修复
- [x] API 响应时间 <1s（缓存后 0.21s）
