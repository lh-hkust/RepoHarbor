---
comet_change: frontend-interaction-foundation
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-11-frontend-interaction-foundation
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
- URL/路径含特殊字符时使用 `encodeURIComponent` 编码，后端路径参数使用 Rust `std::path::PathBuf` 解码

### Decision 3: Dashboard 数据来源

**选择**: 新增 `GET /api/dashboard/summary` 聚合端点

**理由**:
- Dashboard 需要同步状态摘要（总数/成功/失败/进行中）、近期 10 条任务、存储概览（总大小+各平台占比）
- 复用现有 API 需前端发 3 个请求（`/api/items` + `/api/tasks?limit=10` + `/api/storage-stats`），且 items 列表可能很大
- 聚合端点在后端完成查询，减少网络往返和数据传输量

**备选方案**:
- 前端多请求聚合：实现简单但性能差，且 Dashboard 数据是高频访问场景
- 复用 `/api/items` 全量列表前端计算：数据量可能很大，浪费带宽

**Dashboard 范围说明**: Dashboard 以信息展示为核心（状态摘要、近期任务、存储概览），快捷操作入口作为补充。不实现同步实时进度展示（进度条/百分比），仅展示计数统计。数据刷新采用 30 秒定时自动刷新 + 手动刷新按钮。页面不可见时（`document.visibilityState === 'hidden'`）暂停自动刷新，可见时恢复。

### Decision 4: 交互组件设计

**选择**: 创建 `InteractiveUrl` 和 `InteractivePath` 两个可复用组件

**InteractiveUrl 组件**:
- Props: `url: string`
- 点击：`window.open(url, '_blank')`；若返回值为 `null`（被弹窗拦截器阻止），显示 toast 提示"请允许弹窗或手动复制 URL"
- Ctrl+点击（macOS 上为 Cmd+点击）：`navigator.clipboard.writeText(url)` + toast 提示
- 鼠标悬停：title 属性显示"点击打开，Ctrl+点击复制"
- 键盘：Tab 聚焦 + Enter 激活默认行为（打开 URL）；Shift+Enter 激活次要行为（复制 URL）
- ARIA：`role="link"`，`aria-label` 描述行为（如"Git 仓库 URL，Enter 打开，Shift+Enter 复制"）

**InteractivePath 组件**:
- Props: `path: string`, `exists?: boolean`
- 点击：`navigator.clipboard.writeText(path)` + toast 提示
- Ctrl+点击（macOS 上为 Cmd+点击）：调用 `POST /api/fs/open`（新增端点，调用系统文件管理器）
- 路径不存在时禁用 Ctrl+点击，显示 toast 提示
- 鼠标悬停：title 属性显示"点击复制，Ctrl+点击打开文件夹"
- 键盘：Tab 聚焦 + Enter 激活默认行为（复制路径）；Shift+Enter 激活次要行为（打开文件夹）
- ARIA：`role="button"`，`aria-label` 描述行为（如"本地路径，Enter 复制，Shift+Enter 打开文件夹"）

**click/Ctrl+click 语义说明**: URL 的 click=打开/Ctrl=复制 与路径的 click=复制/Ctrl=打开 在修饰键语义上反转。这是用户原始需求的直接映射（URL 高频动作是打开，路径高频动作是复制）。通过 tooltip 和 ARIA 标签强化引导，降低认知负担。macOS 上仅检测 `e.metaKey`（Cmd 键），忽略 `e.ctrlKey`（macOS 上 Ctrl+click 触发右键菜单，不应用作修饰键）。

**理由**:
- 两个组件职责不同（URL 打开网页 vs 路径打开本地文件夹），不应合并
- 通过 `exists` prop 让调用方传入路径存在性，避免组件内部频繁调用验证 API
- 新增 `POST /api/fs/open` 端点而非前端直接 `shell.open()`，因为前端运行在浏览器中无法直接调用系统命令
- Shift+Enter 作为键盘用户的次要操作等价方案，确保键盘用户可执行所有操作

**交互行为上下文差异化**: 仅在仓库列表页（含详情面板）和任务历史页启用交互组件；Dashboard、设置页、存储统计页、添加同步源弹窗均不启用，仅展示纯文本。

### Decision 5: default_landing_page 存储

**选择**: 复用 `settings` 表 key-value 结构，新增 key = `default_landing_page`，value = 一级页面名称（如 `dashboard`、`repositories`），归入 Tier 2（保存后生效）

**理由**:
- 与现有 `listen_port`、`theme` 等设置项一致，无需新建表
- 前端通过 `GET /api/settings` 读取，`PUT /api/settings` 更新
- 路由根路径 `<Route path="/">` 中读取设置值并 `<Navigate>` 重定向
- 首次启动无此 key 时使用硬编码默认值 `dashboard`，无效值时 fallback 到 `dashboard`
- 归入 Tier 2 因为修改后需要下次访问根路径才生效，不需重启

**根路径重定向加载态处理**: `GET /api/settings` 是异步调用，`<Navigate>` 是同步组件。根路径组件采用"加载态 → 重定向"两阶段渲染：首次渲染显示 loading spinner，异步获取 `default_landing_page` 后执行 `<Navigate>` 重定向。设置值缓存在 `ConfigContext` 中，后续根路径访问直接使用缓存值避免闪烁。

### Decision 6: 并发与请求管理

**选择**: Dashboard 请求去重 + 路由切换请求取消

**Dashboard 请求去重**: 30 秒定时刷新与手动刷新共享一个 in-flight flag。若请求进行中，新的刷新触发直接跳过，不发起重复请求。请求完成后更新数据并清除 flag。

**路由切换请求取消**: 路由切换时，前一个页面的进行中 API 请求通过 `AbortController.abort()` 取消，防止数据更新到已卸载组件。每个页面的数据获取 hook 在 `useEffect` cleanup 中调用 `controller.abort()`。

**理由**:
- 避免重复请求浪费带宽和后端资源
- 避免竞态条件导致旧数据覆盖新数据
- `AbortController` 是浏览器原生 API，无需额外依赖

## Risks / Trade-offs

- **[路由迁移影响范围]** → 所有使用 `setView()` 的位置需改为 `navigate()`，需全面排查 `ConfigContext` 的 `view` 消费者，移除 `view` state 和 `setView()` 方法
- **[tab 路由参数变更]** → `SettingsView` 和 `StorageStatsView` 的 tab state 从 `useState` 改为 `useParams`，组件卸载/重新挂载行为可能变化 → 使用嵌套路由而非 query param，保持组件不卸载
- **[Clipboard API 兼容性]** → `navigator.clipboard` 在非 HTTPS 环境（如 `http://localhost`）下可能受限 → fallback 优先级：先尝试 `navigator.clipboard`，失败后 fallback 到后端 API（`POST /api/clipboard`，后端通过 `cli-clipboard` crate 写入系统剪贴板），不使用已废弃的 `document.execCommand('copy')`
- **[POST /api/fs/open 安全性]** → 打开文件管理器可能被恶意利用 → 端点实施多层防护：(1) 路径参数使用 Rust `std::process::Command::arg()` 参数化传递，禁止字符串拼接，杜绝命令注入；(2) 路径校验：拒绝相对路径、拒绝包含 `..` 的路径遍历、拒绝空路径；(3) 路径白名单：仅允许打开已知同步项路径集合中的路径（从数据库 items 表查询）；(4) CSRF 防护：端点校验 `Origin` header 或要求 `Content-Type: application/json`（简单表单提交无法构造）
- **[POST /api/fs/open 弹窗拦截]** → `window.open(url, '_blank')` 可能被浏览器弹窗拦截器阻止 → InteractiveUrl 检测返回值为 `null` 时显示 toast 提示用户手动复制
- **[Dashboard 聚合端点性能]** → 大量同步项时 count 查询可能慢 → 使用 SQL COUNT 聚合而非加载全部 items，近期任务使用 `LIMIT 10`
- **[click/Ctrl+click 语义反转]** → URL 和路径的修饰键语义相反 → 通过 tooltip 和 ARIA 标签强化引导，用户可悬停查看行为说明
- **[i18n 文本管理]** → 新增大量界面文本（Dashboard 标签、tooltip、设置项标签）需纳入 i18n 资源文件 → 所有文本通过 i18n 函数获取，不硬编码
- **[URL query parameter 输入消毒]** → query parameter 读取后用于筛选/定位，需防止 XSS → 前端渲染前对 query param 值做 `encodeURIComponent` 编码，不直接注入 DOM `innerHTML`，仅通过 React props 传递
- **[WebView2 行为差异]** → WebView2 的 `window.open` 行为和剪贴板权限策略可能与标准浏览器不同 → 后端 API fallback 覆盖 WebView2 场景；集成测试阶段在 WebView2 环境验证关键交互
- **[侧边栏文件夹树与路由共存]** → 侧边栏同时包含导航链接和文件夹树，文件夹树在所有一级页面可见（不含 Dashboard），文件夹树展开/选中状态不纳入 URL（仅本地 state 管理），避免路由复杂化

## Migration Plan

1. 安装 `react-router-dom` 依赖
2. 在 `main.tsx` 中包裹 `<HashRouter>`
3. 在 `App.tsx` 中用 `<Routes>` 替换条件渲染，注册一级路由和根路径重定向（含异步设置读取 + 加载态）
4. 重构 `Sidebar.tsx` 使用 `<NavLink>`
5. 重构 `SettingsView` 和 `StorageStatsView` tab 为嵌套路由参数
6. 实现 URL query parameter 支持（`useSearchParams`）
7. 排查并清理 `ConfigContext.tsx` 中 `view` 和 `setView` 的所有引用
8. 创建 `DashboardView` 组件和 `GET /api/dashboard/summary` 端点（含请求去重和页面可见性暂停）
9. 创建 `InteractiveUrl` 和 `InteractivePath` 组件（含无障碍支持、macOS 兼容、Shift+Enter 次要操作、弹窗拦截检测）
10. 新增 `POST /api/fs/open` 端点（含路径校验、白名单、CSRF 防护、参数化命令调用）
11. 新增 `default_landing_page` 设置项，归入 Tier 2，更新 config-management spec
12. 在仓库列表页、详情面板和任务历史页中替换 URL/路径为交互组件
13. 新增 i18n 资源条目
14. 更新 `frontend/dist` 构建产物
15. 更新路由相关单元测试和 E2E 测试

**回滚策略**: Git revert 整个分支合并即可回滚，无数据库 schema 变更（`settings` 表是 key-value 结构，新增 key 不需 migration）。

## 关键数据流

### Dashboard → 目标页面端到端流

1. 用户在 Dashboard 点击失败数量 → `navigate('/repositories?filter=failed')`
2. URL 变化触发 repositories 路由组件渲染
3. 组件通过 `useSearchParams` 读取 `filter=failed`
4. 组件调用 `GET /api/items?status=failed` 获取筛选数据
5. 渲染筛选后的同步项列表

### URL 直达渲染流

1. 用户在地址栏输入 `http://localhost:8080/#/tasks?task_id=abc123`
2. HashRouter 解析路径 `/tasks` 和 query `task_id=abc123`
3. Tasks 路由组件渲染，读取 `task_id` 参数
4. 组件调用 `GET /api/tasks` 获取任务列表
5. 渲染列表后通过 `document.getElementById` 或 `scrollIntoView` 定位到 `task_id` 对应的任务记录

### default_landing_page 重定向流

1. 用户访问根路径 `/#/`
2. 根路径组件渲染 loading spinner
3. 异步调用 `GET /api/settings` 获取 `default_landing_page`
4. 获取成功后 `<Navigate>` 重定向到 `/#/{default_landing_page}`
5. 设置值缓存到 `ConfigContext`，后续根路径访问直接使用缓存值
