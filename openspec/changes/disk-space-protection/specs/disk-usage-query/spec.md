## Purpose

提供按 dock 查询所在磁盘使用情况（总量/已用/剩余）的能力，供前端展示和同步前空间评估使用。

## ADDED Requirements

### Requirement: 磁盘使用查询 API

系统 SHALL 提供 `GET /api/disk-usage` 端点，返回全局磁盘使用统计汇总。系统 SHALL 提供 `GET /api/disk-usage?dock_id=<id>` 端点，返回指定 dock 所在磁盘的使用情况。

#### Scenario: 查询全局磁盘使用

- **WHEN** 客户端请求 `GET /api/disk-usage`
- **THEN** 系统返回 JSON 包含 `total_bytes`（磁盘总量）、`used_bytes`（已用空间）、`available_bytes`（剩余空间）、`docks`（各 dock 所在磁盘的使用情况列表）

#### Scenario: 查询单 dock 磁盘使用

- **WHEN** 客户端请求 `GET /api/disk-usage?dock_id=<id>` 且 dock 存在
- **THEN** 系统返回该 dock 所在磁盘的 `total_bytes`、`used_bytes`、`available_bytes`、`dock_name`、`root_path`

#### Scenario: dock 不存在

- **WHEN** 客户端请求 `GET /api/disk-usage?dock_id=<nonexistent>`
- **THEN** 系统返回 404

### Requirement: 磁盘使用查询包含 cache 目录信息

系统 SHALL 在全局磁盘使用查询结果中包含 cache 目录所在磁盘的使用情况。

#### Scenario: cache 目录与 dock 在同一磁盘

- **WHEN** cache 目录与所有 dock 的 root_path 位于同一磁盘分区
- **THEN** 全局查询结果中 cache 目录信息合并到该磁盘统计中

#### Scenario: cache 目录与 dock 在不同磁盘

- **WHEN** cache 目录与某些 dock 的 root_path 位于不同磁盘分区
- **THEN** 全局查询结果中分别列出各磁盘的使用情况

### Requirement: 前端磁盘使用展示

前端 SHALL 在 dock 详情页展示该 dock 所在磁盘的使用情况（总量、已用、剩余），并在同步前预览中展示空间信息。空间不足时 SHALL 给出明确提示。

#### Scenario: dock 详情页展示磁盘使用

- **WHEN** 用户查看 dock 详情
- **THEN** 页面展示该 dock 所在磁盘的总量、已用空间和剩余空间
- **AND** 剩余空间不足时以醒目颜色提示

#### Scenario: 同步预览展示空间信息

- **WHEN** 用户发起同步预览
- **THEN** 预览结果包含目标磁盘剩余空间信息
- **AND** 空间不足时给出明确警告
