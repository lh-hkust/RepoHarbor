# sync-item-management Specification

## Purpose
TBD - created by archiving change sync-config-safety. Update Purpose after archive.

## Requirements

### Requirement: Sync item CRUD endpoints

系统 SHALL 提供同步项的 CRUD 端点：POST /api/items 批量创建，GET /api/items 列表查询，GET /api/items/:id 详情，PATCH /api/items/:id 部分更新，DELETE /api/items/:id 删除，POST /api/sync-items/:id/config-preview 配置变更预览。SyncItem 响应 SHALL 包含 `paused` 布尔字段，标识该同步项是否被永久暂停调度。PATCH /api/items/:id SHALL 支持更新 `paused` 字段。创建 Source 同步项时，系统 SHALL 通过平台 API 实时查询仓库的 `default_branch` 作为默认分支，不再硬编码 "main"。系统 SHALL 提供分支列表查询端点 GET /api/repositories/:id/branches，返回该仓库的所有分支列表，供前端下拉选择。

#### Scenario: Create items from URLs

- **WHEN** 客户端发送 POST /api/items，body 包含 urls 数组、rootId、folderGroup
- **THEN** 系统解析每个 URL，创建 sync_items 记录和 destinations 记录
- **AND** 返回创建的 items 列表，每个 item 的 paused 默认为 false
- **AND** Source 类型同步项的 branch 字段使用平台 API 查询到的 default_branch

#### Scenario: Create source item with auto-detected default branch

- **WHEN** 客户端发送 POST /api/items 创建 Source 类型同步项，未指定 branch
- **THEN** 系统通过平台 API 查询该仓库的 default_branch
- **AND** 使用查询到的 default_branch 作为同步项的 branch 字段
- **AND** 若平台 API 返回 default_branch 为 null 或查询失败，回退到 "main"

#### Scenario: Query branch list for repository

- **WHEN** 客户端发送 GET /api/repositories/:id/branches
- **THEN** 系统通过平台 API 查询该仓库的分支列表
- **AND** 返回分支名称数组，default_branch 排在首位
- **AND** 若查询失败返回空数组，不阻塞同步项创建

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

### Requirement: 同步项抽屉工具栏折叠式展示

系统 SHALL 在同步项抽屉中默认只展示排序控件，点击"更多筛选"按钮后展开完整工具栏（搜索、状态筛选、类型筛选、大小区间筛选）。

#### Scenario: 默认只展示排序

- **WHEN** 用户打开仓库抽屉的同步项 Tab
- **THEN** 系统默认只展示排序按钮（按大小/按名称 + 升序/降序）
- **AND** 不展示搜索框、状态筛选、类型筛选、大小区间筛选

#### Scenario: 点击更多筛选展开

- **WHEN** 用户点击"更多筛选"按钮
- **THEN** 系统展开搜索框、状态筛选下拉、类型筛选下拉、大小区间筛选按钮
- **AND** "更多筛选"按钮变为"收起筛选"

#### Scenario: 点击收起筛选折叠

- **WHEN** 用户点击"收起筛选"按钮
- **THEN** 系统隐藏搜索框、状态筛选、类型筛选、大小区间筛选
- **AND** 仅保留排序控件

#### Scenario: 折叠状态下搜索快捷入口

- **WHEN** 同步项数量超过 10 个
- **THEN** 系统在折叠状态下额外展示搜索框
- **AND** 其他筛选控件仍需展开后可见

### Requirement: 仓库列表页不自动打开抽屉

系统 SHALL 在用户导航到仓库列表页（#/repositories）时，不自动打开任何仓库的同步项抽屉。

#### Scenario: 访问仓库列表页不打开抽屉

- **WHEN** 用户导航到 #/repositories 页面
- **THEN** 系统加载仓库列表表格
- **AND** 不自动选中任何仓库
- **AND** 同步项抽屉保持关闭状态

#### Scenario: 用户手动打开抽屉

- **WHEN** 用户在仓库列表中点击仓库名
- **THEN** 系统打开该仓库的同步项抽屉
- **AND** 抽屉显示该仓库的同步项列表
