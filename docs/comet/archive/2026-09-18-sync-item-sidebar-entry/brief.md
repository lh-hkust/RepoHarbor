# 目标

将同步项管理从仓库抽屉中"铺平"出来，成为侧边栏的独立导航入口。用户可以直接在侧边栏访问同步项管理视图，不再需要先选择仓库、打开抽屉、切换到"同步项"Tab 才能管理同步项。

# 范围

## 新增

- 侧边栏新增"同步项"导航入口，路由 `/sync-items`
- 新的 `SyncItemManagementView` 组件，作为 `/sync-items` 路由的内容
- 新视图支持所有现有同步项操作：同步、取消、编辑、删除、移动、批量暂停/恢复
- 新视图默认显示所有仓库的所有同步项，提供仓库筛选下拉框
- 新视图复用现有 `SyncItemListView` 组件（筛选工具栏、批量操作、列表项）
- 提取 `useSyncItemOperations` 自定义 Hook，将同步项操作逻辑（SSE 订阅、同步/取消/删除/移动/checksum/release preview）从 `RepositoryView` 中抽出，供两个视图共享
- i18n 新增侧边栏导航文案及快捷键帮助文案

## 修改

- `Sidebar.tsx` 新增"同步项"导航项（位于"仓库"和"任务"之间）
- `App.tsx` 新增 `/sync-items` 路由、更新 `ShortcutsHelpDialog` 和 `RootRedirect`
- `ConfigContext.tsx` 新增 `allSyncItems` 状态、`allSyncItemsLoading`、`allSyncItemsError`、`refreshAllSyncItems` 方法，并修改 `updateSyncItemState` 同步更新两个数组
- `useKeyboardShortcuts.ts` 新增 `i: '/sync-items'` 到 `NAVIGATION_SHORTCUTS`
- `RepositoryView.tsx` 重构为消费 `useSyncItemOperations` Hook（不改变现有行为）

## 移除/调整

- 仓库抽屉中的"同步项"Tab 保留不变

# 非目标

- 不修改后端 API（`GET /api/sync-items` 已支持跨仓库查询）
- 不修改同步项的数据模型或数据库结构
- 不修改同步逻辑本身
- 不修改仓库抽屉中的"概览"和"任务"Tab
- 不在新视图中添加"新增同步项"按钮（用户需通过仓库抽屉添加）

# 验收示例

1. 侧边栏在"仓库"和"任务"之间渲染"同步项"导航项（`NavLink` to=`/sync-items`，图标 `SyncAltOutlined`，文案 `t('navSyncItems')`），点击后导航到 `/sync-items` 路由
2. 进入 `/sync-items` 时调用 `api.listSyncItems()`（不传 `repo_id`），渲染所有返回的同步项；若返回 0 项则渲染 `EmptyState` 显示 `t('syncItemsEmptyHint')`
3. 视图顶部渲染 `Autocomplete` 仓库筛选组件（placeholder `t('filterByRepo')`），选择仓库后仅显示该仓库的同步项；选择 `t('allRepositories')` 或清空筛选恢复显示全部
4. 在新视图中点击同步按钮调用 `api.preview([item.id])` → `api.execute(previewId)` → SSE 订阅 `api.subscribeTaskEvents(taskId, ...)`，进度条实时更新，完成后 toast 提示
5. 在新视图中可以执行取消（`api.cancelTask(taskId)`）、编辑（打开 `AddSyncItemModal`）、删除（确认对话框 → `api.deleteSyncItem(id, deleteFiles)`）、移动（`api.moveSyncItem(id, targetDockId, moveFiles)`）操作
6. 批量暂停/恢复使用 `Promise.all(ids.map(id => api.updateSyncItem(id, { paused })))` 模式，完成后刷新列表
7. 折叠工具栏（筛选/排序）切换功能正常：折叠时隐藏控件但保留已应用值，展开时恢复显示
8. 键盘快捷键 `g i` 导航到 `/sync-items`（800ms 超时，输入框聚焦时不触发）；`ShortcutsHelpDialog` 中显示 `g i` 条目
9. 中英文切换时侧边栏导航文案、视图标题、筛选文案、空状态提示正确切换
10. 加载中显示 `CircularProgress`；API 失败显示错误信息 + 重试按钮
11. 仓库抽屉中"同步项"Tab 行为不变：仍调用 `api.listSyncItems({ repo_id })` 获取仓库级同步项，现有测试全部通过
12. 在侧边栏视图执行操作后，`allSyncItems` 和 `syncItems`（如匹配当前仓库）均更新；在抽屉执行操作后，`refreshAllSyncItems` 被调用

# 约束与不变量

- 前端技术栈：React + MUI + react-router-dom
- i18n：中英文双语支持，所有新增 key 同时添加到 `i18n.ts` 的 `en` 和 `zh` 对象
- 抽屉宽度响应式断点保持不变
- `SyncItemListView` 组件复用，不创建副本
- `useSyncItemOperations` Hook 提取后，`RepositoryView` 现有行为不变
- 侧边栏导航项顺序：Dashboard → Storage Stats → Repositories → **Sync Items** → Tasks → Settings

# 决策

- **侧边栏导航项位置**：放在"仓库"和"任务"之间（同步项与仓库关联性强）
- **复用策略**：提取 `useSyncItemOperations` Hook，将 `handleSync`、`handleCancel`、`handleDeleteSyncItem`、`handleMoveItem`、`handleChecksumAction`、`handleReleasePreviewConfirm/Cancel` 及关联状态（`taskProgress`、`activeTaskIds`、`eventSourceRefs`、`showMoveMenu`、`checksumMismatches`、`releasePreview` 等）从 `RepositoryView` 抽出。两个视图通过传入不同的 `refreshFn` 参数复用同一套逻辑
- **仓库筛选**：使用 `Autocomplete` 组件，选项显示 `owner/repo` 格式避免重名混淆
- **键盘快捷键**：使用 `g i`（i for items）
- **跨视图状态同步**：`updateSyncItemState` 修改为同时更新 `syncItems` 和 `allSyncItems`；任一视图执行操作后调用 `refreshAllSyncItems()` 和（如匹配）`refreshSyncItems(repoId)`
- **数据源**：保持双数据源（`syncItems` 仓库级 + `allSyncItems` 全局），但通过交叉刷新协议保证一致性
- **加载策略**：`allSyncItems` 延迟加载——仅在 `/sync-items` 路由挂载时调用 `refreshAllSyncItems()`，不在应用启动时加载
- **错误处理**：`allSyncItemsError: string | null` 状态，加载失败显示错误信息 + 重试按钮
- **SSE 生命周期**：`useSyncItemOperations` Hook 管理所有 `EventSource` 引用，组件卸载时关闭所有连接
- Q2 已解决：现有 API `GET /api/sync-items` 已支持不传 `repo_id` 时返回所有同步项，无需新增后端 API
- Q1 已解决：保留抽屉中的"同步项"Tab（侧边栏和抽屉并存）。侧边栏视图显示所有仓库的所有同步项，抽屉 Tab 显示当前选中仓库的同步项

# 待解决问题

（无待解决问题）

# 验证预期

- `cargo build --release -p repoharbor-server` 编译通过（后端无改动）
- `cd frontend && npm run build` 前端构建通过
- `cd frontend && npm test` 前端测试通过（含新增 `SyncItemManagementView` 测试和 `useSyncItemOperations` Hook 测试）
- 手动验证：侧边栏导航、路由切换、筛选、操作功能、快捷键帮助对话框、加载/错误状态
