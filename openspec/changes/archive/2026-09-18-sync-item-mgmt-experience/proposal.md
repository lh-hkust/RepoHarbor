## Why

RepoHarbor 同步项管理存在多处体验问题：创建 Source 同步项时默认分支写死 "main"（部分仓库无 main 分支）；抽屉工具栏对少量同步项过重；dirty 同步项在非 mirror 模式下不自动清理旧缓存；访问仓库列表页时自动打开第一个仓库抽屉；缺少仓库活跃度时间展示。这些问题影响用户日常使用效率和直观感知。

## What Changes

- **Source 同步项默认分支优化**：创建同步项时通过平台 API 实时查询仓库 `default_branch` 并自动填充，同时提供分支列表下拉选择
- **抽屉工具栏折叠式优化**：默认只展示排序控件，点击"更多筛选"展开完整工具栏（搜索/状态/类型/大小区间）
- **dirty 自动清理统一化**：无论 mirror 模式与否，dirty 同步项在下次同步时自动清理旧缓存目录，因为旧分支/路径的缓存对新同步不再有用
- **抽屉激活时机修复**：访问 #/repositories 页面时不再自动打开第一个仓库的抽屉
- **布局间距优化**：优化文字与边缘的距离，提升视觉舒适度
- **最近更新时间展示**：同步时记录 `last_commit_date`（Source 类型）/ `latest_release_date`（Release 类型）到 sync_items 表，前端以相对时间展示（xx分钟前/xx小时前/xx天前/xx周前，小于4周）

## Capabilities

### New Capabilities

- `sync-item-activity-tracking`: 同步项活跃度追踪——记录和展示 Source 同步项分支最近提交日期、Release 同步项最新发布日期，以相对时间格式展示

### Modified Capabilities

- `sync-item-management`: 新增创建同步项时自动查询 default_branch 和分支列表的行为；抽屉工具栏改为折叠式；抽屉不再自动打开
- `dirty-flag-cleanup`: dirty 清理行为从仅 mirror 模式自动清理改为所有模式自动清理
- `repo-list-ux`: 仓库列表页不再自动打开第一个仓库的抽屉

## Impact

- **后端**：
  - `crates/server/src/routes/items.rs`：创建同步项时查询 default_branch
  - `crates/core/src/task_manager.rs`：dirty 清理逻辑统一（移除 mirror 条件判断）
  - `crates/core/src/db/entity/sync_item.rs`：新增 `last_commit_date` / `latest_release_date` 字段
  - `crates/core/src/db/repository/sync_item.rs`：新增字段读写
  - `crates/server/src/routes/repositories.rs`：可能新增分支列表查询端点
  - 平台 API 调用层：查询仓库分支列表
- **前端**：
  - `frontend/src/components/AddSyncItemModal.tsx`：分支选择改为下拉框，实时加载分支列表
  - `frontend/src/components/SyncItemListView.tsx`：工具栏折叠式改造
  - `frontend/src/context/ConfigContext.tsx`：移除自动选中第一个仓库逻辑
  - `frontend/src/components/RepositoryView.tsx`：布局间距优化
  - `frontend/src/components/SyncItemRow.tsx`：相对时间展示
  - `frontend/src/i18n.ts`：新增相对时间国际化文案
  - `frontend/src/domain.ts`：SyncItem 接口新增字段
- **数据库**：sync_items 表新增 `last_commit_date` 和 `latest_release_date` 列（迁移）
