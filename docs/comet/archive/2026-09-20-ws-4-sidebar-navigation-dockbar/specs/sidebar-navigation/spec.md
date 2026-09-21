# 侧边栏导航与渡口栏规格

## §1 概念清晰化

### i18n "渡口" 统一

`frontend/src/i18n.ts` 的 zh-CN 翻译对象中，所有面向用户的字符串使用"渡口"替代"Dock"。WS-2 已完成大部分翻译（95 处已替换），本 change 检查并补全残留项。en 翻译保持"Dock"不变。

### Scenario: zh-CN 翻译中无残留 "Dock" (A1)

当检查 `frontend/src/i18n.ts` 的 zh-CN 翻译对象时
则所有面向用户的 value 字符串中不包含未翻译的"Dock"（专有名词 DockBar 组件名除外），均使用"渡口"。

### 渡口标题 Tooltip 与可见提示

侧边栏"渡口"区域标题旁添加 `InfoOutlined` 小图标（`fontSize: 14, color: 'text.disabled'`），包裹在 MUI `Tooltip` 中。Tooltip 内容使用 i18n 键 `dockConceptExplainer`（en: "A dock is a container for sync repositories", zh-CN: "渡口是同步仓库的容器"），双语。可见的 `InfoOutlined` 图标提供交互暗示，解决纯 hover Tooltip 不可发现问题。

### Scenario: 渡口标题 Tooltip 显示概念说明 (A2)

当用户将鼠标悬停在侧边栏"渡口"区域标题（含 `InfoOutlined` 图标）上时
则显示 MUI Tooltip，说明渡口概念。

### dock 项调度器指示器

侧边栏每个 dock 项在名称右侧显示调度器指示器：使用共享 `StatusDot` 组件（6px，`small` 尺寸），颜色映射启用（`success`/绿色）/禁用（`idle`/灰色）。不在侧边栏显示存储大小（240px 宽度不足）。存储大小通过 dock 项 Tooltip 在 hover 时显示（如"2.3 GB · 调度器已启用"），数据从 `DockListItem.total_size`（已存在）获取。

### Scenario: dock 项显示调度器指示器 (A3)

当侧边栏渲染 dock 项时
则每项名称右侧显示 `StatusDot` 调度器指示器（6px，启用绿色/禁用灰色），hover Tooltip 显示存储大小和调度器状态。

### 空状态使用共享 EmptyState 组件

侧边栏无 dock 时，使用 `frontend/src/components/shared/EmptyState.tsx` 组件（非内联 dashed box），含默认图标（`InboxOutlined`）、标题（"暂无渡口"）、描述（"创建渡口以开始同步仓库"）和操作按钮（"添加渡口"，点击打开创建渡口对话框）。`EmptyState` 的 `py: 4` 在侧边栏中通过 `sx={{ py: 2 }}` 覆盖为紧凑变体。

### Scenario: 侧边栏空状态使用共享 EmptyState (A4)

当侧边栏没有 dock 可显示时
则使用共享 `EmptyState` 组件渲染空状态（紧凑变体），含默认图标和"添加渡口"操作按钮（点击打开创建渡口对话框），而非内联 dashed box。

## §2 调度器 UX

### 调度器切换控件（受控模式）

侧边栏调度器切换从当前的 dot+ListItemButton 改为 MUI `Switch` 控件，带可见标签"调度器"（i18n 键 `scheduler`）。Switch 使用**受控模式**：`checked` 绑定本地 state（初始化自 `dock.scheduler_enabled`），`onChange` 不直接调用 API，而是根据目标状态决定行为：

- **启用→禁用**：先检查运行中任务数（通过 `api.listTasksFiltered({ dock_id, status: 'running' })` 获取 `response.total`），若 N > 0 则弹出确认对话框，用户确认后才调用 `toggleScheduler` API 并更新 Switch；取消则 Switch 保持启用状态不变（无弹回动画）。
- **禁用→启用**：直接调用 `toggleScheduler` API，乐观更新 Switch 状态，失败时回退并显示错误 toast。

此模式避免 Switch 先动画切换再弹回的割裂体验。

### Scenario: 调度器切换使用 MUI Switch (A5)

当用户在侧边栏切换 dock 的调度器时
则使用 MUI `Switch` 控件（非 dot+ListItemButton），带可见标签"调度器"，Switch 为受控模式。

### Scenario: SettingsView 调度器开关有可见标签 (A6)

当用户在 SettingsView 中查看每 dock 的调度器开关时
则每个开关都有可见标签。

### 禁用调度器确认对话框

调度器从启用切换为禁用且运行中任务数 N > 0 时，弹出 MUI `Dialog` 确认对话框，警告"有 N 个运行中任务将被暂停"。N 通过 `api.listTasksFiltered({ dock_id: dockId, status: 'running' })` 获取 `response.total`。用户确认后才调用 `toggleScheduler` API 并更新 Switch；取消则 Switch 保持启用状态（受控模式，无弹回动画）。N = 0 时直接禁用，不弹对话框。启用调度器不需要确认（安全操作，无数据损失风险）。

### Scenario: 禁用调度器前确认运行中任务 (A7)

当用户将调度器从启用切换为禁用且通过 `api.listTasksFiltered({ dock_id, status: 'running' })` 查询到运行中任务 N > 0 时
则弹出确认对话框，警告"N 个运行中任务将被暂停"，用户确认后才执行禁用，取消则 Switch 保持启用状态不变。

### Scenario: 禁用调度器无运行中任务时直接执行 (A7)

当用户将调度器从启用切换为禁用且运行中任务 N = 0 时
则直接执行禁用，不弹出确认对话框。

### 调度器切换 toast 反馈

`toggleScheduler` API 调用成功时显示 toast"调度器已启用"或"调度器已禁用"（`severity: success`，`autoHideDuration: 3000`）；失败时显示错误 toast（`severity: error`，`autoHideDuration: 6000`），包含错误消息和"重试"操作按钮。toast 使用 MUI `Snackbar` + `Alert`。

### Scenario: 调度器切换成功显示 toast (A8)

当调度器切换 API 调用成功时
则显示 success toast"调度器已启用"或"调度器已禁用"（3000ms 自动隐藏）。

### Scenario: 调度器切换失败显示错误 toast (A8)

当调度器切换 API 调用失败时
则显示 error toast，包含错误消息和"重试"按钮（6000ms 自动隐藏）。

### Scenario: SettingsView 调度器切换错误处理 (A9)

当用户在 SettingsView 高级标签页切换调度器时
则有 try/catch 错误处理和回退逻辑，切换失败时恢复原状态并显示错误 toast。

## §3 拖放交互

### 拖放路径冲突检测与确认

拖放 repo 到 dock 时，**先执行路径冲突检测**（复用 WS-2 的 `isPathDescendant` 逻辑）：

- **无冲突**：直接执行移动，显示成功 toast 带"撤销"操作按钮（modern undo 模式，不打断拖放流）。
- **有冲突**：显示 MUI `Dialog` 确认对话框，列出冲突路径，让用户选择"跳过冲突项"/"覆盖"/"取消"。确认对话框同时显示 with-files 选项（A36）。

此设计避免每次拖放都弹对话框，仅在需要用户决策时打断。

### Scenario: 拖放无冲突时直接执行 (A10)

当用户拖放 repo 到 dock 且路径冲突检测无冲突时
则直接执行移动，显示成功 toast"已移动 N 个同步项到 [渡口名]"带"撤销"按钮，不弹出确认对话框。

### Scenario: 拖放有冲突时显示确认对话框 (A10)

当用户拖放 repo 到 dock 且路径冲突检测发现冲突时
则显示确认对话框，列出冲突路径，用户选择"跳过冲突项"/"覆盖"/"取消"后才执行对应操作。

### 拖放 toast 反馈

拖放成功时显示 toast"已移动 N 个同步项到 [渡口名]"（带"撤销"按钮）；失败时显示错误 toast（`severity: error`，`autoHideDuration: 6000`）。

### Scenario: 拖放成功显示 toast (A11)

当拖放 repo 到 dock 成功时
则显示 success toast"已移动 N 个同步项到 [渡口名]"，带"撤销"操作按钮。

### Scenario: 拖放失败显示错误 toast (A11)

当拖放 repo 到 dock 失败时
则显示 error toast，包含错误消息。

### 拖放可发现性提示

dock 项左侧显示 `DragIndicatorOutlined` 图标，**hover 时显示**（`opacity: 0 → 1`，CSS transition 200ms），非 hover 时隐藏以保持视觉简洁。首次使用时显示一次性 coachmark tooltip"拖拽渡口可重新排序"。

### Scenario: 拖放区域有可发现性提示 (A12)

当用户将鼠标悬停在侧边栏 dock 项上时
则左侧显示 `DragIndicatorOutlined` 拖动手柄图标（hover 时 opacity 0→1），首次使用时显示 coachmark"拖拽渡口可重新排序"。

## §4 视觉一致性

### 图标风格统一

侧边栏**内容与导航图标**统一使用 Outlined 风格（如 `StorageOutlined`、`FolderOutlined`、`SettingsOutlined`）。**UI 框架控件图标**（`Menu`、`ChevronLeft`、`ChevronRight`、`ExpandLess`、`MoreHoriz`）保持 Filled 风格，因为这些是约定俗成的 UI 控件图标，Outlined 版本视觉偏弱。具体替换列表：当前 `Menu`/`ChevronLeft`/`ChevronRight`/`ExpandLess`/`MoreHoriz` 保持 Filled 不变。

### Scenario: 侧边栏内容图标统一 Outlined 风格 (A13)

当检查侧边栏内容与导航图标的导入时
则内容/导航图标均使用 Outlined 风格；UI 框架控件图标（Menu、Chevron、ExpandLess、MoreHoriz）保持 Filled 风格。

### 主题模式切换使用 MUI 图标

主题模式切换从文字符号 ☀/☾ 改为 MUI 图标（`DarkModeOutlined` / `LightModeOutlined`），跨平台渲染一致。

### Scenario: 主题模式切换使用 MUI 图标 (A14)

当用户切换主题模式时
则使用 MUI 图标（`DarkModeOutlined` / `LightModeOutlined`），非文字符号 ☀/☾。

### dock 项展开模式图标

侧边栏展开模式 dock 项前添加图标（`StorageOutlined`）。

### Scenario: 展开模式 dock 项有图标 (A15)

当侧边栏以展开模式渲染 dock 项时
则每项前显示 `StorageOutlined` 图标。

### 水平内边距标准化

侧边栏水平内边距统一：nav items、dock items、group headers 使用一致的 `paddingLeft` 值（`theme.spacing(2)` = 16px）。

### Scenario: 侧边栏水平内边距统一 (A16)

当检查侧边栏各元素的 `paddingLeft` 样式时
则 nav items、dock items、group headers 使用统一的水平内边距值（16px）。

### dock 名称排版变体

dock 名称从当前 `body2`（`0.8125rem, fontWeight: 400`）升级为 `subtitle1`（`0.9375rem, fontWeight: 600`），使名称更突出、更易识别。注意：主题中 `subtitle1` 与 `h5` 的字号字重相同，本变更的意图是从较小的 `body2` 升级到更醒目的 `subtitle1`，而非在 `h5` 和 `subtitle1` 之间切换。

### Scenario: dock 名称使用 subtitle1 (A17)

当侧边栏渲染 dock 名称时
则使用 `Typography` 的 `variant="subtitle1"`（`0.9375rem, fontWeight: 600`），从当前 `body2`（`0.8125rem, fontWeight: 400`）升级，使名称更突出。

### "Add Sync Item" 按钮图标

"Add Sync Item" 按钮使用 `AddOutlined` 图标，非"+"文字。

### Scenario: Add Sync Item 按钮使用 AddIcon (A18)

当侧边栏渲染"Add Sync Item"按钮时
则使用 `AddOutlined` 图标，非"+"文字。

### 删除模态框加载状态统一

所有删除模态框（`ConfirmDeleteModal`、`DockDeleteConfirmModal`）加载状态一致使用 `CircularProgress`。

### Scenario: 删除模态框加载状态一致 (A19)

当删除模态框处于加载状态时
则统一显示 `CircularProgress` 组件。

### 模态框 maxWidth 标准化

所有模态框 `maxWidth` 统一：小型确认对话框使用 `sm`（600px），中型表单对话框使用 `md`（900px）。`FolderPickerModal` 使用 `md`（900px），因为包含目录列表、面包屑和导航 UI，`sm` 过窄。

### Scenario: 模态框 maxWidth 统一 (A20)

当检查所有模态框的 `maxWidth` prop 时
则按内容分类统一：小型确认 `sm`（600px），中型表单 `md`（900px），FolderPickerModal 使用 `md`。

### DockEditPreviewModal 警告使用 MUI 图标

`DockEditPreviewModal` 警告使用 MUI `WarningOutlined` 图标，非文字"⚠"。

### Scenario: DockEditPreviewModal 警告使用 MUI 图标 (A21)

当 `DockEditPreviewModal` 显示警告时
则使用 `WarningOutlined` 图标，非文字"⚠"。

### 命名策略使用 fontMono 排版

命名策略预览使用 `variant="fontMono"` 排版（主题已定义 `fontMono` 变体），非硬编码 `fontFamily: 'monospace'`。App.tsx 行 54 的硬编码 `fontFamily: 'monospace'` 也改用 `fontMono`。

### Scenario: 命名策略使用 fontMono 排版 (A22)

当 `DockEditPreviewModal` 显示命名策略预览时
则使用 `Typography` 的 `variant="fontMono"`，非硬编码 `fontFamily: 'monospace'`。

### SettingsView maxWidth 约束统一

`SettingsView` 的 `maxWidth` 约束统一，与其他页面一致。

### Scenario: SettingsView maxWidth 统一 (A23)

当检查 `SettingsView` 的容器 `maxWidth` 时
则使用统一的 maxWidth 约束值。

### DockEditPreviewModal 硬编码字体大小改用主题变体

`DockEditPreviewModal` 中硬编码的字体大小（如 `fontSize: 14`）改用主题排版变体（如 `variant="body2"`）。

### Scenario: DockEditPreviewModal 使用主题排版变体 (A24)

当检查 `DockEditPreviewModal` 中的字体大小时
则使用主题排版变体（如 `body2`、`caption`），非硬编码数值。

### AddSyncItemModal 使用 FormField 组件

`AddSyncItemModal` 手动标签改用共享 `FormField` 组件（`frontend/src/components/shared/FormField.tsx`），统一标签、必填标记、错误提示和帮助文本样式。

### Scenario: AddSyncItemModal 使用 FormField (A25)

当 `AddSyncItemModal` 渲染表单字段时
则使用共享 `FormField` 组件，非手动标签。

## §5 键盘与工具

### dock 操作键盘快捷键

添加 dock 操作键盘快捷键 `g` + `k` 导航到渡口列表页面。`g` + `d` 已被占用（映射到 `/dashboard`），故使用 `k`（"渡口"拼音首字母）作为渡口快捷键。快捷键通过 `useKeyboardShortcuts` hook（已存在于 `frontend/src/hooks/useKeyboardShortcuts.ts`）注册，并添加到快捷键帮助对话框（`ShortcutsHelpDialog`）中。`isTypingInInput` 守卫确保在文本输入时不触发。

### Scenario: dock 操作键盘快捷键 (A26)

当用户按下 `g` + `k` 快捷键时
则导航到渡口列表页面（`#/docks`），快捷键帮助对话框中列出此快捷键。

### FolderPickerModal 导航增强

`FolderPickerModal` 增强为完整的文件浏览体验：

- **面包屑**：使用 MUI `Breadcrumbs` 组件渲染当前路径，每级目录可点击导航。
- **上一级按钮**：`ArrowUpwardOutlined` 图标按钮，返回父目录；路径为根目录时禁用。
- **驱动器选择**：使用 MUI `Select` 组件显示驱动器列表（仅 Windows 平台，通过 `navigator.platform` 检测）；macOS/Linux 不显示驱动器选择。
- **路径不存在时**：保留当前的内联错误提示 + 创建按钮行为。

### Scenario: FolderPickerModal 有上一级按钮和面包屑 (A27)

当用户在 `FolderPickerModal` 中浏览文件夹时
则可以点击 `ArrowUpwardOutlined` 按钮返回父目录（根目录时禁用），MUI `Breadcrumbs` 显示当前路径并可点击各级目录，Windows 平台有 `Select` 驱动器选择下拉（macOS/Linux 不显示）。

### Scenario: FolderPickerModal alert 替换为 toast (A28)

当 `FolderPickerModal` 遇到错误时
则显示 toast 通知，不使用 `alert()`。

### ConnectionBanner 重连行为优化

`ConnectionBanner` 重连状态时不自动折叠。当前行为为 5 秒后自动调用 `setCollapsed(true)`，需移除该 `setTimeout`。改为：

- 重连中：banner 持续显示，不自动折叠。
- **手动关闭**：banner 右侧添加小 `CloseOutlined` 按钮，用户可手动关闭。关闭后折叠为侧边栏底部的小指示器（`StatusDot` + "重连中"文字），保持状态可见但不遮挡内容。
- **超时重试**：重连超过 30 秒时，banner 中显示"重试"按钮（当前仅在 `lost` 状态有）。

### Scenario: ConnectionBanner 重连时不自动折叠 (A29)

当 `ConnectionBanner` 处于 `reconnecting` 状态时
则不自动折叠，持续显示重连提示，用户可手动关闭（折叠为底部小指示器），超过 30 秒显示"重试"按钮。

### 计划同步"下次运行"时间

有计划的 sync item 显示"下次运行: [时间]"时间戳。由于 `SyncItem` 类型无 `next_run` 字段，采用**客户端计算**：从 `sync_frequency`（如 `"1d"`、`"6h"`）解析间隔，加上 `last_synced_at` 计算下次运行时间。格式化为本地时间（`Intl.DateTimeFormat`）。局限性：不考虑调度器暂停期间的错过的运行。无 `last_synced_at` 时不显示。

### Scenario: sync item 显示下次运行时间 (A30)

当 sync item 有 `sync_frequency` 和 `last_synced_at` 时
则客户端计算并显示"下次运行: [格式化的本地时间]"（从 `sync_frequency` 解析间隔 + `last_synced_at` 计算，局限性：不考虑调度器暂停期间错过的运行）。

### NotificationContext 轮询失败通知

`NotificationContext` REST 轮询失败时显示用户通知。当前行为为 `catch` 块中静默 `clearInterval` + 删除 task ID + `persistActiveTasks()`，无用户通知。改为：

- **通知类型**：使用单个 banner 通知（非 toast，因 toast 会产生通知风暴）。
- **Debounce**：60 秒内不重复显示相同失败通知。首次失败显示 banner"任务状态轮询失败"，后续失败静默。
- **恢复通知**：轮询恢复成功后显示 success toast"任务监控已恢复"。
- 仍保留 `clearInterval` + 任务清理逻辑，但在首次失败时先显示 banner。

### Scenario: 轮询失败显示 banner 通知 (A31)

当 `NotificationContext` REST 轮询任务状态失败时
则显示单个 banner 通知"任务状态轮询失败"（非 toast），60 秒内不重复显示，不静默丢弃任务。

### Scenario: 轮询恢复显示成功 toast (A31)

当 `NotificationContext` REST 轮询恢复成功时
则显示 success toast"任务监控已恢复"。

## §6 导航架构

### /docks 路由与 DockListView

新增 `/docks` 路由，`DockListView` 组件显示全页渡口管理列表。路由在 `App.tsx` 中注册。`DockListView` 提供：

- **布局**：卡片网格布局（每行 2-3 张卡片，响应式），每张卡片显示 dock 名称、存储大小、调度器状态、同步项数量。
- **搜索**：顶部搜索框，客户端过滤名称（`api.listDocks()` 无后端搜索 API，典型 dock 数量 <50，客户端过滤足够）。
- **排序**：按名称、存储大小、调度器状态排序（使用 `api.listDocks()` 已支持的 `sort_by` 和 `sort_order` 参数）。
- **分页**：每页 20 项，客户端分页。
- **操作**：每张卡片有"编辑"（导航到 `/docks/:dockId`）、"删除"（打开删除确认对话框）、"切换调度器"按钮。
- **空状态**：无 dock 时使用共享 `EmptyState` 组件，含"添加渡口"按钮。

### Scenario: /docks 路由显示渡口列表 (A32)

当用户导航到 `#/docks` 时
则显示 `DockListView` 组件，包含卡片网格布局、搜索框、排序选项（名称/大小/调度器状态）、每页 20 项分页、空状态使用 `EmptyState`。

### 侧边栏 dock 项操作菜单

侧边栏 dock 项提供两种方式打开操作菜单：

- **hover 显示 `MoreHorizOutlined` 按钮**：鼠标悬停在 dock 项上时，右侧显示 `MoreHorizOutlined`（⋯）按钮（opacity 0→1），点击打开 MUI `Menu`，包含"编辑"、"删除"、"切换调度器"选项。
- **右键快捷方式**：右键点击 dock 项也打开同一菜单（面向高级用户）。

此双模式设计确保新手用户（可见按钮）和高级用户（右键）都能发现操作。

### Scenario: dock 项 hover 显示操作菜单按钮 (A33)

当用户将鼠标悬停在侧边栏 dock 项上时
则右侧显示 `MoreHorizOutlined` 按钮，点击打开操作菜单（编辑、删除、切换调度器）。

### Scenario: dock 项右键上下文菜单 (A33)

当用户右键点击侧边栏 dock 项时
则显示同一操作菜单（编辑、删除、切换调度器）。

### Settings 标签页顺序调整

Settings 标签页顺序调整，Docks 移到第一或第二位。

### Scenario: Settings 中 Docks 标签页靠前 (A34)

当用户打开 Settings 页面时
则 Docks 标签页位于第一或第二位。

### 侧边栏分组管理增强

侧边栏分组支持重新排序和重命名：

- **重新排序**：拖放或上下箭头按钮。排序顺序通过 `PUT /settings/group_order` 持久化到后端（`group_order: string[]`），刷新页面后保留。
- **重命名**：双击分组标题或通过操作菜单选择"重命名"，弹出输入对话框。

### Scenario: 分组重新排序 (A35)

当用户在侧边栏拖放或使用上下箭头按钮重新排序分组时
则分组顺序更新，并通过 `PUT /settings/group_order` 持久化到后端，刷新页面后保留。

### Scenario: 分组重命名 (A35)

当用户双击分组标题或通过操作菜单选择"重命名"时
则弹出输入对话框，确认后更新分组名称。

### 拖放"Move to Dock" with-files 选项提示

拖放"Move to Dock"检测到路径冲突时，确认对话框中同时显示 with-files 选项提示，让用户选择是否同时移动文件。无冲突时不显示对话框（直接移动），with-files 默认为 false。

### Scenario: 拖放显示 with-files 选项 (A36)

当用户拖放 repo 到 dock 且检测到路径冲突时
则确认对话框中显示 with-files 选项提示，让用户选择是否同时移动文件；无冲突时不显示对话框。

## §7 渡口栏阶段 1

### 提取 DockList 组件

从 `Sidebar.tsx` 提取渡口列表为独立 `DockList` 组件（`frontend/src/components/DockList.tsx`）。纯重构，行为不变。`DockList` 接收 props：`docks: DockListItem[]`、`selectedDockId: string | null`、`isCollapsed: boolean`、`onNavigate: () => void`、约 6-8 个 props。提取的代码包括 dock 列表渲染（当前 `Sidebar.tsx` 行 146-258，~112 行）、`dragOverDockId`/`dockAreaDragOver` 状态和 `handleDragOver/Enter/Leave/Drop` 处理器。先执行此提取，再构建 DockBar，以便 DockBar 复用 `DockList` 的 props 接口和分组逻辑。

### Scenario: DockList 组件提取 (A37)

当检查 `frontend/src/components/DockList.tsx` 时
则存在独立 `DockList` 组件，从 `Sidebar.tsx` 提取，行为与原内联列表一致，接收 docks、selectedDockId、isCollapsed、onNavigate 等 props。

### DockBar 组件

新增 `DockBar` 组件（`frontend/src/components/DockBar.tsx`），`position: fixed` 底部悬浮，紧凑模式 ~56px 高。DockBar 显示所有 dock 的快捷入口。当 DockBar 激活时，`<main>` 元素添加 `padding-bottom: 72px` 防止内容被遮挡。

### Scenario: DockBar 底部悬浮显示 (A38)

当 DockBar 渲染时
则使用 `position: fixed` 底部悬浮，紧凑模式高度 ~56px，`<main>` 添加 `padding-bottom: 72px`。

### DockBar 展开机制

DockBar 支持多种展开触发方式：

- **hover 延迟展开**：鼠标悬停在 DockBar 上 500ms 后，动画展开到 ~25% 屏高（`~270px` on 1080p），显示更多 dock 项和分组标签。鼠标离开后延迟 300ms 收回。
- **拖拽展开**：开始拖拽 dock 项时立即展开。
- **点击展开**：点击 DockBar 右侧展开按钮可切换展开/紧凑状态。

展开使用 CSS `transition`（阶段 1），`framer-motion`（阶段 2）。阶段 1 的 HTML5 DnD 代码（`setDragImage` 等）在阶段 2 迁移到 @dnd-kit 后将被替换，此为有意的一次性验证代码。

### Scenario: hover 展开 DockBar (A39)

当用户将鼠标悬停在 DockBar 上 500ms 后
则 DockBar 动画展开到 ~25% 屏高，显示更多 dock 项和分组标签。

### Scenario: 拖拽时 DockBar 展开 (A39)

当用户开始拖拽 DockBar 中的 dock 项时
则 DockBar 立即动画展开到 ~25% 屏高。

### 首字符图标 + 颜色哈希 + Tooltip

DockBar dock 项显示首字符图标 + 颜色哈希 + Tooltip（显示完整名称）。颜色哈希约束：

- 使用 HSL 色彩空间，`L ≤ 45%`（亮度）和 `S ≥ 40%`（饱和度），保证白色文字对比度 ≥ 4.5:1（WCAG AA）。
- 当两个 dock 名称首字符相同时，使用前两字符作为图标文本。若前两字符仍相同，回退到 `StorageOutlined` 图标 + 颜色徽章。

### Scenario: DockBar dock 项首字符图标 (A40)

当 DockBar 渲染 dock 项时
则显示首字符图标（首字符重复时用前两字符，仍重复时用 `StorageOutlined`）、基于名称的 HSL 颜色哈希（L≤45%, S≥40%，保证 WCAG AA 对比度）和 Tooltip。

### 自定义拖拽图像

DockBar 拖拽使用 `setDragImage` 自定义拖拽图像，显示 dock 名称和图标。

### Scenario: DockBar 自定义拖拽图像 (A41)

当用户拖拽 DockBar 中的 dock 项时
则使用自定义拖拽图像（`setDragImage`），显示 dock 名称和图标。

### 桌面仅显示 DockBar

DockBar 仅在 `md`（960px）及以上屏幕显示，移动端保持侧边栏。使用 MUI `useMediaQuery`（MUI v6 中 `Hidden` 已废弃）。当用户启用了 DockBar 功能开关但屏幕缩小到 `md` 以下时，自动回退到侧边栏（屏幕尺寸优先于用户偏好）。

### Scenario: DockBar 桌面显示，移动端侧边栏 (A42)

当屏幕宽度小于 `md` 断点（960px）时
则不显示 DockBar，保持侧边栏渡口列表，即使用户在 Settings 中启用了 DockBar 功能开关。

### 分组分隔线 + 溢出搜索

DockBar 分组之间显示分隔线。dock 项溢出时，右侧显示 `SearchOutlined` 图标按钮（非"..."文字），带 Tooltip"搜索渡口"。点击弹出搜索 Popover，输入关键词过滤 dock 项。展开模式下，DockBar 顶部显示可见的搜索输入框。

### Scenario: DockBar 分组分隔线 (A43)

当 DockBar 渲染多个分组的 dock 项时
则分组之间显示分隔线。

### Scenario: DockBar 溢出搜索 Popover (A43)

当 DockBar dock 项溢出可见区域时
则右侧显示 `SearchOutlined` 图标按钮（带 Tooltip"搜索渡口"），点击弹出搜索 Popover；展开模式下顶部显示可见搜索输入框。

## §8 渡口栏阶段 2

### 安装 @dnd-kit/core + framer-motion

安装 `@dnd-kit/core` 和 `framer-motion` 依赖。两者均兼容 React 18，gzipped 分别约 15KB 和 30KB。仅在渡口栏阶段 2 引入。

### Scenario: 安装 @dnd-kit 和 framer-motion (A44)

当检查 `frontend/package.json` 的 dependencies 时
则包含 `@dnd-kit/core` 和 `framer-motion`。

### 替换 HTML5 DnD 为 @dnd-kit

替换 HTML5 DnD 为 `@dnd-kit`，实现实时坐标跟踪和碰撞检测。迁移范围包括**所有 DnD 参与组件**：

- `DockBar.tsx`：拖拽源和放置目标，使用 `useDraggable` / `useDroppable`。
- `Sidebar.tsx` / `DockList.tsx`：放置目标，使用 `useDroppable`。
- `RepositoryView`：**拖拽源**（当前使用 `text/repo-id` MIME 类型），需迁移到 `useDraggable` ID 系统。

`@dnd-kit` 提供 `DndContext`、`useDraggable`、`useDroppable` 等 API。`text/repo-id` MIME 类型契约替换为 @dnd-kit 的 ID 系统。

### Scenario: DockBar 使用 @dnd-kit 拖放 (A45)

当用户在 DockBar 中拖放 dock 项时
则使用 `@dnd-kit` 实现拖放，具有实时坐标跟踪和碰撞检测，迁移范围含 DockBar、Sidebar/DockList 和 RepositoryView。

### framer-motion 放大效果 + 磁性吸附

`framer-motion` 实现 DockBar 放大效果（拖拽时 dock 项放大）和磁性吸附（拖拽项靠近目标时自动吸附）。

### Scenario: DockBar 放大效果和磁性吸附 (A46)

当用户拖拽 DockBar 中的 dock 项靠近目标位置时
则拖拽项放大并产生磁性吸附效果。

### DragOverlay 自定义拖拽预览卡片

使用 `@dnd-kit` 的 `DragOverlay` 自定义拖拽预览卡片，显示 dock 名称、图标和存储大小。

### Scenario: DockBar 拖拽预览卡片 (A47)

当用户拖拽 DockBar 中的 dock 项时
则显示 `DragOverlay` 自定义拖拽预览卡片，含 dock 名称、图标和存储大小。

### 毛玻璃效果（仅展开状态）

DockBar **仅在展开状态**使用 `backdrop-filter: blur(20px)` 毛玻璃效果，背景半透明。紧凑状态使用半透明纯色背景（`rgba(30, 30, 30, 0.9)`），避免 GPU 合成开销。提供 `@supports not (backdrop-filter)` 回退到纯色背景。

### Scenario: DockBar 展开时毛玻璃效果 (A48)

当 DockBar 处于展开状态时
则使用 `backdrop-filter: blur(20px)` 毛玻璃效果；紧凑状态使用半透明纯色背景，并提供 `@supports` 回退。

### 功能开关

SettingsView 添加功能开关"使用渡口栏" vs "使用侧边栏渡口列表"。默认使用侧边栏，用户可在 Settings 中切换为渡口栏。开关状态保存在 `ConfigContext` 中。首次在 `lg`（1280px+）屏幕上使用时，显示一次性 Snackbar 提示"试试渡口栏？更快捷的 dock 切换方式"，含"试试"和"以后再说"按钮。

### Scenario: 功能开关切换渡口栏/侧边栏 (A49)

当用户在 SettingsView 中切换"使用渡口栏"开关时
则界面在渡口栏和侧边栏渡口列表之间切换。

### Scenario: 首次大屏提示尝试渡口栏 (A49)

当用户首次在 `lg`（1280px+）屏幕上使用且未启用过 DockBar 时
则显示一次性 Snackbar 提示"试试渡口栏？"，含"试试"和"以后再说"按钮。

### 三级响应式

DockBar 三级响应式，断点明确定义：

- **大屏 `lg`（1280px+）**：完整放大效果、标签可见、毛玻璃效果。
- **中屏 `md`（960-1279px）**：紧凑模式、无放大、无标签、无毛玻璃。
- **小屏 `< md`（< 960px）**：不显示 DockBar，保持侧边栏。

### Scenario: DockBar 大屏完整放大 (A50)

当屏幕宽度为大屏（`lg` 及以上，1280px+）时
则 DockBar 以完整放大模式显示（含标签、毛玻璃效果）。

### Scenario: DockBar 中屏紧凑 (A50)

当屏幕宽度为中屏（`md`，960-1279px）时
则 DockBar 以紧凑模式显示（无放大、无标签、无毛玻璃）。

### Scenario: DockBar 小屏保持侧边栏 (A50)

当屏幕宽度为小屏（`sm` 及以下，< 960px）时
则不显示 DockBar，保持侧边栏渡口列表。

### 自动滚动 + 溢出搜索

DockBar 支持自动滚动（拖拽时自动滚动到目标位置，@dnd-kit 内置 auto-scroll）和溢出搜索（超出可见区域时 `SearchOutlined` 按钮弹出搜索 Popover）。

### Scenario: DockBar 自动滚动 (A51)

当用户拖拽 dock 项接近 DockBar 边缘时
则 DockBar 自动滚动到目标位置。

### Scenario: DockBar 溢出搜索 (A51)

当 DockBar dock 项超出可见区域时
则显示 `SearchOutlined` 按钮按钮，点击弹出搜索 Popover。
