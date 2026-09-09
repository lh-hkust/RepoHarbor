## MODIFIED Requirements

### Requirement: 全局存储统计 API

系统 SHALL 提供 `GET /api/stats/storage` 端点，返回全局存储统计汇总，包含：总 dock 数、总同步项数、总文件数、总占用大小、git cache 占用大小、源码(source)占用大小、制品(release)占用大小、源码同步项数、制品同步项数。source_size 和 release_size 从 DB 的 `sync_items.storage_size` 字段按 `item_type` 聚合获取。

#### Scenario: 获取全局统计

- **WHEN** 客户端请求 `GET /api/stats/storage`
- **THEN** 系统返回 JSON 包含 `total_docks`、`total_sync_items`、`total_files`、`total_size`（字节）、`cache_size`（字节）、`source_size`（字节，item_type=repo 的 storage_size 之和）、`release_size`（字节，item_type=release 的 storage_size 之和）、`source_count`、`release_count`

#### Scenario: 无任何数据时

- **WHEN** 数据库中无 dock 和同步项
- **THEN** 系统返回所有数值为 0 的统计

### Requirement: 单 dock 存储统计 API

系统 SHALL 提供 `GET /api/stats/storage?dock_id=<id>` 端点，返回指定 dock 的存储统计，包含：dock 名称、同步项数、文件数、占用大小、源码占用大小、制品占用大小、源码同步项数、制品同步项数。

#### Scenario: 获取单 dock 统计

- **WHEN** 客户端请求 `GET /api/stats/storage?dock_id=<id>` 且 dock 存在
- **THEN** 系统返回该 dock 的 `dock_name`、`sync_items_count`、`files_count`、`total_size`、`source_size`、`release_size`、`source_count`、`release_count`

#### Scenario: dock 不存在

- **WHEN** 客户端请求 `GET /api/stats/storage?dock_id=<nonexistent>`
- **THEN** 系统返回 404

## ADDED Requirements

### Requirement: 存储统计仪表盘 source/release 分类展示

前端 SHALL 在存储统计仪表盘中展示 source 和 release 的分类统计，包括全局分类汇总和各 dock 的分类细分。

#### Scenario: 全局分类汇总

- **WHEN** 用户查看存储统计仪表盘
- **THEN** 全局汇总区域展示 source_size 和 release_size 两个分类的大小
- **AND** 显示 source_count 和 release_count

#### Scenario: Dock 分类细分

- **WHEN** 用户展开某 dock 的统计卡片
- **THEN** 展示该 dock 的 source_size、release_size、source_count、release_count
