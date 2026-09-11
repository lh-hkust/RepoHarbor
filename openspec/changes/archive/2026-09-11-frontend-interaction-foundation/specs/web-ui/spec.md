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

### Requirement: 界面文本国际化

系统 SHALL 对所有新增的界面文本使用 i18n 资源文件管理，包括 Dashboard 页面标签、交互组件 tooltip、默认入口设置项标签等。

#### Scenario: 新增文本使用 i18n

- **WHEN** 前端渲染 Dashboard 概览页或交互组件
- **THEN** 所有用户可见文本（如"添加同步源"、"立即同步全部"、"点击打开，Ctrl+点击复制"等）通过 i18n 资源文件获取
- **AND** 不在组件中硬编码文本字符串

### Requirement: 交互组件无障碍

系统 SHALL 为 InteractiveUrl 和 InteractivePath 组件提供无障碍支持，包括键盘导航、ARIA 标签和屏幕阅读器播报。

#### Scenario: 键盘导航激活交互

- **WHEN** 键盘用户通过 Tab 键聚焦到 InteractiveUrl 或 InteractivePath 组件
- **AND** 按 Enter 键
- **THEN** 组件执行默认点击行为（URL 打开新页签 / 路径复制到剪贴板）

#### Scenario: 键盘次要操作

- **WHEN** 键盘用户通过 Tab 键聚焦到 InteractiveUrl 或 InteractivePath 组件
- **AND** 按 Shift+Enter 键
- **THEN** 组件执行次要行为（URL 复制到剪贴板 / 路径打开文件夹）
- **AND** 行为与 Ctrl+点击（或 Cmd+点击）的次要操作一致

#### Scenario: ARIA 标签描述交互行为

- **WHEN** 屏幕阅读器聚焦到交互组件
- **THEN** 组件提供 `aria-label` 描述其行为（如"Git 仓库 URL，点击打开，Ctrl+点击复制"）
- **AND** 组件具有适当的 `role` 属性（`role="link"` 用于 URL，`role="button"` 用于路径）

#### Scenario: 剪贴板操作播报

- **WHEN** 用户通过交互操作成功复制内容到剪贴板
- **THEN** `aria-live` 区域播报"已复制到剪贴板"
- **AND** 屏幕阅读器用户能感知操作结果

## MODIFIED Requirements

### Requirement: Sidebar folder tree

系统 SHALL 在侧边栏显示文件夹树，包含根目录和文件夹组的层级结构，支持拖拽同步项到不同文件夹组。侧边栏 SHALL 同时包含一级页面导航路由链接和文件夹树，导航链接使用 `<NavLink>` 实现 URL 驱动切换。

#### Scenario: Display folder tree

- **WHEN** 用户打开应用
- **THEN** 侧边栏显示所有根目录及其下的文件夹组
- **AND** 每个文件夹组显示其包含的同步项数量

#### Scenario: Drag item to new folder group

- **WHEN** 用户拖拽一个同步项行到文件夹树中的另一个节点
- **THEN** 前端调用 POST /api/items/:id/move
- **AND** 成功后更新文件夹树和项列表

#### Scenario: Add root directory

- **WHEN** 用户点击添加根目录
- **THEN** 弹出文件夹选择器
- **AND** 用户选择目录后调用 POST /api/roots 创建

#### Scenario: Navigation links use router

- **WHEN** 用户点击侧边栏的导航链接
- **THEN** 浏览器地址栏更新为对应页面的 URL
- **AND** 不触发页面刷新
- **AND** 当前导航项高亮显示

### Requirement: Item list display

系统 SHALL 在主区域显示当前选中文件夹组中的同步项列表，每项显示名称、类型、状态、最后同步时间和存储大小。列表 SHALL 支持按存储大小排序和按大小区间筛选。列表中的 sourceUrl 和目标路径 SHALL 使用 InteractiveUrl 和 InteractivePath 组件展示，支持点击和 Ctrl+点击交互。

#### Scenario: Display items in folder group

- **WHEN** 用户在文件夹树中选择一个文件夹组
- **THEN** 主区域显示该文件夹组中的所有同步项
- **AND** 每项显示 sourceUrl、type、last_status、last_synced_at、storage_size

#### Scenario: Filter by status

- **WHEN** 用户点击状态过滤器选择"失败"
- **THEN** 项列表仅显示 last_status 为 failed 的项

#### Scenario: Sort items by size

- **WHEN** 用户点击列表的"大小"列头切换排序
- **THEN** 列表按 storage_size 从大到小或从小到大排列

#### Scenario: Filter items by size range

- **WHEN** 用户在大小筛选输入框中输入最小值和/或最大值
- **THEN** 列表仅显示 storage_size 在指定区间内的项

#### Scenario: Source URL interactive in item list

- **WHEN** 用户在项列表中查看同步项的 sourceUrl
- **THEN** sourceUrl 使用 InteractiveUrl 组件展示
- **AND** 点击打开仓库页面，Ctrl+点击复制 URL

#### Scenario: Destination path interactive in item list

- **WHEN** 用户在项列表中查看同步项的目标路径
- **THEN** 目标路径使用 InteractivePath 组件展示
- **AND** 点击复制路径，Ctrl+点击打开文件夹

### Requirement: Detail panel

系统 SHALL 在选中同步项时显示详情面板，包含源信息、目标信息、镜像模式开关和同步操作按钮。详情面板中的 sourceUrl SHALL 使用 InteractiveUrl 组件展示，目标路径 SHALL 使用 InteractivePath 组件展示。

#### Scenario: Display item details

- **WHEN** 用户点击项列表中的某一项
- **THEN** 详情面板显示该同步项的完整信息
- **AND** 包含 sourceUrl、branch、sourcePath、mirror 开关、目标列表

#### Scenario: Toggle mirror mode

- **WHEN** 用户在详情面板切换 mirror 开关
- **THEN** 前端调用 PATCH /api/items/:id 更新 mirror 字段
- **AND** 成功后更新 UI 状态

#### Scenario: Source URL interactive in detail panel

- **WHEN** 用户在详情面板中查看 sourceUrl
- **THEN** sourceUrl 使用 InteractiveUrl 组件展示
- **AND** 点击打开仓库页面，Ctrl+点击复制 URL

#### Scenario: Destination path interactive in detail panel

- **WHEN** 用户在详情面板中查看目标路径
- **THEN** 目标路径使用 InteractivePath 组件展示
- **AND** 点击复制路径，Ctrl+点击打开文件夹
