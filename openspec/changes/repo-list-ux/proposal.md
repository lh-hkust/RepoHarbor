## Why

仓库列表页是用户管理同步仓库的主入口，但当前体验存在明显不足：表格仅 4 列（仓库/渡口/大小/操作），缺乏同步状态和同步项数等关键信息；无排序和筛选能力；删除操作仅删数据库行不级联清理；无暂停调度能力。用户需要多次跳转才能了解仓库的同步健康度，且误删后无法恢复。本 change 优化仓库列表的信息密度、交互效率和操作安全性。

## What Changes

- 仓库列表表格从 4 列扩展为 5 列：仓库（平台 badge + 名称 + owner + 同步项数）| 渡口 | 同步状态 | 大小 | 操作
- 仓库名、同步状态、大小三个单元格成为热区，点击触发 Popover 详情（同步历史 / 大小明细）或打开抽屉
- 操作按钮改为 hover 显示，包含 3 个按钮：立即同步/停止 + 暂停调度/恢复 + 删除
- 新增 `paused` 字段到 SyncItem，支持永久暂停仓库同步调度（保留本地文件，可检索，不再增量）
- 删除操作增加确认弹窗 + 影响范围预览（级联删除 sync_items、sync_tasks、dock_repository 关联、本地文件）
- 后端 RepositoryListItem 响应增加聚合字段：`sync_item_count`、`dock_names`、`aggregated_status`、`has_dirty_items`
- 新增 `GET /api/repositories/:id/delete-preview` 端点返回删除影响范围
- 增强 `DELETE /api/repositories/:id` 执行级联删除

## Capabilities

### New Capabilities

- `repo-list-ux`: 仓库列表页的展示与交互行为——表格列布局、热区点击、操作按钮、删除确认流程

### Modified Capabilities

- `rest-api`: RepositoryListItem 响应增加聚合字段（sync_item_count、dock_names、aggregated_status、has_dirty_items）；新增 delete-preview 端点；增强 delete 级联删除
- `sync-item-management`: SyncItem 新增 `paused` 布尔字段，支持永久暂停/恢复同步调度

## Impact

- **前端**：`RepositoryView.tsx` 拆分为 RepoToolbar / RepoTable / RepoRow / StatusPopover / SizePopover / RepoDeleteModal 组件
- **后端**：`crates/server/src/routes/repositories.rs` 增强 list 和 delete 逻辑；`crates/core/src/models.rs` 扩展 RepositoryListItem 和 SyncItem 模型
- **数据库**：sync_items 表新增 `paused` 列（BOOLEAN DEFAULT FALSE）
- **i18n**：新增仓库列表相关翻译键
