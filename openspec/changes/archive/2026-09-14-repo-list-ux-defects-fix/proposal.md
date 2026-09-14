# Proposal: repo-list-ux-defects-fix

## 问题概述

在 repo-list-ux 变更归档后，通过 4 个 subagent 交叉审查（静态结构 / 数据类型 / CSS样式 / 生命周期）发现实现与 mockup 设计原型之间存在 72 项差异，其中 P0-Critical 8 项、P1-Major 26 项、P2-Minor 20 项、P3-Suggestion 18 项。

## 根因分析

1. **数据流断裂**: `RepositoryListItem` 接口缺少 `all_paused` 和 `has_active_tasks` 字段，导致 `RepoRow` 的 `isPaused` 和 `hasActiveTasks` prop 始终为 `undefined`，操作按钮状态永远错误
2. **CSS 特异性冲突**: inline style `opacity:0` 覆盖了 CSS hover 规则，导致操作按钮永远不可见；表头使用未定义的 CSS 变量导致暗色模式异常
3. **Popover 定位策略错误**: 使用 `position:absolute` 而非 mockup 的 `position:fixed`，被父容器 `overflow:hidden` 裁剪
4. **异步请求无清理**: Popover 和 Modal 的 `useEffect` 中异步请求无 AbortController/mounted flag，导致 setState on unmounted component
5. **竞态条件**: `allSyncItems` 获取无防竞态保护，快速操作时旧请求覆盖新结果
6. **Tailwind 与设计系统混用**: Popover、Modal、行样式大量使用 Tailwind 硬编码颜色，未使用 theme.css 设计系统变量
7. **类型约束缺失**: `aggregated_status`、`last_status`、`item_type` 等字段使用 `string` 而非联合类型，无编译时约束
8. **交互逻辑不完整**: Popover/Modal 缺少 ESC 键关闭、背景点击关闭；多个 Popover 可同时打开无互斥；删除确认按钮在加载期间可点击

## 修复目标

- 修复所有 P0-Critical 问题（8 项）：操作按钮可见性、数据源、Popover 裁剪、内存泄漏、竞态条件
- 修复所有 P1-Major 问题（26 项）：Popover 内容完整、Modal 交互完整、类型约束、设计系统 CSS 类补全
- 修复 P2-Minor 问题（20 项）：样式细节、错误处理、缓存失效
- P3-Suggestion 作为改进建议记录，在修复过程中酌情处理

## 修复范围

- 前端组件: RepoRow, RepoTable, StatusPopover, SizePopover, RepoDeleteModal, RepositoryView, RepoToolbar
- 类型定义: domain.ts, api.ts
- 样式: theme.css
- i18n: i18n.ts
- 后端（仅 P0-1/P0-2）: Rust RepositoryListItem struct + SQL 查询添加 `all_paused` 和 `has_active_tasks` 字段
