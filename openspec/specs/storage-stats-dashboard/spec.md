# storage-stats-dashboard Specification

## Purpose
提供按 dock 和同步项维度聚合的存储统计能力，文件数和大小通过无截断文件系统遍历获取，同步项数和最近同步时间从 DB 查询。

## Requirements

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

### Requirement: 文件数与大小从无截断遍历获取

文件数和大小 SHALL 通过无截断文件系统遍历获取（调用 `count_files_and_size_unbounded()`），而非从 DB 聚合或使用有 10K 截断的 `count_files_and_size()`。同步项数和最近同步时间从 DB 查询。遍历在 `spawn_blocking` 中执行以避免阻塞异步运行时。

#### Scenario: 大仓库统计不截断

- **WHEN** 某同步项对应目录包含超过 10,000 个文件
- **THEN** 统计 API 返回完整遍历结果，不截断

#### Scenario: 目录不存在

- **WHEN** 某同步项对应的本地目录不存在
- **THEN** 该同步项的文件数和大小均为 0

### Requirement: git cache 占用统计

系统 SHALL 将 git cache 目录占用纳入存储统计。cache 目录路径由应用配置的 `cache_dir` 决定。

#### Scenario: cache 目录存在

- **WHEN** cache 目录存在且包含文件
- **THEN** `cache_size` 反映 cache 目录的实际占用大小

#### Scenario: cache 目录不存在

- **WHEN** cache 目录不存在
- **THEN** `cache_size` 为 0

### Requirement: 存储统计仪表盘前端组件

前端 SHALL 新增存储统计仪表盘视图，在侧边栏导航中提供入口，展示按 dock 维度的存储统计卡片和全局汇总。

#### Scenario: 查看存储仪表盘

- **WHEN** 用户点击侧边栏"存储统计"导航项
- **THEN** 系统显示存储统计仪表盘，包含全局汇总（总文件数、总大小、cache 大小）和各 dock 的统计卡片

#### Scenario: 单 dock 详情

- **WHEN** 用户点击某 dock 的统计卡片
- **THEN** 系统展开显示该 dock 下各同步项的文件数和最近同步时间

### Requirement: 存储统计仪表盘 source/release 分类展示

前端 SHALL 在存储统计仪表盘中展示 source 和 release 的分类统计，包括全局分类汇总和各 dock 的分类细分。

#### Scenario: 全局分类汇总

- **WHEN** 用户查看存储统计仪表盘
- **THEN** 全局汇总区域展示 source_size 和 release_size 两个分类的大小
- **AND** 显示 source_count 和 release_count

#### Scenario: Dock 分类细分

- **WHEN** 用户展开某 dock 的统计卡片
- **THEN** 展示该 dock 的 source_size、release_size、source_count、release_count
