# 共享前端层 — Track 4：术语统一、formatSize 合并、视觉一致性、全局基础设施

## 概述

本规格描述 Track 4 的完整行为：统一看板前端共享层的术语命名、格式化函数实现、图表色板与视觉一致性、以及全局基础设施（Error Boundary、i18n）。解决跨页面术语歧义、4 处 formatSize 实现不一致、图表色板与主色 #5e6ad2 脱节、缺少 Error Boundary、emoji 替代 MUI 图标、中文翻译"渡口"/"Dock"混用等问题。

## 架构决策

### formatSize 统一算法

采用对数算法（参考 DiskUsageBar.tsx 的 formatBytes），合并为 `utils/format.ts` 唯一实现：
- 支持 B/KB/MB/GB/TB/PB 单位
- 1024 进制
- toFixed(1) 统一精度（B 单位例外：整数无小数）
- 零值返回 "0 B"
- 负数、NaN、Infinity 返回 "0 B"（输入验证）
- 索引 clamp 防止 PB 以上越界
- DockEditPreviewModal 的零值"—"行为移至调用处条件判断，formatSize 统一返回 "0 B"

### 图表色板派生

从应用主色 #5e6ad2 派生 8 色色板，色相旋转确保相邻色 ≥40° 间距：
- 浅色模式：首色原为 #5e6ad2，后续色相旋转变体（L ~55% 确保白底对比度）；首色已在提交 `1dd03972`（2026-09-24）改为青色 #0d9488（暗色 #0fb89f）
- 暗色模式：各色浅化版本（L ~75%, S ~78%）
- 色板定义在 `useChartTheme.ts`，替换当前 Material Design 默认蓝绿色
- 多系列图表添加 dash pattern 变化（WCAG 1.4.1 不依赖颜色唯一区分）
- 该 8 色色板按位置取色，现只供平台分布环形图使用；存储构成的类别色改为「分类专用色板」，按类别键从 `useChartTheme.ts` 的 `series` 映射取色（详见 §A2）

### Error Boundary 双层方案

- 全局层：`main.tsx` 中 ErrorBoundary 包裹 HashRouter，兜底 Provider 级崩溃
- 路由级：`App.tsx` 中每个路由 element 被 ErrorBoundary 包裹，路由级崩溃时侧边栏仍可导航
- ErrorBoundary 为 class component（React 要求 getDerivedStateFromError）
- 路由级 ErrorBoundary 通过 `key={location.pathname}` 在路由切换时重置状态
- 崩溃页显示错误摘要 + "重新加载"按钮 + "返回首页"按钮 + 可折叠技术详情

### 响应式图表统一

- AreaChart 统一使用 recharts `ResponsiveContainer`，移除 `useContainerWidth` 中的 AreaChart 相关代码
- PieChart（donut）和动态高度 BarChart 保留 `useContainerWidth`（ResponsiveContainer 不适用于 PieChart 的 cx/cy 计算和动态高度场景）

### 渐变 ID 隔离

SVG 渐变 ID 使用 React `useId()` 生成唯一前缀，输出中的冒号替换为下划线防止 SVG `url(#)` 引用问题：
```tsx
const uid = useId().replace(/:/g, '_');
```

## 详细规格

### §A1. formatSize 统一

`utils/format.ts` 中的 `formatSize` 函数为唯一实现：

```typescript
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), units.length - 1);
  if (i === 0) return `${bytes} B`;
  const value = bytes / Math.pow(k, i);
  return `${value.toFixed(1)} ${units[i]}`;
}
```

移除以下文件中的本地副本：
- `ReleaseSyncPreviewModal.tsx` line ~22: 删除本地 `formatSize`，改为 `import { formatSize } from '../utils/format'`
- `DockEditPreviewModal.tsx` line ~38: 删除本地 `formatSize`（toFixed(1) 变体，无 B 单位，零值返回"—"），改为 import 共享实现。零值"—"行为移至调用处：`{size === 0 ? '—' : formatSize(size)}`
- `DiskUsageBar.tsx` line ~10: 删除本地 `formatBytes`（支持 TB，对数算法），改为 import 共享实现

测试更新：`__tests__/format.test.ts` 新增 TB 和 PB 测试用例，新增负数/NaN/零值边界测试，更新 B 单位期望值（无小数）。

### §A2. 图表色板对齐

`useChartTheme.ts` 的 8 色图表色板从 #5e6ad2 派生（首色除外，见下表），确保相邻色相间距 ≥40°：

| 索引 | 色相 (°) | 浅色模式 | 暗色模式 |
|------|---------|---------|---------|
| 0 | 175 | #0d9488 | #0fb89f |
| 1 | 276 | #9a6ad2 | #b88bf0 |
| 2 | 196 | #5e9ad2 | #8bb0f0 |
| 3 | 156 | #5ed2a6 | #8bf0c8 |
| 4 | 96 | #8ad25e | #b0f08b |
| 5 | 48 | #d2c25e | #f0e08b |
| 6 | 8 | #d27b5e | #f09d8b |
| 7 | 328 | #d25e8a | #f08bb0 |

索引 0 在本规格初稿中为 #5e6ad2 / #8b8df0（色相 236°），提交 `1dd03972`（2026-09-24）将其改为青色 #0d9488 / #0fb89f（色相 175°），其余 7 色未变。该色板按位置取色，现只供平台分布环形图（按占用名次）使用，类别色不再从它取（见下文「分类专用色板」）。

替换当前 `useChartTheme.ts` lines 19-21 中的 `['#0288d1', '#388e3c', '#f57c00', ...]`（浅色）和 `['#4fc3f7', '#81c784', '#ffb74d', ...]`（暗色）。

多系列图表（>2 系列）添加 dash pattern 变化：系列 0 实线、系列 1 虚线（strokeDasharray="5 3"）、系列 2 点线（strokeDasharray="1 3"），循环使用。确保色盲用户可区分相邻系列。

**分类专用色板**（提交 `4ec2ddaa`，2026-12-17）

存储构成（源码 / 制品 / 缓存 / 程序数据 / 其他文件）的类别色不再从上述 8 色色板按下标取，而是每个类别一个专有色，亮暗两套，集中定义在 `useChartTheme.ts` 的 `CATEGORY_COLORS`，经 `useChartTheme()` 返回的 `series` 映射按类别键取色：

| 类别键 | 类别 | 浅色模式 | 暗色模式 |
|------|---------|---------|---------|
| `source` | 源码 | #0d9488 | #0fb89f |
| `release` | 制品 | #8f5c3a | #b98a63 |
| `cache` | 缓存 | #1f7da3 | #74c6e7 |
| `programData` | 程序数据 | #d2608c | #f08db3 |
| `otherFiles` | 其他文件 | #2f2b3b | #7d8590 |

`series` 映射中不写死色值的角色沿用主题令牌：

| 角色 | 含义 | 取值 |
|------|---------|---------|
| `total` | 渡口路径占用（RepoHarbor 数据总量） | `theme.palette.primary.main`（#5e6ad2） |
| `files` | 数量趋势图的文件数 | `theme.palette.primary.main`（#5e6ad2） |
| `syncItems` | 数量趋势图的同步项数 | `theme.palette.text.secondary` |
| `anomaly` | 大小趋势图的异常点 | `theme.palette.warning.main`（#f5a623） |

- 主色统一表示「RepoHarbor 整体」：磁盘环形图的「RepoHarbor 占用」扇区、仓库排行长度条以及渡口路径占用的迷你趋势线与总量线都用主色；五个类别色避开主色（蓝紫）、警示色（橙）与错误色（红）
- 类别色对卡片背景的对比度：浅色（#fafafa）不低于 3:1，暗色（#0f0f10）不低于 4.5:1
- 各图表组件按类别键取色，不写下标：同一类别在所有图表中同色，图表缺少某一项时其余类别的颜色不变
- RepoHarbor 占用构成环形图、大小趋势图、数量趋势图与趋势迷你图全部从该映射取色；平台分布环形图不在其内

### §A3. Error Boundary

新建 `frontend/src/components/ErrorBoundary.tsx`：

```tsx
interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
  routeLevel?: boolean;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? <DefaultErrorFallback error={this.state.error} routeLevel={this.props.routeLevel} />;
    }
    return this.props.children;
  }
}
```

`DefaultErrorFallback` 组件：
- 全局级（`routeLevel=false`）：全屏居中布局，`ErrorOutlineIcon`（fontSize large, color error），标题，描述，"重新加载"按钮（contained）+ "返回首页"按钮（outlined，navigate('/')），可折叠技术详情（Collapse，仅显示 error.message + stack）
- 路由级（`routeLevel=true`）：内容区内 `Alert`（severity error）+ "重新加载"按钮 + "返回首页"按钮，侧边栏不受影响

`main.tsx` 修改：
```tsx
<StrictMode>
  <EmotionCacheProvider>
    <AppThemeProvider>
      <ErrorBoundary>
        <HashRouter>
          <App />
        </HashRouter>
      </ErrorBoundary>
    </AppThemeProvider>
  </EmotionCacheProvider>
</StrictMode>
```

`App.tsx` 修改：每个路由 element 被 `<ErrorBoundary routeLevel key={location.pathname}>` 包裹，通过 key 在路由切换时重置 ErrorBoundary 状态：
```tsx
<Route path="/storage-stats" element={<ErrorBoundary routeLevel><StorageStatsView onToast={addToast} /></ErrorBoundary>} />
```

### §A4. Emoji 替换为 MUI 图标

| Emoji | MUI 图标 | 使用位置 | 备注 |
|-------|---------|---------|------|
| ⚠ | WarningIcon | DiskUsageBar 警告、StorageStatsView 过期警告 | 已导入 |
| 📁 | InsertDriveFileOutlined | StorageStatsView 缓存路径前缀 | 16px，inline；Sidebar 渡口列表用 FolderOutlined |
| ☀ | LightModeOutlined | Sidebar 主题切换（浅色） | 与 Sidebar *Outlined 风格一致 |
| ☾ | DarkModeOutlined | Sidebar 主题切换（暗色） | 与 Sidebar *Outlined 风格一致 |
| ✓ | CheckCircleIcon | RepositoryView 同步状态、DockEditPreviewModal | JSX 中使用图标组件 |
| → | ArrowForwardIcon | StorageStatsView 导航箭头、DockEditPreviewModal 路径分隔 | fontSize="small", verticalAlign="middle" |

Toast 消息中的 `✓`（`RepositoryView.tsx:350`, `DockCenterView.tsx:280`）不能嵌入 MUI 图标组件，改为新增 i18n key `cancelSuccess`（"取消成功"/"Cancel successful"），移除 `+ ' ✓'` 拼接。

DockEditPreviewModal 中的 `→` 路径分隔符（lines 100, 131, 136）从纯文本改为 JSX flex 布局：`<Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}><code>{oldPath}</code><ArrowForwardIcon fontSize="small" /><code>{newPath}</code></Box>`。

### §A5. 术语统一

| 当前标签 | 统一标签 (EN) | 统一标签 (ZH) | i18n key | Tooltip 策略 |
|---------|-------------|-------------|----------|-------------|
| dock_path_size | Disk Usage | 磁盘占用 | `diskUsage` | 显式 InfoIcon（与 assetSize 最易混淆） |
| sync_items_size | Asset Size | 资产总量 | `assetSize` | 显式 InfoIcon |
| Cache Size | Sync Cache Size | 同步缓存大小 | `syncCacheSize` | 显式 InfoIcon |
| Snapshot (存储扫描) | Scan Now | 立即扫描 | `scanNow` | 无 Tooltip（自解释） |
| Growth Rate | Daily Growth Rate | 日增长率 | `dailyGrowthRate` | 无 Tooltip（重命名后自解释） |
| Total Size | Total Size | 总大小 | `totalSize` | 无 Tooltip（自解释） |
| Program Data | Program Data | 程序数据 | `programData` | 显式 InfoIcon（概念不透明） |
| Source | Source | 数据源 | `source` | 显式 InfoIcon（领域术语） |
| Release | Release | 发布源 | `release` | 显式 InfoIcon（领域术语） |

Tooltip 实现策略：
- **显式 InfoIcon**（4 个）：`<Tooltip title={t('...')}><InfoOutlinedIcon fontSize="small" sx={{ ml: 0.5, color: 'text.disabled' }} /></Tooltip>` 放在标签旁
- **无 Tooltip**（5 个）：标签重命名后自解释，不加 InfoIcon，减少视觉噪音
- 不在所有标签上加 InfoIcon，避免密集卡片上的"针孔图案"

### §A6. 中文"渡口"一致性

`i18n.ts` 中所有中文翻译值中的 "Dock" 统一替换为"渡口"。实际存在的 15 个 key（非 spec 初始列表的 17 个假设 key）：

| i18n key | 当前值 (ZH) | 修正值 (ZH) |
|----------|------------|------------|
| dockDeleteConfirmTitle | "删除 Dock" | "删除渡口" |
| dockDeleteConfirmMessage | "这将删除 Dock 及其所有同步项。此操作不可撤销。" | "这将删除渡口及其所有同步项。此操作不可撤销。" |
| dockDeleteOverlapWarning | "警告：此 Dock 的路径与其他 {count} 个 Dock 重叠..." | "警告：此渡口的路径与其他 {count} 个渡口重叠..." |
| dockDeleteEmpty | "此 Dock 为空，可以安全删除。" | "此渡口为空，可以安全删除。" |
| wizardInvalidName | "Dock 名称包含无效字符..." | "渡口名称包含无效字符..." |
| wizardStepDock | "Dock" | "渡口" |
| wizardWelcomeHelp | "...首个 Dock。" | "...首个渡口。" |
| wizardDockNameHelp | "Dock 是同步仓库的容器..." | "渡口是同步仓库的容器..." |
| wizardDockPathHelp | "此 Dock 的仓库存储文件夹..." | "此渡口的仓库存储文件夹..." |
| storageNoDocksHint | "创建 Dock 以查看存储统计" | "创建渡口以查看存储统计" |
| storageDockPathSize | "Dock 路径占用" | "渡口路径占用" |
| syncAll | "同步全部 Dock" | "同步全部渡口" |
| pathOverlapDetail | "Dock \"{otherDock}\" 的路径...此 dock 的路径..." | "渡口 \"{otherDock}\" 的路径...此渡口的路径..." |
| dockGroupNameHint | "...相同分组名称的 Dock 将显示在一起。" | "...相同分组名称的渡口将显示在一起。" |
| dockNotFound | "未找到 Dock" | "未找到渡口" |

注：`pathOverlapDetail` 中同时包含大写 "Dock" 和小写 "dock"，均需替换。

### §A7. storageCacheHint 显示

`StorageStatsView.tsx` 缓存目录卡片把完整说明作为常显文本显示，不依赖悬停（T20 改版，UF-29）：

```tsx
<SectionHeader title={t('storageCacheDir')} />
<Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
  {t('storageCacheHint')}
</Typography>
```

- 「缓存大小」读数旁的说明图标同样使用 `storageCacheHint` 作为 Tooltip，图标颜色为 `text.secondary`（不再使用 `text.disabled`）。
- 缓存磁盘统计缺失时，占位卡仍常显这段说明，并附 `storageCacheUnavailable`。
- i18n key `storageCacheAutoClean`（EN "Auto-cleaned after sync" / ZH "同步后自动清理"）已随 T20 改版删除：精简提示不再需要，缓存概念只由 `storageCacheHint` 一处说明。

### §A8. 平台显示名

平台字符串映射：

| 原始值 | 显示名 |
|-------|-------|
| github | GitHub |
| gitlab | GitLab |
| gitea | Gitea |
| gitee | Gitee |
| bitbucket | Bitbucket |
| (其他) | 首字母大写 |

映射函数定义在 `utils/format.ts`：
```typescript
export function platformDisplayName(platform: string): string {
  const known: Record<string, string> = {
    github: 'GitHub', gitlab: 'GitLab', gitea: 'Gitea',
    gitee: 'Gitee', bitbucket: 'Bitbucket',
  };
  return known[platform.toLowerCase()] ?? platform.charAt(0).toUpperCase() + platform.slice(1);
}
```

所有显示 `platform` 原始字符串的位置替换为 `platformDisplayName(platform)`。

### §A9. 卡片视觉一致性

DashboardView 和 StorageStatsView 卡片统一：
- 统一使用 MUI 图标（非自定义 SVG 或 emoji）
- DockCard 添加 hover 效果（与全局 MuiCard hover 一致：translateY(-1px) + boxShadow），确保 DockCard 的 `sx` 不覆盖全局 hover
- DockCard 顶部色条从 4px 增至 6px
- Source/Release 有视觉区分：使用类别色而非 theme secondary（secondary = #dc004e 红色，读作错误/危险），颜色按类别键取自 `useChartTheme()` 的 `series` 映射
  - 历史记录：曾在 Source / Release 卡片上加 `borderLeft: 3px solid` 左边框，颜色取图表色板 colors[0] / colors[1]（02f3c16f 引入，3a0ca94e 随存储页重建移除）；当前代码已无此左边框，也不再按下标取色

`theme/index.ts` MuiCard hover 已有 `translateY(-1px)`，确保 DockCard 不覆盖此样式。

### §A10. 程序数据进度条阈值变色

程序数据 LinearProgress 使用阈值变色（与 DiskUsageBar 一致）：

```typescript
function getProgressColor(percent: number): 'primary' | 'warning' | 'error' {
  if (percent > 90) return 'error';
  if (percent > 75) return 'warning';
  return 'primary';
}
```

`color={getProgressColor(programDataPercent)}` 替代当前固定 `color="primary"`。

error 状态（>90%）添加 pulse 动画（theme 已有 `@keyframes pulse`）：
```tsx
sx={{ height: 8, borderRadius: 4, animation: programDataPercent > 90 ? 'pulse 2s ease-in-out infinite' : 'none' }}
```

### §A11. 渐变 ID 隔离

StorageStatsView 和其他使用 SVG 渐变的组件，渐变 ID 使用 React `useId()` 生成唯一前缀，冒号替换为下划线：

```tsx
const uid = useId().replace(/:/g, '_');
// ...
<linearGradient id={`${uid}-gradient`}>
// ...
fill={`url(#${uid}-gradient)`}
```

替换当前硬编码的 `id="colorDockPath"`, `id="colorSource"`, `id="colorRelease"`, `id="colorFilesCount"`, `id="colorSyncItemsCount"`。

### §A12. 单数据点图表处理

趋势图数据点 < 2 时，不渲染 AreaChart，显示占位图表轮廓 + 居中提示：

```tsx
{data.length < 2 ? (
  <Box sx={{ position: 'relative', height: 320, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
    {/* 占位图表轮廓：淡色坐标轴和网格 */}
    <Box sx={{ position: 'absolute', inset: 0, opacity: 0.1, borderBottom: 1, borderLeft: 1, borderColor: 'text.primary' }} />
    <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center' }}>
      {t('needMoreData')}
    </Typography>
  </Box>
) : (
  <ResponsiveContainer width="100%" height={320}>
    <AreaChart data={data}>...</AreaChart>
  </ResponsiveContainer>
)}
```

占位轮廓保持与图表区域相同高度，减少布局偏移，传达"图表将在此处显示"的视觉信号。

### §A13. 响应式图表统一

AreaChart 统一使用 `ResponsiveContainer`：

```tsx
<ResponsiveContainer width="100%" height={320}>
  <AreaChart data={data}>...</AreaChart>
</ResponsiveContainer>
```

PieChart（donut）和动态高度 BarChart 保留 `useContainerWidth`（ResponsiveContainer 不适用于 PieChart 的 cx/cy 百分比计算和 BarChart 的动态高度 `Math.max(200, data.length * 50)`）。

移除 `useContainerWidth` 中仅用于 AreaChart 的相关代码，保留 PieChart 和 BarChart 的使用。`containerRef` 和 `width` state 保留给 PieChart/BarChart 使用。

### §A14. Caption 字号

`theme/index.ts` 中 caption 字号从 `0.6875rem`（11px）增至 `0.75rem`（12px）：

```typescript
caption: {
  fontSize: '0.75rem',  // was 0.6875rem
},
```

`overline` 变体保持 `0.6875rem`（11px），依靠 `textTransform: 'uppercase'` + `letterSpacing` 与 caption 区分。

### §A15. 硬编码字符串 i18n

| 当前硬编码 | i18n key | EN | ZH |
|-----------|----------|----|----|
| "Xs ago" / "Xm ago" / "Xh ago" | `relativeTimeSeconds` / `relativeTimeMinutes` / `relativeTimeHours` | "{count}s ago" / "{count}m ago" / "{count}h ago" | "{count}秒前" / "{count}分钟前" / "{count}小时前" |
| "Used" | `storageUsed` | Used | 已用 |
| "Free" | `storageAvailable` | Free | 可用 |
| "Daily at" | `scheduleDailyAt` | Daily at | 每日 |
| "Weekly on" | `scheduleWeeklyOn` | Weekly on | 每周 |
| task.status (success) | `taskStatusSuccess` | Success | 成功 |
| task.status (failed) | `taskStatusFailed` | Failed | 失败 |
| task.status (running) | `taskStatusRunning` | Running | 进行中 |
| task.status (cancelled) | `taskStatusCancelled` | Cancelled | 已取消 |
| task.status (interrupted) | `taskStatusInterrupted` | Interrupted | 已中断 |
| "Cancel successful" | `cancelSuccess` | Cancel successful | 取消成功 |

i18n 值使用 `{count}` 单花括号格式（与现有 `t()` 函数的简单替换一致，非 i18next `{{count}}` 双花括号）。

`formatRelativeTime` 函数修改为接受 `t` 函数参数，使用 i18n key。`DashboardView.tsx:24-36` 的本地 `formatRelativeTime` 替换为 import 共享版本。

BatchSyncSummary `task.status` 使用 lookup map：
```typescript
const statusLabels: Record<string, string> = {
  success: t('taskStatusSuccess'),
  failed: t('taskStatusFailed'),
  running: t('taskStatusRunning'),
  cancelled: t('taskStatusCancelled'),
  interrupted: t('taskStatusInterrupted'),
};
const label = statusLabels[task.status] ?? task.status;
```

## i18n 新增 key

| key | EN | ZH |
|-----|----|----|
| `diskUsage` | Disk Usage | 磁盘占用 |
| `assetSize` | Asset Size | 资产总量 |
| `syncCacheSize` | Sync Cache Size | 同步缓存大小 |
| `scanNow` | Scan Now | 立即扫描 |
| `dailyGrowthRate` | Daily Growth Rate | 日增长率 |
| `totalSize` | Total Size | 总大小 |
| `programData` | Program Data | 程序数据 |
| `source` | Source | 数据源 |
| `release` | Release | 发布源 |
| `diskUsageTooltip` | Actual disk space used by the dock directory | 渡口目录在磁盘上的实际占用大小 |
| `assetSizeTooltip` | Total size of all synced repositories | 所有同步仓库的总大小 |
| `syncCacheSizeTooltip` | Git sync cache — temporary clones created during sync, auto-cleaned after completion | Git 同步缓存——同步期间产生的临时克隆副本，同步完成后自动清理 |
| `programDataTooltip` | Disk space used by the dock program files | 渡口程序自身文件占用空间 |
| `sourceTooltip` | Original hosting platform of the repository | 仓库的原始托管平台 |
| `releaseTooltip` | Release mirror or sync target of the repository | 仓库的发布镜像或同步目标 |
| `needMoreData` | Need more data to display chart | 需要更多数据才能显示图表 |
| `relativeTimeSeconds` | {count}s ago | {count}秒前 |
| `relativeTimeMinutes` | {count}m ago | {count}分钟前 |
| `relativeTimeHours` | {count}h ago | {count}小时前 |
| `storageUsed` | Used | 已用 |
| `storageAvailable` | Free | 可用 |
| `scheduleDailyAt` | Daily at | 每日 |
| `scheduleWeeklyOn` | Weekly on | 每周 |
| `taskStatusSuccess` | Success | 成功 |
| `taskStatusRunning` | Running | 进行中 |
| `taskStatusFailed` | Failed | 失败 |
| `taskStatusCancelled` | Cancelled | 已取消 |
| `taskStatusInterrupted` | Interrupted | 已中断 |
| `cancelSuccess` | Cancel successful | 取消成功 |
| `errorBoundaryTitle` | Something went wrong | 出错了 |
| `errorBoundaryDescription` | An unexpected error occurred. Try reloading the page. | 发生了意外错误，请尝试重新加载页面。 |
| `errorBoundaryReload` | Reload | 重新加载 |
| `errorBoundaryGoHome` | Go to Dashboard | 返回首页 |
| `errorBoundaryDetails` | Technical details | 技术详情 |

注：`storageCacheAutoClean`（Auto-cleaned after sync / 同步后自动清理）已在 T20 改版中删除，缓存说明改为常显的 `storageCacheHint` 文本，见 §A7。

## Scenario: formatSize unified implementation

When any component needs to format byte sizes:
- `formatSize` from `utils/format.ts` is the only implementation
- Supports B, KB, MB, GB, TB, PB units with 1024 base
- Uses toFixed(1) precision for KB and above; B values are integers (no ".0" suffix)
- Returns "0 B" for zero, negative, NaN, and Infinity inputs
- Index is clamped to prevent PB overflow (units.length - 1)
- ReleaseSyncPreviewModal.tsx, DockEditPreviewModal.tsx, DiskUsageBar.tsx import from utils/format
- No local formatSize/formatBytes copies exist in component files
- DockEditPreviewModal shows "—" for zero values via caller-side conditional, not via formatSize

## Scenario: Chart palette aligned with primary color

When charts render in any view:
- useChartTheme.ts color palette is derived from #5e6ad2, except its first color
- Light mode first color is teal #0d9488 (dark mode #0fb89f); it replaced #5e6ad2 / #8b8df0 in commit 1dd03972
- Dark mode colors are lightened versions (L ~75%) of light mode palette
- Adjacent colors have ≥40° hue gap for distinguishability
- No Material Design default blue-green colors (#0288d1, #388e3c, #4fc3f7, #81c784)
- Multi-series charts (>2 series) use dash patterns (solid, dashed, dotted) in addition to color
- The positional palette is only used by the platform distribution donut (ranked by usage)

## Scenario: Storage category colors come from the category palette

When the storage charts render in any view:
- useChartTheme.ts returns a `series` mapping keyed by chart role, and the five composition categories each have one dedicated color per theme — light: source #0d9488, release #8f5c3a, cache #1f7da3, programData #d2608c, otherFiles #2f2b3b; dark: #0fb89f, #b98a63, #74c6e7, #f08db3, #7d8590
- Charts take a category color by its key and never by its position, so a category keeps its color across charts and when another part is missing
- The dock usage total and the file count use the primary color, the sync-item count uses text.secondary and the anomaly points use warning.main
- No category color uses the hue of the primary, warning or error color

## Scenario: Error Boundary wraps routes and global

When the application loads:
- main.tsx has ErrorBoundary wrapping HashRouter (global level)
- App.tsx has ErrorBoundary (routeLevel) wrapping each Route element
- ErrorBoundary is keyed by location.pathname to reset state on route change
- On crash, shows error title, description, "Reload" button, and "Go to Dashboard" button
- Route-level crash preserves sidebar navigation (sidebar is outside route ErrorBoundary)
- Global crash shows full-screen error page with ErrorOutlineIcon
- Collapsible "Technical details" section shows error message and stack trace
- componentDidCatch logs error to console for debugging

## Scenario: Emoji replaced with MUI icons

When any view renders icons:
- No emoji characters (⚠ 📁 ☀ ☾ ✓ →) appear in JSX
- WarningIcon replaces ⚠ in DiskUsageBar warnings and StorageStatsView expiry warnings
- InsertDriveFileOutlined (16px) replaces 📁 in StorageStatsView inline path prefixes
- FolderOutlined replaces 📁 in Sidebar dock list
- LightModeOutlined replaces ☀ in Sidebar theme toggle (light mode)
- DarkModeOutlined replaces ☾ in Sidebar theme toggle (dark mode)
- CheckCircleIcon replaces ✓ in RepositoryView sync status and DockEditPreviewModal JSX
- ArrowForwardIcon (fontSize="small") replaces → in StorageStatsView navigation and DockEditPreviewModal path separator
- Toast messages use i18n key cancelSuccess instead of appending "✓" to strings
- DockEditPreviewModal path separator uses flex layout with ArrowForwardIcon between code elements

## Scenario: Terminology unified with reduced Tooltip density

When user views storage statistics or dock management:
- dock_path_size labeled "磁盘占用" / "Disk Usage" with explicit InfoOutlinedIcon + Tooltip
- sync_items_size labeled "资产总量" / "Asset Size" with explicit InfoOutlinedIcon + Tooltip
- "Cache Size" renamed to "同步缓存大小" / "Sync Cache Size" with explicit InfoOutlinedIcon + Tooltip
- "Program Data" has explicit InfoOutlinedIcon + Tooltip
- "Source" and "Release" have explicit InfoOutlinedIcon + Tooltip
- "Scan Now", "Daily Growth Rate", "Total Size" are renamed but have NO info icon (self-explanatory)
- Only 5 InfoOutlinedIcons on the storage page (not 10+), reducing visual clutter

## Scenario: Chinese "渡口" consistency

When user views any Chinese translation:
- All 15 i18n keys that previously used "Dock" in Chinese values now use "渡口"
- Both uppercase "Dock" and lowercase "dock" in Chinese values are replaced
- No "Dock" or "dock" appears in any Chinese translation value in i18n.ts
- Keys include: dockDeleteConfirmTitle, dockDeleteConfirmMessage, dockDeleteOverlapWarning, dockDeleteEmpty, wizardInvalidName, wizardStepDock, wizardWelcomeHelp, wizardDockNameHelp, wizardDockPathHelp, storageNoDocksHint, storageDockPathSize, syncAll, pathOverlapDetail, dockGroupNameHint, dockNotFound

## Scenario: storageCacheHint displayed as always-visible text

When user views cache size section in StorageStatsView:
- Full text "Git 同步缓存——同步期间产生的临时克隆副本，同步完成后自动清理。" / "Git sync cache — temporary clones stored during repository synchronization. Auto-cleaned after sync completes." appears as plain body2 text in `text.secondary` below the cache directory heading, without hovering
- InfoOutlinedIcon next to the cache size reading opens a Tooltip with the same storageCacheHint explanation; the icon is rendered in `text.secondary`, not `text.disabled`
- When cache disk statistics are unavailable, the placeholder card still shows the explanation together with the "暂无缓存磁盘统计数据" / "Cache disk statistics are not available right now." note

## Scenario: Platform display names

When user views platform names in any view:
- Raw platform strings (github, gitlab, gitea, gitee, bitbucket) replaced with display names
- "github" displays as "GitHub"
- "gitlab" displays as "GitLab"
- Unknown platforms use capitalized first letter
- platformDisplayName function in utils/format.ts

## Scenario: Card visual consistency

When user views DashboardView and StorageStatsView cards:
- All cards use MUI icons (no custom SVG or emoji)
- DockCard has hover effect (translateY(-1px) + boxShadow) matching global MuiCard hover, not overridden by sx
- DockCard top color bar is 6px (not 4px)
- Source and Release are told apart by their category colors, taken by key from `useChartTheme().series` and identical to their legend colors in the charts; the cards have no colored left border (the left border of the first implementation was removed with the storage page rebuild, see §A9)

## Scenario: Program data progress bar threshold coloring with pulse

When user views program data LinearProgress:
- >90% usage: error color (red) with pulse animation (2s ease-in-out infinite)
- >75% usage: warning color (orange), no pulse
- Other: primary color (theme), no pulse
- Consistent with DiskUsageBar 3-level color system
- Pulse animation uses existing theme @keyframes pulse

## Scenario: Gradient ID isolation with sanitized useId

When SVG gradients are used in StorageStatsView or other components:
- Gradient IDs use React useId() prefix with colons replaced by underscores
- No hardcoded "colorDockPath", "colorSource", "colorRelease", "colorFilesCount", "colorSyncItemsCount" IDs
- Multiple instances of same component don't cause ID conflicts
- SVG url(#...) references match gradient element IDs exactly

## Scenario: Single data point chart with placeholder outline

When trend chart has fewer than 2 data points:
- AreaChart is not rendered
- Shows placeholder chart outline (faded border bottom + left) with "需要更多数据才能显示图表" centered
- Placeholder has same height (320px) as chart area to prevent layout shift
- Communicates that a chart will appear here when more data is available

## Scenario: Responsive chart unified for AreaCharts only

When charts render in any view:
- AreaCharts use ResponsiveContainer from recharts (width="100%", height={320})
- PieChart (donut) retains useContainerWidth hook (ResponsiveContainer incompatible with PieChart cx/cy)
- Dynamic-height BarChart retains useContainerWidth (height = Math.max(200, data.length * 50))
- useContainerWidth hook is retained but only used by PieChart and BarChart
- No containerRef or width state for AreaChart sizing

## Scenario: Caption font size increased

When user views caption text:
- theme/index.ts caption fontSize is 0.75rem (12px)
- Was previously 0.6875rem (11px)
- Applies to all Typography variant="caption" instances
- overline variant remains at 0.6875rem (11px) — differentiation via uppercase + letterSpacing

## Scenario: Hardcoded strings internationalized

When user views relative time, chart labels, or schedule text:
- formatRelativeTime uses i18n keys (relativeTimeSeconds, relativeTimeMinutes, relativeTimeHours) with {count} single-brace format
- DashboardView local formatRelativeTime replaced with shared import from relativeTime.ts
- Chart labels "Used"/"Free" use t('storageUsed')/t('storageAvailable')
- Schedule strings "Daily at"/"Weekly on" use t('scheduleDailyAt')/t('scheduleWeeklyOn')
- BatchSyncSummary task.status values use lookup map with i18n labels (taskStatusSuccess, taskStatusRunning, taskStatusFailed, taskStatusCancelled, taskStatusInterrupted)
- Toast messages use cancelSuccess i18n key instead of hardcoded "✓" suffix
- No hardcoded English strings in JSX for user-visible text
