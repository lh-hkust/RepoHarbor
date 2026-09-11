# rest-api Specification

## Purpose
TBD - created by archiving change core-sync-engine. Update Purpose after archive.

## Requirements

### Requirement: Config API endpoints

系统 SHALL 提供配置管理的 REST API 端点：GET /api/config 获取完整配置，PUT /api/config 替换完整配置，POST /api/config/import 导入 JSON，GET /api/config/export 导出 JSON。

#### Scenario: Get full config

- **WHEN** 客户端发送 GET /api/config
- **THEN** 系统返回完整配置 JSON（rootDirectories、folderGroups、items、settings）
- **AND** llm_api_key 不包含在响应中

#### Scenario: Import config

- **WHEN** 客户端发送 POST /api/config/import，body 为 JSON 字符串
- **AND** 配置通过验证
- **THEN** 系统替换数据库中的配置并返回成功

### Requirement: Sync item CRUD endpoints

系统 SHALL 提供同步项的 CRUD 端点：POST /api/items 批量创建，GET /api/items 列表查询，GET /api/items/:id 详情，PATCH /api/items/:id 部分更新，DELETE /api/items/:id 删除。

#### Scenario: Create items from URLs

- **WHEN** 客户端发送 POST /api/items，body 包含 urls 数组、rootId、folderGroup
- **THEN** 系统解析每个 URL，创建 sync_items 记录和 destinations 记录
- **AND** 返回创建的 items 列表

#### Scenario: Move item to new folder

- **WHEN** 客户端发送 POST /api/items/:id/move，body 包含 rootId、folderGroup、moveFiles
- **THEN** 系统更新目标的 rootId 和 folderGroup
- **AND** 若 moveFiles 为 true，物理移动已同步的文件

### Requirement: Destination management endpoints

系统 SHALL 提供目标管理端点：POST /api/items/:id/destinations 创建，PATCH /api/items/:id/destinations/:destId 更新，DELETE /api/items/:id/destinations/:destId 删除。

#### Scenario: Add secondary destination

- **WHEN** 客户端发送 POST /api/items/:id/destinations，mode 为 copy 或 symlink
- **AND** 该同步项已有且仅有一个 direct 目标
- **THEN** 系统创建新的 destinations 记录

#### Scenario: Reject second direct destination

- **WHEN** 客户端发送 POST /api/items/:id/destinations，mode 为 direct
- **AND** 该同步项已有一个 direct 目标
- **THEN** 系统返回 409 Conflict 错误

### Requirement: Two-phase sync operation endpoints

系统 SHALL 提供两阶段同步操作端点：POST /api/sync/preview 预览变更并返回 previewId，POST /api/sync/execute 使用 previewId 执行同步，POST /api/sync/cancel 使用 previewId 取消暂停的同步。

#### Scenario: Preview returns changes and previewId

- **WHEN** 客户端发送 POST /api/sync/preview，body 包含 itemIds
- **THEN** 系统执行 clone、compare_trees 和异常检测
- **AND** 返回 { previewId, commit, changes, exceptions }
- **AND** 缓存 clone 结果到内存和磁盘供 execute 复用

#### Scenario: Auto-sync without exceptions (preview → execute)

- **WHEN** 客户端发送 POST /api/sync/preview
- **AND** 返回的 exceptions 为空
- **AND** 客户端自动发送 POST /api/sync/execute，body 包含 previewId
- **THEN** 系统复用缓存的 clone 结果执行 apply_sync
- **AND** 返回 { files_added, files_modified, files_deleted }

#### Scenario: Preview with exception pauses

- **WHEN** 客户端发送 POST /api/sync/preview
- **AND** 检测到异常（大规模删除、许可证类型变更、源不可用）
- **THEN** 系统返回 previewId、changes 和 exceptions
- **AND** 不执行文件变更
- **AND** 前端展示异常详情供用户确认

#### Scenario: Confirm paused sync with force

- **WHEN** 之前同步因异常暂停
- **AND** 用户确认继续
- **AND** 客户端发送 POST /api/sync/execute，body 包含 previewId 和 force=true
- **THEN** 系统复用缓存的 clone 结果跳过异常检查执行 apply_sync

#### Scenario: Cancel paused sync

- **WHEN** 之前同步因异常暂停
- **AND** 用户取消同步
- **AND** 客户端发送 POST /api/sync/cancel，body 包含 previewId
- **THEN** 系统清理缓存的 clone 结果和预览数据
- **AND** 不执行任何文件变更

#### Scenario: Preview cache expiry

- **WHEN** 客户端发送 POST /api/sync/execute，body 包含 previewId
- **AND** previewId 对应的缓存已过期或不存在
- **THEN** 系统返回错误，提示需要重新执行 preview

### Requirement: Filesystem browse endpoints

系统 SHALL 提供文件系统浏览端点：GET /api/fs/browse 列举目录内容，POST /api/fs/validate 验证路径。

#### Scenario: Browse directory

- **WHEN** 客户端发送 GET /api/fs/browse?path=D:\
- **THEN** 系统返回该路径下的条目列表（name, isDir）

#### Scenario: Validate path

- **WHEN** 客户端发送 POST /api/fs/validate?path=D:\RepoMirror
- **THEN** 系统返回 { exists, isDir, isReadable }

### Requirement: Settings endpoints

系统 SHALL 提供设置端点：GET /api/settings 获取设置，PUT /api/settings 部分更新设置。

#### Scenario: Get settings without API key

- **WHEN** 客户端发送 GET /api/settings
- **THEN** 系统返回所有设置项
- **AND** llm_api_key 返回空字符串

#### Scenario: Update settings

- **WHEN** 客户端发送 PUT /api/settings，body 包含部分设置项
- **THEN** 系统更新对应的设置项
- **AND** 未包含的设置项保持不变

### Requirement: Unified error response format

系统 SHALL 在所有 API 错误响应中使用统一的 JSON 格式：{ "error": "描述", "category": "分类" }。

#### Scenario: Validation error

- **WHEN** 客户端发送无效请求
- **THEN** 系统返回 HTTP 400
- **AND** 响应体为 { "error": "具体描述", "category": "validation" }

#### Scenario: Upstream git error

- **WHEN** git 命令执行失败
- **THEN** 系统返回 HTTP 502
- **AND** 响应体包含 error 和 category（network/auth/not_found/git_error/api_rate_limit/unknown）

### Requirement: Dock scheduler toggle endpoint

系统 SHALL 通过 `PATCH /api/docks/:id` 端点支持 `scheduler_enabled` 字段的部分更新，切换渡口级调度开关。

#### Scenario: Toggle dock scheduler off

- **WHEN** 客户端发送 `PATCH /api/docks/:id`，body 包含 `{ "scheduler_enabled": false }`
- **THEN** 系统更新该渡口的 `scheduler_enabled` 为 false
- **AND** 取消该渡口下所有正在运行的同步任务
- **AND** 返回更新后的 Dock 对象（包含新的 `scheduler_enabled` 值）

#### Scenario: Toggle dock scheduler on

- **WHEN** 客户端发送 `PATCH /api/docks/:id`，body 包含 `{ "scheduler_enabled": true }`
- **THEN** 系统更新该渡口的 `scheduler_enabled` 为 true
- **AND** 不立即触发同步，等待下一次调度 tick

### Requirement: Scheduler status includes dock states

系统 SHALL 在 `GET /api/scheduler/status` 响应中包含各渡口的调度开关状态。

#### Scenario: Get scheduler status with dock states

- **WHEN** 客户端发送 `GET /api/scheduler/status`
- **THEN** 系统返回全局调度开关状态
- **AND** 返回各渡口的 `{ dock_id, dock_name, scheduler_enabled }` 列表

### Requirement: Release asset classification endpoint

系统 SHALL 提供 `POST /api/releases/classify` 端点，接收 GitHub 仓库 owner 和 repo，自动获取最新 Release 制品列表并返回每个制品的分类结果。

#### Scenario: Classify release assets

- **WHEN** 客户端发送 `POST /api/releases/classify`，body 包含 `{ "owner": "rust-lang", "repo": "rust-analyzer" }`
- **THEN** 系统获取该仓库最新 Release 的制品列表
- **AND** 对每个制品执行规则引擎分类
- **AND** 返回 `{ "assets": [{ "name": "...", "os": "windows", "arch": "x64" }, ...] }`
- **AND** 无法识别的 os 或 arch 字段值为 `null`

#### Scenario: Classify with proxy

- **WHEN** 客户端发送 `POST /api/releases/classify`，body 包含 `{ "owner": "...", "repo": "...", "proxy": "http://127.0.0.1:7890" }`
- **THEN** 系统使用指定代理获取 Release 制品列表

#### Scenario: Repository not found

- **WHEN** 客户端发送 `POST /api/releases/classify`，但 owner/repo 不存在
- **THEN** 系统返回 HTTP 404，错误 category 为 `not_found`

#### Scenario: No releases available

- **WHEN** 客户端发送 `POST /api/releases/classify`，但该仓库没有 Release
- **THEN** 系统返回 `{ "assets": [] }`

### Requirement: 日志清理 API 端点

系统 SHALL 提供 `POST /api/logs/cleanup` API 端点，支持可选筛选参数：`dock_id`（渡口 ID）、`start_date`（开始日期）、`end_date`（结束日期）、`status`（状态，数组格式）、`source`（来源）、`dry_run`（预览模式）。不传任何筛选参数时系统 SHALL 执行默认的天数+数量策略清理。

#### Scenario: 无筛选参数清理
- **WHEN** 客户端发送 `POST /api/logs/cleanup` 无 body
- **THEN** 系统使用 `log_retention_days` 和 `log_retention_count` 设置执行清理
- **AND** 返回 `{ deleted: N }`

#### Scenario: 带筛选参数清理
- **WHEN** 客户端发送 `POST /api/logs/cleanup` 带 `{ dock_id: "dock-001", status: ["failed"] }`
- **THEN** 系统仅清理符合条件的日志记录
- **AND** 返回 `{ deleted: N }`

#### Scenario: 预览模式
- **WHEN** 客户端发送 `POST /api/logs/cleanup` 带 `{ dry_run: true, status: ["failed"] }`
- **THEN** 系统返回 `{ would_delete: N }` 但不删除任何记录

### Requirement: Repository list aggregated response

系统 SHALL 在 GET /api/repositories 响应中为每个仓库返回聚合字段：`sync_item_count`（同步项数量）、`dock_names`（关联渡口名称数组）、`aggregated_status`（聚合同步状态：idle/syncing/error/mixed）、`has_dirty_items`（是否存在 dirty 同步项）。

#### Scenario: List repositories with aggregated fields

- **WHEN** 客户端发送 GET /api/repositories
- **THEN** 系统返回仓库列表，每个仓库包含 sync_item_count、dock_names、aggregated_status、has_dirty_items 字段
- **AND** aggregated_status 为该仓库所有同步项的聚合状态

#### Scenario: Filter repositories by dock

- **WHEN** 客户端发送 GET /api/repositories?dock_id=:id
- **THEN** 系统返回该渡口下的仓库列表，包含聚合字段

### Requirement: Repository delete preview endpoint

系统 SHALL 提供 GET /api/repositories/:id/delete-preview 端点，返回删除该仓库的影响范围预览，包括关联的同步项列表、同步任务数量、本地文件路径列表。

#### Scenario: Preview repository deletion

- **WHEN** 客户端发送 GET /api/repositories/:id/delete-preview
- **THEN** 系统返回 `{ sync_items: [...], task_count: N, local_files: [...] }`
- **AND** sync_items 包含每个同步项的 id、source_url、storage_size
- **AND** local_files 包含将被删除的本地文件路径列表

#### Scenario: Preview non-existent repository

- **WHEN** 客户端发送 GET /api/repositories/:id/delete-preview，但 id 不存在
- **THEN** 系统返回 HTTP 404，错误 category 为 not_found

### Requirement: Repository cascade delete

系统 SHALL 在 DELETE /api/repositories/:id 时执行级联删除：删除 sync_items 记录、sync_tasks 记录、dock_repository 关联、repositories 记录，并删除已同步的本地文件。

#### Scenario: Delete repository with cascade

- **WHEN** 客户端发送 DELETE /api/repositories/:id
- **THEN** 系统删除该仓库的所有 sync_items 记录
- **AND** 删除该仓库的所有 sync_tasks 记录
- **AND** 删除 dock_repository 关联记录
- **AND** 删除 repositories 记录
- **AND** 删除已同步的本地文件
- **AND** 返回 `{ success: true, deleted_items: N, deleted_files: M }`

#### Scenario: Delete non-existent repository

- **WHEN** 客户端发送 DELETE /api/repositories/:id，但 id 不存在
- **THEN** 系统返回 HTTP 404，错误 category 为 not_found
