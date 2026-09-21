# DockCenterView 管理能力完整规格

本规格描述 DockCenterView 及其子组件在 WS-3 变更后的完整行为。

## 加载状态

DockCenterView 加载数据时显示骨架屏或旋转器。数据为空时显示空状态提示（包含引导文案和操作按钮），不显示空白页面。加载状态区分"正在加载"和"已加载但无数据"两种情况。

## Scenario: A1 — 加载状态显示

DockCenterView 初始加载时，在数据到达前显示骨架屏（Skeleton 组件）。数据为空时显示空状态提示（EmptyState 组件），包含"暂无同步项"文案和"添加同步项"按钮。加载完成后正常渲染数据列表。

## 乐观 UI 更新

stop/pause/resume 操作采用乐观更新：点击后 UI 立即反映状态变化，通过 `ConfigContext.updateSyncItemState` 更新本地状态。操作失败时回滚到原状态并显示错误 toast。乐观更新期间按钮显示 loading 状态防止重复操作。

## Scenario: A2 — 乐观 UI 更新与回滚

用户点击 pause 按钮，sync item 立即显示为暂停状态（乐观更新）。API 调用成功时保持暂停状态。API 调用失败时，sync item 回滚为原状态，并显示错误 toast 包含失败原因。

## 删除反馈

删除 sync item 成功后，toast 显示 `itemDeleted` 消息键对应的内容（非 `itemUpdated`）。

## Scenario: A3 — 删除 toast 消息修正

用户删除 sync item 成功后，toast 显示"同步项已删除"消息（i18n 键 `itemDeleted`），不显示"同步项已更新"。

## 进度显示

同步进度芯片显示本地化的阶段名称。阶段包括："预览中"、"同步中"、"完成"、"失败"。阶段名称通过 i18n 本地化。

## Scenario: A4 — 进度芯片本地化

sync item 正在同步时，进度芯片显示本地化的阶段名称。preview 阶段显示"预览中"，execute 阶段显示"同步中"，完成显示"完成"，失败显示"失败"。

## 移动操作

移动按钮点击后显示 loading 状态（CircularProgress 或 spinner），直到移动操作完成或失败。移动期间按钮禁用，防止重复点击。

## Scenario: A5 — 移动按钮 loading 状态

用户点击"移动到渡口"按钮后，按钮显示 loading 旋转器并禁用。移动操作完成后恢复按钮正常状态。操作失败时显示错误 toast。

## 轮询警告

当 REST 轮询槽耗尽（`NotificationContext.acquirePollSlot` 返回 null）时，显示警告 toast 提示用户部分任务进度可能无法实时更新。toast 类型为 warning，不阻塞操作。

## Scenario: A6 — 轮询槽耗尽警告

当 4 个轮询槽全部被占用且有新任务需要轮询时，显示 warning toast："轮询槽已满，部分任务进度可能无法实时更新"。toast 自动消失，不阻塞用户操作。

## 刷新控制

每个 sync item 数据区域显示"最后刷新"时间戳（相对时间，如"3 分钟前"）。提供手动刷新按钮，点击后重新拉取数据并更新时间戳。

## Scenario: A7 — 最后刷新时间戳与手动刷新

DockCenterView 数据区域显示"最后刷新：N 分钟前"时间戳。用户点击刷新按钮后，数据重新拉取，时间戳更新为"刚刚"。

## 两阶段同步

两阶段同步流程（preview → execute）在每个阶段显示中间反馈。preview 阶段显示"正在预览..."，execute 阶段显示"正在同步..."。阶段切换时更新进度芯片。

## Scenario: A8 — 两阶段同步中间反馈

用户触发同步后，进度芯片先显示"预览中"，preview 完成后切换为"同步中"。每个阶段的 SSE 事件更新进度状态。preview 失败时显示"预览失败"，execute 失败时显示"同步失败"。

## 异常反馈

同步异常时，toast 包含异常类型（如"路径冲突"、"权限不足"、"磁盘空间不足"）和描述信息。异常信息从 SSE 事件或 API 错误响应中提取。

## Scenario: A9 — 异常 toast 详情

同步失败时，toast 显示异常类型和描述。例如："同步失败：路径冲突 — 目标路径 /repoA 已被占用"。toast 包含"查看详情"链接（如适用）。

## 添加同步项

"Add Sync Item" 按钮改为两步流程：第一步弹出 repo 选择器（列表或搜索），选中 repo 后第二步进入配置（频率、优先级、代理等）。如果渡口无 repo，引导用户到 Repository 视图添加仓库。

## Scenario: A10 — 两步添加同步项

用户点击"Add Sync Item"按钮，弹出 repo 选择对话框。选中 repo 后进入配置步骤。配置完成后创建 sync item。如果渡口下无 repo，显示提示"请先添加仓库"并提供跳转到 Repository 视图的按钮。

## 导航控制

返回按钮使用 `navigate(-1)` 导航到浏览器历史上一页；如果无历史记录则导航到 `/docks`。按钮使用 MUI `IconButton` 或 `Button`，图标使用 `ArrowBack`。

## Scenario: A11 — 返回按钮导航

用户点击返回按钮，导航到浏览器历史上一页。如果从外部直接访问 DockCenterView（无历史），则导航到 `/docks` 列表页。

## 面包屑

页面标题区域显示面包屑："渡口 / [分组名] / [渡口名]"。面包屑各层级可点击导航。渡口名链接到当前页，分组名链接到 `/docks?group=xxx`，"渡口"链接到 `/docks`。

## Scenario: A12 — 面包屑导航

DockCenterView 顶部显示面包屑"渡口 / [分组] / [渡口名]"。点击"渡口"导航到 `/docks`。点击"[分组]"导航到 `/docks?group=分组名`。点击"[渡口名]"停留在当前页。

## 信息栏

页面显示紧凑信息栏，包含：命名策略预览（如"mirror"或"sync"）、存储大小（文件夹大小）、sync item 计数、调度器状态（运行中/已停止）。信息栏使用 MUI `Box` 或 `Stack` 布局，各信息项使用 `Chip` 或 `Typography`。

## Scenario: A13 — 紧凑信息栏

DockCenterView 顶部（面包屑下方）显示信息栏：命名策略="mirror"、存储大小="2.5 GB"、同步项="15"、调度器="运行中"。各信息项使用 Chip 组件，调度器状态用颜色区分（绿色=运行中，灰色=已停止）。

## 存储标注

存储统计区分标注"文件夹大小"（dock.root_path 在磁盘上的实际大小）和"同步内容大小"（所有 sync item 引用的仓库总大小）。两个指标分别显示，不混淆。

## Scenario: A14 — 存储统计标注

信息栏或存储统计区域显示两个指标："文件夹大小：2.5 GB"和"同步内容大小：8.3 GB"。两个指标使用不同的 Chip 或 Typography 变体区分。

## 仓库操作计数

repo 级操作（如删除仓库、同步仓库）显示将影响的 sync items 计数。例如："删除此仓库将影响 3 个同步项"。计数信息在操作按钮的 tooltip 或确认对话框中显示。

## Scenario: A15 — 仓库操作影响计数

用户 hover 删除仓库按钮时，tooltip 显示"删除此仓库将影响 3 个同步项"。删除确认对话框中也显示影响计数。

## 仓库行交互

RepoRow 删除按钮使用 `DeleteOutline` 图标（非 `CloseIcon`）。RepoRow 悬停时显示背景色（与 SyncItemRow 一致的 `rgba(0,0,0,0.04)`）。

## Scenario: A16 — DeleteOutline 图标

RepoRow 的删除按钮使用 `@mui/icons-material/DeleteOutline` 图标，不使用 `CloseIcon`。

## Scenario: A17 — 仓库行悬停背景

鼠标悬停在 RepoRow 上时，行背景色变为 `rgba(0,0,0,0.04)`。鼠标移开后恢复透明。

## 交互路径

InteractivePath 普通点击打开文件夹（调用 Tauri `open` 或 `shell.open`）。提供单独的复制按钮（`IconButton` + `ContentCopyIcon`）用于复制路径。Ctrl+Click 不再触发复制。复制成功显示 toast。

## Scenario: A18 — InteractivePath 点击行为

用户普通点击路径文本，打开文件管理器到该路径。用户点击旁边的复制按钮，路径复制到剪贴板，显示"已复制到剪贴板"toast。Ctrl+Click 等同于普通点击（打开文件夹）。

## 交互 URL

InteractiveUrl 交互模式与 InteractivePath 对齐：普通点击打开 URL（在新标签页），提供单独的复制按钮。Ctrl+Click 不再触发不同行为。

## Scenario: A19 — InteractiveUrl 对齐

用户普通点击 URL，在新标签页打开。用户点击复制按钮，URL 复制到剪贴板，显示 toast。InteractiveUrl 与 InteractivePath 的交互模式一致。

## 排序控件

排序控件使用 MUI `TableSortLabel`，支持点击切换升序/降序。排序方向通过 `TableSortLabel` 的 `active` 和 `direction` 属性显示。

## Scenario: A20 — TableSortLabel 排序

用户点击列头排序标签，排序方向在 asc/desc 之间切换。当前排序列的 `TableSortLabel` 显示活动状态（箭头图标）。非排序列不显示箭头。

## 过滤控件

大小范围过滤使用 MUI `Select`（下拉选择）或 `Chip`（可点击标签）。不使用原生 HTML select 或按钮组。

## Scenario: A21 — Select/Chip 过滤

用户通过 `Select` 下拉选择大小范围（如"全部"、"< 1GB"、"1-10GB"、"> 10GB"）。选择后立即应用过滤。当前过滤项高亮显示。

## 同步项行布局

SyncItemRow 按钮容器使用 `flexWrap: 'wrap'` 或溢出菜单（`MoreVert` + `Menu`）。窄屏（< 600px）时次要操作折叠到溢出菜单中。

## Scenario: A22 — flexWrap 布局

SyncItemRow 的按钮容器在宽屏时所有按钮一行显示。窄屏时按钮换行显示（flexWrap）或折叠到 `MoreVert` 溢出菜单。不出现水平滚动条。

## 移动菜单

移动菜单使用 MUI `Radio`（非原生 HTML `<input type="radio">`）。移动菜单使用 MUI `Popover`（非内联 Box）。Popover 内置点击外部关闭行为。Radio 使用 `RadioGroup` + `FormControlLabel`。

## Scenario: A23 — MUI Radio

移动菜单中的移动模式选择使用 MUI `RadioGroup` + `FormControlLabel` + `Radio`。选中状态通过 MUI 主题样式显示（非浏览器默认样式）。

## Scenario: A24 — MUI Popover

移动菜单使用 MUI `Popover` 打开。点击 Popover 外部自动关闭。Popover 定位锚定为移动按钮位置。Popover 内包含 RadioGroup 和确认/取消按钮。

## 行点击行为

行点击展开内联详情面板，不用于选择。RepoRow 点击展开 repo 元数据（路径、sync items 列表、调度器状态）。SyncItemRow 点击展开 sync item 详情（频率、优先级、最后提交、镜像状态）。选择操作仅通过复选框完成，行点击不触发选择。展开/折叠通过 chevron 图标可视化提示。

## Scenario: A25 — 行点击展开详情

用户点击 RepoRow 行体（非按钮/复选框区域），展开内联详情面板显示 repo 元数据。用户点击 SyncItemRow 行体，展开内联详情显示 sync item 配置。再次点击折叠详情。行点击不触发选择——选择仅通过复选框。

## 批量选择

RepoTable 每行添加复选框列（MUI `Checkbox`）。表头添加全选复选框。选中状态存储在 `selectedRepoIds: string[]`。SyncItemRow 添加复选框，选中状态存储在 `selectedSyncItemIds: string[]`。

## Scenario: A26 — 仓库复选框选择

RepoTable 每行左侧显示复选框。用户勾选复选框，该 repo ID 加入 `selectedRepoIds`。表头全选复选框勾选时选中所有 repo。取消勾选时从 `selectedRepoIds` 移除。

## Scenario: A27 — 同步项复选框选择

SyncItemRow 左侧显示复选框。用户勾选复选框，该 sync item ID 加入 `selectedSyncItemIds`。全选复选框位于列表头部。取消勾选时从 `selectedSyncItemIds` 移除。

## 上下文工具栏

选中项时显示上下文工具栏（BatchToolbar 组件）。工具栏显示选中项计数和操作按钮。仓库工具栏操作：移除、删除、同步、暂停、恢复。同步项工具栏操作：暂停、恢复、移动、删除、同步。无选中项时工具栏隐藏。

## Scenario: A28 — 上下文工具栏

用户选中 2 个 repo，顶部显示工具栏"已选 2 个仓库"和操作按钮（移除、删除、同步、暂停、恢复）。用户选中 3 个 sync item，工具栏显示"已选 3 个同步项"和操作按钮（暂停、恢复、移动、删除、同步）。取消全部选中后工具栏隐藏。

## 停止全部

"停止全部"按钮遍历 `activeTaskIds` 调用 `api.cancelTask`。按钮显示在 DockCenterView 标题区域。操作期间显示 loading 状态。完成后显示 toast 汇总（成功/失败计数）。

## Scenario: A29 — 停止全部

用户点击"停止全部"按钮，遍历所有 activeTaskIds 调用 cancelTask。按钮显示 loading。完成后显示 toast："已停止 5 个任务，2 个失败"。activeTaskIds 为空时按钮禁用。

## 仓库移除与删除

"从渡口移除"移除 repo 与 dock 的关联（保留 sync item 和文件）。"删除仓库"删除 repo 及其所有 sync item 和文件。两个操作分别确认。删除仓库的确认对话框显示影响计数。

## Scenario: A30 — 移除 vs 删除

用户选择"从渡口移除"，确认对话框显示"移除仓库将解除与渡口的关联，同步项和文件保留"。用户选择"删除仓库"，确认对话框显示"删除仓库将移除 3 个同步项和所有相关文件"。两个操作使用不同的确认文案和按钮颜色。

## 批量添加仓库

BatchAddReposModal 支持：多行 URL 输入（`TextField` multiline）、预览表（显示解析结果和路径冲突检测）、进度显示（逐个添加）、source 默认值。添加完成后刷新 repo 列表。

## Scenario: A31 — 批量添加仓库

用户打开 BatchAddReposModal，输入多行 URL（每行一个）。点击"预览"后显示预览表（URL、解析名称、目标路径、冲突状态）。点击"全部添加"后逐个添加，进度条显示"2/5 已添加"。完成后刷新列表，显示 toast 汇总。

## 批量删除确认

BatchDeleteConfirmModal 支持：并行预览（`Promise.all` 调用每个 repo 的删除预览 API）、聚合摘要（总计影响文件数和 sync item 数）、运行中任务阻止（有活跃任务的 repo 标记为不可删除）。

## Scenario: A32 — 批量删除确认

用户选中 3 个 repo 并选择"删除仓库"，弹出 BatchDeleteConfirmModal。模态框并行获取 3 个 repo 的删除预览，显示聚合摘要："将删除 3 个仓库、8 个同步项、12.5 GB 文件"。如果有 repo 存在运行中任务，该 repo 标记为"有运行中任务，不可删除"并禁用。

## 批量进度对话框

BatchProgressDialog 提供：可复用进度条（`LinearProgress` 或 `CircularProgress`）、失败列表（显示失败项和原因）、重试按钮（对失败项重试操作）。对话框在所有操作完成后可关闭。

## Scenario: A33 — 批量进度对话框

批量操作执行时显示 BatchProgressDialog。进度条显示"3/5 完成"。2 个失败项显示在失败列表中，包含失败原因。用户点击"重试失败项"，重新执行失败的操作。全部完成后"关闭"按钮可用。

## 批量暂停恢复

批量暂停/恢复复用 `SyncItemManagementView` 的 `handleBatchAction` 模式：`Promise.all(ids.map(id => api.updateSyncItem(id, { paused })))`。操作期间显示 BatchProgressDialog。完成后显示 toast 汇总。

## Scenario: A34 — 批量暂停恢复

用户选中 3 个 sync item 并选择"暂停"，调用 `Promise.all` 遍历 `api.updateSyncItem`。进度对话框显示"3/3 完成"。完成后 toast 显示"已暂停 3 个同步项"。部分失败时显示"已暂停 2 个，1 个失败"。

## 批量编辑属性

BatchEditPropertiesModal 支持：频率（`Select`）、优先级（`Select`）、代理（`TextField`）。仅修改用户填写的字段，未填写的字段保持原值。提交时 `Promise.all` 遍历 `api.updateSyncItem`。

## Scenario: A35 — 批量编辑属性

用户选中 5 个 sync item 并选择"编辑属性"，弹出 BatchEditPropertiesModal。用户仅修改频率为"每小时"，不填写优先级和代理。提交后仅更新频率字段，优先级和代理保持原值。进度对话框显示"5/5 完成"。
