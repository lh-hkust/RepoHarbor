## ADDED Requirements

### Requirement: 存储统计页面图表组件

前端 SHALL 在存储统计页面中集成图表组件，包括环形图（磁盘使用率）、饼图（dock 占比、Git 平台占比、source/release 占比）和折线图（趋势）。图表 SHALL 支持点击交互触发下钻。

#### Scenario: 图表渲染

- **WHEN** 用户打开存储统计页面
- **THEN** 页面渲染环形图、饼图和折线图
- **AND** 图表数据从 API 异步加载
- **AND** 加载中显示骨架屏

#### Scenario: 图表点击下钻

- **WHEN** 用户点击饼图或环形图中的某一部分
- **THEN** 触发下钻交互
- **AND** 展示该部分的详细信息

#### Scenario: 图表空数据

- **WHEN** API 返回空数据
- **THEN** 图表区域显示"暂无数据"提示
- **AND** 不渲染空图表

### Requirement: 存储统计页面刷新

前端 SHALL 在存储统计页面提供刷新按钮，手动更新所有统计数据和图表。

#### Scenario: 手动刷新

- **WHEN** 用户点击刷新按钮
- **THEN** 页面重新获取所有存储统计数据
- **AND** 更新概览卡片、图表和 dock 列表
- **AND** 刷新过程中按钮显示 loading 状态
