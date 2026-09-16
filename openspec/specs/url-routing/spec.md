# url-routing Specification

## Purpose
提供基于 URL 的页面路由系统，使每个一级页面和二级 tab 都有对应的 URL，支持浏览器前进/后退和书签直达。

## Requirements

### Requirement: 一级页面 URL 路由

系统 SHALL 为每个一级页面分配唯一 URL 路径，使用 HashRouter 路由范式 `/#/page`。

#### Scenario: 直接访问页面 URL

- **WHEN** 用户在浏览器地址栏输入 `http://localhost:8427/#/tasks`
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

#### Scenario: 无效 URL 路径重定向

- **WHEN** 用户访问 `/#/nonexistent` 或其他未注册的一级路径
- **THEN** 浏览器重定向到默认入口页面
- **AND** 不显示错误页面

### Requirement: 二级 tab URL 路由

系统 SHALL 为页面内的 tab 切换分配 URL 子路径，范式为 `/#/page/sub-page`。

#### Scenario: tab 切换更新 URL

- **WHEN** 用户在设置页点击"外观"tab
- **THEN** 地址栏更新为 `/#/settings/appearance`
- **AND** 页面显示外观设置内容

#### Scenario: 直接访问 tab URL

- **WHEN** 用户在浏览器地址栏输入 `http://localhost:8427/#/storage-stats/ranking`
- **THEN** 应用直接加载存储统计页的排行 tab

#### Scenario: 无效 tab 路径回退

- **WHEN** 用户访问 `/#/settings/invalid-tab` 或其他未注册的二级路径
- **THEN** 页面回退到该一级页面的默认 tab
- **AND** 不显示错误页面

### Requirement: URL query parameter 范式

系统 SHALL 支持 URL query parameter 传递页面状态（如筛选条件、定位标识），范式为 `/#/page?key=value`。

#### Scenario: 筛选状态 URL 参数

- **WHEN** 用户从 Dashboard 点击失败数量
- **THEN** 浏览器导航到 `/#/repositories?filter=failed`
- **AND** 仓库列表页加载时读取 `filter` 参数并自动应用筛选

#### Scenario: 任务定位 URL 参数

- **WHEN** 用户从 Dashboard 点击某条近期任务
- **THEN** 浏览器导航到 `/#/tasks?task_id=xxx`
- **AND** 任务历史页加载时滚动定位到该任务记录

#### Scenario: query parameter 持久化

- **WHEN** 用户在仓库列表页手动切换筛选条件
- **THEN** 地址栏 query parameter 实时更新
- **AND** 用户可通过书签保存当前筛选状态

### Requirement: 默认入口重定向

系统 SHALL 在访问根路径 `/#/` 时重定向到默认入口页面。

#### Scenario: 访问根路径重定向到 Dashboard

- **WHEN** 用户访问 `http://localhost:8427/` 或 `http://localhost:8427/#/`
- **AND** 默认入口设置为 dashboard（默认值）
- **THEN** 浏览器重定向到 `/#/dashboard`

#### Scenario: 自定义默认入口重定向

- **WHEN** 用户在设置中将默认入口改为"仓库列表"
- **AND** 用户访问根路径 `/#/`
- **THEN** 浏览器重定向到 `/#/repositories`

#### Scenario: 无效默认入口值 fallback

- **WHEN** `default_landing_page` 设置值为无效页面名（如手动篡改）
- **AND** 用户访问根路径 `/#/`
- **THEN** 浏览器重定向到 `/#/dashboard`（硬编码默认值）

### Requirement: 路由兼容桌面版

系统 SHALL 使用 HashRouter 确保路由在桌面版 WebView 和静态文件服务模式下均可工作，无需服务端路由配置。

#### Scenario: 桌面版 WebView 路由

- **WHEN** 应用以桌面版 WebView 方式运行
- **AND** 用户导航到 `/#/settings`
- **THEN** 页面正常加载设置页
- **AND** 无需服务端处理路由

#### Scenario: 生产模式静态文件路由

- **WHEN** 用户通过嵌入二进制的静态文件访问应用
- **AND** 直接访问 `http://localhost:8427/#/tasks`
- **THEN** 应用正常加载任务历史页

#### Scenario: 页面刷新后状态保持

- **WHEN** 用户在设置页的"外观"tab 上按浏览器刷新按钮
- **THEN** 页面重新加载后仍停留在 `/#/settings/appearance`
- **AND** 不回退到默认 tab
- **AND** HashRouter 的 hash 片段在刷新后由客户端重新解析
