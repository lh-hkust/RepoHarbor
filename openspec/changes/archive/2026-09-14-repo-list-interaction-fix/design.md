## Context

仓库列表页经过两轮缺陷修复（`repo-list-ux-defects-fix` round 1 + round 2）后，白盒审视发现仍有 8 类交互缺陷。缺陷集中在后端聚合字段缺失和前端事件冒泡/CSS/ARIA/i18n 问题。

## 修复方案

### 1. 后端聚合字段补充

在 `crates/core/src/models.rs` 的 `RepositoryListItem` 结构体新增 `has_active_tasks: bool` 和 `all_paused: bool` 字段。

在 `crates/server/src/routes/repositories.rs` 的 `list_repositories` SQL 查询中：
- `has_active_tasks`：通过子查询检查 `sync_tasks` 表中该仓库关联的未完成任务（status='running'/'pending'）
- `all_paused`：通过 `sync_items` 表 `GROUP BY` 聚合 `BOOL_AND(paused)` 或 `MIN(paused::int) = 1`

### 2. Popover stopPropagation

在 `StatusPopover.tsx` 和 `SizePopover.tsx` 的 popover `<div>` 添加 `onClick={e => e.stopPropagation()}`。

### 3. 删除弹窗 ARIA

在 `RepoDeleteModal.tsx` 的 `<div className="modal">` 添加 `role="dialog" aria-modal="true" aria-label={t('confirmDelete')}`。

### 4. 平台 badge 选择器

在 `RepositoryView.tsx` drawer 中将 `platform-${repo.platform}` 改为直接 `repo.platform`，与 `RepoRow.tsx:74` 一致。

### 5. 缺失 CSS 类

在 `theme.css` 添加：
- `.text-lg { font-size: var(--font-size-lg); }`
- `.font-medium { font-weight: var(--font-weight-medium); }`
- `.ml-4 { margin-left: var(--space-4); }`
- `.mt-3 { margin-top: var(--space-3); }`
- `.justify-end { justify-content: flex-end; }`

### 6. 硬编码英文

将 `RepositoryView.tsx:226` 的 `'No active tasks'` 改为 `t('noActiveTasks')`，在 `i18n.ts` 添加对应翻译键。

### 7. execute onerror 清理

在 `RepositoryView.tsx` execute 阶段的 onerror 回调中添加 `setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; })`。

## Risks

- 后端 SQL 聚合查询新增子查询可能影响性能 → 仓库数量预期 < 100，影响可控
- `all_paused` 计算依赖 `sync_items` 表有记录 → 无 sync_items 的仓库 `all_paused` 应为 `false`（而非 `true`），需用 `COALESCE`
