# 同步项侧边栏视图

## 概述

将同步项管理从仓库抽屉中独立出来，成为侧边栏的顶级导航入口。用户可以通过侧边栏直接访问同步项管理视图，查看和管理所有仓库的所有同步项，无需先选择仓库再打开抽屉。仓库抽屉中的"同步项"Tab 保留不变。

## 架构决策：提取 useSyncItemOperations Hook

### 动机

`SyncItemListView` 是纯展示组件（21 个 props，所有业务逻辑通过 props 传入）。实际业务逻辑（~400 行）位于 `RepositoryView.tsx:337-562`：

- `handleSync` — SSE 订阅 + preview→execute 链 + release sync + checksum mismatch
- `handleCancel` — EventSource 清理 + task ID 查找
- `handleDeleteSyncItem` — 删除 + 刷新
- `handleMoveItem` — dock 目标选择 + 移动模式
- `handleChecksumAction` — checksum 冲突解决流程
- `handleReleasePreviewConfirm/Cancel` — release 预览模态框流程

关联状态：`taskProgress`、`activeTaskIds`、`eventSourceRefs`、`showMoveMenu`、`targetDockId`、`moveMode`、`checksumMismatches`、`pendingMismatchItemId`、`releasePreview`、`releasePreviewId`、`releasePreviewItemId`、`deleteItemId`

### Hook 接口

```typescript
interface UseSyncItemOperationsParams {
  syncItems: SyncItem[];           // 当前视图的同步项列表
  refreshFn: () => Promise<void>; // 操作完成后的刷新函数
  onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
  updateSyncItemState: (itemId: string, state: string) => void;
  t: (key: string, params?: Record<string, unknown>) => string;
  docks: DockListItem[];
}

interface UseSyncItemOperationsReturn {
  // 状态
  taskProgress: Map<string, TaskEvent>;
  activeTaskIds: Map<string, string>;
  showMoveMenu: string | null;
  targetDockId: string;
  moveMode: 'item-only' | 'with-files';
  checksumMismatches: ChecksumMismatch[] | null;
  releasePreview: ReleaseSyncPreview | null;
  releasePreviewId: string | null;
  deleteItemId: string | null;
  // ref
  moveMenuRef: React.RefObject<HTMLDivElement | null>;
  // handlers
  handleSync: (item: SyncItem) => Promise<void>;
  handleCancel: (itemId: string) => Promise<void>;
  handleDeleteSyncItem: (deleteFiles: boolean) => Promise<void>;
  handleMoveItem: (itemId: string) => Promise<void>;
  handleChecksumAction: (action: ChecksumAction) => Promise<void>;
  handleReleasePreviewConfirm: (previewId: string) => Promise<void>;
  handleReleasePreviewCancel: () => void;
  handleEditSyncItem: (item: SyncItem) => void;
  handleDeleteSyncItemClick: (itemId: string) => void;
  handleToggleMoveMenu: (itemId: string) => void;
  handleCopyUrl: (url: string) => void;
  // setters（供父组件控制 modal）
  setEditSyncItem: (item: SyncItem | null) => void;
  setDeleteItemId: (id: string | null) => void;
  setShowMoveMenu: (id: string | null) => void;
  setTargetDockId: (id: string) => void;
  setMoveMode: (mode: 'item-only' | 'with-files') => void;
  // cleanup
  cleanupAllEventSources: () => void;
}
```

### 使用方式

- `RepositoryView`：`const ops = useSyncItemOperations({ syncItems, refreshFn: () => refreshSyncItems(selectedRepo!), ... })`
- `SyncItemManagementView`：`const ops = useSyncItemOperations({ syncItems: allSyncItems, refreshFn: refreshAllSyncItems, ... })`

### SSE/EventSource 生命周期

- Hook 内部管理 `eventSourceRefs: Ref<Map<string, EventSource>>`
- 组件卸载时调用 `cleanupAllEventSources()` 关闭所有连接
- 路由切换时（`useEffect` cleanup）自动清理

## 侧边栏导航

### 导航项

- 侧边栏新增"同步项"导航项，位于"仓库"和"任务"之间（navItems 数组 index 3）
- 图标使用 `SyncAltOutlined`
- 路由路径 `/sync-items`
- 键盘快捷键 `g i` 导航到 `/sync-items`
- 导航项在侧边栏折叠时显示图标 + Tooltip（Tooltip 文本 `t('navSyncItems')`），展开时显示图标 + 文本

### 导航顺序

Dashboard → Storage Stats → Repositories → **Sync Items** → Tasks → Settings

### ShortcutsHelpDialog 更新

在 `App.tsx` 的 `ShortcutsHelpDialog` shortcuts 数组中新增：
```typescript
{ keys: 'g i', description: t('appShortcutSyncItems') }
```

### RootRedirect 更新

在 `App.tsx` 的 `RootRedirect` 组件 `validPages` 数组中新增 `'sync-items'`：
```typescript
const validPages = ['dashboard', 'repositories', 'sync-items', 'tasks', 'settings'];
```

### useKeyboardShortcuts 更新

在 `useKeyboardShortcuts.ts` 的 `NAVIGATION_SHORTCUTS` map 中新增：
```typescript
i: '/sync-items',
```

## 同步项管理视图

### 路由

- 路由路径：`/sync-items`
- 组件：`SyncItemManagementView`
- 在 `App.tsx` 的 `<Routes>` 中注册，位于 catch-all `path="*"` 之前

### 组件结构

```
SyncItemManagementView
├── Box (页面容器, padding: 24px)
│   ├── Typography (标题: t('syncItemManagementTitle'))
│   ├── Autocomplete (仓库筛选)
│   ├── SyncItemListView (复用展示组件)
│   │   ├── 筛选工具栏 (status/type Select + 搜索)
│   │   ├── 批量操作栏 (暂停/恢复 + 折叠工具栏)
│   │   └── SyncItemRow 列表
│   ├── EmptyState (空状态)
│   ├── CircularProgress (加载状态)
│   ├── Alert + Button (错误状态 + 重试)
│   ├── AddSyncItemModal (编辑模式)
│   ├── ConfirmDeleteModal (删除确认)
│   ├── ReleaseSyncPreviewModal (release 预览)
│   └── Dialog (checksum 冲突)
```

### 数据加载

- 进入视图时（`useEffect` mount）调用 `refreshAllSyncItems()` 获取所有仓库的所有同步项
- `refreshAllSyncItems()` 调用 `api.listSyncItems()`（不传 `repo_id`）→ 设置 `allSyncItems`、`allSyncItemsLoading`、`allSyncItemsError`
- 支持手动刷新：`SyncItemListView` 的 `onRefresh` prop 连接到 `refreshAllSyncItems()`
- 延迟加载策略：仅在 `/sync-items` 路由挂载时加载，不在应用启动时加载

### 加载状态

- `allSyncItemsLoading === true` 时渲染 `<CircularProgress />` 居中
- `SyncItemListView` 不渲染（避免空数据闪烁）

### 错误状态

- `allSyncItemsError !== null` 时渲染 `<Alert severity="error">` 显示错误信息
- 提供"重试"按钮，点击后调用 `refreshAllSyncItems()`
- `SyncItemListView` 不渲染

### 仓库筛选

- 视图顶部提供仓库筛选 `Autocomplete` 组件
- placeholder 文本：`t('filterByRepo')`
- 选项数据来源：`ConfigContext` 的 `repositories` 列表
- 选项显示格式：`owner/repo`（避免重名仓库混淆）
- 默认不筛选（显示所有仓库的同步项），Autocomplete 显示 `t('allRepositories')` 作为默认选项
- 选择仓库后客户端过滤 `allSyncItems`（`item.repo_id === selectedRepoId`）
- 清空筛选恢复显示全部
- 筛选状态不持久化（离开路由后重置）

### 复用 SyncItemListView

- 视图主体复用现有 `SyncItemListView` 组件
- 传入 `allSyncItems`（或筛选后的子集）作为 `syncItems` prop
- 通过 `useSyncItemOperations` Hook 提供所有操作回调
- 折叠工具栏（筛选/排序）功能保持不变
- 相对时间展示保持不变
- `onRefresh` prop 连接到 `refreshAllSyncItems()`

### 操作回调（正确 API 方法）

- **同步**：
  - 普通项：`api.preview([item.id])` → 获取 `task_id` → `api.subscribeTaskEvents(taskId, onEvent, onError)` → `api.execute(previewId)` → 订阅新 task → 完成后 `refreshFn()`
  - Release 项：`api.previewReleaseSync(item.id)` → 获取 `task_id` → SSE 订阅 → 如有 preview 显示 `ReleaseSyncPreviewModal` → 确认后 `api.syncReleases(itemId, undefined, previewId)`
- **取消**：`api.cancelTask(taskId)` → 关闭 EventSource → 清理 `activeTaskIds`/`taskProgress` → `updateSyncItemState(itemId, 'idle')` → `refreshFn()`
- **编辑**：打开 `AddSyncItemModal`（编辑模式，传入 `SyncItem` 数据）
- **删除**：打开 `ConfirmDeleteModal` → 确认后调用 `api.deleteSyncItem(id, deleteFiles)` → `refreshFn()`
- **移动**：打开移动菜单 → 选择目标 Dock 和模式 → `api.moveSyncItem(id, targetDockId, moveFiles)` → `refreshFn()`
- **批量暂停/恢复**：`Promise.all(ids.map(id => api.updateSyncItem(id, { paused })))` → toast 提示 → `refreshFn()`
- **Checksum 冲突**：同步时检测到 checksum 不匹配 → 显示 `Dialog` 列出冲突 → 用户选择 action → `api.syncReleases(itemId, action)` → SSE 订阅 → 完成后 `refreshFn()`

### 空状态

- `allSyncItems` 为空且 `allSyncItemsLoading === false` 且 `allSyncItemsError === null` 时显示 `EmptyState` 组件
- 提示文案：`t('syncItemsEmptyHint')`（"暂无同步项，请在仓库抽屉中添加。"）

## ConfigContext 扩展

### 新增状态

- `allSyncItems: SyncItem[]` — 跨仓库的所有同步项
- `allSyncItemsLoading: boolean` — 加载状态
- `allSyncItemsError: string | null` — 错误信息
- `refreshAllSyncItems()` — 刷新所有同步项（调用 `api.listSyncItems()` 不传 `repo_id`）

### 修改 updateSyncItemState

```typescript
const updateSyncItemState = (itemId: string, currentState: string) => {
  setSyncItems(prev => prev.map(si => si.id === itemId ? { ...si, current_state: currentState } : si));
  setAllSyncItems(prev => prev.map(si => si.id === itemId ? { ...si, current_state: currentState } : si));
};
```

### 跨视图刷新协议

- 在侧边栏视图执行操作后：调用 `refreshAllSyncItems()`，如操作项的 `repo_id` 匹配 `selectedRepo` 则同时调用 `refreshSyncItems(selectedRepo)`
- 在抽屉执行操作后：调用 `refreshSyncItems(selectedRepo)`，同时调用 `refreshAllSyncItems()`
- `refreshAllSyncItems()` 内部添加防重入锁（`isRefreshing` flag）避免并发刷新

### 与仓库抽屉的关系

- 仓库抽屉的"同步项"Tab 保持不变，仍使用 `syncItems`（按选中仓库筛选，调用 `api.listSyncItems({ repo_id })`）
- 侧边栏视图使用 `allSyncItems`（不按仓库筛选，调用 `api.listSyncItems()` 不传 `repo_id`）
- 通过交叉刷新协议保证数据一致性
- `RepositoryView` 重构为消费 `useSyncItemOperations` Hook，行为不变

## i18n

### 新增文案

| Key | English | 中文 |
|-----|---------|------|
| `navSyncItems` | Sync Items | 同步项 |
| `syncItemManagementTitle` | Sync Item Management | 同步项管理 |
| `filterByRepo` | Filter by repository | 按仓库筛选 |
| `allRepositories` | All repositories | 所有仓库 |
| `syncItemsEmptyHint` | No sync items yet. Add some from a repository drawer. | 暂无同步项，请在仓库抽屉中添加。 |
| `appShortcutSyncItems` | Go to Sync Items | 跳转到同步项 |
| `allSyncItemsLoadError` | Failed to load sync items | 加载同步项失败 |
| `retry` | Retry | 重试 |

所有 key 必须同时添加到 `i18n.ts` 的 `en` 和 `zh` 对象。

## 可访问性

- `Autocomplete` 组件设置 `aria-label={t('filterByRepo')}`
- 加载状态的 `CircularProgress` 设置 `aria-label={t('loading')}`（复用现有 key）
- 错误状态的 `Alert` 使用 `role="alert"`
- 空状态 `EmptyState` 组件已有 `aria` 支持
- 键盘焦点顺序：页面标题 → 仓库筛选 → 工具栏 → 列表

## 响应式行为

- 窄屏（`isSmallScreen`）：侧边栏变为临时 Drawer，"同步项"导航项出现在移动菜单中
- `Autocomplete` 筛选在窄屏下宽度 100%
- `SyncItemListView` 已使用 `flexWrap: 'wrap'`，适配窄屏

## Scenario: 用户从侧边栏访问同步项管理

1. 用户点击侧边栏"同步项"导航项（或按 `g i` 快捷键）
2. 路由导航到 `/sync-items`
3. `SyncItemManagementView` 挂载，调用 `refreshAllSyncItems()`
4. 加载中显示 `CircularProgress`
5. 加载完成显示所有仓库的所有同步项（`SyncItemListView` 渲染）
6. 用户通过 `Autocomplete` 选择仓库"owner/repo"，列表过滤为该仓库的同步项
7. 用户点击同步按钮，进度条实时更新，完成后 toast 提示
8. 用户清空筛选，列表恢复显示全部

## Scenario: 仓库抽屉中的同步项 Tab 保持不变

1. 用户点击仓库名打开抽屉
2. 抽屉显示"概览"、"同步项"、"任务"三个 Tab
3. 切换到"同步项"Tab，调用 `api.listSyncItems({ repo_id: selectedRepo })` 获取仓库级同步项
4. 所有操作（同步/取消/编辑/删除/移动/批量）通过 `useSyncItemOperations` Hook 执行，行为与变更前一致
5. 现有 `RepositoryView` 测试全部通过（无修改）

## Scenario: 键盘快捷键导航

1. 用户按下 `g` 键，进入快捷键前缀模式（800ms 超时）
2. 在 800ms 内按下 `i` 键
3. 路由导航到 `/sync-items`
4. 视图加载并显示同步项管理界面
5. `ShortcutsHelpDialog` 中可见 `g i` → `t('appShortcutSyncItems')` 条目
6. 如用户在输入框聚焦时按 `g i`，不触发导航（`isTypingInInput` guard）

## Scenario: 中英文切换

1. 用户点击侧边栏底部的语言切换按钮
2. 侧边栏"同步项"导航项文案在中文（"同步项"）和英文（"Sync Items"）之间切换
3. 同步项管理视图标题、筛选 placeholder、空状态提示、错误信息、快捷键帮助对话框文案全部正确切换
4. 无需页面刷新，切换即时生效

## Scenario: 加载失败与重试

1. 用户导航到 `/sync-items`
2. `refreshAllSyncItems()` 调用 `api.listSyncItems()` 失败（网络错误）
3. 视图显示 `Alert` 错误信息（`t('allSyncItemsLoadError')`）+ "重试"按钮
4. 用户点击"重试"，重新调用 `refreshAllSyncItems()`
5. 成功后显示同步项列表

## Scenario: 跨视图数据一致性

1. 用户在侧边栏视图删除同步项 A（属于仓库 R）
2. `refreshAllSyncItems()` 被调用，`allSyncItems` 更新（项 A 消失）
3. 如 `selectedRepo === R`，`refreshSyncItems(R)` 也被调用，`syncItems` 更新
4. 用户切换到仓库 R 的抽屉，"同步项"Tab 不再显示项 A
5. 反向：用户在抽屉中添加同步项 B → `refreshSyncItems(R)` + `refreshAllSyncItems()` 被调用 → 侧边栏视图也显示项 B
