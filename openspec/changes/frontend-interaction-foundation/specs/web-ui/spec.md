## ADDED Requirements

### Requirement: URL 驱动的导航

系统 SHALL 使用 URL 路由驱动页面导航，侧边栏导航项为路由链接，点击后更新 URL 并切换页面内容，不再使用内部 state 管理当前页面。

#### Scenario: 侧边栏导航更新 URL

- **WHEN** 用户点击侧边栏中的导航项
- **THEN** 浏览器地址栏更新为对应页面的 URL
- **AND** 页面内容切换到对应页面
- **AND** 不触发页面刷新

#### Scenario: 侧边栏高亮当前路由

- **WHEN** 用户通过 URL 直接访问某个页面
- **THEN** 侧边栏对应导航项高亮显示
- **AND** 其他导航项不高亮

### Requirement: Dashboard 页面入口

系统 SHALL 在路由中注册 Dashboard 概览页作为默认入口页面，URL 路径为 `/#/dashboard`。

#### Scenario: Dashboard 页面路由注册

- **WHEN** 应用启动并完成初始化
- **THEN** 路由系统中注册 `/#/dashboard` 路径
- **AND** 该路径渲染 Dashboard 概览页组件
