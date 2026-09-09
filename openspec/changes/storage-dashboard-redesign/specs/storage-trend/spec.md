## Purpose

提供存储趋势数据采集和查询能力，每日定时记录各 dock 存储快照，支持按天/按 dock 的趋势查询，作为存储统计仪表盘趋势折线图的数据源。

## ADDED Requirements

### Requirement: 存储快照定时采集

系统 SHALL 每日定时采集各 dock 的存储快照并持久化到 `storage_snapshots` 表。快照包含：dock_id、采集日期、dock_path_size（文件系统遍历）、sync_items_size（DB 聚合）、source_size、release_size、files_count、sync_items_count。

#### Scenario: 每日自动采集

- **WHEN** 到达每日采集时间（默认凌晨 00:00）
- **THEN** 系统遍历所有 dock 的 root_path 计算文件数和大小
- **AND** 从 DB 聚合 source_size 和 release_size
- **AND** 将结果写入 `storage_snapshots` 表

#### Scenario: 手动触发采集

- **WHEN** 客户端请求 `POST /api/stats/storage-snapshot`
- **THEN** 系统立即执行一次采集
- **AND** 返回采集结果

#### Scenario: dock 不存在时跳过

- **WHEN** 某 dock 的 root_path 不存在
- **THEN** 该 dock 的 dock_path_size 和 files_count 为 0
- **AND** 仍然记录该 dock 的 sync_items_size（从 DB 获取）

### Requirement: 存储趋势查询 API

系统 SHALL 提供 `GET /api/stats/storage-trend` 端点，返回按天/按 dock 的存储趋势数据。

#### Scenario: 查询全局趋势

- **WHEN** 客户端请求 `GET /api/stats/storage-trend?days=30`
- **THEN** 系统返回最近 30 天每日的全局汇总趋势，每项包含 `date`、`total_dock_path_size`、`total_sync_items_size`、`total_source_size`、`total_release_size`、`total_files_count`、`total_sync_items_count`

#### Scenario: 查询单 dock 趋势

- **WHEN** 客户端请求 `GET /api/stats/storage-trend?dock_id=<id>&days=30`
- **THEN** 系统返回该 dock 最近 30 天的每日趋势数据

#### Scenario: 无历史数据时

- **WHEN** `storage_snapshots` 表中无数据
- **THEN** 系统返回空数组

### Requirement: storage_snapshots 表结构

系统 SHALL 创建 `storage_snapshots` 表，包含：id（主键，自增）、dock_id（文本，可空，NULL 表示全局汇总）、snapshot_date（日期）、dock_path_size（BIGINT）、sync_items_size（BIGINT）、source_size（BIGINT，默认 0）、release_size（BIGINT，默认 0）、files_count（BIGINT）、sync_items_count（INTEGER，默认 0）、created_at（时间戳）。

#### Scenario: 表创建

- **WHEN** 系统启动且 `storage_snapshots` 表不存在
- **THEN** 系统自动创建该表

#### Scenario: 唯一约束

- **WHEN** 同一 dock_id + snapshot_date 的记录已存在
- **THEN** 新采集结果覆盖（UPSERT）已有记录
