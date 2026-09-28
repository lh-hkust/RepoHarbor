# 跨实体导航补全 — 完整目标规格

## §1 TaskHistoryView 导航

### Scenario: repo_name 可点击导航 (A22)

当用户在 TaskHistoryView 中查看任务列表时
则 `repo_name` 单元格渲染为 `Link`（react-router-dom），点击导航到 `/repositories`（或 `/sync-items?repo_id=xxx`，如果该仓库有同步项）。Link 样式使用 MUI `Link` 组件，hover 时显示下划线。

### Scenario: 读取 URL filter 参数 — filter 值映射 (A23)

当用户通过 Dashboard"查看失败"按钮（链接 `/tasks?filter=failed`）访问 TaskHistoryView 时
则 TaskHistoryView 使用 `useSearchParams` 读取 `filter` 参数，映射为内部 `statusFilter` 值。映射表如下：
- URL `failed` -> statusFilter `failed`
- URL `pending` -> statusFilter `pending`
- URL `running` -> statusFilter `running`
- URL `completed` -> statusFilter `success`（注意：内部值为 `success` 而非 `completed`）
- URL `all` -> statusFilter `''`（空字符串，表示全部）
- URL `cancelled` -> statusFilter `cancelled`
- URL `interrupted` -> statusFilter `interrupted`

URL 参数变化时同步更新 filter。

## §2 RepositoryView 导航

### Scenario: dock_names 可点击导航 (A24)

当用户在 RepositoryView 抽屉中查看仓库详情时
则 `dock_names` 列表中每个渡口名称渲染为 `Link`，点击导航到 `/docks/:dockId`。多个渡口名称各自独立可点击。

### Scenario: 任务行可点击 (A25)

当用户在 RepositoryView 的 Tasks tab 中查看任务列表时
则每个任务行可点击。点击后展开行内详情（使用 MUI `Collapse` 组件），或导航到 `/tasks?task_id=xxx`。展开详情显示：任务状态、开始时间、结束时间、错误信息（如果有）。

## §3 StorageStatsView 导航

### Scenario: 添加管理渡口 IconButton (A26)

当用户在 StorageStatsView 中查看渡口存储统计时
则每个渡口行右侧添加"管理"`IconButton`（`SettingsOutlined` 或 `ManageIcons`），导航到 `/docks/:dockId`。IconButton 放在行右侧，与行整体 click 事件分离（行 click 无导航行为，仅 IconButton 触发导航）。hover 时显示 Tooltip"管理渡口 / Manage Dock"。

## §4 DockCenterView 导航

### Scenario: 返回按钮使用确定性链接 (A27)

当用户在 DockCenterView 中点击返回按钮时
则返回按钮使用 `<Link to="/docks">` 而非 `navigate(-1)`。直接通过书签访问 `/docks/:dockId` 时，返回按钮正确导航到渡口列表页，不会退出应用。

### Scenario: 添加查看全部仓库链接 (A28)

当用户在 DockCenterView 中查看渡口详情时
则页面添加"查看全部仓库"链接（`Link to="/repositories"`），位于仓库列表区头或页面顶部。链接样式为 `Button variant="text" size="small"`，点击导航到 /repositories 页面。

## §5 i18n

### Scenario: 新增 i18n key 双语支持

当开发者添加新的 UI 文案时
则所有新增 i18n key 同时添加到 en.json 和 zh-CN.json，包括：管理渡口 Tooltip、查看全部仓库按钮文本、任务详情展开/折叠标签等。
