# 目标

升级侧边栏、调度器交互、导航架构和渡口栏，使其具备完整的反馈机制、视觉一致性、键盘快捷键和 macOS 风格渡口栏。解决审计报告中 51 个步骤（4-A~4-YY），覆盖八个任务层：概念清晰化、调度器 UX 修复、拖放交互修复、视觉一致性、键盘与工具修复、导航架构重构、渡口栏阶段 1、渡口栏阶段 2。

# 范围

## Source coverage

来源文件：`D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\dock-management-audit-report.md` WS-4 章节（行 1261-1332），含 51 个步骤（4-A~4-YY）。

| 来源条目与位置 | 读取状态 | 需要保留的内容 | Spec 位置 | 验收 ID | 覆盖状态 | 理由或替代关系 |
|---|---|---|---|---|---|---|
| 4-A: 统一 zh-CN 翻译为"渡口"（与 WS-2 步骤 2-A 协调） | complete | 检查并补全 zh-CN 中残留的"Dock"翻译 | specs/sidebar-navigation/spec.md §概念清晰化 | A1 | covered | WS-2 已完成大部分，需检查补全 |
| 4-B: 侧边栏"渡口"标题添加 Tooltip 说明 | complete | 渡口标题 Tooltip 解释概念 | specs/sidebar-navigation/spec.md §概念清晰化 | A2 | covered | 当前有效需求 |
| 4-C: 侧边栏 dock 项目添加存储大小和调度器指示器 | complete | dock 项显示存储大小和调度状态 | specs/sidebar-navigation/spec.md §概念清晰化 | A3 | covered | 当前有效需求 |
| 4-D: 空状态使用共享 EmptyState 组件 + 默认图标 | complete | 用 EmptyState 替代内联 dashed box | specs/sidebar-navigation/spec.md §概念清晰化 | A4 | covered | 共享组件已存在 |
| 4-E: 侧边栏调度器切换改为可识别 Switch 控件 + 可见标签 | complete | MUI Switch + 标签替代 dot+ListItemButton | specs/sidebar-navigation/spec.md §调度器UX | A5 | covered | 当前为 dot+ListItemButton |
| 4-F: SettingsView 每 dock 调度器开关添加可见标签 | complete | SettingsView 调度器开关标签 | specs/sidebar-navigation/spec.md §调度器UX | A6 | covered | 协调 WS-2，WS-2 已完成需检查 |
| 4-G: 调度器禁用时显示确认对话框警告运行任务 | complete | 禁用调度器前确认运行中任务 | specs/sidebar-navigation/spec.md §调度器UX | A7 | covered | FOOL-014 |
| 4-H: 调度器切换添加成功/错误 toast | complete | toggleScheduler 成功/失败 toast | specs/sidebar-navigation/spec.md §调度器UX | A8 | covered | FBR-007，WS-3 标记为 background |
| 4-I: SettingsView 高级标签页调度器切换添加 try/catch + 回退 | complete | SettingsView 调度器切换错误处理 | specs/sidebar-navigation/spec.md §调度器UX | A9 | covered | FBR-014，协调 WS-2 |
| 4-J: 拖放前显示确认对话框 + 检查路径冲突 | complete | 拖放前确认和路径冲突检查 | specs/sidebar-navigation/spec.md §拖放交互 | A10 | covered | FOOL-007，依赖 WS-1 DnD API |
| 4-K: 拖放添加成功/失败 toast | complete | 拖放成功/失败 toast | specs/sidebar-navigation/spec.md §拖放交互 | A11 | covered | FBR-008，WS-3 标记为 background |
| 4-L: 拖放添加可发现性提示（拖动手柄或工具提示） | complete | 拖放可发现性提示 | specs/sidebar-navigation/spec.md §拖放交互 | A12 | covered | INT-010 |
| 4-M: 标准化图标风格为 Outlined | complete | 所有图标统一 Outlined | specs/sidebar-navigation/spec.md §视觉一致性 | A13 | covered | 当前已大部分 Outlined |
| 4-N: 主题模式切换使用 MUI 图标 | complete | 用 MUI 图标替代文字符号 ☀/☾ | specs/sidebar-navigation/spec.md §视觉一致性 | A14 | covered | 当前为文字符号 |
| 4-O: 侧边栏 dock 项目展开模式添加图标 | complete | 展开模式 dock 项添加图标 | specs/sidebar-navigation/spec.md §视觉一致性 | A15 | covered | VIS-017 |
| 4-P: 标准化水平内边距 | complete | 统一水平内边距 | specs/sidebar-navigation/spec.md §视觉一致性 | A16 | covered | VIS-001 |
| 4-Q: dock 名称使用 subtitle1 而非 h5 | complete | dock 名称排版变体 | specs/sidebar-navigation/spec.md §视觉一致性 | A17 | covered | VIS-007，协调 WS-2 |
| 4-R: "Add Sync Item" 按钮使用 AddIcon | complete | AddIcon 替代 "+" 文字 | specs/sidebar-navigation/spec.md §视觉一致性 | A18 | covered | VIS-008，协调 WS-3 |
| 4-S: 删除模态框间加载状态统一 | complete | 删除模态框加载状态一致 | specs/sidebar-navigation/spec.md §视觉一致性 | A19 | covered | VIS-013，WS-2 已部分修复 |
| 4-T: 模态框 maxWidth 标准化 | complete | 模态框 maxWidth 统一 | specs/sidebar-navigation/spec.md §视觉一致性 | A20 | covered | VIS-020，协调 WS-2 |
| 4-U: DockEditPreviewModal 警告使用 MUI 图标 | complete | 警告用 MUI 图标替代文字 | specs/sidebar-navigation/spec.md §视觉一致性 | A21 | covered | VIS-019，协调 WS-2 |
| 4-V: 命名策略使用 fontMono 排版 | complete | 命名策略用 fontMono | specs/sidebar-navigation/spec.md §视觉一致性 | A22 | covered | VIS-016，协调 WS-2 |
| 4-W: SettingsView maxWidth 约束统一 | complete | SettingsView maxWidth 统一 | specs/sidebar-navigation/spec.md §视觉一致性 | A23 | covered | VIS-009，协调 WS-2 |
| 4-X: DockEditPreviewModal 硬编码字体大小改用主题变体 | complete | 硬编码字体改主题变体 | specs/sidebar-navigation/spec.md §视觉一致性 | A24 | covered | VIS-010，协调 WS-2 |
| 4-Y: AddSyncItemModal 手动标签改用 FormField | complete | 用 FormField 替代手动标签 | specs/sidebar-navigation/spec.md §视觉一致性 | A25 | covered | VIS-015，协调 WS-2 |
| 4-Z: 添加 dock 操作键盘快捷键 | complete | dock 操作键盘快捷键 | specs/sidebar-navigation/spec.md §键盘与工具 | A26 | covered | INT-015 |
| 4-AA: FolderPickerModal 添加"上一级"按钮 + 面包屑 + 驱动器选择 | complete | 文件夹选择器导航增强 | specs/sidebar-navigation/spec.md §键盘与工具 | A27 | covered | INT-014 |
| 4-BB: FolderPickerModal alert() 替换为 toast | complete | alert() 替换为 toast | specs/sidebar-navigation/spec.md §键盘与工具 | A28 | covered | INT-020 |
| 4-CC: ConnectionBanner 重连不自动折叠 | complete | 重连时 banner 不自动折叠 | specs/sidebar-navigation/spec.md §键盘与工具 | A29 | covered | FBR-010 |
| 4-DD: 显示计划同步"下次运行"时间 | complete | sync item 显示下次运行时间 | specs/sidebar-navigation/spec.md §键盘与工具 | A30 | covered | FBR-011，协调 WS-3 |
| 4-EE: NotificationContext 轮询失败显示通知 | complete | 轮询失败显示用户通知 | specs/sidebar-navigation/spec.md §键盘与工具 | A31 | covered | FBR-019，WS-3 标记为 background |
| 4-FF: 新增 /docks 路由 + DockListView 组件 | complete | 全页渡口列表（可搜索、可排序） | specs/sidebar-navigation/spec.md §导航架构 | A32 | covered | IAM-001/002，依赖 WS-3 |
| 4-GG: 侧边栏 dock 项目添加上下文菜单 | complete | 右键菜单（编辑、删除、切换调度器） | specs/sidebar-navigation/spec.md §导航架构 | A33 | covered | IAM-008 |
| 4-HH: Settings 标签页顺序调整 | complete | Docks 移到第一或第二 | specs/sidebar-navigation/spec.md §导航架构 | A34 | covered | IAM-018，协调 WS-2 |
| 4-II: 侧边栏分组管理增强 | complete | 分组重新排序、重命名 | specs/sidebar-navigation/spec.md §导航架构 | A35 | covered | IAM-012 |
| 4-JJ: 拖放"Move to Dock"添加 with-files 选项提示 | complete | 拖放时提示 with-files 选项 | specs/sidebar-navigation/spec.md §导航架构 | A36 | covered | IAM-017 |
| 4-KK: 重构 Sidebar.tsx 提取渡口列表为独立 DockList 组件 | complete | 纯重构，提取 DockList | specs/sidebar-navigation/spec.md §渡口栏阶段1 | A37 | covered | VIS-023 |
| 4-LL: 新增 DockBar 组件（底部悬浮，紧凑模式 ~56px） | complete | position:fixed 底部悬浮 DockBar | specs/sidebar-navigation/spec.md §渡口栏阶段1 | A38 | covered | VIS-024/027 |
| 4-MM: 拖拽开始时动画展开到 ~25% 屏高 | complete | 拖拽展开动画 | specs/sidebar-navigation/spec.md §渡口栏阶段1 | A39 | covered | VIS-027 |
| 4-NN: 首字符图标 + 颜色哈希 + Tooltip | complete | 首字符图标和颜色哈希 | specs/sidebar-navigation/spec.md §渡口栏阶段1 | A40 | covered | VIS-025 |
| 4-OO: 自定义拖拽图像（setDragImage） | complete | 自定义拖拽预览图像 | specs/sidebar-navigation/spec.md §渡口栏阶段1 | A41 | covered | VIS-033 |
| 4-PP: 桌面仅显示（md 及以上），移动端保持侧边栏 | complete | 响应式：桌面 DockBar，移动侧边栏 | specs/sidebar-navigation/spec.md §渡口栏阶段1 | A42 | covered | VIS-026 |
| 4-QQ: 分组分隔线 + 溢出"..."搜索 Popover | complete | 分组分隔和溢出搜索 | specs/sidebar-navigation/spec.md §渡口栏阶段1 | A43 | covered | VIS-028/031 |
| 4-RR: 安装 @dnd-kit/core + framer-motion | complete | 新增依赖 | specs/sidebar-navigation/spec.md §渡口栏阶段2 | A44 | covered | VIS-021/022 |
| 4-SS: 替换 HTML5 DnD 为 @dnd-kit | complete | @dnd-kit 实时坐标跟踪 + 碰撞检测 | specs/sidebar-navigation/spec.md §渡口栏阶段2 | A45 | covered | VIS-021 |
| 4-TT: framer-motion 实现放大效果 + 磁性吸附 | complete | 放大效果和磁性吸附 | specs/sidebar-navigation/spec.md §渡口栏阶段2 | A46 | covered | VIS-022 |
| 4-UU: DragOverlay 自定义拖拽预览卡片 | complete | 拖拽预览卡片 | specs/sidebar-navigation/spec.md §渡口栏阶段2 | A47 | covered | VIS-033 |
| 4-VV: backdrop-filter: blur(20px) 毛玻璃效果 | complete | 毛玻璃效果 | specs/sidebar-navigation/spec.md §渡口栏阶段2 | A48 | covered | VIS-034 |
| 4-WW: 功能开关（"使用渡口栏" vs "使用侧边栏渡口列表"） | complete | 用户可切换渡口栏/侧边栏 | specs/sidebar-navigation/spec.md §渡口栏阶段2 | A49 | covered | VIS-032，协调 WS-2 |
| 4-XX: 响应式：大屏完整放大、中屏紧凑、小屏保持侧边栏 | complete | 三级响应式 | specs/sidebar-navigation/spec.md §渡口栏阶段2 | A50 | covered | VIS-026 |
| 4-YY: 自动滚动 + 溢出搜索 | complete | 自动滚动和溢出搜索 | specs/sidebar-navigation/spec.md §渡口栏阶段2 | A51 | covered | VIS-031 |

# 非目标

- 后端 API 变更（WS-1 已冻结 API 契约）
- DockCenterView 批量操作和交互修复（WS-3 负责）
- 新增后端批量端点
- 调度器核心逻辑变更
- SyncItemManagementView 重构（仅复用其模式）
- DockCenterView 内部交互修复（WS-3 范围）
- 渡口栏阶段 2 在阶段 1 验证前实施

# 验收示例

- A1: `frontend/src/i18n.ts` 的 zh-CN 翻译对象中，所有 value 字符串中的 "Dock" 替换为"渡口"；WS-2 已完成大部分，需检查补全残留项
- A2: 侧边栏"渡口"区域标题旁显示 `InfoOutlined` 小图标，hover 时显示 MUI Tooltip，解释渡口概念（如"渡口是同步仓库的容器"）
- A3: 侧边栏每个 dock 项名称右侧显示 `StatusDot` 调度器指示器（6px，启用绿色/禁用灰色）；存储大小通过 hover Tooltip 显示（不在侧边栏直接显示）
- A4: 侧边栏无 dock 时，使用共享 `EmptyState` 组件（紧凑变体 `py: 2`），含默认图标和"添加渡口"操作按钮（点击打开创建渡口对话框）
- A5: 侧边栏调度器切换使用 MUI `Switch` 控件（受控模式，非 dot+ListItemButton），带可见标签"调度器"；禁用前先弹确认对话框，确认后才切换，避免弹回动画
- A6: SettingsView 中每 dock 的调度器开关有可见标签
- A7: 调度器从启用切换为禁用且运行中任务 N > 0 时（通过 `api.listTasksFiltered({ dock_id, status: 'running' })` 获取），弹出确认对话框警告"N 个运行中任务将被暂停"；N = 0 时直接禁用
- A8: 调度器切换成功时显示 success toast（3000ms）；失败时显示 error toast（6000ms）含"重试"按钮
- A9: SettingsView 高级标签页调度器切换有 try/catch 错误处理和回退逻辑
- A10: 拖放 repo 到 dock 时，无路径冲突则直接移动 + 成功 toast 带"撤销"按钮；有冲突则显示确认对话框让用户选择"跳过"/"覆盖"/"取消"
- A11: 拖放成功时显示 toast"已移动 N 个同步项到 [渡口名]"带"撤销"按钮；失败时显示 error toast
- A12: dock 项 hover 时左侧显示 `DragIndicatorOutlined` 拖动手柄图标（opacity 0→1），首次使用显示 coachmark"拖拽渡口可重新排序"
- A13: 侧边栏内容/导航图标统一 Outlined 风格；UI 框架控件图标（Menu、Chevron、ExpandLess、MoreHoriz）保持 Filled
- A14: 主题模式切换使用 MUI 图标（DarkModeOutlined/LightModeOutlined），非文字符号 ☀/☾
- A15: 侧边栏展开模式 dock 项前添加图标（StorageOutlined）
- A16: 侧边栏水平内边距统一（nav items、dock items、group headers，16px）
- A17: dock 名称从当前 `body2`（0.8125rem/400）升级为 `subtitle1`（0.9375rem/600），使名称更突出
- A18: "Add Sync Item" 按钮使用 `AddOutlined` 图标（非 "+" 文字）
- A19: 所有删除模态框（ConfirmDeleteModal、DockDeleteConfirmModal）加载状态一致使用 `CircularProgress`
- A20: 模态框 `maxWidth` 统一：小型确认 `sm`（600px），中型表单 `md`（900px），FolderPickerModal 使用 `md`
- A21: DockEditPreviewModal 警告使用 MUI `WarningOutlined` 图标（非文字"⚠"）
- A22: 命名策略预览使用 `variant="fontMono"` 排版（非硬编码 `fontFamily: 'monospace'`）
- A23: SettingsView `maxWidth` 约束统一
- A24: DockEditPreviewModal 硬编码字体大小改用主题排版变体
- A25: AddSyncItemModal 手动标签改用共享 `FormField` 组件
- A26: 添加 `g` + `k` 键盘快捷键导航到渡口列表（`g`+`d` 已被 dashboard 占用），快捷键帮助对话框中列出
- A27: FolderPickerModal 使用 MUI `Breadcrumbs` + `ArrowUpwardOutlined` 按钮 + `Select` 驱动器选择（仅 Windows），macOS/Linux 不显示驱动器
- A28: FolderPickerModal 中 `alert()` 替换为 toast 通知
- A29: ConnectionBanner 重连时不自动折叠，添加手动关闭按钮（折叠为底部小指示器），超 30 秒显示"重试"按钮
- A30: sync item 从 `sync_frequency` + `last_synced_at` 客户端计算"下次运行: [本地时间]"（无 `next_run` 后端字段，局限性：不考虑调度器暂停）
- A31: 轮询失败显示单个 banner 通知（非 toast），60 秒内不重复；恢复后显示 success toast
- A32: 新增 `/docks` 路由，`DockListView` 卡片网格布局，搜索框 + 排序（名称/大小/调度器）+ 每页 20 项 + 空状态 EmptyState
- A33: dock 项 hover 显示 `MoreHorizOutlined` 操作按钮 + 右键快捷方式，打开同一菜单（编辑、删除、切换调度器）
- A34: Settings 标签页顺序调整，Docks 移到第一或第二位
- A35: 分组支持拖放/箭头重新排序（通过 `PUT /settings/group_order` 持久化）和双击/菜单重命名
- A36: 拖放检测到路径冲突时，确认对话框中显示 with-files 选项提示；无冲突时不显示对话框
- A37: 从 Sidebar.tsx 提取渡口列表为独立 `DockList` 组件（纯重构，行为不变），先于 DockBar 构建
- A38: 新增 `DockBar` 组件，`position: fixed` 底部悬浮，紧凑 ~56px 高，`<main>` 加 `padding-bottom: 72px`
- A39: DockBar 支持 hover 500ms 展开 + 拖拽展开 + 点击展开按钮，展开到 ~25% 屏高
- A40: DockBar dock 项显示首字符图标（重复时用前两字符/`StorageOutlined` 回退）+ HSL 颜色哈希（L≤45%, S≥40%，WCAG AA）+ Tooltip
- A41: DockBar 拖拽使用 `setDragImage` 自定义拖拽图像（阶段 1 一次性代码）
- A42: DockBar 仅在 `md`（960px+）显示，移动端保持侧边栏；屏幕尺寸优先于用户偏好
- A43: DockBar 分组显示分隔线，溢出显示 `SearchOutlined` 按钮（带 Tooltip"搜索渡口"），展开模式顶部有可见搜索框
- A44: 安装 `@dnd-kit/core` 和 `framer-motion` 依赖（兼容 React 18，gzipped ~45KB）
- A45: 替换 HTML5 DnD 为 `@dnd-kit`，迁移范围含 DockBar、Sidebar/DockList 和 RepositoryView（拖拽源）
- A46: `framer-motion` 实现 DockBar 放大效果 + 磁性吸附
- A47: `DragOverlay` 自定义拖拽预览卡片（含 dock 名称、图标、存储大小）
- A48: DockBar 仅展开状态使用 `backdrop-filter: blur(20px)`；紧凑状态用纯色背景；提供 `@supports` 回退
- A49: SettingsView 功能开关 + 首次 `lg` 屏幕一次性"试试渡口栏"Snackbar 提示
- A50: DockBar 三级响应式：lg(1280+)=完整放大+标签+毛玻璃，md(960-1279)=紧凑无标签无毛玻璃，<md=侧边栏
- A51: DockBar 支持自动滚动（@dnd-kit 内置）和溢出搜索（`SearchOutlined` Popover）

# 约束与不变量

- 必须使用 MUI 组件库（Switch, Tooltip, Menu, Popover, Dialog, CircularProgress, Checkbox）
- 必须使用共享组件（EmptyState, PageHeader, FormField, StatusDot）——已存在于 `components/shared/`
- 必须使用 `logger` 工具（`frontend/src/utils/logger.ts`），不使用 `console.*`
- 必须使用 toast 通知，不使用 `alert()`
- 必须使用 `ConfigContext` 和 `NotificationContext` 进行状态管理
- i18n 键必须添加到 `frontend/src/i18n.ts` 的 en 和 zh-CN 两个语言
- 前端构建必须通过：`cd frontend && npm run build`
- 前端测试必须通过：`cd frontend && npm test`
- 不修改后端 API 或数据库 schema
- 渡口栏阶段 2（4-RR~4-YY）依赖阶段 1 验证通过后实施
- 导航架构重构（4-FF~4-JJ）依赖 WS-3 DockCenterView 结构稳定
- 拖放交互修复（4-J~4-L）依赖 WS-1 DnD 安全 API
- 批量操作使用 `Promise.all` 遍历单 item API（沿用 WS-3 决策）
- `@dnd-kit/core` 和 `framer-motion` 仅在渡口栏阶段 2 引入
- DockBar 颜色哈希使用 HSL 色彩空间，L≤45%, S≥40%，保证白色文字 WCAG AA 对比度 ≥4.5:1
- DockBar 毛玻璃效果仅在展开状态使用，紧凑状态用纯色背景，提供 `@supports not (backdrop-filter)` 回退
- 轮询失败通知使用 banner（非 toast），60 秒 debounce 避免通知风暴
- 拖放确认对话框仅在检测到路径冲突时显示，无冲突直接移动 + undo toast
- 调度器 Switch 使用受控模式，禁用前先弹对话框，避免弹回动画
- `g`+`d` 已被 dashboard 占用，渡口快捷键使用 `g`+`k`
- `next_run` 无后端字段，客户端从 `sync_frequency` + `last_synced_at` 计算
- @dnd-kit 迁移范围含 RepositoryView（拖拽源），非仅 Sidebar/DockBar
- DockBar 激活时 `<main>` 添加 `padding-bottom: 72px` 防止内容遮挡

# 决策

- D1: 保留 WS-2 已完成的 zh-CN"渡口"翻译，4-A 仅检查补全残留项
- D2: 调度器切换从 dot+ListItemButton 改为 MUI Switch + 标签
- D3: 拖放前确认对话框复用 WS-2 的路径冲突检测逻辑
- D4: 渡口栏分两阶段实施：阶段 1 使用 HTML5 DnD（验证概念），阶段 2 使用 @dnd-kit + framer-motion（完整 macOS 风格）
- D5: 从 Sidebar.tsx 提取 DockList 组件（纯重构），DockBar 作为独立新组件
- D6: DockBar 仅桌面显示（md+），移动端保持侧边栏渡口列表
- D7: 功能开关默认使用侧边栏，用户可在 Settings 中切换为渡口栏
- D8: 4-F/4-I/4-Q~4-Y 中标注"协调 WS-2"的步骤，WS-2 已完成，需检查是否已部分实现
- D9: 拖放确认改为仅冲突时弹对话框（非每次），无冲突直接移动 + undo toast（modern undo 模式）
- D10: 调度器 Switch 使用受控模式，禁用前先弹对话框确认，避免 Switch 弹回动画
- D11: `g`+`k` 作为渡口快捷键（`g`+`d` 已被 dashboard 占用）
- D12: `next_run` 客户端计算（从 `sync_frequency` + `last_synced_at`），spec 注明局限性
- D13: 轮询失败用 banner（非 toast）+ 60 秒 debounce，避免通知风暴
- D14: 侧边栏仅显示 `StatusDot` 调度器指示器，存储大小放 Tooltip（240px 宽度不足）
- D15: DockBar 颜色哈希约束 HSL L≤45%/S≥40% 保证 WCAG AA 对比度
- D16: DockBar 毛玻璃仅展开状态使用，紧凑状态纯色背景，提供 `@supports` 回退
- D17: @dnd-kit 迁移范围含 RepositoryView（拖拽源），跨组件 DnD 变更
- D18: DockBar 展开触发方式：hover 500ms + 拖拽 + 点击按钮（非仅拖拽）
- D19: UI 框架控件图标（Menu/Chevron/ExpandLess/MoreHoriz）保持 Filled，仅内容/导航图标 Outlined

# 待解决问题

（无阻塞问题。所有需求来自审计报告 WS-4 章节，已完整读取并映射。阶段 6-8 依赖 WS-3 完成，阶段 3 依赖 WS-1 DnD API，将在 Build 阶段按依赖顺序处理。）

# 验证预期

- `cd frontend && npm run build` 通过，无 TypeScript 或构建错误
- `cd frontend && npm test` 通过，无测试失败
- 浏览器手动验证：调度器 toast、拖放确认、视觉一致性、键盘快捷键、渡口栏
- 验收项 A1-A51 全部通过
