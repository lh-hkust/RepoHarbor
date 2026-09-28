# 渡口管理架构统一 — 完整目标规格

> **依赖**: 本任务依赖 sidebar-collapse 和 cross-entity-nav 完成，因为三者共享 Sidebar.tsx 和 DockCenterView.tsx 文件。

## §1 Settings > Docks 精简

### Scenario: 移除 SortableDockList 并添加引导提示 (A29)

当用户打开 Settings > Docks tab 时
则该 tab 不再包含 `SortableDockList` 组件和内联创建/编辑渡口表单。tab 顶部添加 `Alert`（severity="info"）提示"渡口管理已迁移到 /docks 页面，此处仅保留默认值配置"，Alert 包含 `Link to="/docks"` 跳转按钮。仅保留渡口配置项：
- 默认命名策略（`TextField` 或 `Select`）
- 默认代理（`TextField`）
- 默认同步频率（`Select`，与 AddSyncItemModal 预设值一致）
- 路径重叠诊断（保留现有诊断逻辑和显示）

### Scenario: tab 重命名为渡口默认值 (A33)

当用户查看 Settings 页面的 tab 列表时
则 "Docks" tab 重命名为"渡口默认值"（en: "Dock Defaults"），反映其仅保留配置项的定位。i18n key 更新为 `settings.tabs.dockDefaults`。

## §2 DockListView 增强

### Scenario: 增强为渡口 CRUD 中心 — 列表布局+Switch (A30)

当用户在 /docks 页面查看渡口列表时
则 DockListView 从 Grid 卡片布局改为垂直列表布局（`List` + `ListItem`），每行显示渡口名称、根路径、仓库数量和操作按钮。提供完整 CRUD 能力：
- **创建**: 工具栏"添加渡口"按钮打开 DockFormModal（Sprint 1 已实现）
- **删除**: 每个渡口行添加删除按钮（`IconButton` + 确认对话框）
- **调度开关**: 每个渡口行从当前 `IconButton` 改为 `Switch` 控制该渡口的调度器开关（当前 DockListView 用 IconButton 切换调度，需改为 Switch）
- **拖拽排序**: 从 Settings 迁移 `SortableDockList` 的拖拽排序逻辑到 DockListView，使用 `@dnd-kit/sortable`

### Scenario: 拖拽排序迁移 (A30)

当开发者从 SettingsView 移除 SortableDockList 时
则拖拽排序逻辑迁移到 DockListView。排序结果调用 `updateDockOrder(docks)` API（或现有等效 API），持久化渡口顺序。DockListView 中每个渡口行添加拖拽手柄（`DragHandle` 图标）。

## §3 DockCenterView 增强

### Scenario: 渡口属性编辑 — DockFormModal 扩展 editDock prop (A31)

当用户在 DockCenterView (/docks/:dockId) 中查看渡口详情时
则页面添加"编辑渡口"按钮，点击打开 `DockFormModal` 编辑模式。DockFormModal 当前 Props 接口仅支持 `{open, onClose, onCreated}`，需扩展为 `{open, onClose, onCreated, editDock?: Dock}`。传入 `editDock` 时 modal 标题改为"编辑渡口"，预填当前渡口信息（名称、根路径、命名策略、分组名称），提交时调用 `updateDock(dockId, dockPatch)` API 而非 `createDock`。

### Scenario: 返回按钮确定性链接 (A27, 已在 cross-entity-nav 覆盖)

当用户在 DockCenterView 中点击返回按钮时
则使用 `<Link to="/docks">`（已在 cross-entity-nav spec 中定义）。本任务确保该链接在 dock-mgmt-unification 的文件修改中不被破坏。

### Scenario: 查看全部仓库链接 (A28, 已在 cross-entity-nav 覆盖)

当用户在 DockCenterView 中查看渡口详情时
则页面有"查看全部仓库"链接（已在 cross-entity-nav spec 中定义）。本任务确保该链接在 dock-mgmt-unification 的文件修改中不被破坏。

## §4 调度器开关统一

### Scenario: 全局开关位置 (A32)

当用户查找全局调度器开关时
则全局调度器开关仅在侧边栏底部（sidebar-collapse 已处理）。Settings > Docks tab 中不再有全局调度器开关。

### Scenario: 按渡口开关位置与联动逻辑 (A32)

当用户查找按渡口的调度器开关时
则按渡口的调度器开关仅在 /docks（DockListView 列表行 Switch）。Settings > Docks tab 中的 SortableDockList 调度开关被移除。

当全局调度器开关关闭时
则 DockListView 中每个渡口行的 Switch 变为 `disabled` 状态，并显示 Tooltip"全局调度器已关闭，请先启用全局调度器"。全局开关开启后，各渡口 Switch 恢复可操作状态。

## §5 DockEditPreviewModal 保留

### Scenario: 保留路径/命名预览 (A34)

当用户在 DockFormModal 创建或编辑渡口时
则 DockEditPreviewModal（路径/命名预览）保留在 DockFormModal 编辑流程中。不从系统中移除，不修改其功能。确保从 Settings 迁移到 /docks 后，预览功能仍然可用。

## §6 i18n

### Scenario: 新增 i18n key 双语支持

当开发者添加新的 UI 文案时
则所有新增 i18n key 同时添加到 en.json 和 zh-CN.json，包括：渡口默认值 tab 名称、删除渡口确认对话框、编辑渡口按钮、调度器开关 Tooltip 等。
