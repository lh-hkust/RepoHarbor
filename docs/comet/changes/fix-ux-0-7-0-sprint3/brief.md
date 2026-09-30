# 目标

修复 UX 审计报告 v0.7.0 中 Sprint 3（P2 — 一致性与高级用户）的全部 24 个发现，涵盖 3 个变更：
- Change 10：视觉一致性通项（VIS-001, VIS-002, VIS-006, VIS-007, VIS-012, VIS-014）
- Change 11：表格交互一致性（INT-002, INT-003, INT-004, INT-005, INT-008, INT-009, INT-010, INT-018, VIS-009）
- Change 12：导航与信息架构改进（IAM-002, IAM-008, IAM-011, IAM-012, IAM-014, IAM-015, INT-006, INT-019, INT-020）

来源：`D:\GitRepo\l00511986\RepoHarbor-audit\docs\audit\ux-audit-v0.7.0.md`，Sprint 3 节（872-895 行）。

# 范围

## Change 10：视觉一致性通项（M）

### 文件
- `frontend/src/components/shared/PageHeader.tsx` — 将标题 variant 从 h5 改为 h4
- `frontend/src/components/shared/PageContainer.tsx` — 确保所有视图使用此包裹
- `frontend/src/components/shared/StatusDot.tsx` — 新增 `large`（12px）尺寸
- `frontend/src/components/DashboardView.tsx` — 页面标题改用 PageHeader；修复 donut chart 暗色模式颜色；空状态图标改 64px
- `frontend/src/components/SettingsView.tsx` — section 标签 variant 改为 subtitle2
- `frontend/src/components/DockList.tsx` — 空状态图标改 64px
- `frontend/src/components/DockCenterView.tsx` — 空状态图标改 64px
- `frontend/src/components/RepoTable.tsx` — 空状态图标改 64px
- `frontend/src/components/TaskHistoryView.tsx` — 空状态图标改 64px；页面标题改用 PageHeader
- `frontend/src/components/SyncItemManagementView.tsx` — 空状态图标改 64px；页面标题改用 PageHeader
- `frontend/src/components/NotificationDrawer.tsx` — 空状态图标改 64px
- `frontend/src/components/RepoRow.tsx` — StatusDot 替换内联 8px Box
- `frontend/src/components/StorageStatsView.tsx` — StatusDot 替换内联 12px Box
- `frontend/src/i18n.ts` — 新增所有 Sprint 3 i18n key（Changes 10+11+12）

### 实现
1. **VIS-001 页面标题一致性**：PageHeader 的标题 variant 从 `h5`（0.9375rem）改为 `h2`（1.25rem），使所有使用 PageHeader 的页面标题统一。DashboardView、TaskHistoryView、SyncItemManagementView 改为使用 `<PageHeader>` 组件。
2. **VIS-002 布局包裹一致性**：确保 SyncItemManagementView 和 TaskHistoryView 使用 `<PageContainer>` 包裹。
3. **VIS-006 空状态图标一致性**：所有空状态图标统一为 64px，使用 `illustration` prop（如果 EmptyState 组件支持）或直接 `sx={{ fontSize: 64 }}`。
4. **VIS-007 StatusDot 三种尺寸**：在 StatusDot 的 `sizeMap` 中新增 `large: 12`，类型改为 `'small' | 'medium' | 'large'`。替换 StorageStatsView 中的内联 12px Box 和 RepoRow 中的内联 8px Box 为 `<StatusDot>`。**不替换 Sidebar scheduler 圆点**（由 Change 12 Switch 处理）。
5. **VIS-012 暗色模式 donut chart 颜色**：DashboardView 中 `theme.palette.grey[200] ?? '#eeeeee'` 改为 `theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)'`，确保暗色模式下可见。
6. **VIS-014 Settings section 标签**：SettingsView 中所有 `variant="h5"` 的 section 标签改为 `variant="subtitle2"`，保持 `color: 'text.secondary'`。

## Change 11：表格交互一致性（S-M）

### 文件
- `frontend/src/components/SyncItemManagementView.tsx` — 表头添加 TableSortLabel；移除 Collapse 中的排序按钮
- `frontend/src/components/SyncItemTableRow.tsx` — 添加 overflow menu（IconButton + Menu）
- `frontend/src/components/RepoTable.tsx` — 重平衡列宽
- `frontend/src/components/RepoRow.tsx` — 添加 DragIndicator 拖拽手柄；status/size 单元格添加 hover 效果；更新展开行 colSpan 6→7
- `frontend/src/components/DockCenterView.tsx` — 集成 RepositoryModal 以支持空状态内联打开
- `frontend/src/i18n.ts` — 无新增 key（由 Change 10 的 Subagent A 统一添加）

### 实现
1. **INT-004 + INT-005 表头排序**：SyncItemManagementView 表头 `<TableCell>` 改为 `<TableSortLabel active={...} direction={...} onClick={...}>`，绑定 `syncSortBy` 和 `syncSortOrder` 状态。移除 Collapse 面板中的排序按钮。
2. **INT-008 空状态导航**：RepoTable 空状态 "Add Repository" 改为打开 RepositoryModal 内联（而非导航到 `/repositories`），通过回调 prop 传入。
3. **INT-009 + INT-010 SyncItemTableRow overflow menu**：将 5 个内联按钮改为 1 个主操作（Sync Now）+ 1 个 `MoreVert` IconButton 打开 Menu（Edit、Move to Dock、Delete）。与 SyncItemRow.tsx 的 overflow 模式一致。
4. **VIS-009 RepoTable 列宽**：调整为 name 28%、dock 16%、status 14%、size 14%、actions 20%（总 92%，留 8% 给 checkbox 和 drag handle 列）。
5. **INT-002 + INT-018 RepoRow 拖拽手柄**：添加 `<DragIndicator sx={{ cursor: 'grab' }} />` 作为专用拖拽手柄，将 `listeners` 和 `attributes` 从 TableRow 移到手柄。TableRow 保留 `onClick`。同步更新 RepoTable 表头添加空 drag cell，RepoRow 展开行 colSpan 6→7。
6. **INT-003 status/size 单元格 hover 效果**：添加 `sx={{ cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}`。

## Change 12：导航与信息架构改进（M-L）

### 文件
- `frontend/src/components/Sidebar.tsx` — 重排导航顺序；scheduler 改用 Switch；dock 项 kebab menu 的 Menu 状态
- `frontend/src/components/DockList.tsx` — dock 项添加 kebab menu 按钮（MoreVert）
- `frontend/src/components/TaskHistoryView.tsx` — dock_id/repo_name 改为可点击链接；新增 Dock 列；添加面包屑
- `frontend/src/components/NotificationDrawer.tsx` — Clear All 添加确认对话框
- `frontend/src/components/NotificationPage.tsx` — 新建通知页面组件
- `frontend/src/App.tsx` — 添加 `/notifications` 路由
- `frontend/src/components/DashboardView.tsx` — 添加 scheduler 状态显示
- `frontend/src/i18n.ts` — 无新增 key（由 Change 10 的 Subagent A 统一添加）

### 实现
1. **IAM-002 侧边栏顺序**：navItems 顺序改为 Dashboard → Docks → Repositories → Sync Items → Sync Tasks → Storage → Settings。
2. **IAM-008 Task History 跨实体链接**：TaskHistoryView 新增 Dock 列（当前无此列），从 `useConfig()` 获取 `docks` 数据解析 dock 名称。`dock_id` 为 `string | null`，null 时显示 "—"。`repo_name` 改为 `<RouterLink>` 链接到 `/repositories?search=...`（验证现有实现）。
3. **IAM-011 导航标签重命名**：i18n 中新增 "Sync Configurations"（同步配置）和 "Task History"（任务历史）key，保留旧 key（SettingsView 仍引用）。Sidebar 使用新 key。
4. **IAM-012 + INT-019 Scheduler 可见性与 Switch**：Sidebar 中 scheduler 状态从 12px 彩色圆点改为 MUI `<Switch>` 组件，保持现有的确认对话框逻辑。在 Dashboard 添加 scheduler 状态摘要（可选：在健康卡片旁显示 scheduler 状态）。
5. **IAM-014 面包屑**：在 RepositoryView、SyncItemManagementView、TaskHistoryView 添加 `<Breadcrumbs>` 面包屑导航。
6. **IAM-015 /notifications 路由**：App.tsx 添加 `/notifications` 路由，渲染 `NotificationDrawer` 的页面版本（或创建简单的 `NotificationPage` 组件复用 drawer 内容）。
7. **INT-006 Clear All 确认**：NotificationDrawer 的 "Clear All" 按钮添加确认 `<Dialog>`。
8. **INT-020 Dock kebab menu**：DockList.tsx 中每个 dock 项右侧添加 `<IconButton size="small"><MoreVert /></IconButton>`（替换现有 MoreHorizOutlined），点击打开 `<Menu>` 包含 Edit、Delete、Toggle Scheduler。Menu 状态保持在 Sidebar.tsx。

# 非目标

- 不重构 DockCenterView 为多 tab（IAM-009 是 P1 但不在 Sprint 3 范围）
- 不添加 `/sync-items/:id` 详情页（IAM-010 不在 Sprint 3 范围）
- 不重构 SettingsView 的 save 按钮为单一 Save All（INT-007 已在 Sprint 1 处理）
- 不添加嵌套路由（IAM-020 不在 Sprint 3 范围）
- 不修改 DockBar 拖拽行为（INT-001/015 不在 Sprint 3 范围）
- 不修改键盘快捷键（INT-011 不在 Sprint 3 范围）
- 不修改 StorageStatsView 面包屑（INT-016 不在 Sprint 3 范围）
- 不修改 RepositoryView drawer 路由化（IAM-016 不在 Sprint 3 范围）

# 验收示例

## Change 10 验收

### Scenario: VIS-001 页面标题一致性
- **When** 用户访问 Dashboard、TaskHistory、SyncItemManagement 任意页面
- **Then** 页面标题使用 PageHeader 组件渲染，标题 variant 为 h2（1.25rem）
- **And** 所有页面标题视觉大小一致

### Scenario: VIS-002 布局包裹一致性
- **When** 用户在宽屏（>1200px）显示器上访问 SyncItemManagementView 或 TaskHistoryView
- **Then** 内容被 PageContainer 包裹，最大宽度限制为 1200px-1400px
- **And** 内容不会拉伸到全屏宽度

### Scenario: VIS-006 空状态图标一致性
- **When** 用户在任意页面看到空状态
- **Then** 空状态图标尺寸为 64px
- **And** 所有空状态视觉权重一致

### Scenario: VIS-007 StatusDot large 尺寸
- **When** Sidebar 或 StorageStatsView 渲染状态指示器
- **Then** 使用 `<StatusDot size="large" />` 渲染 12px 圆点
- **And** 不再使用内联 `<Box>` 实现

### Scenario: VIS-012 暗色模式 donut chart
- **When** 用户切换到暗色模式
- **And** 查看 Dashboard 的存储 donut chart
- **Then** "可用存储"扇区颜色使用 `rgba(255,255,255,0.12)`（暗色模式）或 `rgba(0,0,0,0.08)`（亮色模式）
- **And** 不再使用硬编码 `#eeeeee`

### Scenario: VIS-014 Settings section 标签
- **When** 用户访问 Settings 页面
- **Then** 所有 section 标签使用 `variant="subtitle2"`
- **And** section 标签视觉上小于页面标题

## Change 11 验收

### Scenario: INT-004 + INT-005 表头排序
- **When** 用户在 SyncItemManagementView 点击表头列名
- **Then** 表头显示 `TableSortLabel` 排序指示器（箭头）
- **And** 点击切换升序/降序
- **And** Collapse 面板中不再有排序按钮

### Scenario: INT-009 + INT-010 overflow menu
- **When** 用户在 SyncItemManagementView 的表格视图中查看操作列
- **Then** 仅显示 1 个主操作按钮 + 1 个 MoreVert 图标按钮
- **And** 点击 MoreVert 打开 Menu 包含 Edit、Move to Dock、Delete
- **And** 在窄屏上不会出现水平滚动

### Scenario: VIS-009 RepoTable 列宽
- **When** 用户在 1200px 宽度下查看 RepoTable
- **Then** 列宽分配为 name 30%、dock 18%、status 16%、size 16%、actions 20%
- **And** actions 列不占用过多空间

### Scenario: INT-002 + INT-018 RepoRow 拖拽手柄
- **When** 用户在 RepoTable 中查看可拖拽行
- **Then** 行首有 DragIndicator 图标作为专用拖拽手柄
- **And** 仅手柄区域可发起拖拽
- **And** 点击行其他区域打开 drawer（不触发拖拽）

### Scenario: INT-003 status/size hover 效果
- **When** 用户鼠标悬停在 RepoRow 的 status 或 size 单元格
- **Then** 单元格背景变为 `action.hover`
- **And** 表明该单元格可点击

## Change 12 验收

### Scenario: IAM-002 侧边栏顺序
- **When** 用户查看 Sidebar 导航
- **Then** 顺序为 Dashboard → Docks → Repositories → Sync Items → Sync Tasks → Storage → Settings
- **And** Storage 不再在 Docks 和 Repositories 之间

### Scenario: IAM-008 Task History 跨实体链接
- **When** 用户在 TaskHistoryView 查看任务行
- **Then** dock_id 列为可点击链接，导航到 `/docks/:dockId`
- **And** repo_name 列为可点击链接，导航到 `/repositories?search=...`

### Scenario: IAM-011 导航标签重命名
- **When** 用户查看 Sidebar
- **Then** "Sync Items" 标签显示为 "Sync Configurations"（EN）/ "同步配置"（ZH）
- **And** "Sync Tasks" 标签显示为 "Task History"（EN）/ "任务历史"（ZH）

### Scenario: IAM-012 + INT-019 Scheduler Switch
- **When** 用户查看 Sidebar 底部 scheduler 控件
- **Then** 控件为 MUI `<Switch>` 组件（非彩色圆点）
- **And** 开启时为绿色，关闭时为灰色
- **And** 切换时保持现有确认对话框逻辑

### Scenario: IAM-014 面包屑导航
- **When** 用户访问 RepositoryView、SyncItemManagementView 或 TaskHistoryView
- **Then** 页面顶部显示 Breadcrumbs 面包屑
- **And** 面包屑反映当前页面在层级中的位置

### Scenario: IAM-015 /notifications 路由
- **When** 用户直接访问 `/notifications` URL
- **Then** 页面加载通知列表页面
- **And** 可以通过 URL 书签访问

### Scenario: INT-006 Clear All 确认
- **When** 用户点击 NotificationDrawer 的 "Clear All" 按钮
- **Then** 弹出确认对话框
- **And** 用户需确认后才清除所有通知

### Scenario: INT-020 Dock kebab menu
- **When** 用户查看 Sidebar 中的 dock 列表
- **Then** 每个 dock 项右侧有 MoreVert 图标按钮
- **And** 点击打开 Menu 包含 Edit、Delete、Toggle Scheduler
- **And** 不再需要右键菜单

# 约束与不变量

- 所有前端改动必须通过 `cd frontend && npm run build`（无 TypeScript 错误）
- 所有前端改动必须通过 `cd frontend && npm test`（如有相关测试）
- 不引入新的 npm 依赖（使用已有的 MUI 组件）
- i18n.ts 更新时同时更新 EN 和 ZH 翻译
- 不修改后端 Rust 代码（Sprint 3 纯前端）
- 不修改 installer 脚本
- 提交信息遵循 conventional commit 格式（英文，imperative mood）
- 不引入 `console.log` 或 `dbg!`
- 保持现有 ErrorBoundary 包裹

# 决策

1. **PageHeader variant 选择 h2**：h2（1.25rem/20px）在 h1（1.5rem/24px）和 h5（0.9375rem/15px）之间，作为页面标题有足够视觉权重。原方案 h4（1rem/16px）仅比 h5 大 1px，视觉差异不明显。
2. **空状态图标统一 64px**：64px 是当前 RepoTable 和 DockCenterView 已使用的尺寸，作为标准。
3. **StatusDot large = 12px**：匹配当前 StorageStatsView 中的内联实现尺寸。**不替换 Sidebar scheduler 圆点**——该圆点是 scheduler 开关（非纯状态指示器），由 Change 12 的 Switch 替换处理。
4. **SyncItemTableRow overflow menu**：保留 Sync Now 作为主操作按钮（最高频），Cancel 在 isBusy 时可见，其余操作收入 Menu。
5. **RepoTable 列宽**：总数据列宽 92%（name 28%、dock 16%、status 14%、size 14%、actions 20%），留 8% 给 checkbox（~48px）和 drag handle（~40px）列。
6. **RepoRow drag handle 新增列**：在行首添加 drag handle TableCell，需同步更新 RepoTable 表头和 RepoRow 展开行 colSpan（6→7）。
7. **暗色模式 donut chart 颜色**：使用 `theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)'`，不使用 `theme.palette.divider`（暗色模式下几乎不可见）。
8. **i18n key 保留策略**：新增 `navSyncConfigurations`/`navTaskHistory` 但不删除旧的 `navSyncItems`/`navTasks`，因为 SettingsView.tsx 仍引用旧 key。
9. **Task History 新增 Dock 列**：当前 TaskHistoryView 无 dock 列，需新增列并从 `useConfig()` 获取 `docks` 数据解析 dock 名称，处理 `dock_id` 为 null 的情况。
10. **DockCenterView RepositoryModal 集成**：DockCenterView 当前不渲染 RepositoryModal，需新增 state 和组件渲染以支持 RepoTable 空状态内联打开。
11. **Dock kebab menu 在 DockList.tsx**：dock 列表项由 DockList.tsx 渲染（非 Sidebar.tsx），kebab 按钮修改在 DockList.tsx，Menu 状态保持在 Sidebar.tsx。
12. **Scheduler Switch**：使用 MUI `<Switch size="small" />`，保持 `handleToggleScheduler` 确认逻辑不变。
13. **/notifications 路由**：创建简单的 `NotificationPage` 组件，复用 NotificationDrawer 的通知列表逻辑。`useNotifications()` hook 在路由内可用（NotificationProvider 包裹所有路由）。
14. **面包屑**：使用 MUI `<Breadcrumbs>` + `<Link component={RouterLink}>` 组件，格式如 "Dashboard > [当前页面]"，放在 PageContainer 内 PageHeader 之前。
15. **不拆分为 Supervisor Change**：3 个变更有文件重叠，协调成本高于拆分收益，使用单个 Native Change + subagent 协调。

# 待解决问题

无阻塞问题。所有实现决策已确定。

# 验证预期

- `cd frontend && npm run build` 无错误
- `cd frontend && npm test` 通过
- `cargo fmt --check && cargo clippy -- -D warnings` 通过（不应受影响，纯前端改动）
- 视觉检查：所有页面标题一致、空状态图标一致、表格交互一致、导航顺序正确
