## 1. 基础设施搭建

- [ ] 1.1 在 `frontend/package.json` 中添加 `react-router-dom` 依赖，运行 `npm install` 并验证依赖安装成功
- [ ] 1.2 在 `main.tsx` 中用 `<HashRouter>` 包裹 `<App>`，验证应用启动后地址栏出现 `/#/` 前缀

## 2. URL 路由系统

- [ ] 2.1 在 `App.tsx` 中用 `<Routes>` 替换条件渲染，注册 5 条一级路由（dashboard、repositories、tasks、settings、storage-stats），验证访问各 URL 正确渲染对应页面
- [ ] 2.2 在 `App.tsx` 中添加根路径 `<Route path="/">` 重定向逻辑，读取 `default_landing_page` 设置值并 `<Navigate>` 重定向，首次渲染显示 loading spinner，异步获取设置后重定向，验证访问 `/#/` 跳转到默认入口
- [ ] 2.3 添加无效一级路径重定向（fallback 到默认入口），验证访问 `/#/nonexistent` 跳转到默认入口
- [ ] 2.4 重构 `Sidebar.tsx` 使用 `<NavLink>` 替代 `setView()`，验证点击导航项更新 URL 且高亮当前路由
- [ ] 2.5 重构 `SettingsView.tsx` 将 tab state 从 `useState` 改为 `useParams`，注册嵌套路由 `/#/settings/:tab`，验证 tab 切换更新 URL 且直接访问 tab URL 正确加载
- [ ] 2.6 添加无效 tab 路径回退逻辑，验证访问 `/#/settings/invalid-tab` 回退到设置页默认 tab
- [ ] 2.7 重构 `StorageStatsView.tsx` 将 tab state 从 `useState` 改为 `useParams`，注册嵌套路由 `/#/storage-stats/:tab`，验证 tab 切换更新 URL 且直接访问 tab URL 正确加载
- [ ] 2.8 实现 URL query parameter 支持（`useSearchParams`），验证 Dashboard 跳转 `/#/repositories?filter=failed` 正确筛选、`/#/tasks?task_id=xxx` 正确定位
- [ ] 2.9 排查并清理 `ConfigContext.tsx` 中 `view` 和 `setView` 的所有引用，验证无残留的 `setView` 调用

## 3. Dashboard 概览页

> **可并行**: 本节任务与 Section 4（URL/路径交互组件）无依赖关系，可并行执行。

- [ ] 3.1 在后端新增 `GET /api/dashboard/summary` 聚合端点，返回 `status_counts`（total/success/failed/in_progress）、`recent_tasks`（最近 10 条，每项含 task_id/status/repo_name/executed_at）、`storage_summary`（total_size + per_platform，每项含 platform/size/percentage），验证 `curl localhost:8080/api/dashboard/summary` 返回正确 JSON
- [ ] 3.2 在后端为 Dashboard API 添加错误处理，验证数据库查询失败时返回 HTTP 500 + error 字段
- [ ] 3.3 创建 `DashboardView.tsx` 组件，调用 `/api/dashboard/summary` 渲染状态摘要卡片、近期任务列表、存储概览区域、快捷操作入口，验证页面正确展示所有数据
- [ ] 3.4 实现 Dashboard 空状态展示（无同步项/无任务/无存储数据时显示提示），验证空状态下不显示列表
- [ ] 3.5 实现 Dashboard API 请求失败时显示错误提示和重试按钮，验证错误状态正确展示
- [ ] 3.6 实现 Dashboard 数据刷新机制（30 秒定时自动刷新 + 手动刷新按钮 + 请求去重 in-flight flag + 页面不可见时 `visibilitychange` 暂停刷新），验证定时刷新不中断用户操作、页面不可见时不发请求
- [ ] 3.7 实现 Dashboard 点击跳转交互：点击失败数→`/#/repositories?filter=failed`、点击任务→`/#/tasks?task_id=xxx`、点击存储概览→`/#/storage-stats`，验证各跳转正确到达目标页面
- [ ] 3.8 实现 Dashboard 快捷操作"立即同步全部"在同步进行中时的防重复提示，验证不重复触发同步

## 4. URL/路径交互组件

> **可并行**: 本节任务与 Section 3（Dashboard）无依赖关系，可并行执行。Task 4.1-4.3 须先于 4.6-4.8。

- [ ] 4.1 创建 `InteractiveUrl.tsx` 组件，实现点击 `window.open` 新页签打开（返回 null 时提示弹窗被拦截）、Ctrl/Cmd+点击复制到剪贴板、鼠标悬停 title 提示、键盘 Tab+Enter 打开 + Shift+Enter 复制、ARIA 标签，验证组件行为正确
- [ ] 4.2 创建 `InteractivePath.tsx` 组件，实现点击复制到剪贴板、Ctrl/Cmd+点击调用 `POST /api/fs/open`、路径不存在时禁用并提示、鼠标悬停 title 提示、键盘 Tab+Enter 复制 + Shift+Enter 打开文件夹、ARIA 标签，验证组件行为正确
- [ ] 4.3 实现 Clipboard API 不可用时的 fallback（优先 `POST /api/clipboard` 后端 API，不使用已废弃的 `document.execCommand`），验证非安全上下文环境下复制仍可用
- [ ] 4.4 在后端新增 `POST /api/fs/open` 端点，接收路径参数调用系统文件管理器（Windows: `explorer /select`，macOS: `open -R`，Linux: `xdg-open`），使用 Rust `Command::arg()` 参数化传递路径，验证 `curl -X POST` 正确打开资源管理器
- [ ] 4.5 在后端为 `POST /api/fs/open` 添加路径校验（拒绝相对路径/路径遍历 `..`/空路径）、路径白名单（仅允许已知同步项路径集合）、CSRF 防护（校验 Origin header）、安全约束（仅打开目录不读写文件），验证路径不存在时返回 404、相对路径返回 400、非白名单返回 403
- [ ] 4.6 在 `RepositoryView.tsx` 项列表和详情面板中将源 URL 替换为 `<InteractiveUrl>`，目标路径替换为 `<InteractivePath>`，验证仓库列表页 URL 和路径可交互
- [ ] 4.7 在 `TaskHistoryView.tsx` 任务详情中将目标路径替换为 `<InteractivePath>`，验证任务历史页路径可交互
- [ ] 4.8 确认 Dashboard、设置页、存储统计页、添加同步源弹窗不启用交互组件（纯文本展示），验证这些页面无交互行为

## 5. 默认入口设置

> **可并行**: 本节任务与 Section 3/4 无依赖关系，可并行执行。

- [ ] 5.1 在后端 `settings` 表中新增 `default_landing_page` 键，默认值 `dashboard`，通过 `GET /api/settings` 返回，验证 API 包含该字段
- [ ] 5.2 在 `SettingsView.tsx` 的"程序"tab 中添加默认入口下拉选择器（选项：dashboard、repositories、tasks、settings、storage-stats），归入 Tier 2 区域，验证修改后保存成功
- [ ] 5.3 实现首次启动无 key 时使用硬编码默认值 `dashboard`，验证首次安装后访问根路径跳转到 Dashboard
- [ ] 5.4 实现无效 `default_landing_page` 值 fallback 到 `dashboard`，验证篡改数据库值后仍正常跳转

## 6. i18n 与无障碍

- [ ] 6.1 为所有新增界面文本添加 i18n 资源条目（Dashboard 标签、tooltip、设置项标签等），验证无硬编码文本
- [ ] 6.2 验证 InteractiveUrl 和 InteractivePath 组件支持键盘 Tab 聚焦 + Enter 默认行为 + Shift+Enter 次要行为，验证屏幕阅读器能播报操作结果

## 7. 构建与集成验证

- [ ] 7.1 运行 `cd frontend && npm run build` 构建前端，验证构建无错误且 `frontend/dist/index.html` 生成
- [ ] 7.2 运行 `cargo build --release` 构建后端，验证编译无错误且新端点已注册
- [ ] 7.3 启动服务，验证浏览器前进/后退在页面间正确切换、页面刷新后状态保持、书签直达各页面和 tab、Dashboard 默认入口正确、URL/路径交互行为正确、空状态和错误状态正确展示
- [ ] 7.4 更新路由相关单元测试和 E2E 测试，运行 `cargo test` 和 `npm test`（如有），验证所有测试通过无回归
