# storage-space-analysis Specification

## Purpose
按多维度（dock、仓库、同步项类型 source/release）分析存储空间占用，支持列表端点按大小排序和区间筛选，存储大小在同步完成后持久化到 DB。

## Requirements

### Requirement: Storage size persistence

系统 SHALL 在 `sync_items` 表中持久化每个同步项的存储占用大小（`storage_size` 字段，i64，默认 0）。存储大小在同步完成后通过文件系统遍历计算并写入 DB。

#### Scenario: Sync item without sync history

- **WHEN** 一个同步项从未执行过同步
- **THEN** 该同步项的 `storage_size` 为 0

#### Scenario: Storage size updated after sync

- **WHEN** 一个同步项完成同步（成功或失败但有部分写入）
- **THEN** 系统遍历该同步项对应的目标路径计算总大小
- **AND** 将计算结果写入 `sync_items.storage_size` 字段

#### Scenario: Sync item path not exists

- **WHEN** 同步完成后目标路径不存在
- **THEN** `storage_size` 更新为 0

### Requirement: Multi-dimensional storage analysis API

系统 SHALL 提供 `GET /api/stats/storage-analysis` 端点，返回多维度存储占用分析结果，支持按 dock、仓库、同步项类型（source/release）及其组合聚合。

#### Scenario: Global storage breakdown

- **WHEN** 客户端请求 `GET /api/stats/storage-analysis`（无参数）
- **THEN** 系统返回全局汇总，包含 `total_size`、`source_size`（所有 item_type=repo 的同步项大小之和）、`release_size`（所有 item_type=release 的同步项大小之和）、`source_count`、`release_count`

#### Scenario: Per-dock storage breakdown

- **WHEN** 客户端请求 `GET /api/stats/storage-analysis?group_by=dock`
- **THEN** 系统返回按 dock 分组的存储占用列表，每项包含 `dock_id`、`dock_name`、`total_size`、`source_size`、`release_size`、`source_count`、`release_count`

#### Scenario: Per-repository storage breakdown

- **WHEN** 客户端请求 `GET /api/stats/storage-analysis?group_by=repository`
- **THEN** 系统返回按仓库分组的存储占用列表，每项包含 `repo_id`、`repo_owner`、`repo_name`、`total_size`、`source_size`、`release_size`、`source_count`、`release_count`

#### Scenario: Per-dock repository breakdown

- **WHEN** 客户端请求 `GET /api/stats/storage-analysis?group_by=dock_repository`
- **THEN** 系统返回按 dock 和仓库组合分组的存储占用列表，每项包含 `dock_id`、`dock_name`、`repo_id`、`repo_owner`、`repo_name`、`total_size`、`source_size`、`release_size`

#### Scenario: Filter by dock

- **WHEN** 客户端请求 `GET /api/stats/storage-analysis?dock_id=<id>`
- **THEN** 系统仅返回该 dock 范围内的分析数据

### Requirement: Dock list size sort and filter

系统 SHALL 在 `GET /api/docks` 端点支持按存储大小排序和区间筛选。排序和筛选基于 dock 下所有同步项的 `storage_size` 之和。

#### Scenario: Sort docks by size descending

- **WHEN** 客户端请求 `GET /api/docks?sort_by=size&sort_order=desc`
- **THEN** 系统返回的 dock 列表按存储总大小从大到小排列
- **AND** 每项包含 `total_size` 字段（该 dock 下所有同步项 storage_size 之和）

#### Scenario: Sort docks by size ascending

- **WHEN** 客户端请求 `GET /api/docks?sort_by=size&sort_order=asc`
- **THEN** 系统返回的 dock 列表按存储总大小从小到大排列

#### Scenario: Filter docks by size range

- **WHEN** 客户端请求 `GET /api/docks?size_min=1073741824&size_max=10737418240`
- **THEN** 系统仅返回存储总大小在 1GB 到 10GB 之间的 dock

#### Scenario: Dock list includes total_size field

- **WHEN** 客户端请求 `GET /api/docks`
- **THEN** 每项 dock 包含 `total_size` 字段，值为该 dock 下所有同步项 storage_size 之和

### Requirement: Repository list size sort and filter

系统 SHALL 在 `GET /api/repositories` 端点支持按存储大小排序和区间筛选。排序和筛选基于该仓库在指定 dock（或全部 dock）下所有同步项的 `storage_size` 之和。

#### Scenario: Sort repositories by size

- **WHEN** 客户端请求 `GET /api/repositories?sort_by=size&sort_order=desc`
- **THEN** 系统返回的仓库列表按存储总大小从大到小排列
- **AND** 每项包含 `total_size` 字段

#### Scenario: Filter repositories by size range

- **WHEN** 客户端请求 `GET /api/repositories?size_min=1048576&size_max=104857600`
- **THEN** 系统仅返回存储总大小在 1MB 到 100MB 之间的仓库

#### Scenario: Repository list includes total_size field

- **WHEN** 客户端请求 `GET /api/repositories`
- **THEN** 每项仓库包含 `total_size` 字段，值为该仓库所有同步项 storage_size 之和

### Requirement: Sync item list size sort and filter

系统 SHALL 在 `GET /api/sync-items` 端点支持按存储大小排序和区间筛选。排序和筛选基于 `sync_items.storage_size` 字段。

#### Scenario: Sort sync items by size

- **WHEN** 客户端请求 `GET /api/sync-items?sort_by=size&sort_order=desc`
- **THEN** 系统返回的同步项列表按 storage_size 从大到小排列

#### Scenario: Filter sync items by size range

- **WHEN** 客户端请求 `GET /api/sync-items?size_min=1048576&size_max=104857600`
- **THEN** 系统仅返回 storage_size 在指定区间内的同步项

#### Scenario: Sync item list includes storage_size field

- **WHEN** 客户端请求 `GET /api/sync-items`
- **THEN** 每项同步项包含 `storage_size` 字段
