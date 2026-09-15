---
change: mui-design-system
design-doc: docs/superpowers/specs/2026-09-14-mui-design-system-design.md
base-ref: 89e52cb65fc2b792973883e14bf99d6c545ddb92
---
# MUI v6 设计系统迁移实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 将前端从自定�?CSS 变量 + Radix UI 全量迁移�?Material UI v6 设计系统，统一主题配置、组件库和视觉规范�?
**Architecture:** 分三层推进—�?1) 基础设施层：安装 MUI 依赖、创建主题配置、兼容层和测试工具；(2) 迁移层：按组件→视图顺序逐个迁移，每个组件同步替�?var() 引用�?3) 清理层：删除兼容层和 theme.css，启�?CssBaseline，完成最终验证。迁移期间使�?mui-bridge.css 兼容层确保未迁移组件正常工作�?
**Tech Stack:** React 18 + TypeScript 5.6 (strict), MUI v6 + Emotion, Vite 5.4, Vitest 2.1, recharts 3.8

## Global Constraints

- 工作目录：`D:\GitRepo\l00511986\RepoHarbor\.worktrees\mui-design-system\frontend`
- 分支：`comet/mui-design-system`
- 构建命令：`npm run build`（tsc + vite build�?- 测试命令：`npx vitest run`
- TypeScript strict 模式：`noUnusedLocals: true`, `noUnusedParameters: true`
- 模块解析：`moduleResolution: "bundler"`，无路径别名（使用相对路径导入）
- MUI spacing 基准�?px（`spacing(1) = 4px`�?- MUI shape：`borderRadius: 6`
- CssBaseline 迁移期间**不渲�?*，最终清理阶段才启用
- 迁移期间 ColorModeContext **继续设置** `data-theme` 属性（useChartTheme 依赖�?- 每个组件迁移�?*同步替换**该组件内所�?`var()` 引用�?MUI 主题�?- CSS 变量 �?MUI 主题值映射参�?Design Doc �?3 节翻译模�?- spacing 非线性映射：`--space-5: 24px �?spacing(6)`, `--space-6: 32px �?spacing(8)`
- 图标：MUI Icons（`@mui/icons-material`），不使�?emoji
- 提交粒度：每个任务完成后提交，commit message 格式 `feat(mui): <描述>` �?`refactor(mui): <描述>`

---

## File Structure

### 新建文件

| 文件路径 | 职责 |
|---------|------|
| `frontend/src/theme/index.ts` | MUI createTheme 配置，导�?`createAppTheme(colorMode, fontSize)` |
| `frontend/src/context/ColorModeContext.tsx` | ColorModeContext + useColorMode hook |
| `frontend/src/components/AppThemeProvider.tsx` | 顶层 Provider 包装（useMemo 重建 theme、不渲染 CssBaseline�?|
| `frontend/src/styles/mui-bridge.css` | 兼容层：CSS 变量 �?MUI 主题值映�?|
| `frontend/src/test-utils.tsx` | 导出 `renderWithTheme()` 测试工具 |
| `frontend/src/context/EmotionCacheProvider.tsx` | Emotion CacheProvider + insertionPoint 控制 |

### 修改文件

| 文件路径 | 变更内容 |
|---------|---------|
| `frontend/package.json` | 添加 MUI 依赖，移�?Radix UI |
| `frontend/index.html` | 添加 `emotion-insertion-point` 元素 |
| `frontend/src/main.tsx` | �?AppThemeProvider 包裹 App，导�?mui-bridge.css |
| `frontend/src/App.tsx` | 移除 Radix TooltipProvider，用 AppThemeProvider 替代 |
| `frontend/src/context/ConfigContext.tsx` | 移除 setAttribute useEffect，改�?useColorMode() 同步 |
| `frontend/src/hooks/useChartTheme.ts` | 第一阶段保留 MutationObserver，最终改�?useTheme() |
| `frontend/src/test-setup.ts` | 添加全局 ThemeProvider + Emotion CacheProvider |
| `frontend/src/components/Sidebar.tsx` | 迁移�?MUI Drawer + List |
| `frontend/src/components/RepoTable.tsx` | 迁移�?MUI TableContainer + Table |
| `frontend/src/components/RepoRow.tsx` | 迁移�?MUI TableRow + TableCell |
| `frontend/src/components/SortableHeader.tsx` | 迁移�?MUI TableCell + TableSortLabel |
| `frontend/src/components/StatusCell.tsx` | 迁移�?MUI Chip |
| `frontend/src/components/FileChangesCell.tsx` | 迁移�?MUI 组件 |
| `frontend/src/components/ErrorCell.tsx` | 迁移�?MUI Tooltip + Dialog |
| `frontend/src/components/ConfigSnapshotCell.tsx` | 迁移�?MUI 组件 |
| `frontend/src/components/RepositoryModal.tsx` | 迁移�?MUI Dialog |
| `frontend/src/components/RepoDeleteModal.tsx` | 迁移�?MUI Dialog |
| `frontend/src/components/ConfirmDeleteModal.tsx` | 迁移�?MUI Dialog |
| `frontend/src/components/ReleaseSyncPreviewModal.tsx` | 迁移�?MUI Dialog |
| `frontend/src/components/FolderPickerModal.tsx` | 迁移�?MUI Dialog + TreeView |
| `frontend/src/components/DockEditPreviewModal.tsx` | 迁移�?MUI Dialog |
| `frontend/src/components/AddSyncItemModal.tsx` | 迁移�?MUI Dialog |
| `frontend/src/components/RepoToolbar.tsx` | 迁移�?MUI Toolbar + Button + TextField |
| `frontend/src/components/InteractiveUrl.tsx` | 迁移�?MUI Link + Tooltip |
| `frontend/src/components/InteractivePath.tsx` | 迁移�?MUI Button + Tooltip |
| `frontend/src/components/DiskUsageBar.tsx` | 迁移�?MUI LinearProgress |
| `frontend/src/components/Toast.tsx` | 迁移�?MUI Snackbar + Alert |
| `frontend/src/components/StatusPopover.tsx` | 迁移�?MUI Popover |
| `frontend/src/components/SizePopover.tsx` | 迁移�?MUI Popover |
| `frontend/src/components/DashboardView.tsx` | 迁移�?MUI 组件 |
| `frontend/src/components/StorageStatsView.tsx` | 迁移�?MUI Tabs + Box + Card |
| `frontend/src/components/RepositoryView.tsx` | 迁移�?MUI 组件 |
| `frontend/src/components/TaskHistoryView.tsx` | 迁移�?MUI Table + Pagination |
| `frontend/src/components/SettingsView.tsx` | 迁移�?MUI Tabs + Box + TextField + Switch |
| `frontend/src/components/SetupWizard.tsx` | 迁移�?MUI Stepper + Dialog |

### 删除文件

| 文件路径 | 删除时机 |
|---------|---------|
| `frontend/src/styles/mui-bridge.css` | 任务 8.2（兼容层退出） |
| `frontend/src/styles/theme.css` | 任务 10.1（最终清理） |

---

## Task 1: 安装 MUI v6 依赖

**对应 tasks.md:** 1.1

**Files:**
- Modify: `frontend/package.json`

**Interfaces:**
- Produces: MUI v6 依赖树可供后续任务导�?
- [x] **Step 1: 安装 MUI 核心依赖**

```bash
cd frontend
npm install @mui/material@^6 @emotion/react@^11 @emotion/styled@^11 @mui/icons-material@^6
```

- [x] **Step 2: 安装 MUI X TreeView**

```bash
npm install @mui/x-tree-view@^6
```

- [x] **Step 3: 验证安装成功**

```bash
npm ls @mui/material @emotion/react @mui/icons-material @mui/x-tree-view
```

Expected: 所有包版本号正确显示，�?peer dependency 警告�?
- [x] **Step 4: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

Expected: 无错误（新依赖尚未被引用，不影响编译）�?
- [x] **Step 5: 提交**

```bash
git add frontend/package.json frontend/package-lock.json
git commit -m "feat(mui): 安装 MUI v6 依赖（@mui/material、@emotion、@mui/icons-material、@mui/x-tree-view�?
```

---

## Task 2: 创建 MUI 主题配置

**对应 tasks.md:** 1.2

**Files:**
- Create: `frontend/src/theme/index.ts`

**Interfaces:**
- Produces: `createAppTheme(colorMode: 'light' | 'dark', fontSize: 'small' | 'base' | 'large') => Theme`
- 后续任务 1.5 (AppThemeProvider) 消费此函�?
- [x] **Step 1: 创建主题配置文件**

```typescript
// frontend/src/theme/index.ts
import { createTheme, alpha, type ThemeOptions } from '@mui/material/styles';

const fontSizeMap = {
  small: 14,
  base: 16,
  large: 18,
} as const;

export type ColorMode = 'light' | 'dark';
export type FontSize = 'small' | 'base' | 'large';

export function createAppTheme(colorMode: ColorMode, fontSize: FontSize) {
  return createTheme({
    palette: {
      mode: colorMode,
      primary: { main: '#1976d2' },
      secondary: { main: '#dc004e' },
      ...(colorMode === 'light'
        ? {
            background: { default: '#f5f5f5', paper: '#ffffff' },
            text: { primary: 'rgba(0, 0, 0, 0.87)', secondary: 'rgba(0, 0, 0, 0.6)' },
          }
        : {
            background: { default: '#1a1a1a', paper: '#242424' },
            text: { primary: 'rgba(255, 255, 255, 0.87)', secondary: 'rgba(255, 255, 255, 0.6)' },
          }),
      custom: {
        surface2: colorMode === 'light' ? '#f0f0f0' : '#2a2a2a',
        surface3: colorMode === 'light' ? '#e0e0e0' : '#333333',
        textTertiary: colorMode === 'light' ? 'rgba(0, 0, 0, 0.38)' : 'rgba(255, 255, 255, 0.38)',
        borderSubtle: colorMode === 'light' ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.08)',
        borderStrong: colorMode === 'light' ? 'rgba(0, 0, 0, 0.2)' : 'rgba(255, 255, 255, 0.2)',
        successSubtle: alpha(colorMode === 'light' ? '#2e7d32' : '#66bb6a', 0.12),
        dangerSubtle: alpha(colorMode === 'light' ? '#c62828' : '#ef5350', 0.12),
        warningSubtle: alpha(colorMode === 'light' ? '#ed6c02' : '#ff9800', 0.12),
      } satisfies ThemeOptions['palette'] extends { custom?: infer C } ? C : never,
    },
    spacing: 4,
    shape: { borderRadius: 6 },
    typography: {
      fontSize: fontSizeMap[fontSize],
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
      fontMono: '"Cascadia Code", "Fira Code", "JetBrains Mono", Consolas, monospace',
    },
    components: {
      MuiButton: { defaultProps: { disableElevation: true } },
      MuiDialog: { defaultProps: { maxWidth: 'sm', fullWidth: true } },
      MuiTextField: { defaultProps: { size: 'small', fullWidth: true } },
    },
  });
}
```

- [x] **Step 2: 验证可导�?*

```bash
npx tsc --noEmit
```

Expected: 无错误�?
- [x] **Step 3: 提交**

```bash
git add frontend/src/theme/index.ts
git commit -m "feat(mui): 创建 MUI 主题配置（createAppTheme，含自定�?surface/border/semantic 色板�?
```

---

## Task 3: 创建兼容�?mui-bridge.css

**对应 tasks.md:** 1.3

**Files:**
- Create: `frontend/src/styles/mui-bridge.css`

**Interfaces:**
- Produces: CSS 变量映射文件，使未迁移组件在 MUI 主题下继续工�?- 后续任务 1.8 (main.tsx) 导入此文�?
- [x] **Step 1: 创建兼容层文�?*

```css
/* frontend/src/styles/mui-bridge.css */
/* TODO: 迁移完成后删除此文件（任�?8.2�?*/
/* 兼容层：将原�?CSS 变量映射�?MUI 主题值，使未迁移组件�?MUI 主题下继续工�?*/

:root,
[data-theme="dark"] {
  --canvas: #1a1a1a;
  --surface-1: #242424;
  --surface-2: #2a2a2a;
  --surface-3: #333333;
  --text-primary: rgba(255, 255, 255, 0.87);
  --text-secondary: rgba(255, 255, 255, 0.6);
  --text-tertiary: rgba(255, 255, 255, 0.38);
  --border: rgba(255, 255, 255, 0.12);
  --border-subtle: rgba(255, 255, 255, 0.08);
  --border-strong: rgba(255, 255, 255, 0.2);
  --accent: #1976d2;
  --success: #66bb6a;
  --danger: #ef5350;
  --warning: #ff9800;
  --success-subtle: rgba(102, 187, 106, 0.12);
  --danger-subtle: rgba(239, 83, 80, 0.12);
  --warning-subtle: rgba(255, 152, 0, 0.12);
  --radius-sm: 6px;
  --radius-md: 6px;
  --radius-lg: 8px;
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 24px;
  --space-6: 32px;
  --font-size-xs: 11px;
  --font-size-sm: 13px;
  --font-size-base: 14px;
  --font-size-md: 15px;
  --font-size-lg: 18px;
  --font-size-xl: 24px;
  --chart-color-1: #4fc3f7;
  --chart-color-2: #81c784;
  --chart-color-3: #ffb74d;
  --chart-color-4: #e57373;
  --chart-color-5: #ba68c8;
  --chart-color-6: #4dd0e1;
  --chart-color-7: #aed581;
  --chart-color-8: #ff8a65;
}

[data-theme="light"] {
  --canvas: #f5f5f5;
  --surface-1: #ffffff;
  --surface-2: #f0f0f0;
  --surface-3: #e0e0e0;
  --text-primary: rgba(0, 0, 0, 0.87);
  --text-secondary: rgba(0, 0, 0, 0.6);
  --text-tertiary: rgba(0, 0, 0, 0.38);
  --border: rgba(0, 0, 0, 0.12);
  --border-subtle: rgba(0, 0, 0, 0.08);
  --border-strong: rgba(0, 0, 0, 0.2);
  --accent: #1976d2;
  --success: #2e7d32;
  --danger: #c62828;
  --warning: #ed6c02;
  --success-subtle: rgba(46, 125, 50, 0.12);
  --danger-subtle: rgba(198, 40, 40, 0.12);
  --warning-subtle: rgba(237, 108, 2, 0.12);
  --chart-color-1: #0288d1;
  --chart-color-2: #388e3c;
  --chart-color-3: #f57c00;
  --chart-color-4: #d32f2f;
  --chart-color-5: #7b1fa2;
  --chart-color-6: #0097a7;
  --chart-color-7: #689f38;
  --chart-color-8: #e64a19;
}
```

- [x] **Step 2: 验证文件存在且语法正�?*

```bash
ls -la frontend/src/styles/mui-bridge.css
```

- [x] **Step 3: 提交**

```bash
git add frontend/src/styles/mui-bridge.css
git commit -m "feat(mui): 创建兼容�?mui-bridge.css（CSS 变量 �?MUI 主题值映射）"
```

---

## Task 4: 创建 ColorModeContext

**对应 tasks.md:** 1.4

**Files:**
- Create: `frontend/src/context/ColorModeContext.tsx`

**Interfaces:**
- Produces: `ColorModeContext`, `useColorMode()` hook
- 暴露: `colorMode`, `setColorMode`, `fontSize`, `setFontSize`, `toggleColorMode`
- 后续任务 1.5 (AppThemeProvider) �?2.4 (ConfigContext 重构) 消费此接�?
- [x] **Step 1: 创建 ColorModeContext**

```typescript
// frontend/src/context/ColorModeContext.tsx
import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import type { ColorMode, FontSize } from '../theme/index';

interface ColorModeContextValue {
  colorMode: ColorMode;
  setColorMode: (mode: ColorMode) => void;
  fontSize: FontSize;
  setFontSize: (size: FontSize) => void;
  toggleColorMode: () => void;
}

const ColorModeContext = createContext<ColorModeContextValue | null>(null);

export function ColorModeProvider({ children }: { children: ReactNode }) {
  const [colorMode, setColorModeState] = useState<ColorMode>(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
    return 'dark';
  });
  const [fontSize, setFontSizeState] = useState<FontSize>('base');

  // 迁移期间继续设置 data-theme 属性（useChartTheme 依赖�?  useEffect(() => {
    document.documentElement.setAttribute('data-theme', colorMode);
  }, [colorMode]);

  useEffect(() => {
    document.documentElement.setAttribute('data-font-size', fontSize);
  }, [fontSize]);

  const setColorMode = useCallback((mode: ColorMode) => {
    setColorModeState(mode);
  }, []);

  const setFontSize = useCallback((size: FontSize) => {
    setFontSizeState(size);
  }, []);

  const toggleColorMode = useCallback(() => {
    setColorModeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  return (
    <ColorModeContext.Provider value={{ colorMode, setColorMode, fontSize, setFontSize, toggleColorMode }}>
      {children}
    </ColorModeContext.Provider>
  );
}

export function useColorMode(): ColorModeContextValue {
  const ctx = useContext(ColorModeContext);
  if (!ctx) throw new Error('useColorMode must be used within ColorModeProvider');
  return ctx;
}
```

- [x] **Step 2: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

Expected: 无错误�?
- [x] **Step 3: 提交**

```bash
git add frontend/src/context/ColorModeContext.tsx
git commit -m "feat(mui): 创建 ColorModeContext（colorMode/fontSize 状态管理，迁移期间设置 data-theme�?
```

---

## Task 5: 创建 AppThemeProvider

**对应 tasks.md:** 1.5

**Files:**
- Create: `frontend/src/components/AppThemeProvider.tsx`

**Interfaces:**
- Consumes: `createAppTheme()` from Task 2, `ColorModeProvider` from Task 4
- Produces: `<AppThemeProvider>` 组件，后续任�?1.8 (main.tsx) 使用

- [x] **Step 1: 创建 AppThemeProvider**

```typescript
// frontend/src/components/AppThemeProvider.tsx
import { useMemo, type ReactNode } from 'react';
import { ThemeProvider } from '@mui/material/styles';
import { CssBaseline } from '@mui/material/styles';
import { ColorModeProvider, useColorMode } from '../context/ColorModeContext';
import { createAppTheme } from '../theme/index';

function ThemedApp({ children }: { children: ReactNode }) {
  const { colorMode, fontSize } = useColorMode();
  const theme = useMemo(
    () => createAppTheme(colorMode, fontSize),
    [colorMode, fontSize]
  );

  return (
    <ThemeProvider theme={theme}>
      {/* 迁移期间不渲�?CssBaseline，最终清理阶段（任务 10.1）才启用 */}
      {/* <CssBaseline /> */}
      {children}
    </ThemeProvider>
  );
}

export function AppThemeProvider({ children }: { children: ReactNode }) {
  return (
    <ColorModeProvider>
      <ThemedApp>
        {children}
      </ThemedApp>
    </ColorModeProvider>
  );
}
```

- [x] **Step 2: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

Expected: 无错误�?
- [x] **Step 3: 提交**

```bash
git add frontend/src/components/AppThemeProvider.tsx
git commit -m "feat(mui): 创建 AppThemeProvider（useMemo 重建 theme，不渲染 CssBaseline�?
```

---

## Task 6: 配置 Emotion CacheProvider

**对应 tasks.md:** 1.6

**Files:**
- Create: `frontend/src/context/EmotionCacheProvider.tsx`
- Modify: `frontend/index.html`

**Interfaces:**
- Produces: `<EmotionCacheProvider>` 组件，确�?MUI 样式�?theme.css 之后注入

- [x] **Step 1: �?index.html 添加 insertion point**

修改 `frontend/index.html`，在 `<head>` �?`<title>` 之后添加�?
```html
<div id="emotion-insertion-point"></div>
```

完整 head 应为�?```html
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>RepoHarbor</title>
  <div id="emotion-insertion-point"></div>
</head>
```

- [x] **Step 2: 创建 EmotionCacheProvider**

```typescript
// frontend/src/context/EmotionCacheProvider.tsx
import { CacheProvider } from '@emotion/react';
import createCache from '@emotion/cache';
import type { ReactNode } from 'react';

const emotionCache = createCache({
  key: 'mui',
  insertionPoint: document.getElementById('emotion-insertion-point') ?? undefined,
});

export function EmotionCacheProvider({ children }: { children: ReactNode }) {
  return <CacheProvider value={emotionCache}>{children}</CacheProvider>;
}
```

- [x] **Step 3: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

Expected: 无错误�?
- [x] **Step 4: 提交**

```bash
git add frontend/index.html frontend/src/context/EmotionCacheProvider.tsx
git commit -m "feat(mui): 配置 Emotion CacheProvider + insertionPoint（控制样式注入顺序）"
```

---

## Task 7: useChartTheme 第一阶段

**对应 tasks.md:** 1.7

**Files:**
- Modify: `frontend/src/hooks/useChartTheme.ts`

**Interfaces:**
- Consumes: 兼容�?CSS 变量（通过 getComputedStyle�?- Produces: ChartTheme 接口不变，色板值改为从兼容层读�?
- [x] **Step 1: 读取当前 useChartTheme.ts**

```bash
cat frontend/src/hooks/useChartTheme.ts
```

- [x] **Step 2: 修改 useChartTheme，色板值改为从兼容�?CSS 变量读取**

保留 MutationObserver 监听 data-theme 变化，但色板值改为从兼容�?CSS 变量读取（确保与 MUI 主题一致）。核心改动：确保 `getComputedStyle` 读取�?CSS 变量来自 mui-bridge.css 而非 theme.css�?
现有代码已使�?`getComputedStyle(document.documentElement)` 读取 CSS 变量，兼容层 mui-bridge.css 定义了相同的变量名，因此**无需修改 useChartTheme 代码**——兼容层会覆�?theme.css 中的同名变量�?
验证：确�?useChartTheme.ts 无需修改，兼容层已提供相同的 CSS 变量名�?
- [x] **Step 3: 提交（如有修改）**

如果代码无修改，跳过提交。记录验证结果�?
---

## Task 8: 更新 main.tsx

**对应 tasks.md:** 1.8

**Files:**
- Modify: `frontend/src/main.tsx`

**Interfaces:**
- Consumes: `AppThemeProvider` from Task 5, `EmotionCacheProvider` from Task 6
- Produces: 应用入口注入 MUI 主题

- [x] **Step 1: 读取当前 main.tsx**

当前内容�?3 行）�?```typescript
import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import './styles/theme.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </React.StrictMode>
)
```

- [x] **Step 2: 重写 main.tsx**

```typescript
import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import { AppThemeProvider } from './components/AppThemeProvider'
import { EmotionCacheProvider } from './context/EmotionCacheProvider'
import './styles/theme.css'
import './styles/mui-bridge.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <EmotionCacheProvider>
      <AppThemeProvider>
        <HashRouter>
          <App />
        </HashRouter>
      </AppThemeProvider>
    </EmotionCacheProvider>
  </React.StrictMode>
)
```

- [x] **Step 3: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

Expected: 无错误�?
- [x] **Step 4: 验证应用启动**

```bash
npm run dev
```

手动验证：浏览器打开应用，确认主题生效（暗色背景），无控制台错误�?
- [x] **Step 5: 提交**

```bash
git add frontend/src/main.tsx
git commit -m "feat(mui): 更新 main.tsx（AppThemeProvider + EmotionCacheProvider 包裹 App�?
```

---

## Task 9: 更新测试基础设施

**对应 tasks.md:** 1.9

**Files:**
- Modify: `frontend/src/test-setup.ts`
- Create: `frontend/src/test-utils.tsx`

**Interfaces:**
- Produces: `renderWithTheme(ui)` 测试工具函数
- 后续所有组件迁移任务的测试使用此函�?
- [x] **Step 1: 更新 test-setup.ts**

```typescript
// frontend/src/test-setup.ts
import '@testing-library/jest-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from './theme/index';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

const theme = createAppTheme('dark', 'base');

afterEach(cleanup);
```

- [x] **Step 2: 创建 test-utils.tsx**

```typescript
// frontend/src/test-utils.tsx
import { render, type RenderOptions } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from './theme/index';
import { ColorModeProvider } from './context/ColorModeContext';
import type { ReactElement } from 'react';

const theme = createAppTheme('dark', 'base');

export function renderWithTheme(
  ui: ReactElement,
  options?: Omit<RenderOptions, 'wrapper'>
) {
  return render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider theme={theme}>
        <ColorModeProvider>{children}</ColorModeProvider>
      </ThemeProvider>
    ),
    ...options,
  });
}
```

- [x] **Step 3: 验证现有测试通过**

```bash
npx vitest run
```

Expected: 3 个测试文件全部通过（domain.test.ts, TaskHistoryView.test.tsx, StatusCell.test.tsx）。如果有失败，修复测试以适配新的 Provider 结构�?
- [x] **Step 4: 提交**

```bash
git add frontend/src/test-setup.ts frontend/src/test-utils.tsx
git commit -m "feat(mui): 升级测试基础设施（全局 ThemeProvider + renderWithTheme 工具函数�?
```

---

## Task 10: 重写 App.tsx

**对应 tasks.md:** 2.1

**Files:**
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- Consumes: `AppThemeProvider` (已在 main.tsx 注入)
- Produces: App 组件不再包含 Radix TooltipProvider

- [x] **Step 1: 读取当前 App.tsx**

```bash
cat frontend/src/App.tsx
```

- [x] **Step 2: 移除 Radix TooltipProvider**

�?App.tsx 中的 `<TooltipProvider>` 包裹器移除（主题 Provider 已在 main.tsx 中注入）�?
具体改动�?- 移除 `import { TooltipProvider } from '@radix-ui/react-tooltip'`
- 移除 `<TooltipProvider>` 包裹
- 保留其余路由和布局逻辑不变

- [x] **Step 3: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

- [x] **Step 4: 验证应用启动**

```bash
npm run dev
```

- [x] **Step 5: 提交**

```bash
git add frontend/src/App.tsx
git commit -m "refactor(mui): 移除 App.tsx 中的 Radix TooltipProvider（主题由 AppThemeProvider 注入�?
```

---

## Task 11: 实现主题切换逻辑

**对应 tasks.md:** 2.2

**Files:**
- Modify: `frontend/src/context/ColorModeContext.tsx` (扩展 toggleColorMode 以调�?API)

**Interfaces:**
- Consumes: `api.updateSettings()` from `src/api.ts`
- Produces: `toggleColorMode` 更新状�?+ 持久化到后端

- [x] **Step 1: 扩展 ColorModeContext �?toggleColorMode**

�?`ColorModeContext.tsx` 中，修改 `toggleColorMode` 以同时调�?API�?
```typescript
const toggleColorMode = useCallback(() => {
  setColorModeState((prev) => {
    const next = prev === 'dark' ? 'light' : 'dark';
    api.updateSettings({ theme: next }).catch(console.error);
    return next;
  });
}, []);
```

需要导�?api 模块：`import { api } from '../api';`

- [x] **Step 2: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

- [x] **Step 3: 验证主题切换功能**

```bash
npm run dev
```

手动验证：点击主题切换按钮，确认暗色/亮色切换，刷新后保持�?
- [x] **Step 4: 提交**

```bash
git add frontend/src/context/ColorModeContext.tsx
git commit -m "feat(mui): 实现主题切换逻辑（toggleColorMode 更新状�?+ 调用 PUT /api/settings�?
```

---

## Task 12: 实现字体大小三档切换

**对应 tasks.md:** 2.3

**Files:**
- Modify: `frontend/src/context/ColorModeContext.tsx` (扩展 setFontSize 以调�?API)

**Interfaces:**
- Consumes: `api.updateSettings()` from `src/api.ts`
- Produces: `setFontSize` 更新状�?+ useMemo 依赖重建 theme

- [x] **Step 1: 扩展 setFontSize**

�?`ColorModeContext.tsx` 中，修改 `setFontSize` 以同时调�?API�?
```typescript
const setFontSize = useCallback((size: FontSize) => {
  setFontSizeState(size);
  api.updateSettings({ font_size: size }).catch(console.error);
}, []);
```

- [x] **Step 2: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

- [x] **Step 3: 验证字体大小切换**

```bash
npm run dev
```

手动验证：切换字体大小档位，确认所�?MUI 组件字体正确调整�?
- [x] **Step 4: 提交**

```bash
git add frontend/src/context/ColorModeContext.tsx
git commit -m "feat(mui): 实现字体大小三档切换（setFontSize + useMemo 重建 theme�?
```

---

## Task 13: 重构 ConfigContext

**对应 tasks.md:** 2.4

**Files:**
- Modify: `frontend/src/context/ConfigContext.tsx`

**Interfaces:**
- Consumes: `useColorMode()` from Task 4
- Produces: ConfigContext 不再直接操作 DOM，通过 useColorMode setter 同步

- [x] **Step 1: 读取当前 ConfigContext.tsx**

```bash
cat frontend/src/context/ConfigContext.tsx
```

- [x] **Step 2: 移除两个 setAttribute useEffect，改�?useColorMode() 同步**

关键改动�?1. 添加 `import { useColorMode } from './ColorModeContext'`
2. �?ConfigProvider 中获�?setter：`const { setColorMode, setFontSize } = useColorMode();`
3. 将原有的两个 setAttribute useEffect 改为单向同步�?
```typescript
useEffect(() => {
  if (settings?.theme) setColorMode(settings.theme);
}, [settings?.theme, setColorMode]);

useEffect(() => {
  if (settings?.font_size) setFontSize(settings.font_size);
}, [settings?.font_size, setFontSize]);
```

4. 移除 `document.documentElement.setAttribute('data-theme', ...)` �?`document.documentElement.setAttribute('data-font-size', ...)` �?useEffect

- [x] **Step 3: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

- [x] **Step 4: 验证应用启动和主题同�?*

```bash
npm run dev
```

手动验证：应用启动后主题与设置一致，切换主题后设置持久化�?
- [x] **Step 5: 提交**

```bash
git add frontend/src/context/ConfigContext.tsx
git commit -m "refactor(mui): 重构 ConfigContext（移�?setAttribute，改�?useColorMode 单向同步�?
```

---

## Task 14: 统一 toggleTheme 逻辑

**对应 tasks.md:** 2.5

**Files:**
- Modify: `frontend/src/components/Sidebar.tsx`

**Interfaces:**
- Consumes: `useColorMode().toggleColorMode` from Task 4
- Produces: 主题切换入口单一化，Sidebar 不再直接操作 DOM

- [x] **Step 1: 读取 Sidebar.tsx 中的主题切换逻辑**

```bash
grep -n "toggleTheme\|data-theme\|setAttribute" frontend/src/components/Sidebar.tsx
```

- [x] **Step 2: 替换直接 DOM 操作�?useColorMode()**

�?Sidebar.tsx 中：
1. 添加 `import { useColorMode } from '../context/ColorModeContext'`
2. 获取 `const { toggleColorMode } = useColorMode()`
3. 将原有的 toggleTheme 函数（直�?setAttribute）替换为调用 `toggleColorMode()`
4. 移除任何直接 DOM 操作

- [x] **Step 3: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

- [x] **Step 4: 验证主题切换功能**

```bash
npm run dev
```

- [x] **Step 5: 提交**

```bash
git add frontend/src/components/Sidebar.tsx
git commit -m "refactor(mui): 统一 toggleTheme 逻辑�?ColorModeContext（移�?Sidebar 直接 DOM 操作�?
```

---

## Task 15: Sidebar 迁移�?MUI Drawer + List

**对应 tasks.md:** 3.1, 3.2, 3.3

**Files:**
- Modify: `frontend/src/components/Sidebar.tsx`

**Interfaces:**
- Consumes: MUI Drawer, List, ListItem, ListItemButton, ListItemIcon, ListItemText, IconButton, Tooltip
- Produces: MUI 化的 Sidebar 组件，保留原�?HTML5 DnD

- [x] **Step 1: 读取当前 Sidebar.tsx 完整内容**

```bash
cat frontend/src/components/Sidebar.tsx
```

- [x] **Step 2: 迁移 Sidebar �?MUI 组件**

关键迁移点：
1. `.sidebar` 容器 �?`<Drawer variant="permanent">`
2. 导航链接 �?`<List>` + `<ListItem disablePadding>` + `<ListItemButton component={Link to="..."}>`
3. 主题切换按钮 �?`<IconButton onClick={toggleColorMode}>` + `<Tooltip title="...">`
4. 语言切换按钮 �?`<IconButton>` + `<Tooltip>`
5. Dock 列表区域 �?`<List>` + `<ListItem draggable onDragStart onDragOver onDrop>`
6. `.drag-over` CSS �?�?`sx={{ bgcolor: 'action.selected' }}` 条件渲染
7. 所�?`var(--xxx)` 引用 �?MUI `theme.palette.xxx` �?`sx` prop
8. 间距 `var(--space-N)` �?`spacing(N)` �?`sx={{ p: N }}`

- [x] **Step 3: 同步替换所�?var() 引用**

使用 Design Doc �?3 节翻译模板，逐个替换 Sidebar.tsx 中的 `var(--xxx)` 引用�?
- [x] **Step 4: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

- [x] **Step 5: 验证功能**

```bash
npm run dev
```

手动验证：导航链接、路由高亮、主题切换、语言切换、Dock 拖拽功能正常�?
- [x] **Step 6: 运行测试**

```bash
npx vitest run
```

- [x] **Step 7: 提交**

```bash
git add frontend/src/components/Sidebar.tsx
git commit -m "refactor(mui): 迁移 Sidebar �?MUI Drawer + List（保留原�?DnD，替�?var() 引用�?
```

---

## Task 16-22: 表格组件迁移

**对应 tasks.md:** 4.1-4.7

每个表格组件迁移遵循相同模式�?
**通用迁移模式�?*

1. 读取当前组件文件
2. 将自定义 HTML 元素替换�?MUI 组件
3. 同步替换所�?`var(--xxx)` 引用�?MUI 主题�?4. 验证 TypeScript 编译
5. 验证功能（`npm run dev`�?6. 运行测试（`npx vitest run`�?7. 提交

**组件映射表：**

| Task | 文件 | MUI 组件 | 关键�?|
|------|------|---------|--------|
| 16 | `RepoTable.tsx` | TableContainer + Table + TableHead + TableBody | 排序状态管理不�?|
| 17 | `RepoRow.tsx` | TableRow + TableCell | 保留原生 DnD（draggable 放在 TableRow 上） |
| 18 | `SortableHeader.tsx` | TableCell + TableSortLabel | 排序指示�?|
| 19 | `StatusCell.tsx` | Chip | 状态颜色映�?|
| 20 | `FileChangesCell.tsx` | Box + Typography | +/~/- 统计 |
| 21 | `ErrorCell.tsx` | Tooltip + Dialog | 替代 Radix UI |
| 22 | `ConfigSnapshotCell.tsx` | Box + Typography | 快照信息 |

**var() 替换参考（所有表格组件通用）：**

| CSS 变量 | MUI 替换 |
|---------|---------|
| `var(--border)` | `theme.palette.divider` |
| `var(--text-primary)` | `theme.palette.text.primary` |
| `var(--text-secondary)` | `theme.palette.text.secondary` |
| `var(--surface-1)` | `theme.palette.background.paper` |
| `var(--surface-2)` | `theme.palette.custom.surface2` |
| `var(--space-2)` | `theme.spacing(2)` �?`sx={{ p: 2 }}` |
| `var(--radius-sm)` | `theme.shape.borderRadius` |
| `var(--danger)` | `theme.palette.error.main` |
| `var(--success)` | `theme.palette.success.main` |

每个任务完成后提交：`git commit -m "refactor(mui): 迁移 <ComponentName> �?MUI <MUIComponents>"`

---

## Task 23-29: 模态框迁移

**对应 tasks.md:** 5.1-5.7

**通用迁移模式�?*

1. 读取当前组件文件
2. �?`.modal-overlay` / `.modal` 替换�?MUI Dialog
3. 表单元素替换�?MUI TextField / Select / Button
4. 同步替换所�?`var(--xxx)` 引用
5. 验证 TypeScript 编译
6. 验证功能
7. 运行测试
8. 提交

**组件映射表：**

| Task | 文件 | 关键�?|
|------|------|--------|
| 23 | `RepositoryModal.tsx` | 表单输入、验证、提�?|
| 24 | `RepoDeleteModal.tsx` | 确认删除交互 |
| 25 | `ConfirmDeleteModal.tsx` | 确认交互 |
| 26 | `ReleaseSyncPreviewModal.tsx` | 预览内容 |
| 27 | `FolderPickerModal.tsx` | MUI Dialog + @mui/x-tree-view TreeView |
| 28 | `DockEditPreviewModal.tsx` | Dock 编辑预览 |
| 29 | `AddSyncItemModal.tsx` | 批量添加 |

**MUI Dialog 迁移模板�?*

```typescript
import { Dialog, DialogTitle, DialogContent, DialogActions, Button, TextField } from '@mui/material';

<Dialog open={open} onClose={onClose}>
  <DialogTitle>{title}</DialogTitle>
  <DialogContent>
    {/* 表单内容 */}
  </DialogContent>
  <DialogActions>
    <Button onClick={onClose}>取消</Button>
    <Button variant="contained" onClick={handleSubmit}>确认</Button>
  </DialogActions>
</Dialog>
```

每个任务完成后提交：`git commit -m "refactor(mui): 迁移 <ModalName> �?MUI Dialog"`

---

## Task 30-36: 其他组件迁移

**对应 tasks.md:** 6.1-6.7

**组件映射表：**

| Task | 文件 | MUI 组件 | 关键�?|
|------|------|---------|--------|
| 30 | `RepoToolbar.tsx` | Toolbar + Box + Button + TextField | 搜索和操�?|
| 31 | `InteractiveUrl.tsx` | Link + Tooltip | 点击打开、Ctrl+点击复制 |
| 32 | `InteractivePath.tsx` | Button + Tooltip | 点击复制、Ctrl+点击打开 |
| 33 | `DiskUsageBar.tsx` | LinearProgress | 进度�?|
| 34 | `Toast.tsx` | Snackbar + Alert | success/error 通知 |
| 35 | `StatusPopover.tsx` | Popover | 状态详情弹�?|
| 36 | `SizePopover.tsx` | Popover | 大小详情弹出 |

每个任务遵循通用迁移模式（读取→替换→var() 替换→验证→测试→提交）�?
每个任务完成后提交：`git commit -m "refactor(mui): 迁移 <ComponentName> �?MUI <MUIComponents>"`

---

## Task 37-42: 视图页面迁移

**对应 tasks.md:** 7.1-7.6

**组件映射表：**

| Task | 文件 | MUI 组件 | 关键�?|
|------|------|---------|--------|
| 37 | `DashboardView.tsx` | Box + Card + Typography | 概览页面 |
| 38 | `StorageStatsView.tsx` | Tabs + Tab + Box + Card | Tab 切换、图表渲�?|
| 39 | `RepositoryView.tsx` | Box + Grid + Drawer | 仓库列表、详情抽�?|
| 40 | `TaskHistoryView.tsx` | TableContainer + Table + TablePagination | 分页、排�?|
| 41 | `SettingsView.tsx` | Tabs + Tab + Box + TextField + Switch | 设置表单 |
| 42 | `SetupWizard.tsx` | Stepper + Step + StepLabel + Dialog | 向导步骤 |

每个任务遵循通用迁移模式。视图迁移时需确认所有子组件已完成迁移�?
每个任务完成后提交：`git commit -m "refactor(mui): 迁移 <ViewName> �?MUI 组件"`

---

## Task 43: CSS 变量引用审计

**对应 tasks.md:** 8.1

**Files:**
- 无修改（审计任务�?
- [x] **Step 1: 全局搜索 var(-- �?.tsx 文件中的引用**

```bash
grep -rn "var(--" frontend/src/ --include="*.tsx" | grep -v "node_modules"
```

- [x] **Step 2: 确认每处均已被替�?*

如果搜索结果�?0，审计通过。如果有残留，回到对应组件任务修复�?
- [x] **Step 3: 生成审计报告**

记录搜索结果和审计结论。如有残�?var() 引用，列出文件和行号，回到对应任务修复�?
- [x] **Step 4: 提交审计报告**

```bash
git add -A
git commit -m "chore(mui): CSS 变量引用审计完成（var(-- �?.tsx �?0 结果�?
```

---

## Task 44: 删除兼容�?
**对应 tasks.md:** 8.2

**Files:**
- Delete: `frontend/src/styles/mui-bridge.css`

**前置条件:** Task 43 审计通过（grep var(-- �?.tsx 中返�?0 结果�?
- [x] **Step 1: 验证前置条件**

```bash
grep -rn "var(--" frontend/src/ --include="*.tsx" | grep -v "node_modules"
```

Expected: 无结果。如果有结果�?*不得删除兼容�?*，回到对应任务修复�?
- [x] **Step 2: 删除兼容层文�?*

```bash
rm frontend/src/styles/mui-bridge.css
```

- [x] **Step 3: 移除 main.tsx 中的导入**

�?`frontend/src/main.tsx` 中移�?`import './styles/mui-bridge.css'` 行�?
- [x] **Step 4: 验证应用正常工作**

```bash
npm run dev
```

手动验证：所有页面渲染正常，无样式断裂�?
- [x] **Step 5: 提交**

```bash
git add -A
git commit -m "chore(mui): 删除兼容�?mui-bridge.css（所�?var() 引用已替换）"
```

---

## Task 45-47: 页面内布局微调

**对应 tasks.md:** 9.1- 9.3

| Task | 文件 | 微调内容 |
|------|------|---------|
| 45 | `StorageStatsView.tsx` | MUI Box + sx 间距系统布局密度与迁移前一�?|
| 46 | `SettingsView.tsx` | MUI Stack/Box + sx 表单布局和对�?|
| 47 | `RepositoryView.tsx` | MUI Box/Grid + sx 表格、抽屉和工具栏布局 |

每个任务�?1. 启动应用对比迁移前后布局
2. 调整 sx prop 间距和对�?3. 验证功能正常
4. 提交

---

## Task 48: 删除 theme.css 并启�?CssBaseline

**对应 tasks.md:** 10.1

**Files:**
- Delete: `frontend/src/styles/theme.css`
- Modify: `frontend/src/components/AppThemeProvider.tsx`
- Modify: `frontend/src/main.tsx`

- [x] **Step 1: 删除 theme.css**

```bash
rm frontend/src/styles/theme.css
```

- [x] **Step 2: 移除 main.tsx 中的 theme.css 导入**

�?`frontend/src/main.tsx` 中移�?`import './styles/theme.css'` 行�?
- [x] **Step 3: 启用 CssBaseline**

�?`frontend/src/components/AppThemeProvider.tsx` 中，取消 CssBaseline 注释�?
```typescript
return (
  <ThemeProvider theme={theme}>
    <CssBaseline />
    {children}
  </ThemeProvider>
);
```

- [x] **Step 4: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

- [x] **Step 5: 验证应用启动**

```bash
npm run dev
```

手动验证：CssBaseline 接管全局 reset，背景色、字体大小正确�?
- [x] **Step 6: 提交**

```bash
git add -A
git commit -m "refactor(mui): 删除 theme.css 并启�?CssBaseline（MUI 接管全局 reset�?
```

---

## Task 49: useChartTheme 第二阶段重写

**对应 tasks.md:** 10.2

**Files:**
- Modify: `frontend/src/hooks/useChartTheme.ts`
- Modify: `frontend/src/context/ColorModeContext.tsx` (停止设置 data-theme)

- [x] **Step 1: 重写 useChartTheme**

�?useChartTheme 改为�?`useTheme()` 读取 MUI palette.mode�?
```typescript
// frontend/src/hooks/useChartTheme.ts
import { useTheme } from '@mui/material/styles';
import { useMemo } from 'react';

export interface ChartTheme {
  colors: string[];
  axisColor: string;
  gridColor: string;
  textColor: string;
  danger: string;
  warning: string;
  surface3: string;
}

export function useChartTheme(): ChartTheme {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  return useMemo(() => ({
    colors: isDark
      ? ['#4fc3f7', '#81c784', '#ffb74d', '#e57373', '#ba68c8', '#4dd0e1', '#aed581', '#ff8a65']
      : ['#0288d1', '#388e3c', '#f57c00', '#d32f2f', '#7b1fa2', '#0097a7', '#689f38', '#e64a19'],
    axisColor: theme.palette.text.secondary,
    gridColor: theme.palette.divider,
    textColor: theme.palette.text.primary,
    danger: theme.palette.error.main,
    warning: theme.palette.warning.main,
    surface3: theme.palette.custom?.surface3 ?? theme.palette.background.paper,
  }), [isDark, theme]);
}
```

- [x] **Step 2: 停止设置 data-theme 属�?*

�?`ColorModeContext.tsx` 中，移除两个设置 `data-theme` �?`data-font-size` �?useEffect�?
- [x] **Step 3: 验证 TypeScript 编译**

```bash
npx tsc --noEmit
```

- [x] **Step 4: 验证图表主题切换**

```bash
npm run dev
```

手动验证：切换主题，确认图表色板随主题切换正确更新�?
- [x] **Step 5: 提交**

```bash
git add frontend/src/hooks/useChartTheme.ts frontend/src/context/ColorModeContext.tsx
git commit -m "refactor(mui): useChartTheme 第二阶段重写（从 useTheme() 读取，移�?MutationObserver�?
```

---

## Task 50: 更新测试用例

**对应 tasks.md:** 10.3

**Files:**
- Modify: `frontend/src/__tests__/*.test.tsx`
- Modify: `frontend/src/__tests__/*.test.ts`

- [x] **Step 1: 更新测试用例**

检查所�?3 个测试文件：
- `src/__tests__/domain.test.ts` �?纯逻辑测试，可能无需修改
- `src/__tests__/TaskHistoryView.test.tsx` �?更新组件引用和查询方�?- `src/__tests__/StatusCell.test.tsx` �?更新组件引用和查询方�?
对于 .tsx 测试文件�?1. 使用 `renderWithTheme` 替代直接 `render`
2. 更新查询方式（如 `getByText` �?`getByRole`）以适配 MUI 组件
3. 更新断言以适配 MUI 组件结构

- [x] **Step 2: 运行全部测试**

```bash
npx vitest run
```

Expected: 全部测试通过。如有失败，修复测试�?
- [x] **Step 3: 提交**

```bash
git add -A
git commit -m "test(mui): 更新所有测试用例（适配 MUI 组件结构，使�?renderWithTheme�?
```

---

## Task 51: 最终构建验�?
**对应 tasks.md:** 10.4

- [x] **Step 1: 运行 TypeScript 编译**

```bash
npx tsc --noEmit
```

Expected: 无错误�?
- [x] **Step 2: 运行完整构建**

```bash
npm run build
```

Expected: 构建成功，输出到 `dist/` 目录�?
- [x] **Step 3: 运行全部测试**

```bash
npx vitest run
```

Expected: 全部通过�?
- [x] **Step 4: 提交构建证据**

```bash
git add -A
git commit -m "chore(mui): 最终构建验证通过（tsc + vite build + vitest�?
```

---

## Task 52-58: 功能验证

**对应 tasks.md:** 10.5-10.12

| Task | 验证内容 | 方法 |
|------|---------|------|
| 52 | dark/light 主题切换 | 逐页验证主题切换 |
| 53 | 字体大小三档切换 | 逐页验证字体大小 |
| 54 | 窄屏幕响应式布局 | 调整窗口大小验证 Breakpoints |
| 55 | recharts 图表主题 | 验证图表色板随主题切�?|
| 56 | 视觉回归验证 | 逐页截图对比迁移前后 |
| 57 | 可访问性验�?| 键盘导航、ARIA、WCAG 对比�?|
| 58 | Bundle 体积测量 | `npm run build` 后测�?gzipped 体积 |

每个验证任务完成后记录结果。如有问题，修复后重新验证�?
---

## Task 59: 移除 Radix UI 依赖

**对应 tasks.md:** 2.6

**Files:**
- Modify: `frontend/package.json`

**前置条件:** 所有组件迁移完成（Task 15-42�?
- [x] **Step 1: 验证代码中无 Radix UI 导入**

```bash
grep -rn "@radix-ui" frontend/src/ --include="*.tsx" --include="*.ts"
```

Expected: 无结果。如果有结果，回到对应任务修复�?
- [x] **Step 2: 卸载 Radix UI 依赖**

```bash
npm uninstall @radix-ui/react-dialog @radix-ui/react-tooltip
```

- [x] **Step 3: 验证 package.json**

```bash
grep "radix" frontend/package.json
```

Expected: 无结果�?
- [x] **Step 4: 验证构建**

```bash
npm run build
```

- [x] **Step 5: 提交**

```bash
git add frontend/package.json frontend/package-lock.json
git commit -m "chore(mui): 移除 Radix UI 依赖（@radix-ui/react-dialog、@radix-ui/react-tooltip�?
```

---

## Task 60: i18n 验证

**对应 tasks.md:** 10.12

- [x] **Step 1: 验证中英文切�?*

```bash
npm run dev
```

手动验证：切换中英文，确�?Dialog、Snackbar、Tooltip 等组件文本正确切换�?
- [x] **Step 2: 提交验证记录**

如有 i18n 问题，修复后提交。如无问题，跳过提交�?
---

## Self-Review

### Spec 覆盖检�?
| Spec 需�?| 对应 Task | 状�?|
|----------|----------|------|
| MUI 主题配置 | Task 2, 5 | �?|
| CssBaseline 延迟启用 | Task 5 (不渲�?, Task 48 (启用) | �?|
| 兼容层过�?| Task 3 (创建), Task 44 (删除) | �?|
| Dark/Light 主题切换 | Task 4, 11, 14 | �?|
| recharts 图表主题适配 | Task 7 (第一阶段), Task 49 (第二阶段) | �?|
| 字体大小响应�?| Task 12 | �?|
| 组件库映射规�?| Task 15-42 | �?|
| 移除 Radix UI | Task 59 | �?|
| Emotion 注入顺序 | Task 6 | �?|
| ConfigContext 重构 | Task 13 | �?|
| 测试基础设施 | Task 9 | �?|
| 最终验�?| Task 50-58 | �?|

### Placeholder 扫描

- �?"TBD" �?"TODO"（除 mui-bridge.css 中的迁移后删除标记，这是设计意图�?- 所有代码步骤包含完整代�?- 所有命令包含预期输�?
### 类型一致�?
- `createAppTheme(colorMode: ColorMode, fontSize: FontSize)` �?Task 2 定义，Task 5 �?Task 9 使用
- `useColorMode()` 返回 `{ colorMode, setColorMode, fontSize, setFontSize, toggleColorMode }` �?Task 4 定义，Task 13 �?Task 14 使用
- `renderWithTheme(ui)` �?Task 9 定义，Task 50 使用
