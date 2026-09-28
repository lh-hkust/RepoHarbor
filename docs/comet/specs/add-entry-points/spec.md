# 添加入口补全 — 完整目标规格

## §1 DockListView 添加渡口入口

### Scenario: 工具栏添加"添加渡口"按钮 (A14)

当用户在 /docks 页面查看渡口列表时
则工具栏中有持久的"添加渡口"按钮 (`Button variant="contained" startIcon={<AddOutlined />}`)，点击打开 DockFormModal inline 创建 modal，不再跳转到 /settings。

### Scenario: 空状态打开 DockFormModal (A16)

当用户在 /docks 页面看到空状态时
则空状态的"添加渡口"按钮点击打开 DockFormModal，不再 `navigate('/settings')`。

### Scenario: DockFormModal 创建成功后刷新 (A20)

当用户在 DockFormModal 中成功创建渡口时
则 modal 关闭，渡口列表自动刷新，并显示成功 toast ("渡口创建成功" / "Dock created successfully")。

## §2 DockFormModal 组件

### Scenario: 创建 DockFormModal 组件 (A15)

当开发者创建 `frontend/src/components/DockFormModal.tsx` 时
则组件包含以下字段：渡口名称 (必填)、根路径 (带 FolderPickerModal 浏览按钮)、命名策略 (带实时预览)、分组名称 (可选)。组件复用 SettingsView 中的渡口创建逻辑 (API 调用、路径验证、命名策略预览)。组件接受 `open`、`onClose`、`onCreated` props。

## §3 侧边栏 DockList 添加入口

### Scenario: 侧边栏 DockList 区头添加"+"按钮 (A17)

当用户在侧边栏查看 DockList 且已有渡口时
则 DockList 区头（"渡口"标题旁）显示一个小 `IconButton` ("+" 图标)，点击打开 DockFormModal。

## §4 SyncItemManagementView 添加入口

### Scenario: 添加"添加同步项"按钮 (A18)

当用户在 /sync-items 页面查看同步项列表时
则页面标题旁有"添加同步项"按钮 (`Button variant="contained" startIcon={<AddOutlined />}`)。点击后导航到 /repositories（因为当前 AddSyncItemModal 需要 repoId 作为必填 prop，完整重构是 Sprint 2 的范围）。

### Scenario: 空状态 action 按钮 (A19)

当用户在 /sync-items 页面看到空状态时
则 EmptyState 组件有 action 按钮，导航到 /repositories 页面让用户选择仓库后添加同步项。
