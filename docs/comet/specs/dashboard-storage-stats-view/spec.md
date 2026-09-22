# 存储统计页视图 — Change 1：紧急修复与导航/反馈修复

## 概述

本规格描述存储统计页（`/storage-stats`）Change 1 的完整行为：数据来源展示、刷新/扫描按钮拆分、Toast 接入、导航链路修复、错误反馈和自动刷新。布局优化和交互增强（可折叠区域、表格排序、图表交互等）在 Change 2 中交付。

## 架构决策

### 组件结构

`StorageStatsView` 是主组件，管理标签页切换、下钻状态和数据获取。`drillDownDock` 和 `selectedPlatform` 状态提升到组件级别，跨标签页保留。

### 页面头部

使用 `PageHeader` 共享组件（`shared/PageHeader.tsx`）渲染页面头部，包含：
- 标题 "Storage Statistics"
- data_source `Chip`（`variant="outlined"`, `size="small"`），位于标题右侧、按钮左侧
- "刷新数据"按钮（`outlined` variant，`RefreshIcon`）
- "扫描磁盘"按钮（`contained` variant，`CameraAltIcon`）

### 错误处理策略

- 操作失败：Toast 即时反馈
- 数据获取失败：内联 `Alert` + 重试按钮
- 预取失败：独立错误状态，区分错误 vs 空数据
- 持续失败：指数退避（5min → 10min → 20min）+ 连接异常 `Alert`

### DiskUsageBar 扩展

现有 `DiskUsageBar` 组件扩展为 3 级颜色系统：
- `usedPercent > 90` → `error`（红色）
- `usedPercent > 75` → `warning`（橙色）
- 其他 → `primary`（主题色）

## 详细规格

### §3A.1 数据来源标签

`StorageStatsView` 接收 `StorageOverview` 后，在页面头部渲染 `data_source` 为 `Chip`：

| data_source 值 | 显示文本 | i18n key | Chip 颜色 | Tooltip |
|----------------|---------|----------|-----------|---------|
| `"snapshot"` | 快照 | `storageDataSource` | `default`（灰色） | "数据来自每日快照，可能最多 24 小时前的数据" |
| `"db"` | 数据库 | `storageDataSourceDB` | `info`（蓝色） | "数据来自数据库缓存" |
| `"fallback"` | 实时计算 | `storageDataSourceFallback` | `warning`（橙色） | "数据为实时计算，可能较慢" |
| `"empty"` | 空 | `storageDataSourceEmpty` | `default` + `variant="outlined"` + 虚线边框 | "暂无数据，请扫描磁盘" |

当 `snapshot_age_seconds > 86400` 时，Chip 颜色变为 `warning`。

`Chip` 位于 `PageHeader` 的 `actions` 区域，在按钮左侧。

### §3A.2 刷新与扫描按钮拆分

页面头部显示两个独立按钮：

1. **"刷新数据"按钮**（`RefreshIcon`，`variant="outlined"`）：
   - 点击立即调用 `fetchOverviewData()` 重新获取数据
   - 按钮内 `RefreshIcon` 替换为 `CircularProgress`（size=16）并禁用
   - 数据返回后恢复按钮状态
   - 失败时显示错误 Toast

2. **"扫描磁盘"按钮**（`CameraAltIcon`，`variant="contained"`）：
   - 点击调用 `api.triggerStorageSnapshot()`
   - 按钮文本变为"扫描进行中..."（`storageScanInProgress`），禁用，图标替换为 `CircularProgress`（size=16）
   - 页面内容区顶部显示 `LinearProgress`（不定模式）+ `Alert`（severity="info"）："磁盘扫描进行中，数据将在缓存刷新后自动更新"（`storageScanInProgressHint`）
   - 进度指示器在标签页切换时保持可见（状态在 `StorageStatsView` 级别管理）
   - 快照触发成功后显示成功 Toast（`storageSnapshotTriggered`）
   - 快照触发失败时显示错误 Toast（`storageSnapshotFailed`）
   - 完整轮询检测依赖 Track 1 修复缓存管道；当前在触发后显示进度提示，用户可手动点击"刷新数据"查看结果
   - 409 Conflict 处理见 §3C.4

### §3A.3 Toast 接入

`App.tsx` 路由修改：
```tsx
<Route path="/storage-stats" element={<StorageStatsView onToast={addToast} />} />
```

`StorageStatsView` 签名：
```tsx
export function StorageStatsView({ onToast }: { onToast?: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void })
```

所有原 `console.error` 调用替换为：
1. `onToast?.('error', t('storageOperationFailed'))` 用于用户可见错误
2. `logger.error(...)` 用于诊断日志（遵循 AGENTS.md 日志标准）

### §3B.1 仓库行可点击导航

三处仓库列表行添加点击导航：

1. **Top 仓库列表**（`StorageStatsView.tsx` ~line 606）
2. **渡口下钻仓库列表**（`StorageStatsView.tsx` ~line 1089）
3. **平台过滤仓库列表**（`StorageStatsView.tsx` ~line 566）

每行添加：
- `onClick` → `navigate('/sync-items?repo_id=' + encodeURIComponent(repo.repo_id))`
- `role="button"`
- `tabIndex={0}`
- `onKeyDown` 处理 Enter/Space
- `sx={{ cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}`

使用 `useNavigate()` hook 获取导航函数。

**SyncItemManagementView 修改**：
`SyncItemManagementView.tsx` 添加 `useSearchParams` 读取 `repo_id` 查询参数：
```tsx
const [searchParams] = useSearchParams();
const repoIdFilter = searchParams.get('repo_id');
// 在加载时自动应用过滤
useEffect(() => {
  if (repoIdFilter) {
    setSelectedRepo(repoIdFilter);
  }
}, [repoIdFilter]);
```

### §3B.2 移除"按仓库"趋势选项

趋势页范围选择器移除"按仓库"选项，仅保留"全部"和"按渡口"。

### §3B.3 面包屑导航

使用 MUI `Breadcrumbs` 组件，与平台过滤 Chip 统一为一行：

- 初始状态：`存储统计`
- 概览渡口下钻：`存储统计 / 概览 / 渡口: {name}`
- 平台过滤选中：末尾追加 `Platform: {name} [×]` `Chip`（`onDelete` 清除过滤）
- 趋势标签：`存储统计 / 趋势分析`
- 趋势 + 渡口下钻：`存储统计 / 趋势分析 / 渡口: {name}`

点击面包屑项导航到对应层级。`maxItems={3}` 处理长路径。

### §3B.4 标签页切换保留下钻状态

`drillDownDock` 和 `selectedPlatform` 状态从 `OverviewTab` 提升到 `StorageStatsView` 组件级别：
```tsx
const [drillDownDock, setDrillDownDock] = useState<{id: string, name: string} | null>(null);
const [selectedPlatform, setSelectedPlatform] = useState<string | null>(null);
```

标签页切换时不重置这些状态。

### §3C.1 操作错误 Toast 反馈

| 操作 | 成功 Toast | 失败 Toast |
|------|-----------|-----------|
| 扫描磁盘 | `t('storageSnapshotTriggered')` | `t('storageSnapshotFailed')` |
| 刷新数据 | 无（静默更新） | `t('storageRefreshFailed')` |

### §3C.2 概览数据获取错误内联展示

`getStorageOverview()` 失败时，概览区域渲染：
```tsx
<Alert severity="error" action={<Button onClick={retry} size="small">{t('retry')}</Button>}>
  {t('storageOverviewLoadError')}
</Alert>
```

不再使用 `.catch(() => null)` 吞掉错误。

### §3C.3 预取错误与空数据区分

趋势/平台/Top 仓库预取使用独立错误状态：
- `trendError: string | null`
- `platformError: string | null`
- `topReposError: string | null`

错误时显示 `Alert`（severity="error"）+ 重试按钮。空数据时显示 `EmptyState`。

### §3C.4 快照采集进度指示

见 §3A.2 扫描磁盘按钮行为。

**409 Conflict 处理**：
当 `api.triggerStorageSnapshot()` 返回 409 时：
- 显示 info Toast："扫描已在进行中，请稍后刷新查看结果"（`storageScanAlreadyInProgress`）
- 按钮进入"扫描进行中..."状态

### §3C.5 自动刷新

使用 `useEffect` + `setInterval`：
- 5 分钟周期调用 `fetchOverviewData()`
- 使用 `document.visibilityState` 检测页面可见性
- 不可见时 `clearInterval`，恢复可见时立即调用一次并重启定时器
- 自动刷新时不设置 `refreshing` 状态（避免全屏 loading）
- 扫描进行中时暂停自动刷新（`scanning` 状态为 true 时 `clearInterval`）

### §3C.6 快照过期警告

当 `overview.snapshot_age_seconds > 86400`（24 小时）时，在概览区域顶部显示：
```tsx
<Alert severity="warning" icon={<WarningIcon />}>
  {t('storageSnapshotStaleWarning')}
</Alert>
```

快照年龄在 1 小时内时不显示警告。

### §3C.7 下钻加载上下文提示

渡口下钻加载时显示：
```tsx
<Box sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 3 }}>
  <CircularProgress size={20} />
  <Typography variant="body2" color="text.secondary">
    {t('storageLoadingDockRepos')}
  </Typography>
</Box>
```

### §3C.10 持续失败指数退避

- 连续失败计数 `consecutiveFailures`
- 3 次后间隔变为 10 分钟，6 次后 20 分钟
- 页面顶部显示 `Alert`（severity="warning"）：`t('storageConnectionRetrying')`
- 恢复成功后隐藏提示，重置计数和间隔为 5 分钟
- 退避期间用户仍可手动刷新

## i18n 新增 key

| key | EN | ZH |
|-----|----|----|
| `storageDataSourceEmpty` | Empty | 空 |
| `storageDataSourceTooltip` | Data from daily snapshot — may be up to 24 hours old | 数据来自每日快照，可能最多 24 小时前的数据 |
| `storageDataSourceDBTooltip` | Data from database cache | 数据来自数据库缓存 |
| `storageDataSourceFallbackTooltip` | Data computed in real-time — may be slow | 数据为实时计算，可能较慢 |
| `storageDataSourceEmptyTooltip` | No data yet — click Scan Disk to collect | 暂无数据，请扫描磁盘采集 |
| `storageSnapshotFailed` | Snapshot trigger failed | 快照触发失败 |
| `storageRefreshFailed` | Refresh failed | 刷新失败 |
| `storageOverviewLoadError` | Failed to load storage overview | 加载存储概览失败 |
| `storageTrendLoadError` | Failed to load trend data | 加载趋势数据失败 |
| `storagePlatformLoadError` | Failed to load platform data | 加载平台数据失败 |
| `storageTopReposLoadError` | Failed to load top repositories | 加载仓库排名失败 |
| `storageSnapshotStaleWarning` | Data may be outdated, consider scanning disk for latest data | 数据可能已过期，建议扫描磁盘获取最新数据 |
| `storageLoadingDockRepos` | Loading dock repositories... | 正在加载渡口仓库列表... |
| `storageScanInProgress` | Scanning... | 扫描进行中... |
| `storageScanInProgressHint` | Disk scan in progress. Data will update after cache refresh. | 磁盘扫描进行中，数据将在缓存刷新后自动更新。 |
| `storageScanAlreadyInProgress` | Scan already in progress. Try refreshing later. | 扫描已在进行中，请稍后刷新查看结果。 |
| `storageConnectionRetrying` | Connection issues — retrying... | 连接异常——重试中... |
| `storageRefreshData` | Refresh Data | 刷新数据 |
| `storageScanDisk` | Scan Disk | 扫描磁盘 |
| `storageClearFilter` | Clear Filter | 清除过滤 |
| `storageOperationFailed` | Operation failed | 操作失败 |
| `storageRetry` | Retry | 重试 |

## Scenario: data_source Chip displayed in page header

When user navigates to /storage-stats and overview returns data_source:
- "snapshot": Chip shows "快照" (gray default)
- "db": Chip shows "数据库" (blue info)
- "fallback": Chip shows "实时计算" (orange warning)
- "empty": Chip shows "空" (gray dashed border)
- Chip has Tooltip explaining the data source
- When snapshot_age_seconds > 86400, Chip color becomes warning

## Scenario: Refresh and scan buttons split

When user navigates to /storage-stats:
- Page header shows "刷新数据" (outlined) and "扫描磁盘" (contained) buttons
- Clicking refresh: immediately reloads data, button shows CircularProgress(size=16), disables
- Clicking scan: triggers triggerStorageSnapshot(), button text changes to "扫描进行中...", shows CircularProgress
- Page shows LinearProgress (indeterminate) + info Alert "磁盘扫描进行中"
- Success: shows success Toast
- Failure: shows error Toast
- Full polling depends on Track 1; current version shows progress hint only

## Scenario: Toast feedback wired to StorageStatsView

When App.tsx renders StorageStatsView:
- Passes onToast={addToast} prop
- StorageStatsView signature declares onToast prop
- All console.error calls replaced with onToast or logger utility
- Snapshot trigger success/failure shows Toast feedback

## Scenario: Repository rows clickable navigation

When user views repository list rows in three areas (Top repos, drill-down repos, platform-filtered repos):
- Rows have onClick navigating to /sync-items?repo_id={repoId}
- Rows have role="button", tabIndex={0}, onKeyDown for Enter/Space
- Hover shows cursor pointer and action.hover background
- SyncItemManagementView reads repo_id query param via useSearchParams and auto-filters

## Scenario: Invalid trend option removed

When user navigates to trend tab:
- Scope selector only shows "全部" and "按渡口" options
- "按仓库" option is removed (requires backend API change in Track 1)

## Scenario: Breadcrumbs navigation with platform filter

When user enters drill-down or selects platform filter:
- Breadcrumbs show path: "存储统计 / 概览 / 渡口: {name}"
- Platform filter appends deletable Chip "Platform: {name} [×]"
- Trend tab shows "存储统计 / 趋势分析"
- Clicking breadcrumb items navigates to that level
- maxItems={3} handles long paths

## Scenario: Tab switching preserves drill-down state

When user switches between Overview and Trend tabs:
- drillDownDock state is preserved (lifted to StorageStatsView level)
- selectedPlatform state is preserved
- Switching back shows previous drill-down content

## Scenario: Operation errors shown via Toast

When scan disk or refresh fails:
- Error Toast displayed with message
- Button restores to clickable state
- Progress indicator disappears
- No silent console.error swallowing

## Scenario: Overview fetch error shows inline Alert

When getStorageOverview() fails:
- Overview area shows Alert (severity="error") with retry button
- No more .catch(() => null) silent error swallowing
- User clicks retry to re-call getStorageOverview()

## Scenario: Prefetch errors distinguished from empty data

When trend/platform/topRepos prefetch fails:
- Shows Alert (severity="error") with retry button
- Empty state only shown when API returns empty array
- Separate error states: trendError, platformError, topReposError

## Scenario: Scan progress multi-level indication

When user clicks scan disk button:
- Button shows CircularProgress(size=16) and "扫描进行中..." text, disabled
- Page shows LinearProgress (indeterminate) + info Alert
- Progress persists across tab switches (state at StorageStatsView level)
- Full polling depends on Track 1

## Scenario: 409 Conflict on scan trigger

When triggerStorageSnapshot() returns 409:
- Shows info Toast "扫描已在进行中，请稍后刷新查看结果"
- Button enters "扫描进行中..." state (same as normal trigger)

## Scenario: Auto-refresh every 5 minutes

When user stays on storage stats page:
- Overview data auto-refreshes every 5 minutes
- No full-screen loading during auto-refresh (silent update)
- Pauses when document.visibilityState is hidden
- Resumes with immediate refresh when visible again

## Scenario: Auto-refresh suppressed during scan

When scanning state is true:
- Auto-refresh timer is cleared (no interval)
- Resumed after scan state ends (user manual refresh or page leave)

## Scenario: Snapshot expiry warning

When overview returns snapshot_age_seconds > 86400 (24 hours):
- Shows orange warning Alert "数据可能已过期，建议扫描磁盘获取最新数据"
- No warning when age < 1 hour
- data_source Chip color becomes warning (orange)

## Scenario: Drill-down loading context prompt

When user clicks dock card to enter drill-down:
- Loading area shows CircularProgress(size=20) + "正在加载渡口仓库列表..." text
- No more bare spinner without context

## Scenario: Exponential backoff on consecutive failures

When data fetch fails consecutively:
- 3 failures: interval changes from 5min to 10min
- 6 failures: interval changes to 20min
- Shows warning Alert "连接异常——重试中..."
- Success resets counter and interval to 5min
- Manual refresh still works during backoff
