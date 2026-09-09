## Purpose

提供存储概览 API，返回仓库数、RepoHarbor 程序数据大小（DB + 配置 + 日志 + 缓存）、磁盘使用量（总量/已用/可用），作为存储统计仪表盘的概览数据源。

## ADDED Requirements

### Requirement: 存储概览 API

系统 SHALL 提供 `GET /api/stats/storage-overview` 端点，返回全局存储概览汇总，包含：仓库数、RepoHarbor 程序数据大小、磁盘使用量。

#### Scenario: 获取存储概览

- **WHEN** 客户端请求 `GET /api/stats/storage-overview`
- **THEN** 系统返回 JSON 包含 `total_repos`（仓库总数）、`program_data_size`（程序数据大小，字节）、`cache_size`（Git Cache 目录大小，字节）、`disk_total_bytes`（磁盘总量）、`disk_used_bytes`（磁盘已用）、`disk_available_bytes`（磁盘剩余空间）

#### Scenario: 程序数据大小计算

- **WHEN** 系统计算 `program_data_size`
- **THEN** 包含数据库文件大小、配置文件大小、日志目录大小
- **AND** 不包含 cache 目录大小（cache_size 单独返回）

#### Scenario: 磁盘使用量获取

- **WHEN** 系统获取磁盘使用量
- **THEN** 返回 data_dir 所在磁盘的总量、已用和可用空间
- **AND** 使用跨平台 API 获取磁盘空间信息

#### Scenario: 无任何数据时

- **WHEN** 数据库中无 dock 和同步项
- **THEN** `total_repos` 为 0，`program_data_size` 和 `cache_size` 反映实际目录大小，`disk_*` 字段反映实际磁盘状态
