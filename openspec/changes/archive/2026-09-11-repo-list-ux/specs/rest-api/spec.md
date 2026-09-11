## ADDED Requirements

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
