## Purpose

提供基于 URL 的页面路由系统，使每个一级页面和二级 tab 都有对应的 URL，支持浏览器前进/后退和书签直达。

## ADDED Requirements

### Requirement: 一级页面 URL 路由

系统 SHALL 为每个一级页面分配唯一 URL 路径，使用 HashRouter 路由范式 `/#/page`。

#### Scenario: 直接访问页面 URL

- **WHEN** 用户在浏览器地址栏输入 `http://localhost:8080/#/tasks`
- **THEN** 应用直接加载任务历史页
- **AND** 侧边栏高亮任务历史导航项

#### Scenario: 导航切换更新 URL

- **WHEN** 用户点击侧边栏的"设置"导航项
- **THEN** 浏览器地址栏更新为 `/#/settings`
- **AND** 页面内容切换为设置页

#### Scenario: 浏览器前进/后退

- **WHEN** 用户在访问过仓库页和设置页后点击浏览器后退按钮
- **THEN** 页面返回到仓库页
- **AND** 地址栏更新为 `/#/repositories`

### Requirement: 二级 tab URL 路由

系统 SHALL 为页面内的 tab 切换分配 URL 子路径，范式为 `/#/page/sub-page`。

#### Scenario: tab 切换更新 URL

- **WHEN** 用户在设置页点击"外观"tab
- **THEN** 地址栏更新为 `/#/settings/appearance`
- **AND** 页面显示外观设置内容

#### Scenario: 直接访问 tab URL

- **WHEN** 用户在浏览器地址栏输入 `http://localhost:8080/#/storage-stats/ranking`
- **THEN** 应用直接加载存储统计页的排行 tab

### Requirement: 默认入口重定向

系统 SHALL 在访问根路径 `/#/` 时重定向到默认入口页面。

#### Scenario: 访问根路径重定向到 Dashboard

- **WHEN** 用户访问 `http://localhost:8080/` 或 `http://localhost:8080/#/`
- **AND** 默认入口设置为 dashboard（默认值）
- **THEN** 浏览器重定向到 `/#/dashboard`

#### Scenario: 自定义默认入口重定向

- **WHEN** 用户在设置中将默认入口改为"仓库列表"
- **AND** 用户访问根路径 `/#/`
- **THEN** 浏览器重定向到 `/#/repositories`

### Requirement: 路由兼容桌面版

系统 SHALL 使用 HashRouter 确保路由在桌面版 WebView 和静态文件服务模式下均可工作，无需服务端路由配置。

#### Scenario: 桌面版 WebView 路由

- **WHEN** 应用以桌面版 WebView 方式运行
- **AND** 用户导航到 `/#/settings`
- **THEN** 页面正常加载设置页
- **AND** 无需服务端处理路由

#### Scenario: 生产模式静态文件路由

- **WHEN** 用户通过嵌入二进制的静态文件访问应用
- **AND** 直接访问 `http://localhost:8080/#/tasks`
- **THEN** 应用正常加载任务历史页
