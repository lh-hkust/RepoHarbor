# sync-item-management Specification

## Purpose
TBD - created by archiving change sync-config-safety. Update Purpose after archive.

## Requirements

### Requirement: Sync item CRUD endpoints

系统 SHALL 提供同步项的 CRUD 端点：POST /api/items 批量创建，GET /api/items 列表查询，GET /api/items/:id 详情，PATCH /api/items/:id 部分更新，DELETE /api/items/:id 删除，POST /api/sync-items/:id/config-preview 配置变更预览。SyncItem 响应 SHALL 包含 `paused` 布尔字段，标识该同步项是否被永久暂停调度。PATCH /api/items/:id SHALL 支持更新 `paused` 字段。

#### Scenario: Create items from URLs

- **WHEN** 客户端发送 POST /api/items，body 包含 urls 数组、rootId、folderGroup
- **THEN** 系统解析每个 URL，创建 sync_items 记录和 destinations 记录
- **AND** 返回创建的 items 列表，每个 item 的 paused 默认为 false

#### Scenario: Move item to new folder

- **WHEN** 客户端发送 POST /api/items/:id/move，body 包含 rootId、folderGroup、moveFiles
- **THEN** 系统更新目标的 rootId 和 folderGroup
- **AND** 若 moveFiles 为 true，物理移动已同步的文件

#### Scenario: Update item with dangerous field change

- **WHEN** 客户端发送 PATCH /api/items/:id，body 包含危险字段变更
- **THEN** 系统更新同步项配置
- **AND** 若变更涉及危险字段，自动标记 dirty

#### Scenario: Update item with safe field only

- **WHEN** 客户端发送 PATCH /api/items/:id，body 仅包含非危险字段
- **THEN** 系统直接更新，不标记 dirty

#### Scenario: Config preview before update

- **WHEN** 客户端发送 POST /api/sync-items/:id/config-preview，body 包含拟修改的字段
- **THEN** 系统返回配置变更预览结果（孤儿文件、覆盖文件等）
- **AND** 不执行任何实际修改

#### Scenario: Pause sync item scheduling

- **WHEN** 客户端发送 PATCH /api/items/:id，body 包含 `{ "paused": true }`
- **THEN** 系统将该同步项的 paused 字段设为 true
- **AND** 调度器不再为该同步项创建新任务
- **AND** 已同步的本地文件保留不删除

#### Scenario: Resume sync item scheduling

- **WHEN** 客户端发送 PATCH /api/items/:id，body 包含 `{ "paused": false }`
- **THEN** 系统将该同步项的 paused 字段设为 false
- **AND** 调度器恢复为该同步项创建新任务
