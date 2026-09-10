# Brainstorm Summary

- Change: storage-space-analysis
- Date: 2026-09-08

## 确认的技术方案

### 1. DB Migration + Sync Engine
- `sync_items` 表新增 `storage_size` 列（i64, 默认 0）
- Migration 文件：`m20250908_storage_size.rs`，遵循 `m20250904_dirty.rs` 模式
- 修改 `SyncItemRepo::update_status()` 接受 `storage_size: Option<i64>` 参数
- `execute_sync_phases()` 成功路径：用 `resolve_dest_path` + `count_files_and_size_unbounded` 计算大小，传给 `update_status`
- `run_sync_worker()` 失败路径：同样计算大小并传给 `update_status`
- 文件系统扫描使用 `spawn_blocking`（与 stats.rs 一致）

### 2. 列表端点 + 存储分析 API
- `GET /api/sync-items`：SeaORM `.order_by(StorageSize)` + `.filter(StorageSize.between(min, max))`
- `GET /api/docks`：两查询（实体 + 聚合）+ Rust 合并 + 客户端排序/筛选；新 DTO `DockListItem`
- `GET /api/repositories`：同上模式；新 DTO `RepositoryListItem`
- `GET /api/stats/storage-analysis`：raw SQL GROUP BY + CASE WHEN 分 source/release
  - group_by=dock/repository/dock_repository
  - dock_id 过滤

### 3. 统计端点增强
- `GET /api/stats/storage`：增加 DB 聚合查询获取 source_size/release_size/source_count/release_count
- `total_size`（文件系统遍历）与 `source_size+release_size`（DB 聚合）语义不同，UI 标注区分
- 增加 `scanned_at` 时间戳

### 4. 前端
- Dock 列表：增强 StorageStatsView 的 per-dock 卡片（不新建页面）
- 预设区间筛选按钮：[全部] [<100MB] [100MB-1GB] [1GB-10GB] [>10GB]
- formatSize() 提取到 `frontend/src/utils/format.ts`
- 修复 expandedDock bug（展开时显示 per-sync-item 统计）
- 所有新文案添加 i18n 键（en/zh）
- 数据来源标注：total_size 标"文件系统实际占用"，source_size+release_size 标"已跟踪同步项占用"
- RepositoryView 仓库/同步项列表增加大小列和排序/筛选

### 5. 测试策略
- 后端单元测试：migration、sync engine、API 端点
- 集成测试 Round 1（API）：`tests/integration/api/storage-space-analysis/`
- 集成测试 Round 2（浏览器）：`tests/integration/browser/storage-space-analysis/`
- 测试报告：`tests/reports/storage-space-analysis/`

## 关键取舍与风险

- **storage_size 可能过时**：同步后立即更新，可接受。未来功能开关关闭时数据会过时，重新打开后提供"全部重扫"端点
- **首次部署 storage_size 全为 0**：不提供回填脚本，下次同步自然更新
- **total_size 与 source_size+release_size 不一致**：前者是文件系统遍历（含孤立文件），后者是 DB 聚合（仅已跟踪项）。UI 标注区分，差值为"未跟踪/孤立文件占用"
- **dock/repo 列表用两查询+Rust 合并**：dock/repo 数量小（<100），性能足够，代码更简单

## 测试策略

- cargo test（后端单元 + 集成）
- npm run build（前端编译）
- 2 轮集成测试（API + 浏览器操作）
- 测试报告按 change 分组存放

## Spec Patch

无。设计确认与 OpenSpec delta spec 一致，无需回写。
