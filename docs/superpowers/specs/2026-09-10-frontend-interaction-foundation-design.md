---
comet_change: frontend-interaction-foundation
role: technical-design
canonical_spec: openspec
status: final
---

# Design Doc: 前端交互基础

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
- Props: `url: string`, `variant?: 'link' | 'text'`
- 点击：`window.open(url, '_blank')`
- Ctrl+点击（macOS 上为 Cmd+点击）：`navigator.clipboard.writeText(url)` + toast 提示
- 鼠标悬停：title 属性显示"点击打开，Ctrl+点击复制"
- 键盘：Tab 聚焦 + Enter 激活点击行为
- ARIA：`role="link"`，`aria-label` 描述行为

**InteractivePath 组件**:
- Props: `path: string`, `exists?: boolean`
- 点击：`navigator.clipboard.writeText(path)` + toast 提示
- Ctrl+点击（macOS 上为 Cmd+点击）：调用 `POST /api/fs/open`（新增端点，调用系统文件管理器）
- 路径不存在时禁用 Ctrl+点击，显示 toast 提示
- 鼠标悬停：title 属性显示"点击复制，Ctrl+点击打开文件夹"
- 键盘：Tab 聚焦 + Enter 激活点击行为
- ARIA：`role="button"`，`aria-label` 描述行为

**click/Ctrl+click 语义说明**: URL 的 click=打开/Ctrl=复制 与路径的 click=复制/Ctrl=打开 在修饰键语义上反转。这是用户原始需求的直接映射（URL 高频动作是打开，路径高频动作是复制）。通过 tooltip 和 ARIA 标签强化引导，降低认知负担。macOS 上 Ctrl 键替换为 Cmd 键（`e.metaKey || e.ctrlKey`）。

**理由**:
- 两个组件职责不同（URL 打开网页 vs 路径打开本地文件夹），不应合并
- 通过 `exists` prop 让调用方传入路径存在性，避免组件内部频繁调用验证 API
- 新增 `POST /api/fs/open` 端点而非前端直接 `shell.open()`，因为前端运行在浏览器中无法直接调用系统命令

**交互行为上下文差异化**: 仅在仓库列表页（含详情面板）和任务历史页启用交互组件；Dashboard、设置页、存储统计页、添加同步源弹窗均不启用，仅展示纯文本。

### Decision 5: default_landing_page 存储

**选择**: 复用 `settings` 表 key-value 结构，新增 key = `default_landing_page`，value = 一级页面名称（如 `dashboard`、`repositories`），归入 Tier 2（保存后生效）

**理由**:
- 与现有 `listen_port`、`theme` 等设置项一致，无需新建表
- 前端通过 `GET /api/settings` 读取，`PUT /api/settings` 更新
- 路由根路径 `<Route path="/">` 中读取设置值并 `<Navigate>` 重定向
- 首次启动无此 key 时使用硬编码默认值 `dashboard`，无效值时 fallback 到 `dashboard`
- 归入 Tier 2 因为修改后需要下次访问根路径才生效，不需重启

## Risks / Trade-offs

- **[路由迁移影响范围]** → 所有使用 `setView()` 的位置需改为 `navigate()`，需全面排查 `ConfigContext` 的 `view` 消费者
- **[tab 路由参数变更]** → `SettingsView` 和 `StorageStatsView` 的 tab state 从 `useState` 改为 `useParams`，组件卸载/重新挂载行为可能变化 → 使用嵌套路由而非 query param，保持组件不卸载
- **[Clipboard API 兼容性]** → `navigator.clipboard` 在非 HTTPS 环境（如 `http://localhost`）下可能受限 → 使用 fallback 到 `document.execCommand('copy')`，或通过后端 API 间接复制
- **[POST /api/fs/open 安全性]** → 打开文件管理器可能被恶意利用 → 端点仅接受路径参数，调用系统 `explorer`/`open` 命令，不执行任何文件内容读取或修改
- **[Dashboard 聚合端点性能]** → 大量同步项时 count 查询可能慢 → 使用 SQL COUNT 聚合而非加载全部 items，近期任务使用 `LIMIT 10`
- **[click/Ctrl+click 语义反转]** → URL 和路径的修饰键语义相反 → 通过 tooltip 和 ARIA 标签强化引导，用户可悬停查看行为说明
- **[i18n 文本管理]** → 新增大量界面文本（Dashboard 标签、tooltip、设置项标签）需纳入 i18n 资源文件 → 所有文本通过 i18n 函数获取，不硬编码

## Migration Plan

1. 安装 `react-router-dom` 依赖
2. 在 `main.tsx` 中包裹 `<HashRouter>`
3. 在 `App.tsx` 中用 `<Routes>` 替换条件渲染，注册一级路由和根路径重定向
4. 重构 `Sidebar.tsx` 使用 `<NavLink>`
5. 重构 `SettingsView` 和 `StorageStatsView` tab 为嵌套路由参数
6. 创建 `DashboardView` 组件和 `GET /api/dashboard/summary` 端点
7. 创建 `InteractiveUrl` 和 `InteractivePath` 组件（含无障碍支持和 macOS 兼容）
8. 新增 `POST /api/fs/open` 端点
9. 新增 `default_landing_page` 设置项，归入 Tier 2，更新 config-management spec
10. 在仓库列表页和详情面板中替换 URL/路径为交互组件
11. 新增 i18n 资源条目
12. 更新 `frontend/dist` 构建产物

**回滚策略**: Git revert 整个分支合并即可回滚，无数据库 schema 变更（`settings` 表是 key-value 结构，新增 key 不需 migration）。
