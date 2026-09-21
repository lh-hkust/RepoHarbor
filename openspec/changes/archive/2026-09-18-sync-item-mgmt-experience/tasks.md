## 1. 数据库迁移与数据模型

- [x] 1.1 在 `sync_items` 表新增 `last_commit_date` 和 `latest_release_date` 列（SQLite ALTER TABLE ADD COLUMN，使用 `add_column_if_not_exists` 幂等操作），验证迁移脚本执行成功且现有数据不受影响；旧数据 NULL 值在下次同步时自动填充 <!-- comet-task:4fe31d40-14e4-403e-b3a3-69cdb531a850 -->
- [x] 1.2 更新 `crates/core/src/db/entity/sync_item.rs` 实体模型，新增 `last_commit_date: Option<String>` 和 `latest_release_date: Option<String>` 字段（Entity 层用 String 兼容 SQLite），验证 `cargo build` 通过 <!-- comet-task:4687bad1-8403-4e19-815e-99f6f618c493 -->
- [x] 1.3 更新 `crates/core/src/models.rs` 的 `SyncItem` 结构体，新增 `last_commit_date: Option<chrono::DateTime<chrono::Utc>>` 和 `latest_release_date: Option<chrono::DateTime<chrono::Utc>>`（Model 层用 DateTime 类型安全，与 `last_synced_at` 一致）；`NewSyncItem` 不新增字段（由同步后填充），验证 `cargo build` 通过 <!-- comet-task:07e66ad3-d161-4056-99f0-cff5c6aa43cc -->
- [x] 1.4 更新 `crates/core/src/db/repository/sync_item.rs` 的 `entity_to_sync_item` 转换逻辑，新增日期字段解析（`parse_from_rfc3339`）；新增 `update_commit_date` 和 `update_release_date` 方法（使用 `update_many().col_expr()` 模式），验证 `cargo test` 通过 <!-- comet-task:bdcaaacb-b22d-41d0-b55d-3e0228f735d9 -->

## 2. 后端：分支查询 API

- [x] 2.1 新增 `GET /api/repositories/:id/branches` 端点，通过平台 API 查询仓库分支列表和 default_branch，返回 `{ branches: string[], default_branch: string | null, truncated: boolean, error: boolean }`，验证 API 响应格式正确 <!-- comet-task:b3c4d7a7-ec80-42f8-b3de-6d2831801255 -->
- [x] 2.2 实现平台 API 调用逻辑（GitHub: GET /repos/{owner}/{repo}/branches?per_page=100；GitLab: GET /api/v4/projects/{id}/repository/branches?per_page=100），支持 token 鉴权和代理设置，验证能正确获取分支列表 <!-- comet-task:ec6053ca-4b8e-4b64-8a24-e428d858f270 -->
- [x] 2.3 实现错误处理：平台 API 查询失败时返回 `200 { branches: [], default_branch: null, truncated: false, error: true }`（不报错，不阻塞；增加 `error` 字段让前端可区分"无分支"和"API 失败"），验证 404/rate-limit 场景下端点不崩溃 <!-- comet-task:ad5b0bf2-5faf-4f84-9b52-023b5e3c30c8 -->
- [x] 2.4 更新 `POST /api/items` 创建端点，当未指定 branch 时通过平台 API 查询 default_branch 作为默认值（fallback 到 "main"），验证创建 Source 同步项时 branch 正确 <!-- comet-task:791d29cf-e23f-4bb0-91c6-124337911bc6 -->

## 3. 后端：dirty 清理（保留现有逻辑）

- [x] 3.1 验证 `decide_dirty_cleanup` 函数保持现有逻辑不变：`dirty=true + mirror=true` → `DeletePath`，`dirty=true + mirror=false` → `KeepDirtyWarn`（保护非 mirror 模式下用户手动添加的文件），`dirty=false` → `Skip`，验证单元测试覆盖三种场景 <!-- comet-task:05543232-d676-4602-a899-863a1bbcdd2e -->
- [x] 3.2 验证 `KeepDirtyWarn` 变体和 `DirtyCleanupAction` enum 保持不变，不标记 `#[deprecated]`，验证 `cargo build` 和 `cargo clippy` 通过 <!-- comet-task:3d420fde-31b9-4f02-8508-84dd86217584 -->
- [x] 3.3 验证 dirty 同步项在下次同步时：mirror 模式自动清理旧路径，非 mirror 模式保留 dirty 标记并记录警告，通过 `dirty_flag_lifecycle_test.rs` 集成测试确认 <!-- comet-task:c392fdfa-6bb7-4473-8eb1-66976085f831 -->

## 4. 后端：活跃度时间记录

- [x] 4.1 重构 `fetch_repo_size` → `fetch_repo_info`，扩展 `GitHubRepoInfo` 结构体新增 `pushed_at` 和 `default_branch` 字段，从单次 API 调用（`GET /repos/{owner}/{repo}`）同时获取 size + 活跃度日期 + 默认分支（零额外 API 消耗）；在 Source 同步完成逻辑中，从 `fetch_repo_info` 返回的 `last_activity_at` 提取提交日期，API 未返回时降级到 `GitCommand::log_commit_date`（使用 `self.base_command`，失败时记录 warn 日志），写入 `last_commit_date` 字段，验证同步后字段非空 <!-- comet-task:a6aacb0a-d24b-42d8-8a35-24e0cfbd8c4a -->
- [x] 4.2 在 `Release` 结构体新增 `published_at: Option<chrono::DateTime<chrono::Utc>>` 字段；更新 `GitHubReleaseRaw` 新增 `published_at`、`GitLabReleaseRaw` 新增 `released_at`，在 `From` 实现中用 `parse_from_rfc3339` 解析并统一映射到 `Release.published_at`；更新 `filter_releases` 解构；`sync_releases` 返回 `ReleaseSyncResult { sync_result: SyncResult, latest_release_date: Option<DateTime<Utc>> }`（包含原有 SyncResult 字段），在 Release 同步完成逻辑中提取日期写入 `latest_release_date`，验证同步后字段非空且 `files_added/modified/deleted` 数据未丢失 <!-- comet-task:1fb3dda7-a8a2-4ce1-af78-1ec3d573300c -->
- [x] 4.3 更新 `GET /api/items` 列表端点响应，确保 `last_commit_date` 和 `latest_release_date` 包含在返回数据中（序列化为 ISO 8601 字符串），验证 API 响应包含新字段 <!-- comet-task:5604a6cf-a6b3-4737-a04a-936e56b9ecbd -->

## 5. 前端：分支选择优化

- [x] 5.1 更新 `frontend/src/domain.ts`，新增 `SyncItem` 接口的 `last_commit_date` 和 `latest_release_date` 字段，新增 `BranchInfo` 接口（`branches`, `default_branch`, `truncated`, `error`），验证 TypeScript 编译通过 <!-- comet-task:c7c5c3fd-7051-4b9d-951a-bfa6260d1ad5 -->
- [x] 5.2 更新 `frontend/src/api.ts`，新增 `listBranches(repoId: string)` API 调用函数，返回 `BranchInfo` 类型，验证函数能正确调用后端端点 <!-- comet-task:bea8fd99-5bff-48e7-b64f-8252553a0783 -->
- [x] 5.3 修改 `frontend/src/components/AddSyncItemModal.tsx`，将 branch 输入改为 `Autocomplete freeSolo autoSelect`，打开 Modal 时调用 `listBranches` 加载分支列表（使用 `cancelled` flag 防止请求竞态），默认选中 default_branch，添加 `aria-label`，验证下拉框正确展示分支列表 <!-- comet-task:6057247c-58e9-461a-9555-e2b84404e35c -->
- [x] 5.4 实现分支列表加载失败的 fallback：`error: true` 或 `branches.length === 0` 时显示 `FormHelperText` 提示（"无法获取分支列表，请手动输入"或"分支列表可能不完整"），`freeSolo` 允许用户手动输入，验证网络错误场景下用户仍可手动输入分支名 <!-- comet-task:631d84f8-229f-4138-bc69-b65b65f1416d -->

## 6. 前端：抽屉工具栏折叠式优化

- [x] 6.1 修改 `frontend/src/components/SyncItemListView.tsx`，新增 `showFilters` 状态（默认 false），默认只展示排序控件，验证默认状态下只显示排序按钮 <!-- comet-task:bdd5badb-583f-4d70-b694-dfda387f2f89 -->
- [x] 6.2 实现"更多筛选"/"收起筛选"切换按钮（添加 `aria-expanded`/`aria-controls` 属性），点击展开/折叠搜索框、状态筛选、类型筛选、大小区间筛选（使用 MUI `Collapse` 组件），验证展开/折叠交互和键盘导航正确 <!-- comet-task:6f5c21c0-a60d-4730-ac9d-f2b5d05f0ebd -->
- [x] 6.3 实现自适应逻辑：同步项数量 > 10 时在折叠状态下额外展示搜索框，验证阈值切换行为 <!-- comet-task:95474015-46fd-4dda-9d21-d9a19571c39f -->

## 7. 前端：抽屉激活时机修复

- [x] 7.1 修改 `frontend/src/context/ConfigContext.tsx` 的 `refreshRepositories` 函数，移除自动选中第一个仓库（`setSelectedRepo(repos[0].id)`）和自动加载同步项的逻辑，验证访问 #/repositories 时抽屉不自动打开 <!-- comet-task:df424e9b-c49c-4dd1-8aac-1d95ae22a02f -->
- [x] 7.2 验证用户点击仓库名时抽屉正常打开并加载同步项数据，验证 `RepoRow` 的 `onOpenDrawer` 回调仍正常工作；RepoRow 增加 hover 态和 `cursor: pointer` 让用户知道可点击 <!-- comet-task:e8deaea7-23de-4fa3-8d4a-4288ef90ebec -->

## 8. 前端：布局间距与响应式优化

- [x] 8.1 调整 `frontend/src/components/RepositoryView.tsx` 抽屉内 padding：头部 `p: 3` → `p: 4`，Tab 栏 `px: 3` → `px: 4`，内容区 `p: 3` → `p: 4`，验证文字与边缘距离改善 <!-- comet-task:b234b2ea-ea12-4120-abd0-64d1ba689451 -->
- [x] 8.2 调整 `frontend/src/components/SyncItemListView.tsx` 列表项和工具栏 padding：`px: 3` → `px: 4`（与 RepositoryView 统一），工具栏底部 `pb: 1.5` → `pb: 2`，验证列表项间距一致且与工具栏对齐 <!-- comet-task:d34b3bdf-ca20-4415-8498-d37b2c4fadd2 -->
- [x] 8.3 将 `RepositoryView.tsx` 抽屉宽度从固定 560px 改为响应式断点：`width: { xs: '100%', sm: 560, md: 600, lg: 640 }`，验证宽屏 560-640px、窄屏全屏的响应式行为 <!-- comet-task:d597616f-cb51-4a02-a49d-1e68dcab24ee -->

## 9. 前端：相对时间展示

- [x] 9.1 新增 `frontend/src/utils/relativeTime.ts` 工具函数 `formatRelativeTime(date: string | null, t: TFunction): string`，使用 i18n `t()` 函数（非硬编码 lang），实现分钟/小时/天/周（<4周）相对时间 + 超过 4 周使用 `toLocaleDateString()` fallback，验证各时间段的输出格式和中英文切换 <!-- comet-task:3ae57ac3-4c22-4d08-99e1-57ffc592794f -->
- [x] 9.2 修改 `frontend/src/components/SyncItemRow.tsx`，在同步项行中展示活跃度时间：Source 类型展示 `last_commit_date` 的相对时间，Release 类型展示 `latest_release_date` 的相对时间，用 MUI `Tooltip` 包裹展示完整 `toLocaleString()` 时间，日期为 null 时显示 "—"，验证两种类型正确展示 <!-- comet-task:e9519247-c22c-4dac-bbc4-c44479224ea8 -->
- [x] 9.3 更新 `frontend/src/i18n.ts`，新增相对时间和分支选择相关的中英文文案（minutesAgo/hoursAgo/daysAgo/weeksAgo/justNow/branch/branchListUnavailable/branchListTruncated/hideFilters/showFilters），验证中英文切换时文案正确 <!-- comet-task:8d86fce1-f54d-4315-94dc-bfabd67d7831 -->

## 10. 测试与验证

- [x] 10.1 运行 `cargo test` 验证所有后端单元测试和集成测试通过，包括 dirty 清理三种场景测试、活跃度时间记录测试（API 提取 + git log 降级）、`ReleaseSyncResult` 字段保留测试、`From` 实现日期解析测试 <!-- comet-task:92f0473e-9d98-409a-bdce-0b008f4e2dd9 -->
- [x] 10.2 运行 `cd frontend && npm test` 验证前端测试通过，包括 AddSyncItemModal 分支选择（含请求取消竞态测试）、SyncItemListView 折叠工具栏的组件测试、relativeTime 工具函数测试 <!-- comet-task:0e81d646-7c90-46c3-a5a5-2d8cd9f94716 -->
- [x] 10.3 运行 `cargo build --release -p repoharbor-server` 验证后端编译通过 <!-- comet-task:3f847558-df85-4d5b-b35f-f2819384156d -->
- [x] 10.4 运行 `cd frontend && npm run build` 验证前端构建通过 <!-- comet-task:a7818ff0-165b-4969-8d55-f83023fd7432 -->
