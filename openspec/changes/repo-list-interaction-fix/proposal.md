## Why

仓库列表页白盒审视发现 8 类交互缺陷：后端 API 缺失 2 个聚合字段导致"停止"和"恢复"按钮永不显示；Popover 点击内部意外关闭；删除弹窗缺少 ARIA 语义；drawer 平台 badge 选择器不匹配；5 个 CSS 工具类未定义；硬编码英文字符串；execute 阶段 onerror 缺少进度清理。

## 根因分析

1. **后端缺失字段** — `RepositoryListItem` 结构体（`models.rs:27-42`）未定义 `has_active_tasks` 和 `all_paused` 字段，SQL 聚合查询也未计算。前端 `getHasActiveTasks()`/`getIsPaused()` 读取不存在的字段，`?? false` 兜底导致永远返回 false。
2. **Popover 冒泡** — `StatusPopover.tsx:99` 和 `SizePopover.tsx:90` 的 popover `<div>` 缺少 `onClick={e => e.stopPropagation()}`，click 事件冒泡到父 `<td>` 的 toggle handler 导致关闭。
3. **删除弹窗 ARIA** — `RepoDeleteModal.tsx:58` 缺少 `role="dialog" aria-modal="true"`。
4. **平台 badge 选择器** — `RepositoryView.tsx:641` 渲染 `platform-github`，CSS 选择器是 `.badge-platform.github`（无 `platform-` 前缀）。
5. **缺失 CSS 类** — `RepoDeleteModal.tsx` 使用 `.text-lg`、`.font-medium`、`.ml-4`、`.mt-3`、`.justify-end`，均未在 theme.css 定义。
6. **硬编码英文** — `RepositoryView.tsx:226` `'No active tasks'` 未走 i18n。
7. **execute onerror** — `RepositoryView.tsx:173-180` 的 onerror 回调未调用 `setTaskProgress` 清理，可能残留进度徽章。

## 修复目标

- 后端 `GET /api/repositories` 响应包含 `has_active_tasks` 和 `all_paused` 字段
- Popover 点击内部不关闭
- 删除弹窗有正确的 ARIA 语义
- drawer 平台 badge 显示正确颜色
- RepoDeleteModal 所有 CSS 类在 theme.css 中定义
- 所有用户可见文案走 i18n
- execute 阶段 onerror 正确清理进度状态
