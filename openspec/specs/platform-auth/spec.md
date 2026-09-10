# platform-auth Specification

## Purpose
提供每平台 API Token 的存储、检索和注入能力，使 API 调用和 git clone 操作能携带认证信息，支持私有仓库的访问。

## Requirements

### Requirement: 平台 Token 存储

系统 SHALL 在数据库中存储每个已启用平台的 API Token，每个平台一个 Token。Token SHALL 存储在独立的 `platform_tokens` 表中，包含 `platform`、`token`、`updated_at` 字段。

#### Scenario: 存储 GitHub Token

- **WHEN** 用户通过 API 设置 GitHub 平台的 Token
- **THEN** 系统在 `platform_tokens` 表中 upsert 记录 `{platform: "github", token: "ghp_xxx", updated_at: now}`

#### Scenario: 存储 GitLab Token

- **WHEN** 用户通过 API 设置 GitLab 平台的 Token
- **THEN** 系统在 `platform_tokens` 表中 upsert 记录 `{platform: "gitlab", token: "glpat-xxx", updated_at: now}`

#### Scenario: Token 不存在时返回 null

- **WHEN** 查询某平台的 Token 但该平台未配置 Token
- **THEN** 系统返回 `None`，不报错

### Requirement: Token 注入 API 请求

系统 SHALL 在调用平台 API 时自动注入 Token 认证头。GitHub 使用 `Authorization: Bearer {token}`，GitLab 使用 `PRIVATE-TOKEN: {token}`。

#### Scenario: GitHub API 请求携带 Token

- **WHEN** 系统调用 GitHub API 且已配置 GitHub Token
- **THEN** 请求头包含 `Authorization: Bearer {token}`
- **AND** 请求头包含 `User-Agent: RepoHarbor`

#### Scenario: GitLab API 请求携带 Token

- **WHEN** 系统调用 GitLab API 且已配置 GitLab Token
- **THEN** 请求头包含 `PRIVATE-TOKEN: {token}`

#### Scenario: 未配置 Token 时仍可访问公开仓库

- **WHEN** 系统调用平台 API 但未配置该平台 Token
- **THEN** 请求不携带认证头
- **AND** 仅能访问公开仓库的数据

### Requirement: Token 注入 git clone

系统 SHALL 在执行 git clone 时将 Token 注入仓库 URL，支持私有仓库克隆。不同平台的 Token 注入格式不同：GitHub 使用 `https://{token}@{host}/{owner}/{repo}.git`，GitLab 使用 `https://oauth2:{token}@{host}/{owner}/{repo}.git`（GitLab PAT 要求 `oauth2` 作为用户名）。

#### Scenario: GitHub 私有仓库 clone

- **WHEN** 用户添加一个 GitHub 私有仓库且已配置 GitHub Token
- **AND** 执行 git clone
- **THEN** 系统将 Token 注入 URL：`https://{token}@github.com/{owner}/{repo}.git`
- **AND** clone 成功完成

#### Scenario: GitLab 私有仓库 clone

- **WHEN** 用户添加一个 GitLab 私有仓库且已配置 GitLab Token
- **AND** 执行 git clone
- **THEN** 系统将 Token 注入 URL：`https://oauth2:{token}@gitlab.com/{owner}/{repo}.git`
- **AND** clone 成功完成

#### Scenario: 公开仓库 clone 不注入 Token

- **WHEN** 执行 git clone 且未配置平台 Token
- **THEN** 系统使用原始 URL 执行 clone
- **AND** 仅能 clone 公开仓库

### Requirement: Token 管理 API

系统 SHALL 提供 API 端点管理平台 Token：`PUT /api/platforms/{platform}/token` 设置 Token，`GET /api/platforms/{platform}/token` 查询 Token 状态（仅返回是否已配置，不返回明文 Token），`DELETE /api/platforms/{platform}/token` 删除 Token。

#### Scenario: 设置 Token

- **WHEN** 客户端发送 `PUT /api/platforms/github/token` body 为 `{"token": "ghp_xxx"}`
- **THEN** 系统存储 Token 并返回成功

#### Scenario: 查询 Token 状态

- **WHEN** 客户端发送 `GET /api/platforms/github/token`
- **THEN** 系统返回 `{"configured": true}` 或 `{"configured": false}`，不返回明文 Token

#### Scenario: 删除 Token

- **WHEN** 客户端发送 `DELETE /api/platforms/github/token`
- **THEN** 系统删除 Token 记录并返回成功
