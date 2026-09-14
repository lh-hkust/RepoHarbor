# storage-by-platform Specification

## Purpose
提供按 Git 平台聚合存储占用的 API，支持仪表盘展示各 Git 平台（如 github.com、gitee.com、gitlab.com 等）的存储占用比例。平台信息从 `git_repositories.platform` 字段获取（而非在 SQL 中从 URL 提取 host）。

## Requirements

### Requirement: 修复 git_repositories.platform 字段填充逻辑

系统 SHALL 修复 `git_repositories.platform` 字段的填充逻辑，当前所有仓库创建时硬编码为 `"github"`。修复后 SHALL 从仓库 URL 中提取平台标识（如 `github.com` → `"github"`，`gitee.com` → `"gitee"`，`gitlab.com` → `"gitlab"`，无法识别的 URL → `"unknown"`）。

#### Scenario: 从 URL 提取平台

- **WHEN** 系统创建新 `git_repositories` 记录
- **THEN** `platform` 字段从 URL host 部分推导（`https://github.com/...` → `"github"`，`https://gitee.com/...` → `"gitee"`）
- **AND** 无法识别的 URL host 填充为 `"unknown"`

#### Scenario: 已有数据迁移

- **WHEN** 系统启动且 `git_repositories` 表中存在 `platform = "github"` 但 URL host 非 github.com 的记录
- **THEN** 系统修正这些记录的 `platform` 字段

### Requirement: 按 Git 平台聚合存储占用 API

系统 SHALL 提供 `GET /api/stats/storage-by-platform` 端点，返回按 Git 平台分组的存储占用列表。平台从 `git_repositories.platform` 字段获取，通过 SQL `GROUP BY platform` 聚合，无需在 SQL 中解析 URL。

#### Scenario: 查询全局平台聚合

- **WHEN** 客户端请求 `GET /api/stats/storage-by-platform`
- **THEN** 系统返回按平台分组的列表，每项包含 `platform`（如 `"github"`）、`total_size`（该平台下所有同步项 storage_size 之和）、`source_size`、`release_size`、`source_count`、`release_count`、`repo_count`

#### Scenario: 查询指定 dock 的平台聚合

- **WHEN** 客户端请求 `GET /api/stats/storage-by-platform?dock_id=<id>`
- **THEN** 系统仅返回该 dock 范围内的平台聚合数据

#### Scenario: 无同步项时

- **WHEN** 数据库中无同步项
- **THEN** 系统返回空数组

#### Scenario: 未知平台分组

- **WHEN** 某仓库的 `platform` 字段为 `"unknown"`
- **THEN** 该仓库的同步项归入 `"unknown"` 平台分组
