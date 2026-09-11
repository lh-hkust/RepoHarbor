## Why

当前 Web 前端存在三个基础交互缺陷，影响用户日常使用效率：

1. **默认入口不合理**：每次打开应用都默认展示仓库列表并展开某个仓库的同步项抽屉，但用户打开软件的高频意图是查看整体状态（同步进度、失败项、存储概览），而非立即操作某个具体仓库。
2. **URL 无状态**：切换栏目（仓库、任务历史、设置、存储统计）时浏览器 URL 不变，用户无法通过前进/后退导航、无法书签直达特定页面或子页签。子页面内的 tab 切换（如设置页 5 个 tab、存储统计 4 个 tab）同样无 URL 状态。
3. **URL/路径不可交互**：界面上的 Git 仓库 URL 和本地路径均为纯文本，用户无法点击打开 URL、无法快速复制路径，需要手动选中复制，体验割裂。

## What Changes

1. **新建 Dashboard 概览页**作为默认入口，展示同步状态摘要、近期任务、存储概览等高频信息，替代当前默认展示仓库列表的行为。用户可在设置中自定义默认入口页面（限一级页面）。
2. **引入 react-router-dom + HashRouter**，将所有一级页面和二级 tab 纳入 URL 路由体系。URL 范式为 `/#/page/sub-page`，支持浏览器前进/后退/书签直达。HashRouter 兼容桌面版 WebView 和静态文件服务，无需服务端配置。
3. **新增 URL/路径交互组件**：Git 仓库 URL 点击在新页签打开、Ctrl+点击复制到剪贴板；本地路径点击复制到剪贴板、Ctrl+点击调用系统文件管理器打开所在文件夹。交互行为按页面上下文差异化设计。

## Capabilities

### New Capabilities

- `dashboard-overview`: Dashboard 概览页，展示同步状态摘要（总数/成功/失败/进行中）、近期任务列表、存储概览统计、快捷操作入口
- `url-routing`: 基于 react-router-dom + HashRouter 的 URL 路由系统，覆盖一级页面导航和二级 tab 切换，支持前进/后退/书签直达
- `interactive-paths`: 可交互的 URL/路径组件，Git 仓库 URL 支持新页签打开和复制，本地路径支持复制和 Ctrl+点击打开文件夹

### Modified Capabilities

- `web-ui`: 导航结构从 useState 切换为路由驱动，Sidebar 改为路由链接，App.tsx 条件渲染改为 Route 组件，新增 Dashboard 路由入口，Item list 和 Detail panel 中的 URL/路径改为交互组件
- `runtime-settings`: 新增 `default_landing_page` 设置项，允许用户在一级页面范围内自定义默认入口，默认值为 dashboard
- `config-management`: 将 `default_landing_page` 加入 Extended settings 清单和 Tier 2 生效层级

## Impact

- **前端依赖**：新增 `react-router-dom` 依赖到 `frontend/package.json`
- **前端核心文件**：`App.tsx`、`Sidebar.tsx`、`ConfigContext.tsx` 需重构导航逻辑
- **前端页面组件**：`SettingsView.tsx`、`StorageStatsView.tsx` 的 tab state 需对接路由参数
- **新增组件**：Dashboard 页面组件、InteractiveUrl/InteractivePath 交互组件
- **后端 API**：可能需要新增 Dashboard 概览数据聚合端点（如 `/api/dashboard/summary`）
- **配置**：`settings` 表新增 `default_landing_page` 字段
- **构建**：`frontend/dist` 构建产物变化，嵌入到服务端二进制
