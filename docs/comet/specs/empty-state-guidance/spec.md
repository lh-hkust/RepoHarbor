# 空状态操作引导与视觉改进 — 完整目标规格

## §1 EmptyState 组件增强

### Scenario: EmptyState 增强 illustration prop (A21)

当开发者修改 `frontend/src/components/shared/EmptyState.tsx` 时
则组件新增可选 `illustration` prop（ReactNode，默认渲染为 64px 字号的图标），与现有 `icon` prop 区分（icon 为小图标，illustration 为大装饰图标）。新增可选 `maxWidth` prop 控制最大宽度（默认 400px）。间距优化：illustration 与标题 gap: 2，标题与描述 gap: 1。向后兼容：现有调用不传 illustration/maxWidth 时行为不变。

## §2 SyncItemManagementView 空状态

### Scenario: 同步项空状态增强 (A22)

当用户在 /sync-items 页面看到空状态时
则 EmptyState 使用 `illustration={<SyncOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}`、描述（"同步项是链接仓库到渡口并执行同步的配置。请先添加仓库，再创建同步项。"）和 action 按钮（导航到 /repositories）。

## §3 TaskHistoryView 空状态

### Scenario: 任务历史空状态增强 (A23)

当用户在 /tasks 页面看到空状态时
则 EmptyState 使用 `illustration={<HistoryOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}`、描述（"任务在同步时自动生成。请添加仓库并创建同步项后执行同步。"）和 action 按钮（导航到 /repositories）。

## §4 RepoTable 空状态

### Scenario: 仓库表格空状态使用 EmptyState (A24)

当用户在仓库表格中看到空状态（无仓库数据）时
则空状态从 inline Box 替换为 EmptyState 组件，使用 `illustration={<FolderOffOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}`、标题和描述。

## §5 DockCenterView 同步项空状态

### Scenario: 渡口详情同步项空状态 (A25)

当用户在 DockCenterView 查看渡口详情且该渡口无同步项时
则空状态从 inline Box 替换为 EmptyState 组件，使用图标、标题、描述和"添加同步项" action 按钮。

### Scenario: 添加同步项 action 触发 (A26)

当用户在 DockCenterView 同步项空状态点击"添加同步项"按钮时
则触发 `showAddSyncItem`（打开 AddSyncItemModal），预选当前渡口作为 defaultDockId。

## §6 DashboardView 空状态

### Scenario: Dashboard 空状态保持不变 (A27)

当用户在 Dashboard 看到空状态时
则 DashboardView 的空状态保持不变（已有完整的 icon、title、description、action），作为其他空状态的参考标准。
