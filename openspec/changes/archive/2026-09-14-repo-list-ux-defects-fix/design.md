# Design: repo-list-ux-defects-fix

## 修复方案

### 方案: 逐层修复，按功能域分组并行

#### 1. 数据层修复（P0-1, P0-2, P1-8~P1-12）

**domain.ts**:
- `RepositoryListItem` 添加 `all_paused: boolean` 和 `has_active_tasks: boolean` 字段
- `RepositoryListItem` 改为 `extends GitRepository` 继承关系
- `aggregated_status` 改为联合类型 `'synced' | 'partial' | 'failed' | 'not_synced'`
- `SyncItem.last_status` 改为 `'success' | 'failed' | 'pending' | null`
- `SyncItem.item_type` 改为 `'source' | 'release'`
- 新增 `ItemPatch` 接口，`api.updateSyncItem` 签名改为 `(id: string, patch: ItemPatch)`
- `SyncTask.status` 改为联合类型

**后端 Rust**:
- `RepositoryListItem` struct 添加 `all_paused: bool` 和 `has_active_tasks: bool`
- `get_repo_summary()` SQL 查询中通过子查询计算这两个字段

**前端临时方案**（后端未就绪时）:
- `RepositoryView.tsx` 的 `getIsPaused()` 从 `allSyncItems` 计算: `allSyncItems.filter(s => s.repo_id === repo.id).every(s => s.paused)`
- `getHasActiveTasks()` 从 `activeTaskIds` 集合匹配

#### 2. CSS 样式层修复（P0-3, P0-4, P1-13~P1-24, P2-1~P2-20）

**theme.css 补全设计系统类**:
- `.popover` — `position: fixed; z-index: 50; opacity/transform 过渡`
- `.popover-header`, `.popover-body`, `.popover-footer` — 结构化区域
- `.action-btn` — 28x28px 方形按钮 + hover 变 accent 色
- `.action-btn.action-delete` — hover 红色主题
- `.hot-zone`, `.hot-zone-content` — cursor:pointer + hover 变 accent 色
- `.badge-platform.github/.gitlab/.gitee` — 平台专属颜色
- `.badge-type.source/.release` — 类型专属颜色
- `.badge-count` — 圆形 pill 计数徽章
- `.badge-dirty` — 配置变更徽标
- `.size-cell-content`, `.size-cell-content.zero` — tabular-nums + 零值灰色
- `.dock-names` — 次要文字颜色
- `.repo-table-wrapper` — 背景/边框/圆角/阴影
- `.sort-indicator` — 排序指示器样式
- `.repo-actions` — `opacity: 0; transition`（非 inline）

**组件 inline style → className 迁移**:
- `RepoRow.tsx:116` — 移除 `style={{ opacity: 0 }}`，改用 `.repo-actions` 类
- `RepoTable.tsx:38,44` — 移除 `style={{ background: 'var(--bg-secondary, white)' }}`，改用 `var(--canvas)`
- `RepoRow.tsx:48` — 移除 Tailwind `hover:bg-gray-50`，依赖 CSS `.repo-table tbody tr:hover`
- `StatusPopover.tsx`/`SizePopover.tsx` — 移除所有 Tailwind 颜色类，改用设计系统类
- `RepoDeleteModal.tsx` — 移除 Tailwind 类，改用 `.modal-overlay`/`.modal`/`.btn`/`.btn-danger`

**表格布局**:
- `theme.css` `.repo-table` 添加 `table-layout: fixed`
- `RepoTable.tsx` `<th>` 添加列宽 className

#### 3. 生命周期修复（P0-5~P0-8, P1-6, P1-7, P1-25, P1-26）

**AbortController/mounted flag**:
- `StatusPopover.tsx`/`SizePopover.tsx` — `useEffect` 添加 `let mounted = true` 模式
- `RepoDeleteModal.tsx` — 同上

**竞态防护**:
- `RepositoryView.tsx` — `allSyncItems` 获取使用 `fetchIdRef` 请求序号

**Popover 定位**:
- `StatusPopover.tsx`/`SizePopover.tsx` — 改为 `position: fixed` + `getBoundingClientRect()` 计算位置 + 视口边界检测

**ESC 键 + 背景点击关闭**:
- `StatusPopover.tsx`/`SizePopover.tsx` — 添加 ESC 监听 effect
- `RepoDeleteModal.tsx` — 添加背景 onClick + ESC 监听

**Popover 互斥**:
- `RepoRow.tsx` — `handleStatusClick`/`handleSizeClick` 互斥关闭另一个

**删除确认按钮防重复**:
- `RepoDeleteModal.tsx` — 添加 `confirming` state，`disabled={loading || confirming}`

#### 4. 组件内容修复（P1-1~P1-5, P2-1~P2-8）

**StatusPopover 内容补全**:
- 添加状态文字标签（`statusLabel` 映射函数）
- 添加 `pending` 状态颜色（amber/yellow）
- 类型标签本地化（`源码`/`发布`）+ 类型颜色

**RepoRow 状态展示**:
- 添加"已暂停"徽标（`{isPaused && <span className="badge badge-neutral">{t('paused')}</span>}`）
- 大小零值灰色样式
- 删除按钮危险色 hover

**Drawer 基本信息区域**:
- `RepositoryView.tsx` — 在同步项列表前添加"基本信息" section

**RepoDeleteModal 完善**:
- 删除预览列表添加"本地文件"描述标签
- 添加 API 错误状态处理
- 删除失败后保持弹窗打开，显示错误信息

#### 5. i18n 补全

- 添加缺失的 i18n key: `statusSuccess`, `statusPending`, `localFiles`, `basicInfo`, `deleting`, `loadFailed` 等

## 不涉及

- 不新增 capability
- 不修改数据库 schema（`all_paused` 和 `has_active_tasks` 通过 SQL 子查询计算，无需新 migration）
- 不引入新的 public API（仅扩展现有 API 响应字段）
