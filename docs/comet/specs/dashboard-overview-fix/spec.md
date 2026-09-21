# Dashboard Overview Page — Complete Specification

> Capability: `dashboard-overview-fix`  
> Tracks: Track 2 (Frontend Overview Page Fix), work items 2-1 through 2-23

## 1. Storage Donut Chart (2-1)

Scenario: 用户打开概览页，存储摘要区域显示一个 120x120px 的 donut 图（非 pie chart），数据来自 `api.getDiskUsage()` 的实时响应。Donut 中心显示磁盘使用百分比（如 "42%"）。Hover 时显示 Tooltip，内容用 `formatSize` 格式化（如 "Used: 428 GB / Total: 1.0 TB"）。颜色使用 MUI theme palette（`primary.main` 表示已用，`grey.200` 表示可用），不使用硬编码 hex 值。Donut 下方有图例。当磁盘数据不可用时，显示 Skeleton 加载状态。

## 2. Refresh Button Feedback (2-2)

Scenario: 用户点击刷新按钮时，按钮内显示 `CircularProgress(size={16})` 并被禁用，防止重复点击。刷新完成后（无论成功或失败），按钮恢复为 RefreshIcon 并可再次点击。此行为与调度器开关按钮的 `togglingScheduler` 状态模式一致。

## 3. Auto-refresh Timestamp (2-3)

Scenario: 刷新按钮旁显示"上次更新: X 秒/分钟/小时前"的时间戳，使用已有的 `formatRelativeTime` 函数。时间戳在每次成功 `fetchData()` 后更新。页面停留时，时间戳每 15 秒自动刷新显示（通过独立的 `setInterval` 触发 `forceUpdate` 或状态更新），即使没有数据刷新。

## 4. Background Tab Return Indicator (2-4)

Scenario: 用户从其他标签页切回概览页时，`visibilitychange` 事件触发 `fetchData()`。在数据刷新期间，页面顶部显示一个 `Alert` 横幅"正在刷新…"。横幅在 `fetchData()` 完成后消失。如果数据未变化，横幅仍然短暂显示以告知用户刷新已执行。

## 5. Scheduler Toggle Failure Feedback (2-5)

Scenario: 用户点击调度器开关时，UI 立即乐观切换状态。如果 API 调用失败，开关回滚到原始位置，并显示错误 Toast（`onToast({ message: t('schedulerToggleFailed'), type: 'error' })`）。如果成功，保持新状态并刷新数据。开关在请求期间显示 `CircularProgress`。

## 6. "View Failed Tasks" Button (2-6)

Scenario: 当有失败任务时，底部操作区显示"查看失败任务"按钮（而非"重试失败"）。按钮 `onClick` 导航到 `/tasks?filter=failed`。i18n key 从 `dashboardRetryFailed` 改为 `dashboardViewFailed`，英文 "View Failed Tasks"，中文"查看失败任务"。

## 7. Health Card Position (2-7)

Scenario: 健康状态为 `good` 时，健康卡作为状态卡行的第一个卡片，与其他 4 个状态卡同行排列。健康状态为 `warning` 或 `critical` 时，健康卡变为全宽 `Alert` 横幅，置于状态卡行上方，包含图标、状态描述和操作按钮。横幅可通过 `onClose` 关闭（设置 `bannerDismissed`）。横幅使用 MUI `Alert` 的 `severity="warning"` 或 `"error"`。

## 8. Storage Summary Above Recent Tasks (2-8)

Scenario: 页面布局顺序为：Header → [Health Banner if warning/critical] → Status Cards Row → Storage Summary → Recent Tasks → Action Buttons。存储摘要出现在最近任务之前，提升存储信息的视觉优先级。

## 9. Toast Integration (2-9)

Scenario: `DashboardView` 组件签名接收 `onToast` prop：`export function DashboardView({ onToast }: { onToast: ToastFn })`。`App.tsx` 的路由渲染改为 `<DashboardView onToast={addToast} />`。Toast 用于调度器开关失败（2-5）和其他操作反馈。

## 10. Health Assessment with Disk Usage (2-10)

Scenario: `getHealthLevel` 函数增加 `diskUsagePercent: number` 参数。阈值：`>90%` → critical，`>75%` → warning，否则 good。与 `hasFailedTasks` 和 `schedulerRunning` 组合判断：任一 critical 因素 → critical；任一 warning 因素 → warning；全部 good → good。健康卡 Tooltip 列出所有贡献因素（如"3 个同步任务失败 · 磁盘占用 87% · 调度器运行中"）。

## 11. Progressive Disclosure for Recent Tasks (2-11)

Scenario: 最近任务列表默认显示前 5 条（`recent_tasks.slice(0, 5)`）。列表底部显示"查看全部"按钮，点击导航到 `/tasks`。当任务总数 ≤ 5 时不显示"查看全部"按钮。

## 12. Remove Dedup, Show All Tasks (2-12)

Scenario: 移除 `recent_tasks.filter()` 去重逻辑，显示后端返回的全部任务（最多 10 条，由后端 `list_recent(10)` 限制）。每个任务行显示仓库名、状态、dock 名称（通过 `task.dock_id` 查找）、相对时间。结合 2-11，显示前 5 条 + "查看全部"。

## 13. Status Card Labels with Nouns (2-13)

Scenario: 状态卡标签更新为带名词的完整标签：`dashboardFailed` → "Failed Syncs" / "失败同步数"；`dashboardTotal` → "Total Syncs" / "总同步数"；`dashboardSuccess` → "Successful Syncs" / "成功同步数"；`dashboardInProgress` → "In Progress" / "进行中同步数"。i18n key 的值在 en.json 和 zh-CN.json 中同步更新。

## 14. i18n Status Strings (2-14)

Scenario: 任务状态字符串通过 i18n 映射显示。创建 `taskStatusLabel` 映射对象，将 `success`/`failed`/`running`/`pending` 映射到 `t('taskStatusSuccess')` / `t('taskStatusFailed')` / `t('taskStatusRunning')` / `t('taskStatusPending')`。列表项中 `{task.status}` 替换为 `{taskStatusLabel[task.status] ?? task.status}`。

## 15. Empty State for Fresh Install (2-15)

Scenario: 当 `data.status_counts.total === 0` 时（全新安装，无同步项），状态卡行替换为 `EmptyState` 组件，包含：`RocketLaunchIcon` 图标、"尚未添加仓库"标题、"添加你的第一个仓库以开始同步"描述、跳转到 `/settings/docks` 的按钮。当 `total > 0` 但 `failed === 0` 时，正常显示状态卡（不触发空状态）。

## 16. Task List Dividers (2-16)

Scenario: 最近任务列表的每个 `ListItem` 添加 `divider` prop，在项之间显示分割线。`ListItem` 的垂直内边距从 `py: 0.5` 增加到 `py: 1`，改善视觉分离。

## 17. Status Card Icons (2-17)

Scenario: 每个状态卡在数字左侧显示对应图标（20px）：Failed → `ErrorIcon`（error 色）；Total → `AssessmentIcon`（默认色）；Success → `CheckCircleIcon`（success 色）；In Progress → `SyncIcon`（info 色）。图标与数字水平排列，间距 `mr: 1`。

## 18. Platform Label Width (2-18)

Scenario: 存储摘要中的平台标签从固定 `width: 60` 改为 `minWidth: 60, maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'`。长平台名（如 "GitLab Enterprise"）显示省略号。Hover 时显示 MUI `Tooltip` 展示完整名称。平台名旁显示实际大小（`formatSize(p.size)`），不仅仅是百分比。

## 19. Keyboard Accessibility for Task Items (2-19)

Scenario: 最近任务列表项添加 `button` prop（`<ListItem button onClick={...}>`），使其渲染为可聚焦的 `<button>` 元素。MUI `ListItem` 的 `button` prop 自动添加 `role="button"`、`tabIndex={0}` 和键盘事件处理。用户可通过 Tab 键导航到每个任务项，按 Enter 激活（跳转到任务详情页）。

## 20. SSE Real-time Integration (2-20)

Scenario: 概览页通过 `NotificationContext` 的现有 SSE 连接接收实时事件。`NotificationContext` 新增 `onSyncEvent` 回调，`DashboardView` 注册后接收 `sync_completed` 和 `sync_failed` 事件。收到事件时立即调用 `fetchData()` 刷新数据。30 秒轮询保留作为 fallback。不创建第二个 `EventSource` 连接。

## 21. Trend Sparkline (2-21)

Scenario: 存储摘要卡显示 7 天趋势 sparkline（100x30px mini LineChart），数据来自 `api.getStorageTrend(7)`。Sparkline 旁标注增长量：`formatSize(trend[last].total_dock_path_size - trend[0].total_dock_path_size)` + "(7d)"。正增长用 `success.main` 色，负增长用 `error.main` 色。如果趋势数据不可用，隐藏 sparkline。后端 `growth_rate` 已归一化为日均值（Track 1 1A-11），前端可直接使用。

## 22. Sync Success Rate (2-22)

Scenario: 存储摘要卡或状态卡区域显示同步成功率，直接读取后端 `DashboardSummary.sync_success_rate` 字段（Track 1 1B-1 已实现，基于 7 天窗口聚合）。保留 1 位小数。当 `total === 0` 时显示"—"。标签为"同步成功率" / "Sync Success Rate"。

## 23. Days Until Full (2-23)

Scenario: 存储摘要卡显示预计满盘天数，直接读取后端 `StorageOverviewResponse.days_until_full` 字段（Track 1 1B-2 已实现，基于 7 天趋势计算，上限 36500 天）。显示格式："预计 45 天后磁盘满" / "Est. 45 days until full"。颜色：`<30` 天 → error 色 + WarningIcon；`30-90` 天 → warning 色；`>90` 天 → text.secondary。当 `days_until_full` 为 `null` 时隐藏此项。

## Data Flow

`fetchData()` 并行执行三个 API 调用：
1. `api.getDashboardSummary()` → status_counts, recent_tasks (with dock_id), storage_summary, sync_success_rate, avg_sync_duration_secs, sync_frequency
2. `api.getDiskUsage()` → total_bytes, used_bytes, available_bytes (real-time disk data)
3. `api.getStorageOverview()` → days_until_full, growth_rate (normalized), storage_trend (for sparkline)

使用 `Promise.all()` 并行调用。SSE 事件（通过 NotificationContext）触发 `fetchData()` 刷新。

## Layout

```
┌──────────────────────────────────────────────────────┐
│ Header: Title + Refresh(btn+spinner) + "Xs ago"     │
├──────────────────────────────────────────────────────┤
│ [warning/critical] Full-width Health Alert banner   │
├──────────────────────────────────────────────────────┤
│ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐       │
│ │Health│ │Failed│ │Total │ │Success│ │InProg│       │
│ │+icon │ │+icon │ │+icon │ │+icon │ │+icon │       │
│ └──────┘ └──────┘ └──────┘ └──────┘ └──────┘       │
├──────────────────────────────────────────────────────┤
│ Storage Summary (clickable → /storage-stats)         │
│ ┌────────┐  Used 428GB / Total 1.0TB                │
│ │ Donut  │  Thermometer bar                         │
│ │  42%   │  "Est. 45 days until full"               │
│ └────────┘  Sparkline: +2.3GB (7d)                  │
│ Platform breakdown (thermometer bars w/ sizes)       │
│ Sync Success Rate: 85%                               │
├──────────────────────────────────────────────────────┤
│ Recent Tasks (max 5 + "View All" link)               │
│ ● repo/name  Success · dock-name · 5m ago ───────    │
│ ● repo/name  Failed  · dock-name · 1h ago ───────    │
├──────────────────────────────────────────────────────┤
│ [Repos] [Tasks] [Scheduler Toggle] [View Failed]     │
└──────────────────────────────────────────────────────┘
```

## Backend Change

`crates/server/src/routes/dashboard.rs`:
- `RecentTask` struct 添加 `dock_id: Option<String>` 字段
- 映射逻辑添加 `dock_id: t.dock_id.clone()`（数据已存在于 `SyncTask` 模型）

Track 1 已提供的后端字段（无需 Track 2 修改）：
- `DashboardSummary.sync_success_rate: f64` — 7 天窗口同步成功率（1B-1）
- `DashboardSummary.avg_sync_duration_secs: Option<f64>` — 平均同步耗时（1B-3）
- `DashboardSummary.sync_frequency: Option<f64>` — 同步频率（1B-3）
- `StorageOverviewResponse.days_until_full: Option<u64>` — 预计满盘天数（1B-2）
- `StorageOverviewResponse.growth_rate` — 归一化日增长率（1A-11）

无其他后端变更。所有数据通过现有 API 端点获取。
