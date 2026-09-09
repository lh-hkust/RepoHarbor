## Purpose

提供按 Git 平台聚合存储占用的 API，支持仪表盘展示各 Git 平台（如 github.com、gitee.com、gitlab.com 等）的存储占用比例。

## ADDED Requirements

### Requirement: 按 Git 平台聚合存储占用 API

系统 SHALL 提供 `GET /api/stats/storage-by-platform` 端点，返回按 Git 平台分组的存储占用列表。平台从同步项关联的仓库 URL 中提取 host。

#### Scenario: 查询全局平台聚合

- **WHEN** 客户端请求 `GET /api/stats/storage-by-platform`
- **THEN** 系统返回按平台分组的列表，每项包含 `platform`（如 "github.com"）、`total_size`（该平台下所有同步项 storage_size 之和）、`source_size`、`release_size`、`source_count`、`release_count`、`repo_count`

#### Scenario: 查询指定 dock 的平台聚合

- **WHEN** 客户端请求 `GET /api/stats/storage-by-platform?dock_id=<id>`
- **THEN** 系统仅返回该 dock 范围内的平台聚合数据

#### Scenario: 无同步项时

- **WHEN** 数据库中无同步项
- **THEN** 系统返回空数组

#### Scenario: 仓库 URL 无法识别平台

- **WHEN** 某仓库的 URL 格式不标准，无法提取 host
- **THEN** 该仓库的同步项归入 `unknown` 平台分组
