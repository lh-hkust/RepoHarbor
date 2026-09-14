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
- 工具提示（Radix Tooltip）→ MUI Tooltip
- Toast → MUI Snackbar
- 按钮（.btn/.action-btn）→ MUI Button / IconButton
- 输入框（.input）→ MUI TextField
- 选择器（.select）→ MUI Select
- 标签页（.settings-tabs）→ MUI Tabs
- 抽屉面板（.drawer）→ MUI Drawer
- Popover → MUI Popover
- 进度条（.progress-bar）→ MUI LinearProgress
- 树形选择器 → MUI TreeView
- 设置向导 → MUI Stepper
- 徽章（.badge）→ MUI Badge / Chip

#### Scenario: 组件映射覆盖完整

- **WHEN** 迁移完成后审查前端组件
- **THEN** 所有 28 个组件使用 MUI 组件渲染
- **AND** 不存在残留的自定义 CSS 类（.modal、.btn、.input 等）
- **AND** theme.css 文件已被移除

### Requirement: 移除 Radix UI 依赖

系统 SHALL 移除 `@radix-ui/react-dialog` 和 `@radix-ui/react-tooltip` 依赖，其功能由 MUI Dialog 和 MUI Tooltip 替代。

#### Scenario: Radix UI 完全移除

- **WHEN** 迁移完成后检查 package.json
- **THEN** @radix-ui/react-dialog 和 @radix-ui/react-tooltip 不在依赖列表中
- **AND** 代码中不存在任何 @radix-ui 导入
