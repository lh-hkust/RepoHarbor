# Comet Design Handoff

- Change: mui-design-system
- Phase: design
- Mode: compact
- Context hash: 15024eabfdd2cd0336b7554f1ac77c7cff0670a0ced9487bf362acee2cf01b72

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/mui-design-system/proposal.md

- Source: openspec/changes/mui-design-system/proposal.md
- Lines: 1-49
- SHA256: ed0705e020bf31c063ca507e276277b4ab8f644f03b19380352118a13bf833d9

```md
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

```

## openspec/changes/mui-design-system/design.md

- Source: openspec/changes/mui-design-system/design.md
- Lines: 1-119
- SHA256: e086c5ef082c470d32234946159d7332f10ec1e52d032825c63209453165ded4

[TRUNCATED]

```md
## Context

当前前端使用 React 18 + Vite + TypeScript，28 个自定义组件和 ~2400 行 `theme.css`（Linear/Vercel/Raycast 风格的自定义设计系统）。UI 库仅使用 `@radix-ui/react-dialog` 和 `@radix-ui/react-tooltip`（仅在 ErrorCell 和 App.tsx 中使用）。图表使用 recharts。

前一个变更 `task-history-ux-optimization` 的设计文档明确记录"不做全局 MUI 迁移（另行创建 change）"，本变更即为该遗留项的实现。

## Goals / Non-Goals

**Goals:**
- 引入 MUI v6 作为统一设计系统
- 全量迁移 28 个自定义组件为 MUI 组件
- 采用 Material Design 默认视觉风格
- 保留 recharts 图表库，适配 MUI 主题
- 保留现有 dark/light 主题切换和字体大小三档切换功能
- 保留现有路由结构和页面/视图划分

**Non-Goals:**
- 不修改后端 API 或数据模型
- 不迁移到 @mui/x-charts（保留 recharts）
- 不修改路由结构或页面/视图划分
- 不引入 MUI X Pro 组件（使用社区版即可）

## Decisions

### D1: MUI v6 + Emotion（非 Pigment CSS）

**选择**: MUI v6 默认 Emotion 方案
**理由**: Emotion 是 MUI v6 默认且最稳定的样式方案，生态成熟、文档丰富，与现有 Vite 项目兼容性好。Pigment CSS 仍在实验阶段，文档和社区支持较少。
**备选**: Pigment CSS（静态提取零运行时开销，但成熟度不足）、styled-components（与 MUI v6 兼容但非首选）

### D2: Material Design 默认风格（非复刻现有风格）

**选择**: 采用 MUI 默认 Material Design 3 视觉风格
**理由**: 用户明确要求采用 Material Design 风格。复刻现有 Linear/Vercel 风格需要大量 theme 自定义，违背了引入设计系统的初衷。Material Design 默认风格成熟、可访问性好、用户认知度高。
**备选**: 将现有设计令牌映射到 MUI createTheme 以复刻 Linear/Vercel 风格（被否决，因为自定义成本高且失去 MUI 的开箱即用优势）

### D3: MUI Table 替代 DataGrid

**选择**: 使用 MUI `Table` 组件替代自定义表格
**理由**: MUI `DataGrid`（@mui/x-data-grid）是 Pro 组件，社区版功能受限。现有表格功能（排序、分页）可通过 MUI `Table` + 自定义排序逻辑实现，与现有实现方式一致。
**备选**: @mui/x-data-grid（Pro 组件，社区版分页和排序功能受限）

### D4: MUI Snackbar 替代自定义 Toast

**选择**: 使用 MUI `Snackbar` + `Alert` 替代自定义 Toast 组件
**理由**: MUI Snackbar 提供定位、自动关闭、堆叠等开箱即用功能，Alert 组件提供 success/error 图标和颜色。完全覆盖现有 Toast 需求。
**备选**: 保留自定义 Toast（违背全量迁移目标）

### D5: MUI Drawer 替代自定义 Drawer 和 Sidebar

**选择**: 使用 MUI `Drawer` 组件实现侧边栏和详情抽屉
**理由**: MUI Drawer 支持 persistent、temporary、permanent 三种变体，可分别用于侧边栏（permanent）和详情面板（temporary/persistent）。自带滑动动画和遮罩层。
**备选**: 使用 MUI Box + 自定义 CSS（增加自定义代码，违背迁移目标）

### D6: 保留 recharts

**选择**: 保留 recharts，通过 `useChartTheme` hook 适配 MUI 主题
**理由**: recharts 功能完善且稳定，@mui/x-charts 仍在成熟中。保留 recharts 减少迁移风险和组件重写工作量。通过 hook 读取 MUI palette.mode 返回对应色板，实现主题适配。
**备选**: 迁移到 @mui/x-charts（功能不如 recharts 丰富，增加迁移工作量）

### D7: 字体大小三档通过 typography + 主题切换实现

**选择**: 通过切换 MUI `createTheme()` 的 `typography.fontSize` 基准值实现字体大小三档（small=14px、base=16px、large=18px），每次切换生成新的 theme 对象传入 ThemeProvider
**理由**: MUI typography 的 fontSize 属性影响所有使用 typography variant 的 MUI 组件。但现有代码中存在 144+ 处内联 `var(--font-size-*)` CSS 变量引用，这些不会被 MUI typography 自动覆盖，必须在全量迁移时替换为 MUI 组件或 `theme.typography.*` 引用。因此字体大小切换需要两步：(1) 切换 MUI theme.typography.fontSize（影响 MUI 组件），(2) 确保所有文本均使用 MUI 组件或 `sx={{ typography: '...' }}`（消除内联 CSS 变量依赖）。
**备选**: 使用 CSS 媒体查询（与 MUI 主题系统不兼容）；仅依赖 MUI typography 而不替换内联变量（会导致非 MUI 组件字体不随切换变化）

### D8: MUI spacing 和 shape 自定义

**选择**: 将 MUI `createTheme()` 的 `spacing` 基准设为 4px（`spacing(1) = 4px`），`shape.borderRadius` 设为 6px
**理由**: 现有设计系统使用 4px 间距网格和 6px 圆角（见 `theme.css` 中 `--space-1` 到 `--space-12` 和 `--radius`）。MUI 默认 spacing 为 8px、borderRadius 为 4px。通过自定义保持与现有布局密度的一致性，减少迁移时的视觉偏移。
**备选**: 使用 MUI 默认值（8px spacing、4px radius）——会导致布局变松、圆角变小，与现有设计密度不一致

### D9: CssBaseline 延迟启用

**选择**: 迁移期间不渲染 `<CssBaseline />`，最终清理阶段（删除 theme.css 后）才启用
**理由**: CssBaseline 的全局 reset（body font-size: 1rem=16px、background、color）与 theme.css 的 reset（body font-size: 14px、自定义背景色）冲突。迁移期间保留 theme.css 的 reset 确保未迁移组件正常工作。迁移完成后删除 theme.css 并启用 CssBaseline 接管全局 reset。
**备选**: 立即启用 CssBaseline（导致 body font-size 从 14px 跳到 16px，影响所有未迁移组件）

### D10: Emotion 注入顺序控制


```

Full source: openspec/changes/mui-design-system/design.md

## openspec/changes/mui-design-system/tasks.md

- Source: openspec/changes/mui-design-system/tasks.md
- Lines: 1-91
- SHA256: 18582e9c2e88af82c8ac0d69a1f05cf577b69d54fc1c3cb6061baedc75cac9c6

[TRUNCATED]

```md
## 1. 基础设施搭建

- [ ] 1.1 安装 MUI v6 依赖（@mui/material、@mui/icons-material、@emotion/react、@emotion/styled、@mui/x-tree-view），验证 `npm install` 成功且 package.json 更新
- [ ] 1.2 创建 `theme/index.ts`，定义 MUI `createTheme()` 配置（Material Design 默认调色板、排版、spacing 基准 4px、borderRadius 6px、自定义 surface2/surface3/textTertiary），验证主题配置可被导入
- [ ] 1.3 创建 `styles/mui-bridge.css` 兼容层文件，将原有 CSS 变量映射到 MUI 主题值（surface ladder、text、borders、semantic、spacing、typography），在 theme.css 之后导入，验证未迁移组件在 MUI 主题下正常工作
- [ ] 1.4 创建 `ColorModeContext` 和 `useColorMode` hook，暴露 colorMode/setColorMode/fontSize/setFontSize/toggleColorMode，验证 light/dark 模式和字体三档可切换
- [ ] 1.5 创建 `AppThemeProvider` 包装组件（useMemo 重建 theme、ColorModeContext.Provider、**不渲染 CssBaseline**、迁移期间继续设置 data-theme 属性），验证在 App 根节点注入成功
- [ ] 1.6 配置 Emotion CacheProvider + insertionPoint（在 index.html 添加 emotion-insertion-point 元素），验证 MUI 样式在 theme.css 之后注入
- [ ] 1.7 重写 `useChartTheme` hook 第一阶段：保留 MutationObserver 监听 data-theme，但色板值改为从兼容层 CSS 变量读取（确保与 MUI 主题一致），验证图表色板随主题切换更新
- [ ] 1.8 更新 `main.tsx`：移除 `theme.css` 直接导入改为通过 AppThemeProvider 注入、导入 mui-bridge.css、用 AppThemeProvider 包裹 App，验证应用启动且主题生效
- [ ] 1.9 更新 `test-setup.ts`：添加全局 ThemeProvider wrapper + Emotion CacheProvider；创建 `test-utils.tsx` 导出 `renderWithTheme`，验证现有测试在 MUI 上下文下可运行

## 2. 主题系统迁移

- [ ] 2.1 重写 App.tsx，用 AppThemeProvider 替换 Radix TooltipProvider，验证应用正常启动且主题生效
- [ ] 2.2 实现 dark/light 主题切换逻辑（toggleColorMode 更新状态 + 调用 PUT /api/settings），验证主题切换功能正常
- [ ] 2.3 实现字体大小三档切换（setFontSize 更新 useMemo 依赖重建 theme），验证三档切换后所有 MUI 组件字体正确调整
- [ ] 2.4 重构 `ConfigContext.tsx`：移除两个 setAttribute useEffect，改为通过 useColorMode() 获取 setter 单向同步 settings.theme 和 settings.font_size，验证主题状态通过 React Context 传递
- [ ] 2.5 统一 `toggleTheme` 逻辑到 ColorModeContext（移除 Sidebar.tsx 中的直接 DOM 操作），验证主题切换入口单一
- [ ] 2.6 移除 `@radix-ui/react-dialog` 和 `@radix-ui/react-tooltip` 依赖（在所有组件迁移完成后），验证 package.json 中不再包含这两个包

## 3. App 骨架与侧边栏迁移

- [ ] 3.1 迁移 Sidebar 组件为 MUI Drawer + List + ListItem，同步替换该组件内所有 var() 引用为 MUI 主题值，验证导航链接和路由高亮功能正常
- [ ] 3.2 迁移 Sidebar 底部的主题切换和语言切换按钮为 MUI IconButton + Tooltip，同步替换 var() 引用，验证按钮功能正常
- [ ] 3.3 迁移 Sidebar 的 Dock 列表区域为 MUI 组件，保留原生 HTML5 DnD（draggable 属性放在 MUI ListItem 上，.drag-over 改用 sx prop），同步替换 var() 引用，验证拖拽功能和 Dock 显示正常

## 4. 表格组件迁移

- [ ] 4.1 迁移 RepoTable 为 MUI TableContainer + Table + TableHead + TableBody，同步替换 var() 引用，验证表格渲染和排序功能正常
- [ ] 4.2 迁移 RepoRow 为 MUI TableRow + TableCell，保留原生 DnD（draggable/onDragStart/onDragEnd 放在 TableRow 上），同步替换 var() 引用，验证行点击、拖拽、hover 功能正常
- [ ] 4.3 迁移 SortableHeader 为 MUI TableCell + TableSortLabel，同步替换 var() 引用，验证排序指示器显示和点击排序功能正常
- [ ] 4.4 迁移 StatusCell 为 MUI Chip/Badge 组件，同步替换 var() 引用，验证状态标签显示正常
- [ ] 4.5 迁移 FileChangesCell 为 MUI 组件，同步替换 var() 引用，验证 +/~/- 统计数字显示正常
- [ ] 4.6 迁移 ErrorCell 为 MUI Tooltip + Dialog 组件（替代 Radix UI），同步替换 var() 引用，验证错误详情弹窗和工具提示功能正常
- [ ] 4.7 迁移 ConfigSnapshotCell 为 MUI 组件，同步替换 var() 引用，验证快照信息显示和交互正常

## 5. 模态框迁移

- [ ] 5.1 迁移 RepositoryModal 为 MUI Dialog，同步替换 var() 引用，验证表单输入、验证和提交功能正常
- [ ] 5.2 迁移 RepoDeleteModal 为 MUI Dialog，同步替换 var() 引用，验证确认删除交互正常
- [ ] 5.3 迁移 ConfirmDeleteModal 为 MUI Dialog，同步替换 var() 引用，验证确认交互正常
- [ ] 5.4 迁移 ReleaseSyncPreviewModal 为 MUI Dialog，同步替换 var() 引用，验证预览内容和操作功能正常
- [ ] 5.5 迁移 FolderPickerModal 为 MUI Dialog + TreeView（@mui/x-tree-view），同步替换 var() 引用，验证目录浏览和选择功能正常
- [ ] 5.6 迁移 DockEditPreviewModal 为 MUI Dialog，同步替换 var() 引用，验证 Dock 编辑和预览功能正常
- [ ] 5.7 迁移 AddSyncItemModal 为 MUI Dialog，同步替换 var() 引用，验证批量添加同步源功能正常

## 6. 其他组件迁移

- [ ] 6.1 迁移 RepoToolbar 为 MUI Toolbar/Box + Button + TextField，同步替换 var() 引用，验证搜索和操作按钮功能正常
- [ ] 6.2 迁移 InteractiveUrl 为 MUI Link + Tooltip，同步替换 var() 引用，验证点击打开和 Ctrl+点击复制功能正常
- [ ] 6.3 迁移 InteractivePath 为 MUI Button + Tooltip，同步替换 var() 引用，验证点击复制和 Ctrl+点击打开文件夹功能正常
- [ ] 6.4 迁移 DiskUsageBar 为 MUI LinearProgress，同步替换 var() 引用，验证进度条显示正常
- [ ] 6.5 迁移 Toast 为 MUI Snackbar + Alert，同步替换 var() 引用，验证 success/error 通知显示和自动关闭功能正常
- [ ] 6.6 迁移 StatusPopover 为 MUI Popover，同步替换 var() 引用，验证状态详情弹出显示正常
- [ ] 6.7 迁移 SizePopover 为 MUI Popover，同步替换 var() 引用，验证大小详情弹出显示正常

## 7. 视图页面迁移

- [ ] 7.1 迁移 DashboardView 为 MUI 组件，同步替换 var() 引用，验证概览页面渲染和所有子组件正常
- [ ] 7.2 迁移 StorageStatsView 为 MUI Tabs + Box + Card 组件，同步替换 var() 引用，验证 Tab 切换、图表渲染和数据加载功能正常
- [ ] 7.3 迁移 RepositoryView 为 MUI 组件，同步替换 var() 引用，验证仓库列表、详情抽屉和所有交互功能正常
- [ ] 7.4 迁移 TaskHistoryView 为 MUI Table + Pagination 组件，同步替换 var() 引用，验证任务历史表格、排序和分页功能正常
- [ ] 7.5 迁移 SettingsView 为 MUI Tabs + Box + TextField + Switch 组件，同步替换 var() 引用，验证设置页面所有 Tab 和表单功能正常
- [ ] 7.6 迁移 SetupWizard 为 MUI Stepper + Dialog 组件，同步替换 var() 引用，验证设置向导步骤导航和完成功能正常

## 8. CSS 变量引用审计

- [ ] 8.1 全局搜索 `var(--` 在所有 .tsx 文件中的引用，确认每处均已被替换为 MUI 主题值，生成审计报告
- [ ] 8.2 删除 `styles/mui-bridge.css` 兼容层文件（硬性退出条件：grep var(-- 在 .tsx 中返回 0 结果），验证应用不依赖任何 CSS 变量

## 9. 页面内布局微调

- [ ] 9.1 微调 StorageStatsView 内部布局：确认 MUI Box + sx 间距系统布局密度与迁移前一致，验证 Tab 切换和图表布局正常
- [ ] 9.2 微调 SettingsView 内部布局：确认 MUI Stack/Box + sx 间距系统表单布局和对齐正常
- [ ] 9.3 微调 RepositoryView 内部布局：确认 MUI Box/Grid + sx 间距系统表格、抽屉和工具栏布局正常

## 10. 清理与验证

- [ ] 10.1 删除 `theme.css` 文件，启用 `<CssBaseline />`（在 AppThemeProvider 中渲染），验证 CssBaseline 接管全局 reset

```

Full source: openspec/changes/mui-design-system/tasks.md

## openspec/changes/mui-design-system/specs/mui-design-system/spec.md

- Source: openspec/changes/mui-design-system/specs/mui-design-system/spec.md
- Lines: 1-109
- SHA256: bff1e16118dd4324784d2506b9314ea62f0f6063c9917afce908024cde2adb40

[TRUNCATED]

```md
## Purpose

定义 MUI 设计系统的集成规范，包括主题配置、Material Design 视觉规范、组件映射规则和主题切换方案，为前端所有组件提供统一的设计基础。

## ADDED Requirements

### Requirement: MUI 主题配置

系统 SHALL 使用 MUI `createTheme()` 创建统一主题，包含 Material Design 默认调色板、排版、间距和组件默认属性。主题 SHALL 通过 `ThemeProvider` 在应用根节点注入。系统 SHALL 使用 `CssBaseline` 组件替代手动 CSS reset，确保跨浏览器一致性。

#### Scenario: 主题注入

- **WHEN** 应用启动
- **THEN** MUI ThemeProvider 在根节点注入主题
- **AND** CssBaseline 应用全局样式 reset
- **AND** 所有 MUI 组件使用主题配置的调色板和排版

#### Scenario: 调色板配置

- **WHEN** 配置 MUI 主题调色板
- **THEN** primary 色使用 Material Design 默认主色
- **AND** secondary 色使用 Material Design 默认次要色
- **AND** error、warning、success、info 色使用 MUI 默认语义色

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

### Requirement: Dark/Light 主题切换

系统 SHALL 通过 MUI `palette.mode` 属性实现 dark/light 主题切换。主题切换 SHALL 通过 `ColorModeContext` 在组件树中共享当前模式。切换主题时 SHALL 持久化到用户设置（调用 PUT /api/settings 更新 theme 字段）。

#### Scenario: 切换主题

- **WHEN** 用户点击主题切换按钮
- **THEN** MUI 主题的 palette.mode 从 light 切换到 dark（或反向）
- **AND** 所有 MUI 组件自动更新为对应主题
- **AND** 调用 PUT /api/settings 更新 theme 设置

#### Scenario: 检测系统偏好

- **WHEN** 应用首次启动且未设置过主题偏好
- **THEN** 系统通过 prefers-color-scheme 媒体查询检测系统主题
- **AND** 应用对应 palette.mode

#### Scenario: recharts 图表主题适配

- **WHEN** 主题模式切换
- **THEN** recharts 图表的色板、坐标轴颜色和网格线颜色自动更新
- **AND** 通过 useChartTheme hook 根据当前 palette.mode 返回对应色板

### Requirement: 字体大小响应式方案

系统 SHALL 支持三档字体大小切换（small/base/large），通过 MUI `typography` 响应式配置实现。切换字体大小 SHALL 持久化到用户设置。

#### Scenario: 切换字体大小

- **WHEN** 用户切换字体大小档位
- **THEN** MUI typography 的 fontSize 基准值更新
- **AND** 所有使用 typography 的组件自动调整字体大小
- **AND** 调用 PUT /api/settings 更新 font_size 设置

### Requirement: 组件库映射规则

系统 SHALL 将现有自定义组件映射为 MUI 等价组件，映射规则如下：
- 模态框（.modal-overlay/.modal）→ MUI Dialog
- 表格（.repo-table/.task-table）→ MUI Table
- 侧边栏（.sidebar）→ MUI Drawer + List

```

Full source: openspec/changes/mui-design-system/specs/mui-design-system/spec.md

## openspec/changes/mui-design-system/specs/web-ui/spec.md

- Source: openspec/changes/mui-design-system/specs/web-ui/spec.md
- Lines: 1-40
- SHA256: 3452ba1f204d0cf62b017706d729eb5ce1d8b329663bf4c8ad6d4cc828af6b5a

```md
## MODIFIED Requirements

### Requirement: Theme toggle

系统 SHALL 支持亮色和暗色主题切换，通过 MUI `palette.mode` 实现，并检测系统偏好。主题切换 SHALL 通过 ColorModeContext 在组件树中共享当前模式。

#### Scenario: Toggle theme

- **WHEN** 用户点击主题切换按钮
- **THEN** 页面切换亮/暗主题（MUI palette.mode 切换）
- **AND** 调用 PUT /api/settings 更新 theme 设置

#### Scenario: Detect system preference

- **WHEN** 应用首次启动
- **AND** 未设置过主题偏好
- **THEN** 系统通过 prefers-color-scheme 媒体查询检测系统主题
- **AND** 应用对应 MUI palette.mode

### Requirement: 图表色板与主题适配

前端 SHALL 定义统一的图表色板，使用 Okabe-Ito 色盲安全色板。前端 SHALL 提供 `useChartTheme` hook，根据当前 MUI 主题模式（palette.mode 为 light 或 dark）返回对应的色板数组和坐标轴颜色。

#### Scenario: 亮色主题图表

- **WHEN** MUI palette.mode 为 light
- **THEN** 图表使用 Okabe-Ito 亮色色板（`#E69F00, #56B4E9, #009E73, #F0E442, #0072B2, #D55E00, #CC79A7, #000000`）
- **AND** 坐标轴文字和网格线使用深色

#### Scenario: 暗色主题图表

- **WHEN** MUI palette.mode 为 dark
- **THEN** 图表使用暗色变体色板（更亮变体以增加对比度）
- **AND** 坐标轴文字和网格线使用浅色

#### Scenario: 主题切换

- **WHEN** 用户切换 MUI palette.mode
- **THEN** 所有图表自动更新为对应主题的色板
- **AND** 无需重新加载数据

```
