## ADDED Requirements

### Requirement: 存储统计页面 Tab 分区布局

前端 SHALL 在存储统计页面采用 Tab 分区布局，将仪表盘内容分为 4 个 Tab：概览、排行、趋势、平台（按操作优先级排序）。Tab 标签 SHALL 包含图标和文字标签。概览 Tab 分为两个视觉区域：顶部区域（首屏可见，展示磁盘使用环形图 + 3 个关键统计卡片）和底部区域（滚动展示 dock 卡片网格 + 缓存信息）。数据加载 SHALL 采用渐进式策略：概览数据立即获取（阻塞渲染），排行/趋势/平台数据在概览渲染后后台预取，切换 Tab 时有缓存数据则立即显示。

#### Scenario: Tab 切换

- **WHEN** 用户点击不同 Tab 标签
- **THEN** 页面切换到对应 Tab 内容
- **AND** 如已有缓存数据则立即显示（无加载闪烁）
- **AND** 如数据正在预取中则显示骨架屏加载状态
- **AND** 如预取已完成则直接展示数据

#### Scenario: 默认 Tab

- **WHEN** 用户打开存储统计页面
- **THEN** 默认展示概览 Tab
- **AND** 概览数据立即获取，排行/趋势/平台数据后台预取

#### Scenario: 概览 Tab 视觉分区

- **WHEN** 用户查看概览 Tab
- **THEN** 顶部区域展示磁盘使用环形图 + 3 个关键统计卡片（总大小、dock 数、文件数）
- **AND** 底部区域展示 dock 卡片网格和缓存信息（需滚动查看）

### Requirement: 存储统计页面图表组件

前端 SHALL 在存储统计页面中集成图表组件，全部使用 recharts 库渲染以确保视觉一致性。磁盘使用环形图使用 recharts `PieChart` + `innerRadius`（迁移自原手写 SVG DonutChart）。Git 平台分布使用 recharts 水平 `BarChart`（4+ 类别时条形图优于饼图）。存储趋势使用 recharts `AreaChart`（面积图更适合表达累积量）。所有图表 SHALL 包裹在显式高度的容器中（如 `<div style={{ height: 300 }}>`）以防止 ResponsiveContainer 0px 渲染 bug。图表 SHALL 支持点击交互触发下钻。图表容器 SHALL 添加 `role="img"` 和 `aria-label` 属性以支持无障碍访问。

#### Scenario: 图表渲染

- **WHEN** 用户打开存储统计页面的某个 Tab
- **THEN** 页面渲染该 Tab 对应的图表
- **AND** 图表数据从 API 异步加载
- **AND** 加载中显示骨架屏

#### Scenario: 图表点击下钻

- **WHEN** 用户点击环形图、条形图或面积图中的某一部分
- **THEN** 触发下钻交互
- **AND** 展示该部分的详细信息

#### Scenario: 图表空数据

- **WHEN** API 返回空数据
- **THEN** 图表区域显示"暂无数据"提示
- **AND** 不渲染空图表

#### Scenario: Tooltip 格式化

- **WHEN** 用户悬停图表数据点
- **THEN** Tooltip 显示使用 `formatBytes()` 格式化后的存储值（如 "1.50 GB"）

### Requirement: 图表色板与主题适配

前端 SHALL 定义统一的图表色板 CSS 变量（`--chart-color-1` 到 `--chart-color-8`），使用 Okabe-Ito 色盲安全色板。前端 SHALL 提供 `useChartTheme` hook，根据当前应用主题（亮色/暗色）返回对应的色板数组和坐标轴颜色。

#### Scenario: 亮色主题图表

- **WHEN** 应用主题为亮色
- **THEN** 图表使用 Okabe-Ito 亮色色板（`#E69F00, #56B4E9, #009E73, #F0E442, #0072B2, #D55E00, #CC79A7, #000000`）
- **AND** 坐标轴文字和网格线使用深色

#### Scenario: 暗色主题图表

- **WHEN** 应用主题为暗色
- **THEN** 图表使用暗色变体色板（更亮变体以增加对比度）
- **AND** 坐标轴文字和网格线使用浅色

#### Scenario: 主题切换

- **WHEN** 用户切换应用主题
- **THEN** 所有图表自动更新为对应主题的色板
- **AND** 无需重新加载数据

### Requirement: 存储统计页面刷新

前端 SHALL 在存储统计页面提供刷新按钮，手动更新当前 Tab 的所有数据和图表。

#### Scenario: 手动刷新

- **WHEN** 用户点击刷新按钮
- **THEN** 页面重新获取当前 Tab 的存储统计数据
- **AND** 更新当前 Tab 的概览卡片、图表和列表
- **AND** 刷新过程中按钮显示 loading 状态
