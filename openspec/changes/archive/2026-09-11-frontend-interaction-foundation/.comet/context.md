# Comet Design Handoff

- Change: frontend-interaction-foundation
- Phase: design
- Mode: compact
- Context hash: 5b8125c50fbb151137737cca136384bf135ec4021d66376dc82b0666046491c0

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/frontend-interaction-foundation/proposal.md

- Source: openspec/changes/frontend-interaction-foundation/proposal.md
- Lines: 1-37
- SHA256: d95e71f3279fa77157b9375b01e4ef8046a0ce16c06628ca214bcdba70ed1754

```md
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

```

## openspec/changes/frontend-interaction-foundation/design.md

- Source: openspec/changes/frontend-interaction-foundation/design.md
- Lines: 1-142
- SHA256: 1757f5f1826ea8e25d9747566fbe2cece8b8e4fdfb8b27a0118300d77db39114

[TRUNCATED]

```md
## Context

当前前端使用 `ConfigContext` 中的 `useState<View>` 管理页面导航，无路由库。`App.tsx` 通过条件渲染切换 4 个一级页面，`SettingsView` 和 `StorageStatsView` 各自用 `useState` 管理 tab 状态。Git 仓库 URL 和本地路径在所有页面均为纯文本展示。后端 `settings` 表为 key-value 结构，已有 `listen_port`、`auto_start`、`db_path`、`theme` 等设置项，设置项按 Tier 1/2/3 三层生效层级管理。

## Goals / Non-Goals

**Goals:**

- 引入 react-router-dom HashRouter，将一级页面和二级 tab 纳入 URL 路由
- 新建 Dashboard 概览页作为默认入口，聚合展示同步状态、近期任务和存储概览
- 实现 URL/路径交互组件，支持点击打开和复制
- 新增 `default_landing_page` 设置项，允许用户自定义默认入口
- 支持 URL query parameter 传递页面状态（筛选条件、定位标识）
- 交互组件支持无障碍（键盘导航、ARIA 标签）和 macOS Cmd 键兼容

**Non-Goals:**

- 不重构整个前端状态管理（不引入 Redux/Zustand 等状态库）
- 不实现完整桌面版路由（仅确保 HashRouter 兼容 WebView）
- 不改变现有页面的业务逻辑和 API 调用
- 不实现 SSR 或服务端路由处理
- 不实现同步实时进度展示（如进度条、百分比），Dashboard 仅展示状态计数摘要

## Decisions

### Decision 1: HashRouter vs BrowserRouter

**选择**: HashRouter

**理由**:
- 生产模式前端资源嵌入 Rust 二进制，由 Axum 静态文件服务提供。BrowserRouter 需要服务端对所有路由路径返回 `index.html`（fallback），增加服务端配置复杂度
- HashRouter 使用 `#` 片段，纯客户端处理，无需服务端任何路由配置
- 桌面版 WebView（如 Tauri/WebView2）对 hash 片段路由天然兼容
- URL 形式 `http://localhost:8080/#/settings` 对本地工具而言完全可接受

**备选方案**:
- BrowserRouter：URL 更简洁（`/settings`），但需服务端 fallback 路由，且桌面版 WebView 可能需要额外配置
- MemoryRouter：完全不更新地址栏，无法满足书签直达需求

### Decision 2: URL 范式设计

**选择**: `/#/page`、`/#/page/sub-page` 和 `/#/page?key=value`

**路由表**:

| 一级页面 | URL | 二级 tab URL 范例 | Query 参数范例 |
|---------|-----|------------------|---------------|
| Dashboard | `/#/dashboard` | — | — |
| 仓库列表 | `/#/repositories` | — | `/#/repositories?filter=failed` |
| 任务历史 | `/#/tasks` | — | `/#/tasks?task_id=xxx` |
| 设置 | `/#/settings` | `/#/settings/program`, `/#/settings/appearance` 等 | — |
| 存储统计 | `/#/storage-stats` | `/#/storage-stats/overview`, `/#/storage-stats/ranking` 等 | — |

**理由**:
- 一级路径与现有 `View` 类型值一致，迁移成本低
- 二级 tab 使用嵌套路由（`<Route path="/settings/:tab">`），tab 切换仅更新 URL 不重新挂载组件
- Query parameter 用于页面间状态传递（如 Dashboard 跳转仓库列表时携带筛选条件、跳转任务历史时携带定位标识），通过 `useSearchParams` 读取
- 根路径 `/#/` 重定向到 `default_landing_page` 配置值，无效值 fallback 到 `dashboard`
- 无效一级路径重定向到默认入口，无效二级 tab 回退到该页面默认 tab

### Decision 3: Dashboard 数据来源

**选择**: 新增 `GET /api/dashboard/summary` 聚合端点

**理由**:
- Dashboard 需要同步状态摘要（总数/成功/失败/进行中）、近期 10 条任务、存储概览（总大小+各平台占比）
- 复用现有 API 需前端发 3 个请求（`/api/items` + `/api/tasks?limit=10` + `/api/storage-stats`），且 items 列表可能很大
- 聚合端点在后端完成查询，减少网络往返和数据传输量

**备选方案**:
- 前端多请求聚合：实现简单但性能差，且 Dashboard 数据是高频访问场景
- 复用 `/api/items` 全量列表前端计算：数据量可能很大，浪费带宽

**Dashboard 范围说明**: Dashboard 以信息展示为核心（状态摘要、近期任务、存储概览），快捷操作入口作为补充。不实现同步实时进度展示（进度条/百分比），仅展示计数统计。数据刷新采用 30 秒定时自动刷新 + 手动刷新按钮。

### Decision 4: 交互组件设计

**选择**: 创建 `InteractiveUrl` 和 `InteractivePath` 两个可复用组件

**InteractiveUrl 组件**:

```

Full source: openspec/changes/frontend-interaction-foundation/design.md

## openspec/changes/frontend-interaction-foundation/tasks.md

- Source: openspec/changes/frontend-interaction-foundation/tasks.md
- Lines: 1-57
- SHA256: 1b234979be0a4785d45f44b73467994a785cbfdedba63f29347dfdd6cac482d6

```md
## 1. 基础设施搭建

- [ ] 1.1 在 `frontend/package.json` 中添加 `react-router-dom` 依赖，运行 `npm install` 并验证依赖安装成功
- [ ] 1.2 在 `main.tsx` 中用 `<HashRouter>` 包裹 `<App>`，验证应用启动后地址栏出现 `/#/` 前缀

## 2. URL 路由系统

- [ ] 2.1 在 `App.tsx` 中用 `<Routes>` 替换条件渲染，注册 5 条一级路由（dashboard、repositories、tasks、settings、storage-stats），验证访问各 URL 正确渲染对应页面
- [ ] 2.2 在 `App.tsx` 中添加根路径 `<Route path="/">` 重定向逻辑，读取 `default_landing_page` 设置值并 `<Navigate>` 重定向，验证访问 `/#/` 跳转到默认入口
- [ ] 2.3 添加无效一级路径重定向（fallback 到默认入口），验证访问 `/#/nonexistent` 跳转到默认入口
- [ ] 2.4 重构 `Sidebar.tsx` 使用 `<NavLink>` 替代 `setView()`，验证点击导航项更新 URL 且高亮当前路由
- [ ] 2.5 重构 `SettingsView.tsx` 将 tab state 从 `useState` 改为 `useParams`，注册嵌套路由 `/#/settings/:tab`，验证 tab 切换更新 URL 且直接访问 tab URL 正确加载
- [ ] 2.6 添加无效 tab 路径回退逻辑，验证访问 `/#/settings/invalid-tab` 回退到设置页默认 tab
- [ ] 2.7 重构 `StorageStatsView.tsx` 将 tab state 从 `useState` 改为 `useParams`，注册嵌套路由 `/#/storage-stats/:tab`，验证 tab 切换更新 URL 且直接访问 tab URL 正确加载
- [ ] 2.8 实现 URL query parameter 支持（`useSearchParams`），验证 Dashboard 跳转 `/#/repositories?filter=failed` 正确筛选、`/#/tasks?task_id=xxx` 正确定位
- [ ] 2.9 排查并清理 `ConfigContext.tsx` 中 `view` 和 `setView` 的所有引用，验证无残留的 `setView` 调用

## 3. Dashboard 概览页

- [ ] 3.1 在后端新增 `GET /api/dashboard/summary` 聚合端点，返回 `status_counts`（total/success/failed/in_progress）、`recent_tasks`（最近 10 条）、`storage_summary`（total_size + per_platform），验证 `curl localhost:8080/api/dashboard/summary` 返回正确 JSON
- [ ] 3.2 在后端为 Dashboard API 添加错误处理，验证数据库查询失败时返回 HTTP 500 + error 字段
- [ ] 3.3 创建 `DashboardView.tsx` 组件，调用 `/api/dashboard/summary` 渲染状态摘要卡片、近期任务列表、存储概览区域、快捷操作入口，验证页面正确展示所有数据
- [ ] 3.4 实现 Dashboard 空状态展示（无同步项/无任务/无存储数据时显示提示），验证空状态下不显示列表
- [ ] 3.5 实现 Dashboard API 请求失败时显示错误提示和重试按钮，验证错误状态正确展示
- [ ] 3.6 实现 Dashboard 数据刷新机制（30 秒定时自动刷新 + 手动刷新按钮），验证定时刷新不中断用户操作
- [ ] 3.7 实现 Dashboard 点击跳转交互：点击失败数→`/#/repositories?filter=failed`、点击任务→`/#/tasks?task_id=xxx`、点击存储概览→`/#/storage-stats`，验证各跳转正确到达目标页面
- [ ] 3.8 实现 Dashboard 快捷操作"立即同步全部"在同步进行中时的防重复提示，验证不重复触发同步

## 4. URL/路径交互组件

- [ ] 4.1 创建 `InteractiveUrl.tsx` 组件，实现点击 `window.open` 新页签打开、Ctrl/Cmd+点击复制到剪贴板、鼠标悬停 title 提示、键盘 Tab+Enter 支持、ARIA 标签，验证组件行为正确
- [ ] 4.2 创建 `InteractivePath.tsx` 组件，实现点击复制到剪贴板、Ctrl/Cmd+点击调用 `POST /api/fs/open`、路径不存在时禁用并提示、鼠标悬停 title 提示、键盘支持和 ARIA 标签，验证组件行为正确
- [ ] 4.3 实现 Clipboard API 不可用时的 fallback（`document.execCommand('copy')` 或后端 API），验证非安全上下文环境下复制仍可用
- [ ] 4.4 在后端新增 `POST /api/fs/open` 端点，接收路径参数调用系统文件管理器（Windows: `explorer /select`，macOS: `open -R`，Linux: `xdg-open`），验证 `curl -X POST` 正确打开资源管理器
- [ ] 4.5 在后端为 `POST /api/fs/open` 添加路径不存在检查和安全约束（仅打开目录不读写文件），验证路径不存在时返回 404
- [ ] 4.6 在 `RepositoryView.tsx` 项列表和详情面板中将源 URL 替换为 `<InteractiveUrl>`，目标路径替换为 `<InteractivePath>`，验证仓库列表页 URL 和路径可交互
- [ ] 4.7 在 `TaskHistoryView.tsx` 任务详情中将目标路径替换为 `<InteractivePath>`，验证任务历史页路径可交互
- [ ] 4.8 确认 Dashboard、设置页、存储统计页、添加同步源弹窗不启用交互组件（纯文本展示），验证这些页面无交互行为

## 5. 默认入口设置

- [ ] 5.1 在后端 `settings` 表中新增 `default_landing_page` 键，默认值 `dashboard`，通过 `GET /api/settings` 返回，验证 API 包含该字段
- [ ] 5.2 在 `SettingsView.tsx` 的"程序"tab 中添加默认入口下拉选择器（选项：dashboard、repositories、tasks、settings、storage-stats），归入 Tier 2 区域，验证修改后保存成功
- [ ] 5.3 实现首次启动无 key 时使用硬编码默认值 `dashboard`，验证首次安装后访问根路径跳转到 Dashboard
- [ ] 5.4 实现无效 `default_landing_page` 值 fallback 到 `dashboard`，验证篡改数据库值后仍正常跳转

## 6. i18n 与无障碍

- [ ] 6.1 为所有新增界面文本添加 i18n 资源条目（Dashboard 标签、tooltip、设置项标签等），验证无硬编码文本
- [ ] 6.2 验证 InteractiveUrl 和 InteractivePath 组件支持键盘 Tab 聚焦 + Enter 激活，验证屏幕阅读器能播报操作结果

## 7. 构建与集成验证

- [ ] 7.1 运行 `cd frontend && npm run build` 构建前端，验证构建无错误且 `frontend/dist/index.html` 生成
- [ ] 7.2 运行 `cargo build --release` 构建后端，验证编译无错误且新端点已注册
- [ ] 7.3 启动服务，验证浏览器前进/后退在页面间正确切换、书签直达各页面和 tab、Dashboard 默认入口正确、URL/路径交互行为正确、空状态和错误状态正确展示
- [ ] 7.4 运行 `cargo test` 和 `npm test`（如有），验证所有测试通过无回归

```

## openspec/changes/frontend-interaction-foundation/specs/config-management/spec.md

- Source: openspec/changes/frontend-interaction-foundation/specs/config-management/spec.md
- Lines: 1-96
- SHA256: 747563cb3952051faee982ef657c205ed8602f218f238c77483603df6c2d98db

[TRUNCATED]

```md
## MODIFIED Requirements

### Requirement: Extended settings

系统 SHALL 支持以下扩展设置项：`theme`（界面主题，默认 system）、`language`（界面语言，默认 zh-CN）、`font_size`（字体大小，默认 medium）、`cache_ttl_days`（缓存保留天数，默认 7）、`db_path`（数据库路径，默认平台数据目录）、`pause_timeout_hours`（异常暂停超时小时数，默认 24）、`listen_port`（监听端口，默认 8080）、`auto_start`（开机自启，默认 false）、`default_proxy`（默认代理地址）、`git_path`（Git 可执行文件路径）、`llm_api_url`（LLM API 地址）、`llm_api_key`（LLM API 密钥）、`llm_model`（LLM 模型名称）、`log_retention_days`（日志保留天数）、`scheduled_checksum_action`（定时校验动作）、`default_landing_page`（默认入口页面，默认 dashboard）。系统 SHALL 按生效层级将设置项分为三层：Tier 1 即时生效（`theme`、`language`、`font_size`、`auto_start`）、Tier 2 保存后生效（`default_proxy`、`cache_ttl_days`、`pause_timeout_hours`、`git_path`、`llm_api_url`、`llm_api_key`、`llm_model`、`log_retention_days`、`scheduled_checksum_action`、`default_landing_page`）、Tier 3 需重启生效（`listen_port`、`db_path`）。修改 `db_path` 时系统 SHALL 自动复制现有数据到新路径。修改 `listen_port` 时系统 SHALL 触发优雅重启。修改 `auto_start` 时系统 SHALL 动态修改注册表自启项。Tier 1 设置项修改后系统 SHALL 立即通过 `PUT /api/settings` 持久化，无需用户点击保存按钮。Tier 2 设置项修改后系统 SHALL 在用户点击保存按钮后批量持久化。

#### Scenario: Default data directory

- **WHEN** 系统首次启动且 db_path 未设置
- **THEN** 系统使用平台数据目录作为数据存储路径
- **AND** Windows 上为 %APPDATA%/repomirror/
- **AND** macOS 上为 ~/Library/Application Support/repomirror/
- **AND** Linux 上为 ~/.local/share/repomirror/

#### Scenario: Custom database path with data migration

- **WHEN** 用户在设置中修改 db_path 为自定义路径
- **THEN** 系统将数据库文件和缓存目录复制到新路径
- **AND** 更新 db_path 设置
- **AND** 在新路径重新打开数据库
- **AND** 提示用户需要重启服务

#### Scenario: Listen port configuration

- **WHEN** 用户修改 listen_port 设置
- **THEN** 系统触发优雅重启流程，在新端口上重新启动

#### Scenario: Auto-start toggle

- **WHEN** 用户修改 auto_start 设置
- **THEN** 系统动态添加或删除注册表自启项

#### Scenario: Cache TTL configuration

- **WHEN** 用户修改 cache_ttl_days 设置
- **THEN** 系统在下次缓存清理周期使用新的 TTL 值
- **AND** 已存在的缓存条目按新 TTL 重新计算过期时间

#### Scenario: Pause timeout configuration

- **WHEN** 用户修改 pause_timeout_hours 设置
- **THEN** 系统在下次暂停超时检查周期使用新的超时值
- **AND** 已存在的暂停状态按新超时重新计算

#### Scenario: Tier 1 instant save

- **WHEN** 用户修改 theme、language、font_size 或 auto_start 设置项
- **THEN** 前端立即调用 `PUT /api/settings` 持久化该设置项
- **AND** 前端即时应用变更（切换 CSS 类、切换 i18n 实例、调整 CSS 变量）
- **AND** 无需用户点击保存按钮
- **AND** 前端显示保存成功或失败的反馈

#### Scenario: Tier 1 save failure rollback

- **WHEN** Tier 1 设置项即时保存失败（如 API 返回错误）
- **THEN** 前端回滚 UI 状态到修改前的值
- **AND** 显示错误提示告知用户保存失败

#### Scenario: Tier 2 batch save

- **WHEN** 用户修改 Tier 2 设置项后点击保存按钮
- **THEN** 前端批量提交所有已修改的 Tier 2 设置项到 `PUT /api/settings`
- **AND** 保存成功后显示成功反馈
- **AND** 保存失败时保留用户修改并显示错误提示

#### Scenario: Default landing page configuration

- **WHEN** 用户在设置页的"程序"tab 中修改 `default_landing_page` 从 dashboard 改为 repositories
- **AND** 点击保存
- **THEN** 系统将 `default_landing_page` 更新为 repositories
- **AND** 下次访问根路径时重定向到 `/#/repositories`

### Requirement: Settings effect tier UI model

系统 SHALL 在设置界面中按生效层级（Tier 1 即时生效、Tier 2 保存后生效、Tier 3 需重启生效）分组展示设置项。每个层级 SHALL 用视觉分隔（分隔线）区分。Tier 1 区域 SHALL 不显示保存按钮。Tier 2 区域 SHALL 显示一个共享的保存按钮。Tier 3 区域的每个设置项 SHALL 各自显示"保存并重启"或"保存并迁移"按钮。

#### Scenario: Tier 1 area display

- **WHEN** 用户打开设置界面
- **THEN** Tier 1 设置项（theme、language、font_size、auto_start）显示在即时生效区域

```

Full source: openspec/changes/frontend-interaction-foundation/specs/config-management/spec.md

## openspec/changes/frontend-interaction-foundation/specs/dashboard-overview/spec.md

- Source: openspec/changes/frontend-interaction-foundation/specs/dashboard-overview/spec.md
- Lines: 1-142
- SHA256: cab5f33ce01fbd6e147d14668dba6fd160239c9ad5385a920c974c163f8fdd6a

[TRUNCATED]

```md
## Purpose

提供应用默认入口的概览页面，集中展示同步状态、近期任务和存储统计等高频信息，帮助用户快速了解整体运行状况。

## ADDED Requirements

### Requirement: Dashboard 同步状态摘要

系统 SHALL 在 Dashboard 概览页展示同步项状态摘要，包括总数、成功数、失败数和进行中数量。

#### Scenario: 显示状态摘要

- **WHEN** 用户打开 Dashboard 概览页
- **THEN** 页面展示所有同步项的状态摘要
- **AND** 包含总数、成功数、失败数和进行中数量
- **AND** 失败数大于零时以醒目颜色标注

#### Scenario: 点击失败数跳转

- **WHEN** 用户点击失败数量
- **THEN** 浏览器导航到 `/#/repositories?filter=failed`
- **AND** 仓库列表页自动筛选显示失败状态的同步项

#### Scenario: 空状态——无同步项

- **WHEN** 系统中没有任何同步项
- **THEN** Dashboard 状态摘要区域显示空状态提示"尚未添加同步源"
- **AND** 提供快捷入口引导用户添加同步源

#### Scenario: API 请求失败

- **WHEN** Dashboard 聚合 API 返回错误
- **THEN** 状态摘要区域显示错误提示
- **AND** 提供重试按钮

### Requirement: Dashboard 近期任务列表

系统 SHALL 在 Dashboard 概览页展示最近 N 条同步任务记录，包含任务状态、仓库名称和执行时间。

#### Scenario: 显示近期任务

- **WHEN** 用户打开 Dashboard 概览页
- **THEN** 页面展示最近 10 条同步任务记录
- **AND** 每条记录显示任务状态、仓库名称和执行时间

#### Scenario: 点击任务跳转

- **WHEN** 用户点击某条任务记录
- **THEN** 浏览器导航到 `/#/tasks?task_id=xxx`
- **AND** 任务历史页滚动定位到该任务记录

#### Scenario: 空状态——无任务记录

- **WHEN** 系统没有任何同步任务记录
- **THEN** 近期任务区域显示空状态提示"暂无同步任务"
- **AND** 不显示任务列表

#### Scenario: API 请求失败

- **WHEN** Dashboard 聚合 API 返回错误
- **THEN** 近期任务区域显示错误提示
- **AND** 提供重试按钮

### Requirement: Dashboard 存储概览

系统 SHALL 在 Dashboard 概览页展示存储统计摘要，包括总存储大小和各平台占比。

#### Scenario: 显示存储概览

- **WHEN** 用户打开 Dashboard 概览页
- **THEN** 页面展示总存储大小
- **AND** 展示各 Git 平台的存储占比

#### Scenario: 点击存储概览跳转

- **WHEN** 用户点击存储概览区域
- **THEN** 浏览器导航到 `/#/storage-stats`

#### Scenario: 空状态——无存储数据


```

Full source: openspec/changes/frontend-interaction-foundation/specs/dashboard-overview/spec.md

## openspec/changes/frontend-interaction-foundation/specs/interactive-paths/spec.md

- Source: openspec/changes/frontend-interaction-foundation/specs/interactive-paths/spec.md
- Lines: 1-145
- SHA256: 334fe823d3d68328f674d0a0e1165a704543439918f4bf4e111a1ccca09247b9

[TRUNCATED]

```md
## Purpose

使界面上的 Git 仓库 URL 和本地路径可交互，支持点击打开 URL、复制路径和打开文件夹，减少用户手动选中复制的操作成本。

## ADDED Requirements

### Requirement: Git 仓库 URL 交互

系统 SHALL 在显示 Git 仓库 URL 的位置提供可交互行为：点击在新页签打开仓库页面，Ctrl+点击（macOS 上为 Cmd+点击）复制 URL 到剪贴板。

#### Scenario: 点击打开仓库 URL

- **WHEN** 用户点击某同步项的 Git 仓库 URL
- **THEN** 浏览器在新页签打开该 URL 指向的仓库页面

#### Scenario: Ctrl+点击复制 URL

- **WHEN** 用户按住 Ctrl 键（macOS 上为 Cmd 键）点击 Git 仓库 URL
- **THEN** URL 被复制到剪贴板
- **AND** 显示"已复制到剪贴板"提示

#### Scenario: URL 交互提示

- **WHEN** 用户鼠标悬停在 Git 仓库 URL 上
- **THEN** 显示提示文字"点击打开，Ctrl+点击复制"

#### Scenario: Clipboard API 不可用 fallback

- **WHEN** 浏览器的 `navigator.clipboard` API 不可用（如非安全上下文环境）
- **AND** 用户 Ctrl+点击复制 URL
- **THEN** 系统 fallback 到 `document.execCommand('copy')` 或通过后端 API 间接复制
- **AND** 复制成功后显示"已复制到剪贴板"提示

#### Scenario: URL 含特殊字符

- **WHEN** Git 仓库 URL 包含特殊字符（如空格、中文、`#`、`&`）
- **THEN** 交互组件正确处理 URL 编码
- **AND** 点击打开时 URL 不被截断或错误解析

### Requirement: 本地路径交互

系统 SHALL 在显示本地路径的位置提供可交互行为：点击复制路径到剪贴板，Ctrl+点击（macOS 上为 Cmd+点击）调用系统文件管理器打开所在文件夹。

#### Scenario: 点击复制本地路径

- **WHEN** 用户点击某同步项的目标路径
- **THEN** 路径被复制到剪贴板
- **AND** 显示"已复制到剪贴板"提示

#### Scenario: Ctrl+点击打开文件夹

- **WHEN** 用户按住 Ctrl 键（macOS 上为 Cmd 键）点击本地路径
- **THEN** 系统调用文件管理器打开该路径所在的文件夹

#### Scenario: 路径不存在时打开失败提示

- **WHEN** 用户 Ctrl+点击一个不存在的本地路径
- **THEN** 显示"路径不存在"提示
- **AND** 不打开文件管理器

#### Scenario: 本地路径交互提示

- **WHEN** 用户鼠标悬停在本地路径上
- **THEN** 显示提示文字"点击复制，Ctrl+点击打开文件夹"

#### Scenario: Clipboard API 不可用 fallback

- **WHEN** 浏览器的 `navigator.clipboard` API 不可用
- **AND** 用户点击复制本地路径
- **THEN** 系统 fallback 到 `document.execCommand('copy')` 或通过后端 API 间接复制
- **AND** 复制成功后显示"已复制到剪贴板"提示

#### Scenario: 路径含特殊字符

- **WHEN** 本地路径包含空格、中文或其他特殊字符
- **THEN** 交互组件正确处理路径编码
- **AND** 复制时路径不被截断
- **AND** Ctrl+点击打开文件夹时路径正确传递给文件管理器

### Requirement: 文件夹打开 API 契约

```

Full source: openspec/changes/frontend-interaction-foundation/specs/interactive-paths/spec.md

## openspec/changes/frontend-interaction-foundation/specs/runtime-settings/spec.md

- Source: openspec/changes/frontend-interaction-foundation/specs/runtime-settings/spec.md
- Lines: 1-39
- SHA256: 02ec4c83ea48c269dc6a1d172111175db3d5ee1ff3b67dda1821065e9735e621

```md
## ADDED Requirements

### Requirement: 默认入口页面设置

系统 SHALL 在设置中持久化存储 `default_landing_page` 配置项，允许用户在一级页面范围内自定义应用启动时的默认入口页面，默认值为 `dashboard`。

#### Scenario: 读取默认入口设置

- **WHEN** 应用启动并访问根路径
- **THEN** 系统从数据库 settings 表读取 `default_landing_page` 值
- **AND** 重定向到对应的页面 URL

#### Scenario: 修改默认入口

- **WHEN** 用户在设置页将默认入口从 dashboard 改为 repositories
- **AND** 点击保存
- **THEN** 系统将 `default_landing_page` 更新为 repositories
- **AND** 下次访问根路径时重定向到 `/#/repositories`

#### Scenario: 默认入口选项范围

- **WHEN** 用户在设置页查看默认入口选项
- **THEN** 选项列表包含所有一级页面（dashboard、repositories、tasks、settings、storage-stats）
- **AND** 不包含二级 tab 或更深层级页面

#### Scenario: 首次启动使用默认值

- **WHEN** 系统首次启动且 settings 表中无 `default_landing_page` 键
- **AND** 用户访问根路径
- **THEN** 系统使用硬编码默认值 `dashboard`
- **AND** 重定向到 `/#/dashboard`

#### Scenario: 无效值 fallback

- **WHEN** `default_landing_page` 存储值无效（如页面已被移除或值被手动篡改）
- **AND** 用户访问根路径
- **THEN** 系统回退到硬编码默认值 `dashboard`
- **AND** 重定向到 `/#/dashboard`
- **AND** 不抛出错误

```

## openspec/changes/frontend-interaction-foundation/specs/url-routing/spec.md

- Source: openspec/changes/frontend-interaction-foundation/specs/url-routing/spec.md
- Lines: 1-115
- SHA256: b811928c1bc295b9cffef1c25baf8eab1833f3d60d7577117eb2708acd3319ee

[TRUNCATED]

```md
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

- **WHEN** 用户在浏览器地址栏输入 `http://localhost:8080/#/storage-stats/ranking`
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

```

Full source: openspec/changes/frontend-interaction-foundation/specs/url-routing/spec.md

## openspec/changes/frontend-interaction-foundation/specs/web-ui/spec.md

- Source: openspec/changes/frontend-interaction-foundation/specs/web-ui/spec.md
- Lines: 1-156
- SHA256: d7accefeb45916ab42c970e28437cb104b0d2cf912011119593d696a281acaaf

[TRUNCATED]

```md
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

```

Full source: openspec/changes/frontend-interaction-foundation/specs/web-ui/spec.md
