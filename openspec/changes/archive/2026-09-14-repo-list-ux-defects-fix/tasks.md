# Tasks: repo-list-ux-defects-fix

## A. theme.css 设计系统类补全

- [x] A1. 添加 `.repo-actions { opacity: 0; transition: opacity var(--transition-fast); }` 基础类（非 inline），确保 `tr.repo-row:hover .repo-actions { opacity: 1; }` 规则生效（P0-3）
- [x] A2. 添加 `.popover { position: fixed; z-index: 50; opacity: 0; transform: translateY(-4px); transition: opacity var(--transition-fast), transform var(--transition-fast); pointer-events: none; background: var(--surface-1); border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg); }` 和 `.popover.open { opacity: 1; transform: translateY(0); pointer-events: auto; }`（P0-5, P1-16）
- [x] A3. 添加 `.popover-header { padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); font-size: var(--font-size-sm); font-weight: 600; color: var(--text-secondary); text-transform: uppercase; }`、`.popover-body { padding: var(--space-3) var(--space-4); max-height: 300px; overflow-y: auto; }`、`.popover-footer { padding: var(--space-3) var(--space-4); border-top: 1px solid var(--border); display: flex; justify-content: space-between; font-weight: 600; }`（P2-14）
- [x] A4. 添加 `.action-btn { width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-1); color: var(--text-secondary); cursor: pointer; transition: all var(--transition-fast); }`、`.action-btn:hover { border-color: var(--accent); color: var(--accent); background: var(--accent-subtle); }`、`.action-btn.action-delete:hover { border-color: #dc2626; color: #dc2626; background: #fee2e2; }`（P1-22）
- [x] A5. 添加 `.hot-zone { cursor: pointer; position: relative; }`、`.hot-zone-content { transition: color var(--transition-fast); }`、`.hot-zone:hover .hot-zone-content { color: var(--accent); }`（P1-18）
- [x] A6. 添加 `.badge-platform { text-transform: uppercase; letter-spacing: 0.3px; font-weight: 600; }` 和 `.badge-platform.github { background: #dbeafe; color: #2563eb; }`、`.badge-platform.gitlab { background: #ffedd5; color: #f97316; }`、`.badge-platform.gitee { background: #fee2e2; color: #dc2626; }`（P1-23）
- [x] A7. 添加 `.badge-type { font-size: var(--font-size-xs); padding: 2px 6px; border-radius: var(--radius-sm); font-weight: 500; }` 和 `.badge-type.source { background: #e0e7ff; color: #4338ca; }`、`.badge-type.release { background: #fef3c7; color: #92400e; }`（P1-2）
- [x] A8. 添加 `.badge-count { min-width: 18px; height: 18px; border-radius: 9px; display: inline-flex; align-items: center; justify-content: center; font-size: var(--font-size-xs); font-weight: 600; padding: 0 4px; }`（P2-16）
- [x] A9. 添加 `.size-cell-content { font-variant-numeric: tabular-nums; color: var(--text-primary); }` 和 `.size-cell-content.zero { color: var(--text-tertiary); }`（P2-15）
- [x] A10. 添加 `.dock-names { font-size: var(--font-size-sm); color: var(--text-secondary); }`（P2-17）
- [x] A11. 添加 `.repo-table-wrapper { background: var(--surface-1); border: 1px solid var(--border); border-radius: var(--radius-lg); overflow: hidden; }`（P1-19）
- [x] A12. 在 `.repo-table` 中添加 `table-layout: fixed`（P1-20）
- [x] A13. 添加 `.sort-indicator { opacity: 0.3; font-size: 10px; }` 和 `.sorted .sort-indicator { opacity: 1; color: var(--accent); }`（P2-13）
- [x] A14. 添加 `.drawer-section { margin-bottom: var(--space-5); }`、`.drawer-section-title { font-size: var(--font-size-sm); font-weight: 600; color: var(--text-secondary); text-transform: uppercase; margin-bottom: var(--space-3); }`、`.drawer-info-row { display: flex; justify-content: space-between; padding: var(--space-1) 0; }`、`.drawer-info-row .label { color: var(--text-secondary); }`、`.drawer-info-row .value { color: var(--text-primary); font-weight: 500; }`（P1-5）

## B. domain.ts + api.ts 类型定义修复

- [x] B1. 添加 `export type AggregatedStatus = 'synced' | 'partial' | 'failed' | 'not_synced';`（P1-8）
- [x] B2. `RepositoryListItem` 改为 `extends GitRepository`，移除重复字段，添加 `all_paused: boolean` 和 `has_active_tasks: boolean`（P0-1, P0-2, P1-12）
- [x] B3. `aggregated_status` 改为 `AggregatedStatus` 类型（P1-8）
- [x] B4. `SyncItem.last_status` 改为 `'success' | 'failed' | 'pending' | null`（P1-9）
- [x] B5. `SyncItem.item_type` 改为 `'source' | 'release'`（P1-10）
- [x] B6. 新增 `export interface ItemPatch { paused?: boolean; branch?: string; source_path?: string; sync_frequency?: string | null; proxy?: string | null; exclude_patterns?: string[]; }`（P1-11）
- [x] B7. `api.updateSyncItem` 签名改为 `(id: string, patch: ItemPatch)`（P1-11）
- [x] B8. `SyncTask.status` 改为 `'running' | 'success' | 'failed' | 'cancelled' | 'interrupted'`（P3-4）
- [x] B9. `api.deleteRepository` 添加返回类型 `req<{ status: string }>`（P2-5）

## C. P0 Critical 修复 — RepoRow + RepoTable

- [x] C1. `RepoRow.tsx:116` — 移除 `style={{ opacity: 0 }}`，确保 `className` 包含 `repo-actions`（P0-3）
- [x] C2. `RepoTable.tsx:38,44` — 移除 `style={{ background: 'var(--bg-secondary, white)' }}` 和其他 inline style，改用 theme.css 已有的 `.repo-table th` 规则（P0-4）
- [x] C3. `RepoRow.tsx:48` — 移除 `hover:bg-gray-50 dark:hover:bg-gray-800` 和 `cursor-pointer`，依赖 theme.css 的 `.repo-table tbody tr:hover` 规则（P1-24）
- [x] C4. `RepoTable.tsx` — 用 `<div className="repo-table-wrapper">` 包裹 `<table>`（P1-19）
- [x] C5. `RepoTable.tsx` — 在 `<th>` 上添加列宽 className 或 style（`.col-repo 30%, .col-dock 14%, .col-status 16%, .col-size 14%, .col-actions 26%`）（P1-20）
- [x] C6. `RepoRow.tsx:119,127,135,143,152` — 操作按钮 className 从 `btn btn-sm btn-ghost` 改为 `action-btn`，删除按钮加 `action-delete`（P1-22）
- [x] C7. `RepoRow.tsx:19-23,57` — 平台 badge 改为 `className={"badge-platform " + repo.platform}`（P1-23）
- [x] C8. `RepoRow.tsx:54` — 仓库名 td 添加 `className="hot-zone"`，内部用 `<div className="hot-zone-content">` 包裹（P1-18, P3-12）
- [x] C9. `RepoRow.tsx:77-98` — 状态 td 添加 `className="hot-zone"`，内部用 `<div className="hot-zone-content">` 包裹（P1-18）
- [x] C10. `RepoRow.tsx:99-114` — 大小 td 添加 `className="hot-zone"`，内部用 `<div className="hot-zone-content">` 包裹（P1-18）
- [x] C11. `RepoRow.tsx:82-88` — 在状态文字后添加 `{isPaused && <span className="badge badge-neutral">{t('paused')}</span>}`（P1-4）
- [x] C12. `RepoRow.tsx:104` — 大小 span 添加 `className="size-cell-content"`，零值时加 `zero` 类（P2-15）
- [x] C13. `RepoRow.tsx:72` — 渡口名称 span 添加 `className="dock-names"`（P2-17）
- [x] C14. `RepoRow.tsx:63` — 计数 badge 添加 `badge-count` 类（P2-16）
- [x] C15. `RepoRow.tsx:56,60,82` — 移除冗余 `items-center`（P2-12）
- [x] C16. `RepoRow.tsx:58` — 移除冗余 `font-medium`（P2-11）
- [x] C17. `RepoRow.tsx:36-37` — Popover 互斥：`handleStatusClick` 中 `setShowSizePopover(false)`，`handleSizeClick` 中 `setShowStatusPopover(false)`（P1-25）

## D. Popover 完整修复 — StatusPopover + SizePopover

- [x] D1. `StatusPopover.tsx:20-27` — `useEffect` 添加 `let mounted = true` 模式，cleanup `mounted = false`（P0-6）
- [x] D2. `SizePopover.tsx:21-28` — 同 D1（P0-6）
- [x] D3. `StatusPopover.tsx` — 添加 ESC 键监听 effect（P1-7）
- [x] D4. `SizePopover.tsx` — 同 D3（P1-7）
- [x] D5. `StatusPopover.tsx:41` — 移除 Tailwind `absolute`，改用 `fixed` + `getBoundingClientRect()` 计算位置 + 视口边界检测（P0-5, P2-20）
- [x] D6. `SizePopover.tsx:44` — 同 D5（P0-5, P2-20）
- [x] D7. `StatusPopover.tsx:41,50,54-56,58` — 移除所有 Tailwind 颜色类，改用设计系统类（`.popover`, `.popover-header`, `.popover-body`, `.status-dot`, `.text-secondary`, `.text-tertiary`）（P1-13）
- [x] D8. `SizePopover.tsx:44,53,56,59` — 同 D7，宽度改为 `min-width: 320px`（P1-14）
- [x] D9. `StatusPopover.tsx:50` — 类型标签改为 `<span className={"badge-type " + item.item_type}>{typeLabel(item.item_type)}</span>`，添加 `typeLabel` 映射函数（P1-2）
- [x] D10. `SizePopover.tsx:53` — 同 D9（P1-2）
- [x] D11. `StatusPopover.tsx:54-56` — 添加 `pending` 状态分支：`item.last_status === 'pending' ? 'bg-amber-500' :`（P1-3）
- [x] D12. `StatusPopover.tsx:53-58` — 在圆点和时间之间添加状态文字标签，添加 `statusLabel` 映射函数（P1-1）
- [x] D13. `StatusPopover.tsx`/`SizePopover.tsx` — 添加 Popover 结构化区域（`.popover-header`, `.popover-body`, `.popover-footer`）（P2-14）

## E. Modal 完整修复 — RepoDeleteModal

- [x] E1. `RepoDeleteModal.tsx:19-24` — `useEffect` 添加 `let mounted = true` 模式（P0-7）
- [x] E2. `RepoDeleteModal.tsx:27-28` — 背景遮罩改用 `className="modal-overlay"`，模态框改用 `className="modal"`，按钮改用 `className="btn"`/`className="btn btn-danger"`（P1-15, P1-21, P2-18）
- [x] E3. `RepoDeleteModal.tsx:27` — 背景添加 `onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}`（P1-6）
- [x] E4. `RepoDeleteModal.tsx` — 添加 ESC 键监听 effect（P1-6）
- [x] E5. `RepoDeleteModal.tsx:39` — 删除预览列表添加 `{t('localFiles')}` 描述标签（P2-1）
- [x] E6. `RepoDeleteModal.tsx` — 添加 `error` state，API 失败时显示错误信息（P2-7）
- [x] E7. `RepoDeleteModal.tsx:51-55` — 添加 `confirming` state，`disabled={loading || confirming || !!error}`，确认时显示 `t('deleting')`（P1-26）
- [x] E8. `RepoDeleteModal.tsx` — 删除失败后保持弹窗打开，显示 `confirmError`（P2-8）

## F. RepositoryView + 数据流修复

- [x] F1. `RepositoryView.tsx:48-50` — `allSyncItems` 获取添加 `fetchIdRef` 请求序号防竞态（P0-8）
- [x] F2. `RepositoryView.tsx` — `getIsPaused()` 优先使用 `repo.all_paused`，fallback 从 `allSyncItems` 计算（P0-1）
- [x] F3. `RepositoryView.tsx` — `getHasActiveTasks()` 优先使用 `repo.has_active_tasks`，fallback 从 `activeTaskIds` 匹配（P0-2）
- [x] F4. `RepositoryView.tsx:48-50,169,188,239,251,263` — 移除显式 `api.listSyncItems().then(setAllSyncItems)` 调用，仅依赖 useEffect（P2-10）
- [x] F5. `RepositoryView.tsx:636` — 在 Drawer 同步项列表前添加"基本信息" section（P1-5）
- [x] F6. `RepositoryView.tsx:834` — `key={i}` 改为 `key={m.path}`（P3-13）
- [x] F7. `RepositoryView.tsx:811-813` — 删除失败时不调用 `setDeleteRepo(null)`，改为在 RepoDeleteModal 内部管理错误（P2-8）
- [x] F8. `RepoRow.tsx:38` — Popover 缓存添加 `cacheKey` props，变化时清除缓存（P2-9）

## G. i18n 补全

- [x] G1. `i18n.ts` — 添加 `statusSuccess: 'Success' / '成功'`（P1-1）
- [x] G2. `i18n.ts` — 添加 `statusPending: 'Pending' / '进行中'`（P1-1）
- [x] G3. `i18n.ts` — 添加 `localFiles: 'local files' / '本地文件'`（P2-1）
- [x] G4. `i18n.ts` — 添加 `basicInfo: 'Basic Info' / '基本信息'`（P1-5）
- [x] G5. `i18n.ts` — 添加 `deleting: 'Deleting...' / '删除中...'`（P1-26）
- [x] G6. `i18n.ts` — 添加 `loadFailed: 'Load failed' / '加载失败'`（P2-7）
- [x] G7. `i18n.ts` — 添加 `repository: 'Repository' / '仓库'`, `syncItemCount: 'Sync Items' / '同步项数'`（P1-5）

## H. 编译验证 + 测试

- [x] H1. `cargo build` — Rust 编译通过
- [x] H2. `npm install` — 前端依赖安装
- [x] H3. `npx tsc --noEmit` — TypeScript 编译通过
- [x] H4. `npx vite build` — Vite 构建通过
