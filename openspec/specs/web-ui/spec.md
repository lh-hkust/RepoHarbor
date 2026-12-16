# web-ui Specification

## Purpose
TBD - created by archiving change core-sync-engine. Update Purpose after archive.

## Requirements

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

### Requirement: Folder picker modal

系统 SHALL 提供基于 Web 的文件夹选择器弹窗，通过 /api/fs/browse 端点浏览目录，支持点击导航和手动输入路径。

#### Scenario: Navigate directories

- **WHEN** 用户在文件夹选择器中点击一个子目录
- **THEN** 弹窗显示该子目录的内容
- **AND** 更新当前路径显示

#### Scenario: Select folder

- **WHEN** 用户在文件夹选择器中点击"选择"按钮
- **THEN** 弹窗关闭并返回当前路径
- **AND** 调用方使用该路径执行后续操作

#### Scenario: Manual path input

- **WHEN** 用户在路径输入框中手动输入路径
- **THEN** 前端调用 POST /api/fs/validate 验证路径
- **AND** 有效时启用"选择"按钮

### Requirement: Add sources modal

系统 SHALL 提供添加同步源的弹窗，支持输入多个 GitHub URL（仓库或子目录），选择根目录和文件夹组。

#### Scenario: Add multiple repos

- **WHEN** 用户在添加源弹窗中输入多个仓库 URL（每行一个）
- **AND** 选择根目录和文件夹组
- **AND** 点击确认
- **THEN** 前端调用 POST /api/items 批量创建
- **AND** 成功后关闭弹窗并刷新项列表

#### Scenario: Invalid URL input

- **WHEN** 用户输入的 URL 不是 https://github.com/ 格式
- **THEN** 前端显示验证错误
- **AND** 不发送请求

### Requirement: Theme toggle

系统 SHALL 支持亮色和暗色主题切换，通过 CSS 变量实现，并检测系统偏好。

#### Scenario: Toggle theme

- **WHEN** 用户点击主题切换按钮
- **THEN** 页面切换亮/暗主题
- **AND** 调用 PUT /api/settings 更新 theme 设置

#### Scenario: Detect system preference

- **WHEN** 应用首次启动
- **AND** 未设置过主题偏好
- **THEN** 系统通过 prefers-color-scheme 媒体查询检测系统主题
- **AND** 应用对应主题

### Requirement: Single binary deployment

系统 SHALL 通过 rust-embed 将 React 构建产物嵌入 Axum 服务器二进制，实现单二进制部署。

#### Scenario: Production single binary

- **WHEN** 用户运行 repomirror-server 二进制
- **THEN** 服务器在指定端口启动
- **AND** 前端资源从二进制内嵌入的静态文件提供
- **AND** 浏览器访问 http://localhost:8427 显示完整 UI

#### Scenario: Development mode with Vite proxy

- **WHEN** 开发者运行 npm run dev 启动 Vite 开发服务器
- **THEN** 前端通过 Vite proxy 将 /api 请求转发到 localhost:8427 的 Axum 服务器
- **AND** 支持前端热更新

### Requirement: Dock scheduler toggle switch

系统 SHALL 在渡口管理界面的每个渡口行中显示调度开关 toggle 组件，允许用户即时切换该渡口的调度状态。

#### Scenario: Toggle scheduler off from dock row

- **WHEN** 用户在渡口行中点击调度开关 toggle
- **AND** 当前开关状态为开启
- **THEN** 前端调用 `PATCH /api/docks/:id` 发送 `{ "scheduler_enabled": false }`
- **AND** 成功后 toggle 切换为关闭状态
- **AND** 显示"调度已暂停"提示

#### Scenario: Toggle scheduler on from dock row

- **WHEN** 用户在渡口行中点击调度开关 toggle
- **AND** 当前开关状态为关闭
- **THEN** 前端调用 `PATCH /api/docks/:id` 发送 `{ "scheduler_enabled": true }`
- **AND** 成功后 toggle 切换为开启状态
- **AND** 显示"调度已开启"提示

#### Scenario: Toggle reflects server state on page load

- **WHEN** 用户打开渡口管理页面
- **THEN** 每个渡口行的 toggle 开关状态反映数据库中的 `scheduler_enabled` 值
- **AND** 新创建的渡口默认为开启状态

### Requirement: Release asset auto-detect button

系统 SHALL 在 Release 过滤面板中提供"自动识别"按钮，点击后调用 classify API 获取制品分类结果，并根据结果自动填充 OS、架构和格式勾选项。

#### Scenario: Auto-detect fills OS and architecture

- **WHEN** 用户点击"自动识别"按钮
- **THEN** 前端调用 `POST /api/releases/classify` 获取分类结果
- **AND** 根据识别到的 OS 自动勾选对应 OS 复选框
- **AND** 根据识别到的架构自动勾选对应架构复选框
- **AND** 根据制品扩展名自动填充格式输入框

#### Scenario: Auto-detect shows classification results

- **WHEN** 自动识别 API 返回结果
- **THEN** 前端展示每个制品的分类结果列表
- **AND** 每个制品显示文件名、识别的 OS 和架构
- **AND** OS 或架构为 unknown 的制品标注"未识别"

#### Scenario: User overrides auto-detected selections

- **WHEN** 自动识别填充勾选项后
- **AND** 用户手动修改了 OS 或架构的勾选状态
- **THEN** 以用户手动修改为准保存

#### Scenario: Auto-detect with no releases

- **WHEN** 用户点击"自动识别"按钮
- **AND** API 返回空制品列表
- **THEN** 前端显示"未找到 Release 制品"提示
- **AND** 不修改任何勾选项

### Requirement: Dock list size column and sort

系统 SHALL 在 Dock 列表中显示每个 dock 的存储总大小列，并支持按大小排序。

#### Scenario: Dock list shows size column

- **WHEN** 用户查看 Dock 列表
- **THEN** 每个 dock 行显示 total_size 列（该 dock 下所有同步项 storage_size 之和）
- **AND** 大小以人类可读格式显示（如 1.2 GB、345 MB）

#### Scenario: Sort docks by size

- **WHEN** 用户点击 Dock 列表的"大小"列头切换排序
- **THEN** 列表按 total_size 从大到小或从小到大排列

#### Scenario: Filter docks by size range

- **WHEN** 用户在大小筛选输入框中输入最小值和/或最大值
- **THEN** 列表仅显示 total_size 在指定区间内的 dock

### Requirement: Repository list size column and sort

系统 SHALL 在仓库列表中显示每个仓库的存储总大小列，并支持按大小排序和区间筛选。

#### Scenario: Repository list shows size column

- **WHEN** 用户查看某 dock 下的仓库列表
- **THEN** 每个仓库行显示 total_size 列（该仓库所有同步项 storage_size 之和）
- **AND** 大小以人类可读格式显示

#### Scenario: Sort repositories by size

- **WHEN** 用户点击仓库列表的"大小"列头切换排序
- **THEN** 列表按 total_size 从大到小或从小到大排列

#### Scenario: Filter repositories by size range

- **WHEN** 用户在大小筛选输入框中输入最小值和/或最大值
- **THEN** 列表仅显示 total_size 在指定区间内的仓库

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

前端 SHALL 提供 `useChartTheme` hook，根据当前应用主题（亮色/暗色）返回对应的色板、类别色映射和坐标轴颜色。存储构成（源码 / 制品 / 缓存 / 程序数据 / 其他文件）的图表 SHALL 采用「分类专用色板」：每个类别有且只有一个专有色，亮、暗两套色值随主题切换（亮色 / 暗色）——源码 `#0d9488` / `#0fb89f`、制品 `#8f5c3a` / `#b98a63`、缓存 `#1f7da3` / `#74c6e7`、程序数据 `#d2608c` / `#f08db3`、其他文件 `#2f2b3b` / `#7d8590`。类别色 SHALL 集中定义在 `useChartTheme` 返回的按角色取色映射（`series`）中，各图表组件 SHALL 按类别键取色，SHALL NOT 按下标取色；同一类别在所有图表中同色，图表缺少某个类别时其余类别的颜色不变。类别色 SHALL 避开主色（蓝紫）、警示色（橙）与错误色（红）三种语义色；「RepoHarbor 整体」（渡口路径占用总量、文件数）SHALL 使用主色 `primary.main`，同步项数 SHALL 使用 `text.secondary`，异常点 SHALL 使用 `warning.main`。按位置取色的 8 色图表色板（`colors`）只供平台分布环形图使用。

#### Scenario: 亮色主题图表

- **WHEN** 应用主题为亮色
- **THEN** 每个存储构成类别使用上述亮色色值
- **AND** 坐标轴文字和网格线使用深色

#### Scenario: 暗色主题图表

- **WHEN** 应用主题为暗色
- **THEN** 每个存储构成类别使用上述暗色色值
- **AND** 坐标轴文字和网格线使用浅色

#### Scenario: 按类别键取色

- **WHEN** 构成环形图的数据缺少某个类别（例如缓存大小未知）
- **THEN** 其余类别的扇区与图例仍使用各自的类别色
- **AND** 同一类别在构成环形图与趋势图中的颜色相同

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

### Requirement: 存储统计页面布局密度规范

存储统计页面 SHALL 遵循布局密度规范：所有内容区域 SHALL 填满容器宽度，不出现大面积留白。多个小型信息卡片（如程序数据、缓存说明）SHALL 合并为紧凑的网格布局，而非各自占据独立大块区域。磁盘使用温度计图表 SHALL 与相邻组件共享行空间，不独占宽行。

#### Scenario: 总览页面无大面积留白

- **WHEN** 用户查看存储统计总览 Tab
- **THEN** 所有内容区域填满容器宽度
- **AND** 不出现超过容器宽度 20% 的连续空白区域

#### Scenario: 小型信息卡片紧凑排列

- **WHEN** 页面包含程序数据、缓存说明等小型信息卡片
- **THEN** 这些卡片以 2-3 列网格排列在同一行
- **AND** 不各自独占整行

#### Scenario: 温度计图表共享行空间

- **WHEN** 用户查看磁盘使用温度计图表
- **THEN** 温度计图表与相邻组件（如缓存目录、程序数据）共享同一行
- **AND** 不独占整行宽度
- **AND** 温度计宽度不超过行宽度的 50%

#### Scenario: 全局统一圆角

- **WHEN** 用户查看页面中的矩形/条形元素（柱状图条、温度计、统计卡片）
- **THEN** 所有元素使用统一的 `--radius-sm`（6px）圆角
- **AND** 不混用圆角和直角
