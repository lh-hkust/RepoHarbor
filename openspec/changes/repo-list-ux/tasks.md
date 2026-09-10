## 1. 后端数据模型与数据库

- [ ] 1.1 在 sync_items 表新增 `paused` 列（BOOLEAN DEFAULT FALSE），验证数据库迁移脚本执行成功
- [ ] 1.2 在 `crates/core/src/models.rs` 中为 SyncItem 结构体新增 `paused: bool` 字段，验证 cargo check 通过
- [ ] 1.3 在 `crates/core/src/models.rs` 中为 RepositoryListItem 新增 `sync_item_count: i64`、`dock_names: Vec<String>`、`aggregated_status: String`、`has_dirty_items: bool` 字段，验证 cargo check 通过

## 2. 后端 API 端点

- [ ] 2.1 增强 `list_repositories` SQL 查询，通过 LEFT JOIN + GROUP BY 返回聚合字段，验证 GET /api/repositories 响应包含新字段
- [ ] 2.2 新增 `GET /api/repositories/:id/delete-preview` 端点，返回关联同步项列表、任务数量、本地文件路径列表，验证端点返回正确 JSON
- [ ] 2.3 增强 `DELETE /api/repositories/:id` 执行级联删除（sync_items → sync_tasks → dock_repository → repositories → 本地文件），验证删除后关联数据全部清除
- [ ] 2.4 在 `PATCH /api/items/:id` 中支持更新 `paused` 字段，验证暂停/恢复调度生效

## 3. 前端类型定义与 API

- [ ] 3.1 在 `frontend/src/domain.ts` 中为 RepositoryListItem 接口新增 `sync_item_count`、`dock_names`、`aggregated_status`、`has_dirty_items` 字段，为 SyncItem 接口新增 `paused` 字段，验证 tsc 编译通过
- [ ] 3.2 在 `frontend/src/api.ts` 中新增 `getDeletePreview(repoId)` 函数，验证类型检查通过
- [ ] 3.3 在 `frontend/src/api.ts` 中新增 `pauseSyncItem(id, paused)` 函数，验证类型检查通过

## 4. 前端组件拆分

- [ ] 4.1 创建 `RepoToolbar.tsx` 组件（渡口筛选下拉 + 搜索框），从 RepositoryView 提取工具栏逻辑，验证页面渲染正常
- [ ] 4.2 创建 `RepoTable.tsx` 组件（表格容器 + 列头排序），从 RepositoryView 提取表格逻辑，验证列表渲染正常
- [ ] 4.3 创建 `RepoRow.tsx` 组件（单行渲染 + 5 列 + hover 操作按钮 + 热区点击），验证行渲染和交互正常
- [ ] 4.4 创建 `StatusPopover.tsx` 组件（懒加载同步项状态列表），验证首次点击加载数据、缓存后再次打开不重复请求
- [ ] 4.5 创建 `SizePopover.tsx` 组件（懒加载同步项大小明细），验证首次点击加载数据、缓存后再次打开不重复请求
- [ ] 4.6 创建 `RepoDeleteModal.tsx` 组件（确认弹窗 + 影响范围预览），验证调用 delete-preview API 并展示影响范围
- [ ] 4.7 重构 `RepositoryView.tsx` 使用新子组件，移除内联逻辑，验证功能与拆分前一致

## 5. 前端操作按钮行为

- [ ] 5.1 实现"立即同步/停止"按钮逻辑：无任务时触发同步、有任务时取消同步，验证按钮状态随同步状态切换
- [ ] 5.2 实现"暂停调度/恢复"按钮逻辑：批量设置仓库所有同步项 paused=true/false，验证暂停后调度器不再创建新任务
- [ ] 5.3 实现"删除"按钮逻辑：打开 RepoDeleteModal → 确认后调用 DELETE API → 列表移除该行，验证删除流程完整

## 6. i18n

- [ ] 6.1 在 `frontend/src/i18n.ts` 中新增仓库列表相关翻译键（列名、操作按钮、删除确认弹窗文案），验证中英文翻译正确显示

## 7. 集成验证

- [ ] 7.1 验证仓库列表 5 列渲染正确，聚合字段数据准确
- [ ] 7.2 验证 3 个热区点击行为：仓库名→抽屉、状态→Popover、大小→Popover
- [ ] 7.3 验证 3 个操作按钮 hover 显示和行为正确
- [ ] 7.4 验证删除确认弹窗显示影响范围，确认删除后级联清理完整
- [ ] 7.5 验证暂停调度后调度器不创建新任务，恢复后恢复调度
- [ ] 7.6 验证前端构建无错误（npm run build）
- [ ] 7.7 验证后端编译无错误（cargo build）
