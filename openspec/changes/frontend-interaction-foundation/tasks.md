## 1. 基础设施搭建

- [ ] 1.1 在 `frontend/package.json` 中添加 `react-router-dom` 依赖，运行 `npm install` 并验证依赖安装成功
- [ ] 1.2 在 `main.tsx` 中用 `<HashRouter>` 包裹 `<App>`，验证应用启动后地址栏出现 `/#/` 前缀

## 2. URL 路由系统

- [ ] 2.1 在 `App.tsx` 中用 `<Routes>` 替换条件渲染，注册 5 条一级路由（dashboard、repositories、tasks、settings、storage-stats），验证访问各 URL 正确渲染对应页面
- [ ] 2.2 在 `App.tsx` 中添加根路径 `<Route path="/">` 重定向逻辑，验证访问 `/#/` 跳转到 `/#/dashboard`（或自定义入口）
- [ ] 2.3 重构 `Sidebar.tsx` 使用 `<NavLink>` 替代 `setView()`，验证点击导航项更新 URL 且高亮当前路由
- [ ] 2.4 重构 `SettingsView.tsx` 将 tab state 从 `useState` 改为 `useParams`，注册嵌套路由 `/#/settings/:tab`，验证 tab 切换更新 URL 且直接访问 tab URL 正确加载
- [ ] 2.5 重构 `StorageStatsView.tsx` 将 tab state 从 `useState` 改为 `useParams`，注册嵌套路由 `/#/storage-stats/:tab`，验证 tab 切换更新 URL 且直接访问 tab URL 正确加载
- [ ] 2.6 排查并清理 `ConfigContext.tsx` 中 `view` 和 `setView` 的所有引用，验证无残留的 `setView` 调用

## 3. Dashboard 概览页

- [ ] 3.1 在后端新增 `GET /api/dashboard/summary` 聚合端点，返回同步状态摘要（总数/成功/失败/进行中）、近期 10 条任务、存储概览（总大小+各平台占比），验证 `curl localhost:8080/api/dashboard/summary` 返回正确 JSON
- [ ] 3.2 创建 `DashboardView.tsx` 组件，调用 `/api/dashboard/summary` 渲染状态摘要卡片、近期任务列表、存储概览区域、快捷操作入口，验证页面正确展示所有数据
- [ ] 3.3 实现 Dashboard 点击跳转交互：点击失败数跳转仓库列表（筛选失败项）、点击任务跳转任务历史、点击存储概览跳转存储统计，验证各跳转正确到达目标页面

## 4. URL/路径交互组件

- [ ] 4.1 创建 `InteractiveUrl.tsx` 组件，实现点击 `window.open` 新页签打开、Ctrl+点击复制到剪贴板、鼠标悬停 title 提示，验证组件在浏览器中行为正确
- [ ] 4.2 创建 `InteractivePath.tsx` 组件，实现点击复制到剪贴板、Ctrl+点击调用 `POST /api/fs/open` 打开文件夹、路径不存在时禁用并提示、鼠标悬停 title 提示，验证组件行为正确
- [ ] 4.3 在后端新增 `POST /api/fs/open` 端点，接收路径参数调用系统文件管理器（Windows: `explorer /select,"path"`），验证 `curl -X POST localhost:8080/api/fs/open -d '{"path":"C:\\test"}'` 打开资源管理器
- [ ] 4.4 在 `RepositoryView.tsx` 中将源 URL 替换为 `<InteractiveUrl>`，将目标路径替换为 `<InteractivePath>`，验证仓库列表页 URL 和路径可交互
- [ ] 4.5 在 `TaskHistoryView.tsx` 任务详情中将目标路径替换为 `<InteractivePath>`，验证任务历史页路径可交互
- [ ] 4.6 确认 Dashboard 概览页的近期任务列表中仓库名称不启用 URL 交互（仅纯文本），验证 Dashboard 不显示可交互 URL

## 5. 默认入口设置

- [ ] 5.1 在后端 `settings` 表中新增 `default_landing_page` 键，默认值 `dashboard`，通过 `GET /api/settings` 返回，验证 `curl localhost:8080/api/settings` 包含 `default_landing_page` 字段
- [ ] 5.2 在 `SettingsView.tsx` 的"程序"tab 中添加默认入口下拉选择器（选项：dashboard、repositories、tasks、settings、storage-stats），验证修改后 `PUT /api/settings` 保存成功
- [ ] 5.3 实现根路径重定向读取设置值逻辑，验证修改默认入口后访问 `/#/` 跳转到自定义页面

## 6. 构建与集成验证

- [ ] 6.1 运行 `cd frontend && npm run build` 构建前端，验证构建无错误且 `frontend/dist/index.html` 生成
- [ ] 6.2 运行 `cargo build --release` 构建后端，验证编译无错误且新端点已注册
- [ ] 6.3 启动服务，验证浏览器前进/后退在页面间正确切换、书签直达各页面和 tab、Dashboard 默认入口正确、URL/路径交互行为正确
- [ ] 6.4 运行 `cargo test` 和 `npm test`（如有），验证所有测试通过无回归
