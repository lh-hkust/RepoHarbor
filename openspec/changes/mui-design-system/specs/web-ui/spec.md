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
