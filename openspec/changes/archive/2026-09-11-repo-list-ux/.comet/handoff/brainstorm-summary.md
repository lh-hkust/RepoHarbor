# Brainstorm Summary

- Change: repo-list-ux
- Date: 2026-09-10

## 确认的技术方案

### 架构：组件拆分
RepositoryView.tsx（783行）拆分为 6 个子组件：RepoToolbar / RepoTable / RepoRow / StatusPopover / SizePopover / RepoDeleteModal。

### 表格：5 列 + 3 热区
- 列：仓库（平台badge+名+owner+同步项数）| 渡口 | 同步状态 | 大小 | 操作
- 热区：仓库名→抽屉、状态→Popover同步历史、大小→Popover大小明细
- Popover 采用懒加载 + 组件内缓存

### 操作按钮：3 按钮 hover 显示
- 立即同步/停止（根据同步状态切换）
- 暂停调度/恢复（批量设置 sync_items.paused）
- 删除（确认弹窗 + 影响范围预览 → 级联删除）

### 后端改动
- RepositoryListItem 增加 4 聚合字段：sync_item_count、dock_names、aggregated_status、has_dirty_items
- SyncItem 新增 paused 布尔字段
- 新增 GET /api/repositories/:id/delete-preview 端点
- 增强 DELETE /api/repositories/:id 级联删除

## 关键取舍与风险

- 后端聚合查询 vs 前端 N+1 → 选后端聚合（性能优先）
- Popover 缓存可能过时 → 关闭后清除缓存
- 删除本地文件不可恢复 → delete-preview 提前展示影响范围
- paused 在 SyncItem 级而非 Repository 级 → 粒度更细，复用现有 PATCH 端点

## 测试策略

- 后端：cargo test 验证聚合查询、delete-preview、级联删除
- 前端：组件单元测试 + 集成测试（列表渲染、热区交互、操作按钮、删除流程）
- E2E：暂停调度后调度器不创建新任务、删除后关联数据全部清除

## Spec Patch

无。OpenSpec delta specs 已包含所有验收场景。
