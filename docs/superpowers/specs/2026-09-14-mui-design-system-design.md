---
comet_change: mui-design-system
role: technical-design
canonical_spec: openspec
---

# MUI v6 迁移深度技术设计

## 1. 架构设计

### 1.1 组件树结构

```
main.tsx
  └─ <EmotionCacheProvider>        ← 控制 Emotion 注入顺序
       └─ <AppThemeProvider>       ← 管理 colorMode + fontSize，重建 theme
            ├─ <ThemeProvider>      ← MUI ThemeProvider（不渲染 CssBaseline）
            │    └─ <ColorModeContext.Provider>
            │         └─ <ConfigProvider>   ← 原有，不再管主题 DOM
            │              └─ <HashRouter>
            │                   └─ <App />
```

### 1.2 ColorModeContext（修复循环依赖）

**问题**：原方案 ColorModeContext（外层）需要 settings.theme 初始化，但 settings 由 ConfigContext（内层）加载，形成循环依赖。

**解决方案**：ConfigContext 消费 ColorModeContext 的 setter，单向同步。

```typescript
// ColorModeContext.tsx
interface ColorModeContextValue {
  colorMode: 'light' | 'dark';
  setColorMode: (mode: 'light' | 'dark') => void;
  fontSize: 'small' | 'base' | 'large';
  setFontSize: (size: 'small' | 'base' | 'large') => void;
  toggleColorMode: () => void;
}
```

- `AppThemeProvider` 初始化 `colorMode` 为系统偏好（`prefers-color-scheme`），`fontSize` 为 `base`
- `ConfigProvider` 加载 settings 后，通过 `useColorMode()` 获取 setter，`useEffect` 单向同步：
  ```typescript
  const { setColorMode, setFontSize } = useColorMode();
  useEffect(() => { if (settings?.theme) setColorMode(settings.theme); }, [settings?.theme]);
  useEffect(() => { if (settings?.font_size) setFontSize(settings.font_size); }, [settings?.font_size]);
  ```
- `toggleColorMode` 统一在 ColorModeContext 中实现：更新状态 + 调用 `api.updateSettings`
- ConfigContext 移除两个 `setAttribute` useEffect

### 1.3 useMemo 重建 theme

```typescript
const theme = useMemo(
  () => createTheme({
    palette: { mode: colorMode },
    spacing: 4,
    shape: { borderRadius: 6 },
    typography: { fontSize: fontSizeBase }, // small=14, base=16, large=18
    custom: { surface2, surface3, ... },
  }),
  [colorMode, fontSize]
);
```

MUI 官方推荐模式，变更频率极低，性能影响可忽略。

### 1.4 CssBaseline 延迟启用

**问题**：CssBaseline 的全局 reset 与 theme.css 的 reset 冲突（body font-size 差 2px，background/color 值不同）。

**解决方案**：迁移期间不渲染 `<CssBaseline />`。最终清理阶段（删除 theme.css 后）才启用。

### 1.5 Emotion 注入顺序

使用 `CacheProvider` + `insertionPoint` 控制 Emotion 样式注入位置，确保 MUI 样式在 theme.css 之后注入：

```typescript
import { CacheProvider } from '@emotion/react';
import createCache from '@emotion/cache';

const emotionCache = createCache({
  key: 'mui',
  insertionPoint: document.getElementById('emotion-insertion-point')!,
});
```

在 `index.html` 的 `<head>` 中添加 `<div id="emotion-insertion-point"></div>`。

## 2. 迁移策略

### 2.1 兼容层过渡方案

**文件**：`frontend/src/styles/mui-bridge.css`

**创建时机**：基础设施阶段（任务 1.2）

**作用**：将原有 CSS 变量映射到 MUI 主题值，使未迁移组件在 MUI 主题下继续工作。

**结构**：
```css
/* TODO: 迁移完成后删除此文件 */
:root {
  /* Surface ladder → MUI palette */
  --canvas: ...;  /* 映射到 MUI background.default */
  --surface-1: ...;
  --surface-2: ...;
  --surface-3: ...;
  /* ... 其他变量映射 ... */
}
```

**硬性退出条件**：`grep "var(--" --include="*.tsx"` 返回 0 结果时，强制删除兼容层。

### 2.2 CSS 变量替换：每组件子任务

每个组件迁移时**同步替换**该组件内的所有 `var()` 引用为 MUI 主题值。不集中到独立后置任务。

任务组 8 改为"CSS 变量引用审计"——全局 grep 确认无遗漏。

### 2.3 DnD：保留原生 HTML5

当前 DnD 极简（4 个 handler，无排序、无嵌套），保留原生 HTML5 API：
- `draggable` 属性直接放在 MUI `<TableRow>` 上
- `onDragStart`/`onDragOver`/`onDrop` 事件在 MUI 组件上正常工作
- `.drag-over` CSS 类改用 `sx` prop 实现

### 2.4 useChartTheme 渐进迁移

1. 迁移期间 ColorModeContext **继续设置** `data-theme` 属性（useChartTheme 的 MutationObserver 依赖）
2. 最终阶段将 useChartTheme 改为从 `useTheme()` 读取，移除 MutationObserver
3. 然后停止设置 `data-theme` 属性

## 3. CSS 变量 → MUI 主题值翻译模板

### 3.1 Surface Ladder

| CSS 变量 | MUI 映射 | 备注 |
|---------|---------|------|
| `--canvas` | `palette.background.default` | |
| `--surface-1` | `palette.background.paper` | |
| `--surface-2` | 自定义 `palette.custom.surface2` | MUI 无直接对应 |
| `--surface-3` | 自定义 `palette.custom.surface3` | MUI 无直接对应 |

### 3.2 Text

| CSS 变量 | MUI 映射 |
|---------|---------|
| `--text-primary` | `palette.text.primary` |
| `--text-secondary` | `palette.text.secondary` |
| `--text-tertiary` | 自定义 `palette.custom.textTertiary` |

### 3.3 Borders

| CSS 变量 | MUI 映射 |
|---------|---------|
| `--border` | `palette.divider` |
| `--border-subtle` | 自定义 `palette.custom.borderSubtle` |
| `--border-strong` | 自定义 `palette.custom.borderStrong` |

### 3.4 Semantic

| CSS 变量 | MUI 映射 |
|---------|---------|
| `--success` | `palette.success.main` |
| `--danger` | `palette.error.main` |
| `--warning` | `palette.warning.main` |
| `--success-subtle` | `alpha(palette.success.main, 0.12)` |
| `--danger-subtle` | `alpha(palette.error.main, 0.12)` |
| `--warning-subtle` | `alpha(palette.warning.main, 0.12)` |

### 3.5 Spacing（注意非线性映射）

| CSS 变量 | 像素值 | MUI spacing | sx 等价 |
|---------|--------|------------|---------|
| `--space-1` | 4px | `spacing(1)` | `p: 1` |
| `--space-2` | 8px | `spacing(2)` | `p: 2` |
| `--space-3` | 12px | `spacing(3)` | `p: 3` |
| `--space-4` | 16px | `spacing(4)` | `p: 4` |
| `--space-5` | 24px | `spacing(6)` | `p: 6` **非线性！** |
| `--space-6` | 32px | `spacing(8)` | `p: 8` **非线性！** |

### 3.6 Typography

| CSS 变量 | MUI 映射 | sx 等价 |
|---------|---------|---------|
| `--font-size-xs`(11px) | `typography.caption` | `typography: 'caption'` |
| `--font-size-sm`(13px) | `typography.body2` | `typography: 'body2'` |
| `--font-size-base`(14px) | `typography.body1` | `typography: 'body1'` |
| `--font-size-md`(15px) | `typography.subtitle2` | `typography: 'subtitle2'` |
| `--font-size-lg`(18px) | `typography.h6` | `typography: 'h6'` |
| `--font-size-xl`(24px) | `typography.h4` | `typography: 'h4'` |

### 3.7 Radius

| CSS 变量 | MUI 映射 |
|---------|---------|
| `--radius-sm`(6px) | `shape.borderRadius`（设为 6） |
| `--radius-md`(6px) | `shape.borderRadius` |
| `--radius-lg`(8px) | `sx={{ borderRadius: 2 }}`（相对值） |

### 3.8 Chart Palette（保留为 CSS 变量）

Chart palette（`--chart-color-1` 到 `--chart-color-8`）不映射到 MUI palette，保留为 CSS 变量直到 useChartTheme 最终重写。

## 4. 测试策略

### 4.1 测试基础设施升级

**test-setup.ts** 升级：
```typescript
import '@testing-library/jest-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createTheme } from '@mui/material/styles';
import { CacheProvider } from '@emotion/react';
import createCache from '@emotion/cache';
import { cleanup } from '@testing-library/react';

const theme = createTheme({ palette: { mode: 'dark' }, spacing: 4, shape: { borderRadius: 6 } });
const cache = createCache({ key: 'mui' });

afterEach(cleanup);
```

**test-utils.tsx** 新建：
```typescript
export function renderWithTheme(ui: ReactElement) {
  return render(
    <CacheProvider value={cache}>
      <ThemeProvider theme={theme}>{ui}</ThemeProvider>
    </CacheProvider>
  );
}
```

### 4.2 验证清单

- 每组件迁移后运行 `npx vitest run` 确认测试通过
- 最终阶段执行视觉回归验证（逐页截图对比）
- 可访问性验证（键盘导航、ARIA、WCAG 对比度）
- Bundle 体积测量（目标 gzipped 增量 <200KB）
- i18n 验证（中英文在 MUI 组件中正常切换）

## 5. 风险与缓解

| 风险 | 级别 | 缓解措施 |
|------|------|---------|
| CssBaseline 与 theme.css 全局 reset 冲突 | CRITICAL | 迁移期间不启用 CssBaseline |
| 144 处内联 CSS 变量引用断裂 | CRITICAL | 兼容层过渡 + 每组件同步替换 |
| ColorModeContext 循环依赖 | HIGH | ConfigContext 消费 ColorModeContext setter |
| Emotion 样式注入顺序冲突 | MEDIUM | CacheProvider + insertionPoint |
| useChartTheme MutationObserver 失效 | MEDIUM | 迁移期间保留 data-theme 属性 |
| 兼容层固化为永久文件 | MEDIUM | 硬性退出条件（grep 返回 0） |
| Radix UI 与 MUI z-index 冲突 | LOW | 迁移期间协调 z-index |
| Bundle 体积增长 ~67% | MEDIUM | tree-shaking + 按需导入 |

## 6. Spec Patch

### mui-design-system/spec.md 补充

在"MUI 主题配置"需求中补充验收场景：

#### Scenario: CssBaseline 延迟启用

- **WHEN** 迁移期间应用启动
- **THEN** MUI ThemeProvider 在根节点注入主题
- **AND** CssBaseline 暂不渲染（避免与现有 CSS reset 冲突）
- **WHEN** 迁移完成且 theme.css 已删除
- **THEN** CssBaseline 启用，提供全局样式 reset

#### Scenario: 兼容层过渡

- **WHEN** 迁移期间未迁移组件渲染
- **THEN** 兼容层 CSS 文件将原有 CSS 变量映射到 MUI 主题值
- **AND** 未迁移组件通过 CSS 变量间接使用 MUI 主题值
- **WHEN** 所有组件迁移完成
- **THEN** 兼容层文件删除
