# 仓库列表页第二轮审视缺陷报告

> 审视日期: 2026-09-14  
> 审视范围: `RepositoryView.tsx`, `RepoRow.tsx`, `RepoTable.tsx`, `RepoToolbar.tsx`, `StatusPopover.tsx`, `SizePopover.tsx`, `RepoDeleteModal.tsx`, `theme.css`  
> 审视视角: UI/UX + 数据流  
> 对照基准: `openspec/specs/repo-list-ux/spec.md` + mockup 设计稿

---

## 汇总

| 优先级 | 数量 |
|--------|------|
| P0     | 0    |
| P1     | 7    |
| P2     | 17   |
| P3     | 9    |
| **合计** | **33** |

---

## P1 — 必须修复（7 个）

### REPO-UI-1 | Missing CSS: `drawer-info-grid`
- **文件**: `RepositoryView.tsx:647` / `theme.css`
- **根因**: drawer 信息区使用 `className="drawer-info-grid"` 但 theme.css 中未定义该类，导致信息行不形成网格布局，标签与值不对齐
- **修复方案**: 在 theme.css 中添加 `.drawer-info-grid` 类，使用 `display: grid; grid-template-columns: auto 1fr; gap: var(--space-2) var(--space-4);`

### REPO-UI-2 | Missing CSS: `drawer-info-label`
- **文件**: `RepositoryView.tsx:649-667` / `theme.css`
- **根因**: 每个信息行的标签使用 `className="drawer-info-label"` 但未定义，标签无颜色/字重区分
- **修复方案**: 在 theme.css 中添加 `.drawer-info-label` 类，设置 `color: var(--text-secondary); font-weight: 500;`

### REPO-UI-6 | Accessibility: 操作按钮无 aria-label
- **文件**: `RepoRow.tsx:129-167`
- **根因**: 同步/暂停/移动/删除按钮使用 Unicode 符号（⏸ ▶ 📁 🗑）作为唯一文本，屏幕阅读器无法识别
- **修复方案**: 为每个按钮添加 `aria-label={t('sync')}` / `aria-label={t('pause')}` 等

### REPO-UI-11 | Responsive: 无 @media 响应式规则
- **文件**: `theme.css` (repo-list 相关类)
- **根因**: 仓库列表页所有组件无 `@media` 响应式规则，窄屏（<768px）时表格溢出、drawer 全宽覆盖、操作按钮重叠
- **修复方案**: 添加 `@media (max-width: 768px)` 规则，调整 `.repo-table` 横向滚动、`.repo-drawer` 全宽、`.repo-actions` 始终可见

### REPO-DATA-1 | Dead Code: `allSyncItems` fetch
- **文件**: `RepositoryView.tsx:49-54, 586-598`
- **根因**: `fetchIdRef` 模式获取全量 sync items，但 `has_active_tasks` 和 `all_paused` 已在 RepositoryListItem 中定义，fallback 永不执行，产生不必要的网络请求
- **修复方案**: 删除 `allSyncItems` state 和 `fetchAllSyncItems` 函数

### REPO-DATA-3 | Positioning: Popover 滚动时位置不更新
- **文件**: `StatusPopover.tsx:32-46`, `SizePopover.tsx:33-47`
- **根因**: positioning effect 依赖数组为 `[anchorRef]`，但 `anchorRef` 是 ref 对象不会变化，导致滚动时 popover 位置不更新
- **修复方案**: 添加 `scroll` 事件监听器重新计算位置，或使用 `useLayoutEffect` + `ResizeObserver`

### REPO-DATA-4 | Error Handling: Sync 失败后 item 卡在 syncing 状态
- **文件**: `RepositoryView.tsx:200-204`
- **根因**: `handleSyncError` 只设置 `syncError` 消息，但不重置 item 状态为 `idle`，导致 item 永久显示 syncing 旋转图标
- **修复方案**: 在 error handler 中将失败 item 状态重置为 `idle`

---

## P2 — 应该修复（17 个）

### REPO-UI-3 | Missing CSS: `justify-between`
- **文件**: `RepositoryView.tsx` / `theme.css`
- **根因**: 使用 `className="justify-between"` 但 theme.css 中未定义该工具类
- **修复方案**: 添加 `.justify-between { justify-content: space-between; }` 或改用内联样式

### REPO-UI-4 | Missing CSS: `sort-header`
- **文件**: `RepoTable.tsx:39,46` / `theme.css`
- **根因**: 排序表头使用 `className="sort-header"` 但未定义，无视觉反馈
- **修复方案**: 添加 `.sort-header` 类，包含 cursor: pointer 和 hover/active 样式

### REPO-UI-7 | Accessibility: hot-zone 无 keyboard access
- **文件**: `RepoRow.tsx:61,84,107`
- **根因**: 点击区域使用 `<td onclick>` 但无 `tabindex` 和 `onKeyDown`，键盘用户无法操作
- **修复方案**: 添加 `tabindex={0}` 和 `onKeyDown` 处理 Enter/Space

### REPO-UI-8 | Accessibility: drawer close 按钮无 aria-label
- **文件**: `RepositoryView.tsx`
- **根因**: drawer 关闭按钮使用 "×" 符号无 aria-label
- **修复方案**: 添加 `aria-label={t('close')}`

### REPO-UI-9 | UX: StatusPopover 原始时间戳
- **文件**: `StatusPopover.tsx:88`
- **根因**: `last_synced_at` 直接显示 ISO 8601 格式（如 `2026-09-12T08:30:00Z`），用户不可读
- **修复方案**: 使用 `formatDateTime` 工具函数格式化为相对时间或本地格式

### REPO-UI-10 | UX: move menu 布局偏移
- **文件**: `RepoRow.tsx`
- **根因**: 点击"移动"按钮时弹出菜单导致表格行高度变化，布局偏移
- **修复方案**: 使用 `position: absolute` 定位菜单，避免影响布局流

### REPO-UI-12 | Layout: Docks 行在 grid 外部
- **文件**: `RepositoryView.tsx:665-670`
- **根因**: Docks 信息行在 `drawer-info-grid` 容器外部，与其他信息行不对齐
- **修复方案**: 将 Docks 行移入 `drawer-info-grid` 容器内

### REPO-UI-13 | UX: 触屏设备操作按钮不可见
- **文件**: `theme.css` (`.repo-actions`)
- **根因**: `.repo-actions` 使用 `opacity: 0` + `tr:hover .repo-actions { opacity: 1 }`，触屏设备无 hover 状态
- **修复方案**: 添加 `@media (hover: none)` 规则使操作按钮始终可见

### REPO-UI-15 | Spec Violation: SizePopover 缺少占比百分比
- **文件**: `SizePopover.tsx:80-87`
- **根因**: spec 要求 Size Popover 显示"名称 + 大小 + 占比"，但实现缺少占比百分比
- **修复方案**: 计算每个 item 的 `size / total_size * 100` 并显示

### REPO-UI-18 | Accessibility: drawer 无 role=dialog
- **文件**: `RepositoryView.tsx`
- **根因**: drawer 使用 `<div>` 无 `role="dialog"` 和 `aria-modal`，屏幕阅读器不识别为对话框
- **修复方案**: 添加 `role="dialog" aria-modal="true" aria-label={t('repo_details')}`

### REPO-DATA-2 | Cache: 失效缺少 total_size
- **文件**: `RepoRow.tsx:34`
- **根因**: `useEffect` 依赖数组为 `[repo.id, repo.aggregated_status, repo.sync_item_count]`，缺少 `repo.total_size`，同步后大小变化不触发缓存刷新
- **修复方案**: 添加 `repo.total_size` 到依赖数组

### REPO-DATA-5 | Error Handling: fetch 失败显示 "No items"
- **文件**: `StatusPopover.tsx:28`, `SizePopover.tsx`
- **根因**: fetch 失败时 `items` 为 null，显示 "No sync items" 而非错误信息
- **修复方案**: 区分 `loading` / `error` / `empty` 三种状态

### REPO-DATA-6 | Safety: 删除预览失败后仍允许删除
- **文件**: `RepoDeleteModal.tsx:27`
- **根因**: preview fetch 失败时 `preview` 为 null，但删除按钮仍可用，用户可能在不知情下删除
- **修复方案**: preview 为 null 时禁用删除按钮

### REPO-DATA-7 | Performance: handleCancel 暴力轮询 6 次
- **文件**: `RepositoryView.tsx:417-421`
- **根因**: 取消同步后使用 `setInterval` 轮询 6 次 refreshSyncItems，而非依赖 EventSource 推送
- **修复方案**: 使用 EventSource 的 task_cancelled 事件替代轮询

### REPO-DATA-8 | Race Condition: EventSource onerror 竞态
- **文件**: `RepositoryView.tsx:150-207`
- **根因**: EventSource `onerror` 与 `onmessage(task_completed)` 之间存在竞态，可能先收到 error 再收到完成消息
- **修复方案**: 添加 debounce 或使用 `readyState` 检查

### REPO-DATA-9 | Stale Data: drawer syncItems 同步后过期
- **文件**: `RepositoryView.tsx`
- **根因**: drawer 打开后 fetch syncItems，但同步完成后不刷新，显示过期数据
- **修复方案**: 同步完成后重新 fetch 或从 EventSource 消息更新

### REPO-DATA-10 | Logic: results.forEach 索引映射假设
- **文件**: `RepositoryView.tsx:150-207`
- **根因**: `results.forEach((result, index) => { setSyncItemState(prev => prev.map((item, i) => i === index ? ... })) })` 假设 results 和 syncItems 数组顺序一致
- **修复方案**: 使用 `item.id` 匹配而非索引

### REPO-DATA-11 | Memory Leak: 快速点击 Sync 两次导致 EventSource 泄漏
- **文件**: `RepositoryView.tsx`
- **根因**: 快速点击 Sync 两次，第一次的 EventSource 未关闭就创建第二个
- **修复方案**: 创建新 EventSource 前关闭旧的

---

## P3 — 建议修复（9 个）

### REPO-UI-5 | Missing CSS: Tailwind 工具类
- **文件**: `RepositoryView.tsx` 多处
- **根因**: 使用 `className="flex items-center gap-2"` 等 Tailwind 类但项目未集成 Tailwind
- **修复方案**: 替换为 theme.css 中定义的等价类

### REPO-UI-14 | Animation: popover 初始即渲染
- **文件**: `StatusPopover.tsx:72`, `SizePopover.tsx`
- **根因**: `className="popover open"` 初始即渲染，CSS transition 不触发
- **修复方案**: 使用两阶段渲染：先渲染 `popover` 再在下一帧添加 `open`

### REPO-UI-16 | Cache: 缺少 total_size
- **文件**: `RepoRow.tsx:34`
- **根因**: 与 REPO-DATA-2 相同的依赖数组问题
- **修复方案**: 同 REPO-DATA-2

### REPO-UI-17 | Layout: padding 不一致
- **文件**: `RepositoryView.tsx:680`
- **根因**: toolbar 使用 inline padding 与 header/card 不一致
- **修复方案**: 统一使用 CSS 变量 `--space-*`

### REPO-UI-19 | Accessibility: tr 无 keyboard focus
- **文件**: `RepoTable.tsx`
- **根因**: `<tr onclick>` 无 `tabindex` 和 `onKeyDown`
- **修复方案**: 添加 `tabindex={0}` 和 `onKeyDown`

### REPO-UI-20 | Accessibility: last_synced_at label+value 未分组
- **文件**: `StatusPopover.tsx`
- **根因**: 时间戳的标签和值未用 `<group>` 或 `aria-labelledby` 关联
- **修复方案**: 使用 `<div role="group" aria-label={t('last_synced')}>`

### REPO-DATA-12 | Key: itemId || '' 
- **文件**: `RepositoryView.tsx`
- **根因**: `key={item.id || ''}` 使用空字符串作为 fallback key，可能冲突
- **修复方案**: 使用 `key={item.id || \`item-\${index}\`}`

### REPO-DATA-13 | Error Handling: 静默吞错
- **文件**: `RepositoryView.tsx` 多处
- **根因**: 多个 `.catch(() => {})` 静默吞掉错误
- **修复方案**: 至少 `console.error` 或设置 error state

---

## 修复优先级建议

### 第一批（P1 全部 + 高影响 P2）— 预计 13 个问题
1. REPO-UI-1: 添加 `.drawer-info-grid` CSS
2. REPO-UI-2: 添加 `.drawer-info-label` CSS
3. REPO-UI-3: 添加 `.justify-between` CSS
4. REPO-UI-4: 添加 `.sort-header` CSS
5. REPO-UI-6: 操作按钮 aria-label
6. REPO-UI-8: drawer close 按钮 aria-label
7. REPO-UI-11: 响应式 @media 规则
8. REPO-UI-13: 触屏设备操作按钮可见
9. REPO-UI-15: SizePopover 占比百分比
10. REPO-UI-18: drawer role=dialog
11. REPO-DATA-1: 删除 allSyncItems 死代码
12. REPO-DATA-3: Popover 滚动定位
13. REPO-DATA-4: Sync 失败重置 item 状态

### 第二批（剩余 P2）— 预计 9 个问题
14. REPO-UI-7: hot-zone keyboard access
15. REPO-UI-9: 时间戳格式化
16. REPO-UI-10: move menu 布局
17. REPO-UI-12: Docks 行移入 grid
18. REPO-DATA-2: cache 失效加 total_size
19. REPO-DATA-5: fetch 失败错误提示
20. REPO-DATA-6: 删除预览失败禁用按钮
21. REPO-DATA-7: 取消轮询改 EventSource
22. REPO-DATA-8: EventSource 竞态
23. REPO-DATA-9: drawer 数据刷新
24. REPO-DATA-10: 索引映射改 ID 匹配
25. REPO-DATA-11: EventSource 泄漏

### 第三批（P3）— 预计 9 个问题
26-33: 按列表顺序修复
