# 设置-渡口 tab 视觉分离与表单折叠 — 完整目标规格

## §1 添加表单折叠

### Scenario: 添加表单默认折叠 (A8)

当用户打开 Settings > Docks tab 时
则添加/编辑渡口的表单默认折叠，显示一个"添加渡口"按钮。点击该按钮展开表单，展开时表单使用独立 Card + 不同背景色 (`bgcolor: 'action.hover'`)，与 SortableDockList 视觉分离。

### Scenario: 表单展开/折叠状态 (A13)

当用户在 Settings > Docks tab 展开添加表单后
则表单保持展开状态直到用户点击"取消"或"折叠"按钮。如果用户正在编辑现有渡口，表单自动展开并预填数据。

## §2 SortableDockList Card 样式

### Scenario: 渡口条目使用 Card 样式 (A9)

当用户在 Settings > Docks tab 查看渡口列表时
则 SortableDockList 的每个渡口条目从 `borderBottom` Box 改为 Card 组件，与 /docks 页面的渡口卡片视觉一致。Card 保留拖拽排序功能和操作按钮。

### Scenario: 渡口名称 typography 层次 (A10)

当用户在 Settings > Docks tab 查看渡口列表时
则渡口名称使用 `Typography variant="h6"`（从 `variant="h5"` 降级），section 标题（如"添加渡口"）保留 `variant="h5"`，建立排版层次。

## §3 视觉间距与分隔

### Scenario: 列表与表单视觉分离 (A11)

当用户在 Settings > Docks tab 同时看到渡口列表和展开的添加表单时
则 SortableDockList 和添加表单之间有清晰的视觉间距（至少 `mb: 3`）和分隔。不再仅用 `<Divider sx={{ my: 2 }}>` 分隔。

### Scenario: tab 命名保持 (A12)

当用户查看 Settings tab 标签时
则"Docks" tab 名称保持不变（架构迁移到 /docks 是 Sprint 2 的范围）。但折叠表单后减少了实体管理与配置的混淆。
