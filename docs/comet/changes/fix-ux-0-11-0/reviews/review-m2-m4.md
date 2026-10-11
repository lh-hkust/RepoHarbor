# UX Design Review — M2 & M4 Acceptance Criteria

> Reviewer: UX Design Review Agent  
> Date: 2026-10-10  
> Change: fix-ux-0-11-0  
> Scope: 21 items (A10-A19 M2, A23-A33 M4)

---

## Theme Reference (from `frontend/src/theme/index.ts`)

| Token | Light | Dark |
|-------|-------|------|
| Primary | `#5e6ad2` | `#5e6ad2` |
| Success | `#4cb782` | `#4cb782` |
| Error | `#e5484d` | `#e5484d` |
| Warning | `#f5a623` | `#f5a623` |
| Info | `#5e6ad2` (= primary) | `#5e6ad2` |
| Background | `#ffffff` | `#08090a` |
| Paper | `#fafafa` | `#0f0f10` |
| Text primary | `rgba(0,0,0,0.87)` | `rgba(255,255,255,0.87)` |
| Spacing base | 8px | 8px |
| Border radius | 6px | 6px |

---

## M2 Items (A10-A19)

### A10: DockBar 首次拖拽脉冲引导

**验收标准**: DockBar 在首次拖拽时显示脉冲动画引导（使用 framer-motion），通过 localStorage 记录已展示状态，2 秒后自动消失

**交互合理性**: 合理。首次拖拽时 DockBar 本身就是可见的（`!active` 为 false 时 DockBar 不渲染，但 `active` 存在时才渲染），脉冲动画在此期间引导用户注意底部 DockBar。但存在一个逻辑问题：DockBar 当前仅在 `!active` 时 `return null`（DockBar.tsx:91），即只在有活跃拖拽时显示。脉冲引导在拖拽开始时触发，时序正确。但 2 秒后动画消失，如果用户拖拽时间超过 2 秒，DockBar 仍然可见但无引导——这是可接受的，因为引导只需提示一次。

**视觉层级**: 脉冲动画的强度需要控制。建议使用 `boxShadow` 脉冲而非 `scale` 变化，避免在拖拽过程中渡口方块位置跳动影响拖拽精度。当前 DockBarItem 已有 `scale` 变化（isDragging/isOver），脉冲不应干扰这些状态。

**颜色体系**: 脉冲应使用 `primary.main`（#5e6ad2）的 alpha 值，与项目主题一致。

**响应式**: DockBar 仅在 `isDesktop`（md 以上）显示，小屏不涉及。

**MUI合规**: 使用 framer-motion 的 `animate` + `transition` 实现，符合项目现有模式（DockBar 已使用 framer-motion）。localStorage key 应与现有 `dockBarPromptShown` 分开，建议 `dockBarPulseShown`。

**可行性**: 可行。风险：脉冲动画与拖拽 scale 动画可能冲突，需确保脉冲只作用于 DockBar 容器或 overlay 层，不修改 DockBarItem 的 transform。

**建议**: 保持原方案，但脉冲效果作用于 DockBar 容器 boxShadow 而非子元素 scale，避免干扰拖拽。

**Mockup**: `mockups/mockup-A10-dockbar-pulse-guide.html`

---

### A11: RepoRow 拖拽手柄 hover + Tooltip + 48px

**验收标准**: RepoRow 拖拽手柄有 hover 效果和 Tooltip 提示，点击区域增大到 48px

**交互合理性**: 合理。拖拽手柄目前是 40px 宽的 `DragIndicator` 图标，无 hover 效果，用户难以发现可拖拽。增大到 48px 符合 Material Design 触摸目标最小值。Tooltip 提示"拖拽以移动仓库"是标准做法。

**视觉层级**: hover 效果应适度——颜色从 `text.disabled` 变为 `text.secondary` 或 `primary.main` 即可，不需要背景色变化（避免在表格行 hover 时产生双重 hover 效果）。当前 RepoRow 表格行已有 `&:hover: { backgroundColor: 'action.hover' }`。

**颜色体系**: hover 时图标颜色变化应使用 `primary.main` 或 `text.secondary`，与项目 DockListView 的 SortableDockRow 一致（`&:hover: { color: 'primary.main' }`）。

**响应式**: 48px 在小屏表格中可能偏大。当前 TableCell `padding="none"` + `width: 40`。改为 48px 需要同步更新 width。在 600px 屏幕上表格列较多，48px 可接受。

**MUI合规**: 使用 MUI `Tooltip` 包裹拖拽手柄区域。使用 `IconButton` 或 `Box` 设置 `width: 48, height: 48` 增大点击区域。注意：dnd-kit 的 `listeners` 需要绑定在可拖拽元素上，Tooltip 不能阻止事件传播。当前代码 `{...(draggable ? listeners : {})}` 绑定在 Box 上，Tooltip 包裹外层不影响。

**可行性**: 可行。低风险。

**建议**: 保持原方案。hover 效果仅改图标颜色，不加背景。

**Mockup**: not needed

---

### A12: DockListView 搜索支持 root_path 和 group_name

**验收标准**: DockListView 搜索支持 root_path 和 group_name，为 null 或空字符串时不导致搜索崩溃

**交互合理性**: 合理。扩展搜索范围提升发现性。用户可能记得路径但不记得名称。

**视觉层级**: 无视觉变化，纯逻辑修改。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 不涉及 MUI 组件变化。

**可行性**: 可行。当前代码 `d.name.toLowerCase().includes(lower)` 需扩展为 `d.name.toLowerCase().includes(lower) || (d.root_path || '').toLowerCase().includes(lower) || (d.group_name || '').toLowerCase().includes(lower)`。null 安全通过 `|| ''` 处理。低风险。

**建议**: 保持原方案。

**Mockup**: not needed

---

### A13: DockFormModal 名称唯一性校验

**验收标准**: DockFormModal 提交前检查名称唯一性（大小写不敏感，trim 空格），编辑模式排除自身名称，重名时禁用提交按钮并显示 FormHelperText 错误提示

**交互合理性**: 合理。前端校验提供即时反馈，避免提交后才发现重名。禁用提交按钮 + FormHelperText 是标准模式，与现有路径校验（pathStatus）一致。

**视觉层级**: FormHelperText 错误提示使用 `error` 色（#e5484d），与现有路径校验错误提示视觉一致。不会过于突兀。

**颜色体系**: `FormHelperText error` 使用 MUI `error.main`，与主题一致。

**响应式**: 不涉及。

**MUI合规**: 使用 `FormHelperText` 组件的 `error` prop，与现有路径校验模式一致。`submitDisabled` 条件中添加名称重名检查。需要从 `useConfig()` 获取 `docks` 列表进行校验。

**可行性**: 可行。需要 `useMemo` 计算名称是否重复。编辑模式排除 `editDock.id`。低风险。

**建议**: 保持原方案。校验逻辑：`const isDuplicate = docks.some(d => d.id !== editDock?.id && d.name.toLowerCase().trim() === dockName.toLowerCase().trim())`。

**Mockup**: not needed

---

### A14: DockListView 排序手柄 Tooltip 显示排序文案

**验收标准**: DockListView 排序手柄 Tooltip 显示排序相关文案

**交互合理性**: 合理。当前 Tooltip 已改为 `t('dragToReorder')`（DockListView.tsx:329），审计报告指出的问题是已修复状态。但 SortableDockRow 内部的 DragIndicator（line 118）没有 Tooltip，仅外层 SwapVert 图标有 Tooltip。

**视觉层级**: 适度。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 需要确认 SortableDockRow 的 DragIndicator 也包裹 Tooltip。当前仅外层 SwapVert 有 Tooltip。

**可行性**: 可行。已部分修复，需确认 SortableDockRow 的 DragIndicator 也有 Tooltip。

**建议**: 保持原方案，但需确认 SortableDockRow 内的 DragIndicator 也包裹 Tooltip。

**Mockup**: not needed

---

### A15: 拖拽激活距离全局统一为 8px

**验收标准**: 拖拽激活距离全局统一为 8px

**交互合理性**: 合理。统一激活距离避免用户困惑。当前 App.tsx 使用 8px，DockListView.tsx 使用 5px。8px 是合理的拖拽激活距离——太小容易误触，太大用户难以触发拖拽。

**视觉层级**: 不涉及视觉变化。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: dnd-kit `PointerSensor` 的 `activationConstraint: { distance: 8 }`。

**可行性**: 可行。修改 DockListView.tsx:209 的 `distance: 5` 为 `distance: 8`。低风险。

**建议**: 保持原方案。

**Mockup**: not needed

---

### A16: DockCenterView 存储统计获取失败处理

**验收标准**: DockCenterView 存储统计获取失败时记录 warn 级别日志（含 dockId），统计区域显示 '—'，不显示用户错误提示

**交互合理性**: 合理。存储统计是辅助信息，失败时不应打断用户操作。显示 '—' 是清晰的降级展示。

**视觉层级**: '—' 使用 `text.disabled` 色（当前 `total_size === 0` 时已使用 `text.disabled`），视觉层级适当——不抢眼但可见。

**颜色体系**: '—' 不使用特定颜色，跟随 Typography 默认色。

**响应式**: 不涉及。

**MUI合规**: 当前 `.catch(() => {})`（DockCenterView.tsx:133）需改为 `.catch((e) => { logger.warn('dock-center-view: failed to fetch storage stats', { dockId, error: e }); })`。统计区域 Chip 的 label 改为 `'—'`。

**可行性**: 可行。低风险。需要确保 `dockStorageStats` 为 null 时 Chip 显示 '—' 而非隐藏。

**建议**: 保持原方案。

**Mockup**: not needed

---

### A17: DockList 分组排序支持拖拽

**验收标准**: DockList 分组排序支持拖拽（使用 dnd-kit useSortable），拖拽手柄在 hover 时显示，保留上下移动按钮作为辅助

**交互合理性**: 合理。拖拽排序比上下按钮更直观，但保留按钮作为辅助对键盘用户和无障碍场景有价值。hover 显示手柄与现有 DockListDropItem 的 `.drag-handle` 模式一致。

**视觉层级**: 拖拽手柄在 hover 时 `opacity: 0 → 1`，与现有模式一致。拖拽中状态 `opacity: 0.5` + 虚线边框，视觉层级清晰。上下移动按钮也在 hover 时显示，与手柄一起出现可能造成按钮过多——建议手柄在左、移动按钮在右，视觉分离。

**颜色体系**: 拖拽中边框使用 `primary.main`，与 DockListView 的 SortableDockRow 一致。

**响应式**: 侧边栏宽度 240px，分组项内 drag handle + 名称 + 按钮 + badge 可能拥挤。在折叠状态（64px）下不显示分组拖拽，仅展开状态支持。

**MUI合规**: 使用 dnd-kit `useSortable` + `SortableContext` + `verticalListSortingStrategy`。与 DockListView 的模式一致。需要 `DndContext` 包裹分组列表。

**可行性**: 可行。中风险。当前 DockList 的分组排序通过 `handleMoveGroup` + `saveGroupOrder` 实现，改为 dnd-kit 需要重构分组排序逻辑。需要确保 `onDragEnd` 仍调用 `saveGroupOrder`。

**建议**: 保持原方案。注意：拖拽手柄和上下按钮同时 hover 显示时，确保手柄在左侧、按钮在右侧，避免视觉混乱。

**Mockup**: `mockups/mockup-A17-docklist-group-drag.html`

---

### A18: DockCenterView 渡口不存在的空状态

**验收标准**: DockCenterView 渡口不存在的空状态使用 EmptyState 组件，包含图标、标题、描述文案和"返回渡口列表"操作按钮

**交互合理性**: 合理。当前使用简单 Typography + Button（DockCenterView.tsx:912-918），改为 EmptyState 组件统一视觉模式，包含图标 + 标题 + 描述 + 操作按钮，与其他空状态一致。

**视觉层级**: EmptyState 使用 `py: 4` + 居中布局，视觉层级适当。图标 48px + h6 标题 + body2 描述，符合项目其他空状态。

**颜色体系**: 图标使用 `text.disabled`，与 DockListView 空状态一致。

**响应式**: 不涉及。

**MUI合规**: 使用 `EmptyState` 组件，传入 `icon`、`title`、`description`、`action` props。与 DockListView 的空状态模式一致。

**可行性**: 可行。低风险。直接替换 Typography + Button 为 EmptyState。

**建议**: 保持原方案。

**Mockup**: not needed

---

### A19: DockBar Tooltip 多行布局

**验收标准**: DockBar Tooltip 使用多行布局，每行一个属性（名称、存储大小、调度状态），调度状态用颜色区分（启用=success，禁用=error），设置 enterDelay=200

**交互合理性**: 合理。当前单行文本 `dock.name · formatSize(dock.total_size) · scheduler status` 信息密度高，难以快速扫描。多行布局每行一个属性，更易阅读。

**视觉层级**: 适度。Tooltip 本身是悬浮提示，不会干扰主界面。多行布局增加了 Tooltip 高度，但 Tooltip 是临时性的，可接受。

**颜色体系**: 调度状态使用 `success.main`（#4cb782）和 `error.main`（#e5484d），与项目 StatusDot 的 `synced`（success）和 `idle`（error-ish）一致。但注意：当前 DockList 的 StatusDot 使用 `synced` 表示调度启用，`idle` 表示禁用——idle 使用的是灰色（text.disabled）而非 error 色。建议禁用状态使用 `text.disabled` 或 `warning.main` 而非 `error.main`，因为"禁用"不是"错误"。

**响应式**: DockBar 仅在 md 以上显示，不涉及小屏。

**MUI合规**: MUI `Tooltip` 的 `title` 接受 ReactNode，可传入多行布局。使用 `Box` + `Typography` 组合。`enterDelay={200}` 是 MUI Tooltip 的标准 prop。

**可行性**: 可行。低风险。需要将 `tooltipText` 字符串改为 JSX 元素。

**建议**: 修改：调度状态"禁用"建议使用 `text.secondary` 或 `warning.main` 而非 `error.main`，因为禁用调度不是错误状态。或者如果坚持用颜色区分，启用=success、禁用=default（灰色）更合适。

**Mockup**: `mockups/mockup-A19-dockbar-tooltip-multiline.html`

---

## M4 Items (A23-A33)

### A23: 侧边栏折叠状态下功能按钮间距 ≥8px

**验收标准**: 侧边栏折叠状态下功能按钮间距≥8px

**交互合理性**: 合理。当前 `gap: 0.5`（=4px）过窄，按钮拥挤。增大到 `gap: 1`（=8px）符合 Material Design 间距标准。

**视觉层级**: 8px 间距在 64px 宽的折叠侧边栏中合适，按钮不会过于稀疏。

**颜色体系**: 不涉及。

**响应式**: 折叠状态下按钮垂直排列，8px 间距在所有屏幕尺寸下一致。

**MUI合规**: 修改 `gap: 0.5` 为 `gap: 1`（theme spacing 单位）。当前代码 Sidebar.tsx:298 `gap: 0.5`。

**可行性**: 可行。极低风险。

**建议**: 保持原方案。

**Mockup**: not needed

---

### A24: 侧边栏中屏展开/折叠状态刷新后保持

**验收标准**: 侧边栏中屏展开/折叠状态刷新后保持（localStorage 持久化）

**交互合理性**: 合理。用户在中屏（md-lg）手动展开侧边栏后刷新，期望保持展开状态。当前 `expanded` 状态（Sidebar.tsx:44 `useState(false)`）不持久化，刷新后回到折叠。

**视觉层级**: 不涉及视觉变化。

**颜色体系**: 不涉及。

**响应式**: 中屏（md-lg）专属逻辑，小屏使用 temporary Drawer 不涉及。

**MUI合规**: 使用 localStorage 持久化，与 `userCollapsed` 模式一致。

**可行性**: 可行。需要将 `expanded` 初始值从 `false` 改为从 localStorage 读取，并在 toggle 时写入。低风险。注意：`expanded` 和 `userCollapsed` 是两个独立状态——`expanded` 控制中屏临时展开，`userCollapsed` 控制用户手动折叠。需要区分 localStorage key，建议 `repoharbor:sidebar-expanded`。

**建议**: 保持原方案。注意区分 `expanded`（中屏临时展开）和 `userCollapsed`（用户手动折叠）两个状态的持久化。

**Mockup**: not needed

---

### A25: 小屏幕下主内容区域避让汉堡按钮

**验收标准**: 小屏幕下主内容区域添加 paddingLeft 避让汉堡按钮，汉堡按钮 z-index 不与 Dialog/Popover 冲突

**交互合理性**: 合理。当前汉堡按钮 `position: 'fixed', top: 8, left: 8, zIndex: theme.zIndex.drawer + 1`（Sidebar.tsx:428），会遮挡页面左上角内容。添加 paddingLeft 避让是标准做法。

**视觉层级**: paddingLeft 应等于汉堡按钮宽度 + 间距（约 48px + 8px = 56px），不宜过大以避免浪费小屏空间。

**颜色体系**: 不涉及。

**响应式**: 仅小屏（sm 以下）需要。中屏以上使用 permanent Drawer，无汉堡按钮。

**MUI合规**: 汉堡按钮 `zIndex: theme.zIndex.drawer + 1`（=1101）。MUI Dialog 默认 zIndex 为 `theme.zIndex.modal`（=1300），Popover 为 `theme.zIndex.popover`（=1200）。当前 1101 < 1200 < 1300，不冲突。但需验证：如果 Dialog/Popover 内有内容出现在左上角，汉堡按钮可能被遮挡——这是正确的行为（Dialog/Popover 应在上层）。

**可行性**: 可行。需要在 App.tsx 主内容区域添加 `paddingLeft: { xs: 7, sm: 0 }`（56px = 7 * 8px spacing）。低风险。

**建议**: 保持原方案。paddingLeft 建议使用 `{ xs: 7, sm: 0 }`（56px），与汉堡按钮位置 `left: 8` + 宽度 40px + 间距 8px 对齐。

**Mockup**: not needed

---

### A26: 侧边栏导航项 Badge

**验收标准**: 侧边栏导航项有活跃任务/同步状态 Badge，Badge 值为 0 时不显示，值过大时显示"99+"，折叠状态下 Badge 显示在图标右上角

**交互合理性**: 合理。Badge 提供全局状态感知，用户无需进入各页面即可了解活跃任务数。

**视觉层级**: Badge 使用 `error` 色（红色）表示活跃任务数，在导航项中较为显眼。需要注意：如果多个导航项同时有 Badge，可能造成视觉噪音。建议仅对"任务历史"和"同步配置"使用 Badge，其他项不显示。

**颜色体系**: `error` 色用于活跃任务数是合理的（需要用户关注）。但"同步中"状态如果也用 Badge，建议使用 `warning` 色（#f5a623）以区分。当前项目 `warning` 用于未保存标记（dirty dot），需确保不混淆。

**响应式**: 展开状态 Badge 在文字右侧，折叠状态 Badge 在图标右上角。折叠状态使用 `overlap="circular"` + `anchorOrigin={{ vertical: 'top', horizontal: 'right' }}`。

**MUI合规**: 使用 MUI `Badge` 组件。展开状态 `overlap="rectangular"`，折叠状态 `overlap="circular"`。`badgeContent={count > 99 ? '99+' : count}`。count === 0 时不渲染 Badge（条件渲染）。

**可行性**: 可行。中风险。需要从 ConfigContext 或 NotificationContext 获取各导航项的活跃任务数。当前 ConfigContext 未暴露这些数据，可能需要新增 API 或从现有数据推导。

**建议**: 修改：明确 Badge 数据来源。任务历史 Badge 可从 `api.listTasksFiltered({ status: 'running' })` 获取总数。同步配置 Badge 可从 sync items 的 `has_dirty_items` 推导。建议仅对"任务历史"显示活跃任务 Badge，"同步配置"显示 dirty items Badge。

**Mockup**: `mockups/mockup-A26-sidebar-badge.html`

---

### A27: ColorModeContext 添加文档注释

**验收标准**: ColorModeContext 添加文档注释说明其是 ConfigContext 的兼容性别名，建议新代码直接使用 useConfig

**交互合理性**: 不涉及交互。

**视觉层级**: 不涉及。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 不涉及 MUI 组件。

**可行性**: 可行。极低风险。在 `ColorModeContext.tsx` 添加 JSDoc 注释。

**建议**: 保持原方案。注释内容：`@deprecated Use `useConfig` from `ConfigContext` instead. This is a compatibility alias.`

**Mockup**: not needed

---

### A28: 路由级错误边界图标和空状态视觉

**验收标准**: 路由级错误边界有图标和空状态视觉（居中大图标 + 标题 + 描述 + 按钮），暗色模式下视觉正常

**交互合理性**: 合理。当前 routeLevel=true 使用 Alert 横条（ErrorBoundary.tsx:100-137），视觉层级低，不够醒目。改为居中空状态与非 routeLevel 模式一致，提供更好的错误恢复体验。

**视觉层级**: 64px 大图标 + h5 标题 + body2 描述 + 按钮组，视觉层级清晰。居中布局确保用户注意到错误状态。

**颜色体系**: 图标使用 `error.main`（#e5484d），暗色模式下 `error.main` 在深色背景上对比度足够。按钮使用 `primary` + `outlined`，与项目一致。

**响应式**: 居中布局在所有屏幕宽度下表现一致。小屏上按钮组可能需要垂直排列。

**MUI合规**: 当前 routeLevel 使用 `Alert`，改为 `Box` + `Typography` + `Button` 组合，与非 routeLevel 模式一致。可复用 ErrorFallback 的非 routeLevel 分支代码。使用 `useTheme` 获取 `background.default` 和 `text.primary` 确保暗色模式正常。

**可行性**: 可行。低风险。将 routeLevel 分支的 Alert 替换为与非 routeLevel 分支相同的居中布局。

**建议**: 保持原方案。建议 routeLevel 和非 routeLevel 使用相同的错误展示组件，仅 `Container` 包裹不同。

**Mockup**: `mockups/mockup-A28-error-boundary.html`

---

### A29: 错误边界重试计数反馈

**验收标准**: 错误边界重试有计数反馈（如"重试 1/3"），超过 MAX_RETRIES 后显示"已达到最大重试次数"并禁用重试按钮，路由变化时 retryCount 重置

**交互合理性**: 合理。计数反馈让用户了解剩余重试次数，避免无限重试。路由变化时重置计数是正确的——用户导航到新路由后应获得新的重试机会。

**视觉层级**: "重试 1/3" 使用小号徽章（caption + rgba 背景），视觉层级适度——不抢眼但可见。"已达到最大重试次数"使用 error 色文字，提示用户采取其他行动。

**颜色体系**: 计数徽章使用 `error.main` 的 rgba 12% 背景 + error 文字，与项目 `dangerSubtle` 一致。

**响应式**: 不涉及。

**MUI合规**: 当前 `retryCount` 在 state 中但未递增——`handleRetry`（ErrorBoundary.tsx:86-96）调用 `window.location.reload()` 而非递增计数。需要修改为：先递增 retryCount 并 resetError，如果 retryCount < MAX_RETRIES 则 resetError 重试，否则禁用按钮。路由变化时 `onResetError` 已调用（lines 56-61），但 `retryCount` 未重置——需要在 `resetError` 中同时重置 `retryCount: 0`。

**可行性**: 可行。中风险。当前 `handleRetry` 逻辑有缺陷——直接 reload 页面而非重置错误状态。需要重构为：1) 递增 retryCount；2) 调用 resetError 重置 hasError；3) 如果 retryCount >= MAX_RETRIES，禁用按钮。同时 `resetError` 需要重置 `retryCount: 0`。

**建议**: 修改：`resetError` 应同时重置 `retryCount: 0`。`handleRetry` 应先检查 `retryCount >= MAX_RETRIES`，如果是则不执行。否则递增 retryCount + resetError。按钮 disabled 条件添加 `retryCount >= MAX_RETRIES`。按钮文本改为 `{retryCount >= MAX_RETRIES ? t('maxRetriesReached') : `${t('retry')} (${retryCount + 1}/${MAX_RETRIES})`}`。

**Mockup**: `mockups/mockup-A28-error-boundary.html`（包含 A29 的重试计数状态）

---

### A30: EmptyState 组件支持垂直居中

**验收标准**: EmptyState 组件支持垂直居中（添加 fullHeight prop），不强制所有场景垂直居中

**交互合理性**: 合理。当前 EmptyState 使用 `py: 4`（32px 上下内边距），不填充容器高度。某些场景（如 DockCenterView 主体区域）需要垂直居中。`fullHeight` prop 提供可选的垂直居中，不破坏现有使用。

**视觉层级**: 垂直居中时 EmptyState 占满容器高度，视觉层级更突出。非垂直居中时保持当前行为。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 添加 `fullHeight?: boolean` prop。当 `fullHeight` 为 true 时，`sx={{ ..., minHeight: '100%', height: '100%' }}`。使用 `flex: 1` 在 flex 容器中填充。

**可行性**: 可行。极低风险。

**建议**: 保持原方案。

**Mockup**: not needed

---

### A31: PageHeader 标题使用 h1 语义标签

**验收标准**: PageHeader 标题使用 h1 语义标签

**交互合理性**: 不涉及交互变化。

**视觉层级**: 不涉及视觉变化——h1 和 h2 的视觉样式由主题 typography 配置决定，当前 h1 = 1.5rem/700，h2 = 1.25rem/600。改为 h1 后标题会稍大稍粗。需确认视觉变化是否可接受。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: MUI Typography `variant="h1"` 渲染为 `<h1>` 标签。语义正确，有利于 SEO 和无障碍。但需注意：每个页面只应有一个 h1。当前 PageHeader 在每个页面使用一次，符合此要求。但 DockCenterView 内部如果有多处标题，需确保不重复使用 h1。

**可行性**: 可行。极低风险。修改 `variant="h2"` 为 `variant="h1"`。

**建议**: 修改：确认 h1 的视觉样式（1.5rem/700）在 PageHeader 上下文中合适。如果太大，可在主题中调整 h1 的 fontSize 或在 PageHeader 上覆盖 `sx={{ fontSize: '1.25rem' }}`。但建议保持 h1 默认样式，因为页面标题应该是最显眼的。

**Mockup**: not needed

---

### A32: Breadcrumbs 组件在所有页面统一使用

**验收标准**: Breadcrumbs 组件在所有页面统一使用（DashboardView 不需要，FolderPickerModal 内的路径导航不在范围内）

**交互合理性**: 合理。统一使用 Breadcrumbs 组件确保一致的面包屑导航体验。当前部分页面直接使用 MUI Breadcrumbs（如 DockCenterView、RepositoryView、TaskHistoryView、SyncItemManagementView、StorageStatsView），而非统一的 Breadcrumbs 组件。

**视觉层级**: 不涉及视觉变化（Breadcrumbs 组件与 MUI Breadcrumbs 视觉一致）。

**颜色体系**: 不涉及。

**响应式**: Breadcrumbs 组件设置 `maxItems={8}`，在窄屏下会自动折叠。

**MUI合规**: 统一使用 Breadcrumbs 组件（`frontend/src/components/Breadcrumbs.tsx`），传入 `BreadcrumbItem[]` 数组。DashboardView 不需要面包屑（首页）。FolderPickerModal 内的路径导航不在范围内。

**可行性**: 可行。低风险。需要将各页面直接使用 MUI Breadcrumbs 的地方替换为 Breadcrumbs 组件。

**建议**: 保持原方案。需检查的页面：DockCenterView（使用 MUI Breadcrumbs）、RepositoryView、TaskHistoryView、SyncItemManagementView、StorageStatsView。

**Mockup**: not needed

---

### A33: 设置页 Tab scrollable

**验收标准**: 设置页 Tab 使用 variant="scrollable" + scrollButtons="auto"，移除外层 Box 的 overflowX

**交互合理性**: 合理。当前外层 Box `overflowX: 'auto'`（SettingsView.tsx:1281）使用浏览器原生滚动条，样式不统一。MUI `variant="scrollable"` + `scrollButtons="auto"` 提供统一样式的左右滚动按钮，在 Tab 宽度超出容器时自动出现。

**视觉层级**: 滚动按钮使用 MUI TabScrollButton 组件，样式与主题一致。当前仅 4 个 Tab，在宽屏下不会出现滚动按钮。但未来增加 Tab 时可前向兼容。

**颜色体系**: 滚动按钮使用 `text.secondary` 色，hover 时背景 `action.hover`，与主题一致。

**响应式**: 在 400px 宽屏下，4 个 Tab（每个约 80-100px）总宽约 320-400px，可能刚好溢出。scrollable 模式会自动出现右侧滚动按钮。

**MUI合规**: `<Tabs variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile>`。移除外层 Box 的 `overflowX: 'auto'`，仅保留 `borderBottom: 1, borderColor: 'divider'`。`allowScrollButtonsMobile` 确保移动端也显示滚动按钮（默认仅桌面端）。

**可行性**: 可行。极低风险。修改 SettingsView.tsx:1281-1293 的 Box + Tabs。

**建议**: 保持原方案。添加 `allowScrollButtonsMobile` prop 确保移动端兼容。

**Mockup**: `mockups/mockup-A33-settings-tab-scrollable.html`

---

## Cross-cutting Concerns

### 1. 颜色使用一致性
- **调度状态颜色**：A19 提议禁用=error（红），但项目中 DockList 的 StatusDot 使用 `idle`（灰色）表示禁用。建议统一：启用=success，禁用=default（灰色），而非 error。
- **Badge 颜色**：A26 提议活跃任务用 error（红），同步中用 warning（橙）。需确保与现有 dirty dot（warning 色）不混淆。

### 2. 间距单位
- 所有修改应使用 theme spacing 单位（如 `gap: 1` = 8px），不使用硬编码 px 值。A23 的 `gap: 0.5 → 1` 是正确的。

### 3. localStorage Key 命名
- A10: `dockBarPulseShown`（新）
- A24: `repoharbor:sidebar-expanded`（新，区分于 `repoharbor:sidebar-collapsed`）
- 现有: `dockBarPromptShown`、`repoharbor:sidebar-collapsed`、`dockDragCoachmarkShown`、`dockGroupOrder`
- 建议统一前缀：所有 key 使用 `repoharbor:` 前缀或都不用，当前混合使用。

### 4. 拖拽激活距离
- A15 统一为 8px。需检查所有 `PointerSensor` 使用处：App.tsx（8px ✓）、DockListView.tsx（5px → 8px）、DockList.tsx（A17 新增，应使用 8px）。

### 5. ErrorBoundary 逻辑
- A28+A29 需要一起实现：routeLevel 视觉改版 + retryCount 逻辑修复。当前 `handleRetry` 直接 reload 页面，不递增计数。需重构为组件内重试 + 计数递增。

---

## Summary

| Status | Count | Items |
|--------|-------|-------|
| OK as-is | 14 | A11, A12, A13, A14, A15, A16, A18, A23, A24, A27, A30, A31, A32, A33 |
| Needs modification | 5 | A10 (脉冲作用于容器非子元素), A17 (手柄与按钮视觉分离), A19 (禁用色改 default/warning 非 error), A26 (明确数据来源), A29 (重构 retryCount 逻辑) |
| Needs discussion | 2 | A25 (paddingLeft 值确认), A28 (routeLevel 与非 routeLevel 是否统一组件) |

### Mockup Files Created
1. `mockups/mockup-A10-dockbar-pulse-guide.html`
2. `mockups/mockup-A17-docklist-group-drag.html`
3. `mockups/mockup-A19-dockbar-tooltip-multiline.html`
4. `mockups/mockup-A26-sidebar-badge.html`
5. `mockups/mockup-A28-error-boundary.html`（包含 A29 重试计数状态）
6. `mockups/mockup-A33-settings-tab-scrollable.html`
