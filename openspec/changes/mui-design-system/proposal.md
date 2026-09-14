## Why

当前前端使用 ~2400 行自定义 CSS 和 28 个手写组件构建，缺乏统一的设计系统基础。每次新增组件都需要手写 CSS、重复定义样式模式，导致开发效率低、一致性难以维护。引入 Material UI (MUI) v6 作为统一设计系统，可以：
- 获得成熟的组件库（Button、Dialog、Table、Tooltip、Snackbar 等）
- 通过 MUI 主题系统统一管理设计令牌（颜色、排版、间距）
- 采用 Material Design 视觉风格，提升 UI 一致性和可维护性

## What Changes

- **BREAKING** 移除 `theme.css`（~2400 行自定义 CSS），替换为 MUI `createTheme()` + `CssBaseline`
- **BREAKING** 采用 Material Design 默认视觉风格，替换现有 Linear/Vercel 风格
- 引入 MUI v6 核心包：`@mui/material`、`@mui/icons-material`、`@emotion/react`、`@emotion/styled`、`@mui/x-tree-view`
- 移除 `@radix-ui/react-dialog` 和 `@radix-ui/react-tooltip` 依赖
- 将 28 个自定义组件全量迁移为 MUI 组件：
  - 模态框（7 个）→ MUI `Dialog`
  - 表格系统（`.repo-table` + `.task-table`）→ MUI `Table` 或 `DataGrid`
  - 侧边栏导航 → MUI `Drawer` + `List`
  - 工具提示 → MUI `Tooltip`
  - Toast → MUI `Snackbar`
  - 按钮 → MUI `Button`
  - 输入框/选择器 → MUI `TextField` / `Select`
  - 标签页 → MUI `Tabs`
  - 抽屉面板 → MUI `Drawer`
  - Popover → MUI `Popover`
  - 进度条 → MUI `LinearProgress`
  - 树形选择器 → MUI `TreeView`
  - 设置向导 → MUI `Stepper`
- dark/light 主题切换从 CSS 变量方案迁移到 MUI `palette.mode` 方案
- 字体大小三档切换（small/base/large）通过 MUI `typography` 响应式实现
- 保留 recharts 图表库，调整样式以适配 MUI 主题
- 保留 `react-router-dom` 路由结构不变

## Capabilities

### New Capabilities

- `mui-design-system`: MUI 设计系统集成，包含主题配置（createTheme + CssBaseline）、Material Design 视觉规范、组件库映射规则、dark/light 主题切换方案、字体大小响应式方案

### Modified Capabilities

- `web-ui`: 主题切换需求从"CSS 变量实现"变更为 MUI palette.mode 方案；图表色板从 CSS 变量变更为 MUI 主题 hook 方案；视觉风格从 Linear/Vercel 自定义风格变更为 Material Design

## Impact

- **前端依赖**：新增 `@mui/material`、`@mui/icons-material`、`@emotion/react`、`@emotion/styled`、`@mui/x-tree-view`；移除 `@radix-ui/react-dialog`、`@radix-ui/react-tooltip`
- **前端代码**：`frontend/src/` 下全部 28 个组件、`App.tsx`、`main.tsx`（移除 CSS import、注入 ThemeProvider）、`ConfigContext.tsx`（DOM 操作重构为 MUI Context）、`theme.css` 全量重写；144+ 处内联 CSS 变量引用（`var(--font-size-*)`、`var(--surface-*)` 等）需全量替换为 MUI 主题值
- **前端测试**：测试用例需更新组件引用和断言（逻辑不变）；`test-setup.ts` 需添加 ThemeProvider wrapper 以确保测试中 MUI 主题上下文可用
- **后端**：不涉及 API、数据模型或路由变更
- **构建产物**：前端 bundle 体积可能增大（MUI 库体积），需关注 tree-shaking 和按需导入
