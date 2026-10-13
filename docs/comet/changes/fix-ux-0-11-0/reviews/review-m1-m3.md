# UX Design Review — M1 & M3 Acceptance Criteria

> Reviewer: Senior UX Design Reviewer  
> Date: 2026-10-10  
> Scope: 12 acceptance criteria from fix-ux-0-11-0 (A1-A9, A20-A22)  
> Theme: Project uses custom palette — Primary `#5e6ad2`, Success `#4cb782`, Error `#e5484d`, Warning `#f5a623`, Info `#5e6ad2` (same as primary), spacing base `8px`, borderRadius `6px`, font `Inter`

---

## A1: SyncItemListView 空状态添加按钮

**验收标准**: SyncItemListView 空状态包含"添加同步项"按钮，点击后打开添加弹窗；无可用渡口时按钮禁用并显示提示文案

**交互合理性**: 合理。空状态提供操作引导是标准 UX 模式。但 SyncItemListView 当前嵌入在 RepositoryView 的 Drawer Tab 中，"添加同步项"按钮需要打开 AddSyncItemModal。当前 SyncItemListView 没有 `onAddSyncItem` 回调 prop，需要新增。SyncItemManagementView 的空状态已实现此模式（line 295），可参考。

**视觉层级**: 恰当。EmptyState 组件的 `action` prop 已支持放置按钮，与 SyncItemManagementView 一致。按钮使用 `variant="contained"` + `startIcon={<AddOutlined />}`，视觉层级适中。

**颜色体系**: 一致。contained 按钮使用 primary 色 (#5e6ad2)，与主题一致。禁用状态使用 MUI 默认 disabled 样式。

**响应式**: 无问题。EmptyState 有 `maxWidth=400`，居中布局，小屏正常。

**MUI合规**: 合规。使用 EmptyState 组件 + Button (contained, startIcon)。建议禁用按钮添加 Tooltip 提示"无可用渡口"。

**可行性**: 可行。需新增 `onAddSyncItem` prop 传递给 SyncItemListView，或在 RepositoryView 中处理。`docks` prop 已存在，可判断 `docks.length === 0`。

**建议**: 保持原方案。补充：禁用按钮需包裹 Tooltip 显示提示文案（如"请先创建渡口"）。

**Mockup**: not needed

---

## A2: 搜索框始终显示

**验收标准**: 搜索框始终显示，不再受 syncItems.length > 10 条件控制；空状态（0 项）时不显示搜索框，仅显示 EmptyState 和添加按钮

**交互合理性**: 合理。搜索框始终可见提高发现性。空状态（0 项）时不显示搜索框也合理——没有内容可搜索。

**视觉层级**: 恰当。搜索框使用 `size="small"` + `minWidth: 180`，不会过于突出。

**颜色体系**: 无新增颜色使用。

**响应式**: 无问题。搜索框 `minWidth: 180`，Toolbar 使用 `flexWrap: 'wrap'`，小屏下会换行。

**MUI合规**: 合规。使用 TextField (size="small")。当前代码在 `showSearchAlways` 为 false 时将搜索框放在 Collapse 内（line 304-312），修改后应移到 Collapse 外，与 `showSearchAlways` 为 true 时的位置一致。

**可行性**: 非常简单。删除 `showSearchAlways` 变量，始终渲染搜索框。空状态（0 项）的 early return（line 247-254）已确保不渲染搜索框。

**建议**: 保持原方案。注意：修改后需删除 Collapse 内的重复搜索框（line 304-312）。

**Mockup**: not needed

---

## A3: keepVersions NaN 防护

**验收标准**: keepVersions 输入值无法变为 NaN 或 Infinity，非正整数输入被处理为 0，清空输入时保持 0

**交互合理性**: 合理。防止无效输入是基本数据校验。但"清空输入时保持 0"可能让用户困惑——输入框显示空但值为 0。建议：清空时显示 0 而非空字符串。

**视觉层级**: 不适用（输入校验逻辑）。

**颜色体系**: 不适用。

**响应式**: 不适用。

**MUI合规**: 当前使用 `TextField type="number"` + `slotProps={{ htmlInput: { min: 0 } }}`。建议添加 `onChange` 使用 `parseInt(e.target.value, 10) || 0`。注意 `type="number"` 允许输入 `e`、`+`、`-`、`.`，需要额外校验。可考虑 `inputMode="numeric"` + `pattern` 或在 onChange 中过滤。

**可行性**: 可行。简单一行修改。

**建议**: 保持原方案，但补充：清空输入框时应将显示值设为 "0" 而非空字符串，避免视觉与数据不一致。

**Mockup**: not needed

---

## A4: ConfigSnapshotCell item_type 国际化

**验收标准**: ConfigSnapshotCell 的 item_type 通过 t() 国际化显示，未知值 fallback 显示原始字符串

**交互合理性**: 不涉及交互。

**视觉层级**: 恰当。item_type 作为 `caption` + `text.secondary` 显示，视觉层级较低，符合上下文（次要信息）。

**颜色体系**: 不涉及新颜色。

**响应式**: 不涉及。

**MUI合规**: 合规。使用 Typography variant="caption"。

**可行性**: 可行。当前代码（line 21）直接 push `config.item_type`，改为 `t(\`itemType${config.item_type}\`)` 或使用映射。需确保 i18n 资源中有对应 key（如 `itemTypeSource`、`itemTypeRelease`）。未知值 fallback 可用 `t(key, { defaultValue: config.item_type })` 或 try-catch。

**建议**: 保持原方案。建议使用 `t(\`itemType.\${config.item_type}\`, { defaultValue: config.item_type })` 模式。

**Mockup**: not needed

---

## A5: 批量确认对话框显示选中数量

**验收标准**: 批量确认对话框显示选中同步项数量（SyncItemListView 和 SyncItemManagementView 两处均需修改）

**交互合理性**: 合理。用户在执行批量操作前需要确认影响范围。

**视觉层级**: 恰当。数量信息应融入 DialogContentText 中，不需要额外视觉强调。

**颜色体系**: 不涉及新颜色。

**响应式**: 不涉及。

**MUI合规**: 合规。当前 DialogContentText 使用 `t('syncItemBatchConfirmPaused')` 等固定文案，需改为包含数量的动态文案，如 `t('syncItemBatchConfirmPausedCount').replace('{count}', String(selectedIds.size))`。

**可行性**: 可行。两处代码结构相同（SyncItemListView line 418-422, SyncItemManagementView line 589-593），修改方式一致。

**建议**: 保持原方案。注意两处文案需保持一致，使用相同的 i18n key 模式。

**Mockup**: not needed

---

## A6: 同步项列表仓库短名包含平台标识

**验收标准**: 同步项列表仓库短名包含平台标识或图标；截断时显示仓库名后缀；repo 对象不可用时显示 repo_id 且无平台标识

**交互合理性**: 合理。平台标识帮助用户区分不同 Git 平台的相同 owner/repo。

**视觉层级**: 平台图标（Avatar 24x24）在表格单元格中可能略显突出。建议在 SyncItemTableRow 中使用更小的图标（如 16x16 Chip）而非 24px Avatar。RepoLabel 组件使用 24px Avatar 适合 Drawer/Modal 等宽敞区域，表格中应缩小。

**颜色体系**: RepoLabel 使用平台品牌色（github: #24292e, gitlab: #fc6d26 等），这些是品牌色而非 MUI palette 色。在表格中使用品牌色 Avatar 是可接受的，但需确保暗色模式下可读性。当前 RepoLabel 的 Avatar 背景色是硬编码的，不随主题变化。

**响应式**: 表格列 `maxWidth: 200`（line 107），加上平台图标后空间更紧凑。小屏下表格可能横向滚动，已有 `overflowX: 'auto'` 处理。

**MUI合规**: 当前使用 Tooltip + Typography (noWrap) 实现截断。改为使用 RepoLabel 组件更合规。但 RepoLabel 的截断是 `textOverflow: ellipsis`（默认前截断），验收标准要求"截断时显示仓库名后缀"——即应显示 `owner/rea...` 而非 `owner/long-repo-name`。这需要自定义截断逻辑，RepoLabel 当前不支持后缀截断。

**可行性**: 中等。RepoLabel 已存在但需适配：(1) 缩小 Avatar 尺寸用于表格；(2) 实现后缀截断（显示 repo 名尾部而非头部）；(3) repo 不可用时只显示 repo_id。

**建议**: 修改方案——(1) 为 RepoLabel 添加 `size` prop（"small" for tables, "default" for drawers）；(2) 后缀截断可用 CSS `direction: rtl` + `text-overflow: ellipsis` 技巧，或 JS 计算截断位置；(3) repo 不可用时直接显示 `Typography` + repo_id，不包裹 RepoLabel。

**Mockup**: not needed

---

## A7: StatusPopover 搜索过滤

**验收标准**: StatusPopover 在 100+ 项时支持搜索过滤（非虚拟列表），搜索框位于 Popover 顶部，搜索结果为空时显示"无匹配项"

**交互合理性**: 合理。搜索过滤比虚拟列表更简单且更符合用户预期。Popover 顶部放置搜索框是标准模式。

**视觉层级**: 恰当。搜索框位于 header 和内容区之间，视觉层级适中。搜索框使用 `size="small"`，不会过于突出。

**颜色体系**: 搜索框使用 MUI TextField 默认样式，与主题一致。空结果图标使用 `text.disabled` 色，合理。

**响应式**: Popover 宽度 320px（line 60），在 600px 屏幕上没问题。Popover 由 anchor 元素定位，不会超出视口。

**MUI合规**: 合规。使用 TextField + InputAdornment (SearchIcon) 实现搜索框，与 RepoToolbar 风格一致。空结果状态建议使用 Material Icons (`search_off`) + Typography，而非 EmptyState 组件（Popover 内空间有限）。

**可行性**: 可行。在 StatusPopover 中添加 `searchQuery` state，过滤 `items` 数组。不使用虚拟列表是正确的——搜索过滤后通常 <20 项，DOM 渲染无压力。

**建议**: 保持原方案。补充：(1) Footer 计数改为 "N / M 项" 格式显示过滤比例；(2) 搜索维度应包含 branch 和 item_type，与 SyncItemListView 搜索逻辑一致。

**Mockup**: `docs/comet/changes/fix-ux-0-11-0/mockups/mockup-A07-status-popover-search.html`

---

## A8: ReleaseSyncPreviewModal 文件列表表头

**验收标准**: ReleaseSyncPreviewModal 文件列表表格包含 TableHead 列标题，空列表时仍显示表头

**交互合理性**: 合理。表格缺少表头会让用户困惑列含义。

**视觉层级**: 恰当。表头使用 MUI TableCell head 样式（uppercase, 0.6875rem, text.secondary），视觉层级低于内容，符合预期。

**颜色体系**: 表头颜色由 MUI 主题 `MuiTableCell.head` 定义（color: #9b9b9b, borderBottom: #e4e4e7），一致。

**响应式**: 表格在 `maxHeight: 300` 的滚动容器内，小屏下可能需要横向滚动。建议添加 `TableContainer` 包裹。

**MUI合规**: 合规。需添加 `TableHead` + `TableRow` + `TableCell`（列标题：文件路径、大小）。当前已有 `TableContainer` 包裹但缺少 `TableHead`。

**可行性**: 非常简单。在两个 TableBody 前各添加一个 TableHead。空列表时仍渲染 TableHead（当前空列表时显示 Typography 提示而非表格，需改为始终渲染表格+表头，空列表在 TableBody 中显示空行或提示行）。

**建议**: 保持原方案。补充：空列表时仍渲染 Table + TableHead，TableBody 中显示一行空状态提示（如"无文件"居中显示），而非完全隐藏表格。

**Mockup**: not needed

---

## A9: ErrorCell 长文本 Tooltip

**验收标准**: ErrorCell 长文本（≥500 字符）时 Tooltip 显示"点击查看详情"，短文本时 Tooltip 仍显示完整消息

**交互合理性**: 合理。长文本 Tooltip 会被截断或过长，改为提示点击查看详情更实用。短文本直接在 Tooltip 中显示完整消息，避免不必要的点击。

**视觉层级**: 恰当。InfoIcon + 截断文本的视觉层级适中。

**颜色体系**: 不涉及新颜色。

**响应式**: `maxWidth: '300px'` 硬编码值——应改为 theme spacing 或响应式值。建议 `maxWidth: { xs: 200, sm: 300 }`。

**MUI合规**: 合规。使用 Tooltip + Dialog。当前 `isLong` 变量已存在（line 27），逻辑清晰。修改仅需改 Tooltip 的 `title` prop。

**可行性**: 非常简单。将 line 31 的 `<Tooltip title={message}>` 改为 `<Tooltip title={isLong ? t('clickToViewDetails') : message}>`。

**建议**: 保持原方案。补充：`maxWidth: '300px'` 建议改为 `maxWidth: { xs: 200, sm: 300 }` 以改善小屏体验。

**Mockup**: not needed

---

## A20: 批量操作进度展示

**验收标准**: 批量删除/编辑操作有逐项进度展示（LinearProgress + 每行状态 Chip），支持中途取消，部分失败时显示失败项

**交互合理性**: 合理。逐项进度让用户了解操作状态，取消机制防止误操作，部分失败展示失败项支持重试。

**视觉层级**: LinearProgress (height: 3px) 视觉层级恰当——可见但不抢眼。每行状态 Chip 使用颜色编码（success/error/pending），视觉层级适中。失败项高亮使用左侧红色边框，合理。

**颜色体系**: 进度条使用 primary 色 (#5e6ad2)，全部成功时切换为 success 色 (#4cb782)。Chip 颜色：success→success.main, error→error.main, pending→warning.main。与主题一致。

**响应式**: BatchProgressDialog 使用 `maxWidth="sm" fullWidth`，小屏下正常。List `maxHeight: 200, overflow: auto`，可滚动。

**MUI合规**: 合规。BatchProgressDialog 已使用 LinearProgress (variant="determinate"), Alert, List, ListItem, Button。但当前 **BatchDeleteConfirmModal** 和 **BatchEditPropertiesModal** 未使用 BatchProgressDialog——它们使用 `Promise.all` + `CircularProgress`。需要：(1) 引入 BatchProgressDialog；(2) 改用 `Promise.allSettled`；(3) 添加取消机制。

**可行性**: 中等。BatchProgressDialog 组件已存在且功能完整，但需要：(1) 在 BatchDeleteConfirmModal 中集成——当前删除流程是 `onConfirm` 回调，需要改为逐项执行；(2) 在 BatchEditPropertiesModal 中集成——当前 `onApply` 回调同理；(3) 移植 `batchAbortRef` + 取消确认对话框。SyncItemListView/ManagementView 已有完整实现可参考。

**建议**: 保持原方案，但注意实施复杂度。建议分两步：(1) 先在 SyncItemListView/ManagementView 中完善现有 BatchProgressDialog 的每行 Chip 展示（当前只展示失败项，不展示成功项和进行中项）；(2) 再将 BatchProgressDialog 集成到 BatchDeleteConfirmModal 和 BatchEditPropertiesModal。

**Mockup**: `docs/comet/changes/fix-ux-0-11-0/mockups/mockup-A20-batch-progress.html`

---

## A21: 仓库搜索状态筛选 ToggleButtonGroup

**验收标准**: 仓库搜索有状态筛选 UI 控件（ToggleButtonGroup），筛选状态同步到 URL 参数，小屏下换行布局

**交互合理性**: 合理。ToggleButtonGroup 适合少量互斥选项（全部/已同步/失败），比 Select 更直观。

**视觉层级**: ToggleButtonGroup 在 Toolbar 中可能过于突出——当前 RepoToolbar 已有搜索框 + Dock 筛选 + 添加按钮。添加 ToggleButtonGroup 后 Toolbar 会拥挤。建议将 ToggleButtonGroup 放在搜索框下方或使用更紧凑的样式。

**颜色体系**: ToggleButton 选中状态使用 primary 色，与主题一致。

**响应式**: 小屏下换行布局——当前 RepoToolbar 已有 `flexWrap: 'wrap'`，ToggleButtonGroup 会自然换行。但 ToggleButtonGroup 本身不换行，需确保选项数量少（建议 3-4 个：全部/已同步/失败/未同步）。

**MUI合规**: 合规。使用 MUI ToggleButtonGroup + ToggleButton，是正确的组件选择。URL 参数同步使用 `useSearchParams`，与 SyncItemManagementView 的 `filterRepoId` 模式一致。

**可行性**: 可行。需要在 RepoToolbar 或 RepositoryView 中添加 ToggleButtonGroup，将选中值同步到 `searchParams`（如 `?status=synced`）。当前 `filter` 已从 URL 读取（line 81），但仅支持 `failed` 和 `success`，需扩展。

**建议**: 保持原方案。补充：(1) ToggleButtonGroup 选项建议精简为 3 个：全部/已同步/失败，避免 Toolbar 拥挤；(2) 选中状态使用 `size="small"` 减小视觉占用；(3) URL 参数名建议 `status` 而非 `filter`，与现有 `filter` 参数兼容。

**Mockup**: not needed

---

## A22: RepositoryModal 成功提示文案

**验收标准**: RepositoryModal 添加成功提示显示"仓库已添加"而非"同步完成"

**交互合理性**: 合理。"同步完成"暗示同步操作已完成，但实际只是创建了仓库记录，语义不准确。

**视觉层级**: 不涉及（仅文案修改）。

**颜色体系**: 不涉及。

**响应式**: 不涉及。

**MUI合规**: 合规。仅修改 i18n key。

**可行性**: 非常简单。当前代码 line 100: `onToast({ message: t('syncCompleted'), type: 'success' })`，改为 `t('repoAdded')` 或类似 key。需在 i18n 资源中添加对应翻译。

**建议**: 保持原方案。注意：`syncCompleted` 在其他地方也使用（如 RepositoryView line 132），不能删除该 key，只需在 RepositoryModal 中使用不同的 key。

**Mockup**: not needed

---

## 跨项关注点 (Cross-cutting Concerns)

### 1. 颜色体系一致性
- **品牌色 vs MUI palette**: RepoLabel 使用硬编码品牌色（github: #24292e 等），不随主题变化。在暗色模式下 Avatar 背景色可能与小屏文字对比度不足。建议为暗色模式添加品牌色的暗色变体，或使用 `rgba` 透明度调整。
- **Info = Primary**: 主题中 `info.main` 与 `primary.main` 都是 `#5e6ad2`，这意味着 info Chip 和 primary Chip 视觉上无法区分。在 SyncItemTableRow 中，`syncing` 状态使用 `color="info"`（line 78），与其他使用 `color="primary"` 的元素视觉相同。建议将 info 色改为更明显的蓝色（如 `#0288d1`）。

### 2. 间距单位
- 多处使用硬编码 px 值而非 theme spacing：`maxWidth: 200` (SyncItemTableRow), `maxWidth: '300px'` (ErrorCell), `width: 320` (StatusPopover), `maxWidth: 200` (RepoToolbar searchField)。建议统一使用 theme spacing 或响应式值。
- `px: 4` 在多处使用（SyncItemListView line 258, RepositoryView line 534），这等于 32px (4 × 8px spacing base)，合理但应确保一致性。

### 3. 截断策略
- A6 要求"截断时显示仓库名后缀"，但当前所有截断都是 `textOverflow: ellipsis`（前截断）。RepoLabel 和 SyncItemTableRow 都需要修改截断策略。建议封装一个 `TruncatedText` 组件支持前/后截断模式。

### 4. BatchProgressDialog 复用
- A20 涉及将 BatchProgressDialog 集成到 BatchDeleteConfirmModal 和 BatchEditPropertiesModal。当前 BatchProgressDialog 的 `onCancel` 和 `showItemDetails` 机制仅在 SyncItemListView/ManagementView 中使用。集成时需确保取消机制（`batchAbortRef`）在删除/编辑流程中也能正常工作——删除和编辑的 API 调用与暂停/恢复不同，需要适配 abort 逻辑。

### 5. i18n Key 命名
- A4 需要为 item_type 添加 i18n key，A5 需要为批量确认对话框添加带数量的文案，A22 需要添加 `repoAdded` key。建议统一命名规范：`itemType.source`, `itemType.release`, `syncItemBatchConfirmPausedCount`, `repoAdded`。

---

## Summary

| 状态 | 数量 | 项目 |
|------|------|------|
| ✅ 保持原方案 | 9 | A1, A2, A3, A4, A5, A7, A8, A9, A22 |
| ⚠️ 需修改 | 2 | A6 (RepoLabel 需适配表格尺寸 + 后缀截断), A20 (分步实施，先完善现有再集成) |
| ❓ 需讨论 | 1 | A21 (ToggleButtonGroup 在 Toolbar 中的位置和拥挤问题) |

### Mockup 文件
- `docs/comet/changes/fix-ux-0-11-0/mockups/mockup-A07-status-popover-search.html`
- `docs/comet/changes/fix-ux-0-11-0/mockups/mockup-A20-batch-progress.html`
