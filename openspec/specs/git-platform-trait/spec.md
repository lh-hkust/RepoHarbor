# git-platform-trait Specification

## Purpose
定义 Git 平台统一接口抽象层，屏蔽 GitHub、GitLab 等不同 Git 平台的 API 差异，使上层调用方通过统一 trait 获取 Release、限流信息、解析 URL 和下载资产，后续扩展新平台只需实现 trait。

## Requirements

### Requirement: GitPlatform trait 统一接口

系统 SHALL 定义 `GitPlatform` trait，包含以下方法签名：
- `fetch_releases(owner, repo, proxy, quota_tracker) -> Vec<Release>`
- `fetch_rate_limit(client) -> QuotaStatus`
- `update_from_headers(headers) -> ()`
- `parse_url(url) -> Option<(owner, repo)>`
- `download_asset(url, dest, proxy) -> Result`
- `authenticate(request_builder, token) -> request_builder`

`fetch_rate_limit` 主动查询限流端点（GitHub 有独立端点，GitLab 无独立端点时返回缓存状态）。`update_from_headers` 从任意 API 响应 headers 被动解析限流信息。每个方法 SHALL 屏蔽平台特定细节，调用方无需关心底层是 GitHub 还是 GitLab。

#### Scenario: 通过 trait 获取 GitHub Release

- **WHEN** 调用方需要获取 `owner/repo` 的 Release 列表
- **AND** 仓库平台为 GitHub
- **THEN** 系统通过 `GitPlatform::fetch_releases()` 获取 Release 列表
- **AND** 返回统一的 `Release` 结构体（不包含 GitHub 特有字段名）

#### Scenario: 通过 trait 获取 GitLab Release

- **WHEN** 调用方需要获取 `owner/repo` 的 Release 列表
- **AND** 仓库平台为 GitLab
- **THEN** 系统通过相同的 `GitPlatform::fetch_releases()` 方法获取 Release 列表
- **AND** 返回相同的统一 `Release` 结构体

#### Scenario: 通过 trait 解析不同平台 URL

- **WHEN** 调用方传入 `https://github.com/owner/repo`
- **THEN** `parse_url()` 返回 `Some(("owner", "repo"))`
- **WHEN** 调用方传入 `https://gitlab.com/owner/repo`
- **THEN** `parse_url()` 返回 `Some(("owner", "repo"))`
- **WHEN** 调用方传入 `https://gitlab.example.com/owner/repo`（自建实例）
- **THEN** `parse_url()` 返回 `Some(("owner", "repo"))`

### Requirement: 统一 Release 数据模型

系统 SHALL 定义平台无关的 `Release` 和 `ReleaseAsset` 结构体，替代当前 `GitHubRelease` 和 `GitHubAsset`。

#### Scenario: GitHub Release 映射为统一模型

- **WHEN** GitHub API 返回 `GitHubRelease`（含 `tag_name`、`assets[].browser_download_url`）
- **THEN** 系统映射为统一 `Release`（含 `tag_name`、`assets[].download_url`）

#### Scenario: GitLab Release 映射为统一模型

- **WHEN** GitLab API 返回 Release（含 `tag_name`、`assets.links[].direct_asset_url`）
- **THEN** 系统映射为统一 `Release`（含 `tag_name`、`assets[].download_url`）

### Requirement: 平台分发与注册

系统 SHALL 维护平台注册表，根据仓库的 `platform` 字段选择对应的 `GitPlatform` trait 实现。未识别的平台 SHALL 返回错误而非回退到 GitHub。

#### Scenario: 根据平台字段选择实现

- **WHEN** 仓库的 `platform` 字段为 `"github"`
- **THEN** 系统选择 GitHub 平台实现
- **WHEN** 仓库的 `platform` 字段为 `"gitlab"`
- **THEN** 系统选择 GitLab 平台实现

#### Scenario: 未识别平台报错

- **WHEN** 仓库的 `platform` 字段为 `"unknown"` 或未启用平台的标识
- **THEN** 系统返回错误，不回退到 GitHub

### Requirement: GitHub 平台实现

系统 SHALL 提供 GitHub 平台的 `GitPlatform` trait 实现，重构现有 `releases.rs`、`quota.rs` 中的直接 API 调用。

#### Scenario: GitHub Release 获取行为不变

- **WHEN** 通过 trait 调用 GitHub 实现的 `fetch_releases()`
- **THEN** 行为与重构前的 `fetch_releases()` 一致
- **AND** 请求 `api.github.com/repos/{owner}/{repo}/releases`
- **AND** 解析 `x-ratelimit-*` headers 更新配额

### Requirement: GitLab 平台实现

系统 SHALL 提供 GitLab 平台的 `GitPlatform` trait 实现，支持 `gitlab.com` 和自建 GitLab 实例。

#### Scenario: GitLab Release 获取

- **WHEN** 通过 trait 调用 GitLab 实现的 `fetch_releases()`
- **THEN** 请求 `{base_url}/api/v4/projects/{id}/releases`
- **AND** 使用 `PRIVATE-TOKEN` 头传递 API Token
- **AND** 解析 GitLab 限流 headers 更新配额

#### Scenario: 自建 GitLab 实例

- **WHEN** 仓库 URL 为 `https://gitlab.example.com/owner/repo`
- **THEN** 系统从 URL 提取 `gitlab.example.com` 作为 API base URL
- **AND** 请求 `https://gitlab.example.com/api/v4/projects/...`

#### Scenario: GitLab 项目 ID 解析

- **WHEN** GitLab API 需要 project ID（URL 编码的 `owner/repo`）
- **THEN** 系统将 `owner/repo` 进行 URL 编码作为 project ID
- **AND** 不需要额外 API 调用获取 project ID
