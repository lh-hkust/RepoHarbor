## 1. 后端聚合字段

- [x] 1.1 在 `crates/core/src/models.rs` 的 `RepositoryListItem` 结构体新增 `has_active_tasks: bool` 和 `all_paused: bool` 字段，验证 cargo check 通过
- [x] 1.2 在 `crates/server/src/routes/repositories.rs` 的 `list_repositories` SQL 查询中新增 `has_active_tasks` 子查询（检查 sync_tasks 未完成任务），验证 API 返回该字段
- [x] 1.3 在 `crates/server/src/routes/repositories.rs` 的 `list_repositories` SQL 查询中新增 `all_paused` 聚合（COALESCE(BOOL_AND(paused), false)），验证 API 返回该字段
- [x] 1.4 验证 `cargo build` 通过

## 2. Popover 事件修复

- [x] 2.1 在 `frontend/src/components/StatusPopover.tsx` 的 popover `<div>` 添加 `onClick={e => e.stopPropagation()}`
- [x] 2.2 在 `frontend/src/components/SizePopover.tsx` 的 popover `<div>` 添加 `onClick={e => e.stopPropagation()}`

## 3. 删除弹窗 ARIA

- [x] 3.1 在 `frontend/src/components/RepoDeleteModal.tsx` 的 `<div className="modal">` 添加 `role="dialog" aria-modal="true" aria-label={t('confirmDelete')}`

## 4. 平台 badge 选择器修复

- [x] 4.1 在 `frontend/src/components/RepositoryView.tsx` drawer 中将 `platform-${repo.platform}` 改为 `repo.platform`

## 5. 缺失 CSS 类

- [x] 5.1 在 `frontend/src/styles/theme.css` 添加 `.text-lg`、`.font-medium`、`.ml-4`、`.mt-3`、`.justify-end` 工具类

## 6. 硬编码英文修复

- [x] 6.1 在 `frontend/src/i18n.ts` 添加 `noActiveTasks` 翻译键（中英文）
- [x] 6.2 在 `frontend/src/components/RepositoryView.tsx` 将 `'No active tasks'` 改为 `t('noActiveTasks')`

## 7. execute onerror 清理

- [x] 7.1 在 `frontend/src/components/RepositoryView.tsx` execute 阶段 onerror 回调添加 `setTaskProgress` 清理

## 8. 编译验证

- [x] 8.1 验证 `npx tsc --noEmit` 通过
- [x] 8.2 验证 `npx vite build` 通过
- [x] 8.3 验证 `cargo build` 通过
