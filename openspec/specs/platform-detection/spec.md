# platform-detection Specification

## Purpose
从仓库 URL 自动识别 Git 平台（GitHub、GitLab 及自建实例），支持平台启用/禁用开关，用户按需开启平台并配置认证信息。

## Requirements

### Requirement: URL 自动识别平台

系统 SHALL 从仓库 URL 自动识别 Git 平台。识别规则：`github.com` → GitHub，`gitlab.com` → GitLab，其他域名按已启用平台的自建实例匹配。

#### Scenario: 识别 GitHub URL

- **WHEN** 用户输入 `https://github.com/owner/repo`
- **THEN** 系统识别平台为 `github`，解析出 `owner=owner, repo=repo`

#### Scenario: 识别 GitLab URL

- **WHEN** 用户输入 `https://gitlab.com/owner/repo`
- **THEN** 系统识别平台为 `gitlab`，解析出 `owner=owner, repo=repo`

#### Scenario: 识别自建 GitLab 实例

- **WHEN** 用户输入 `https://gitlab.example.com/owner/repo`
- **AND** 平台设置中已启用 GitLab 自建实例，配置了实例域名 `gitlab.example.com`
- **THEN** 系统识别平台为 `gitlab`，解析出 `owner=owner, repo=repo`

#### Scenario: 未识别平台报错

- **WHEN** 用户输入 `https://unknown-git.com/owner/repo`
- **AND** 该域名不匹配任何已启用平台
- **THEN** 系统返回错误"无法识别的 Git 平台，请先启用对应平台"

### Requirement: 平台启用/禁用开关

系统 SHALL 支持通过 API 和设置界面启用/禁用 Git 平台。GitHub 默认启用，GitLab 默认禁用。禁用的平台 SHALL 拒绝添加该平台的仓库。

#### Scenario: 启用 GitLab 平台

- **WHEN** 用户在设置中启用 GitLab 平台
- **THEN** 系统记录 `platform_gitlab_enabled = true`
- **AND** 后续可添加 `gitlab.com` 仓库

#### Scenario: 禁用平台后拒绝添加仓库

- **WHEN** GitLab 平台已禁用
- **AND** 用户尝试添加 `https://gitlab.com/owner/repo`
- **THEN** 系统拒绝并返回错误"GitLab 平台未启用，请先在设置中启用"

#### Scenario: 禁用平台不影响已有仓库

- **WHEN** 用户禁用 GitLab 平台
- **AND** Dock 中已存在 GitLab 仓库
- **THEN** 已有仓库不受影响，继续正常同步
- **AND** 仅阻止新增 GitLab 仓库

### Requirement: 平台管理 API

系统 SHALL 提供平台管理 API：`GET /api/platforms` 返回所有平台及其启用状态，`PUT /api/platforms/{platform}/enabled` 启用/禁用平台，`GET /api/platforms/{platform}/quota` 查询平台限流状态。

#### Scenario: 查询所有平台状态

- **WHEN** 客户端发送 `GET /api/platforms`
- **THEN** 系统返回 `[{platform: "github", enabled: true}, {platform: "gitlab", enabled: false}]`

#### Scenario: 启用平台

- **WHEN** 客户端发送 `PUT /api/platforms/gitlab/enabled` body 为 `{"enabled": true}`
- **THEN** 系统启用 GitLab 平台并返回成功

#### Scenario: 查询平台限流

- **WHEN** 客户端发送 `GET /api/platforms/github/quota`
- **THEN** 系统返回 GitHub 平台的配额状态
- **WHEN** 客户端发送 `GET /api/platforms/gitlab/quota`
- **THEN** 系统返回 GitLab 平台的配额状态

### Requirement: 自建平台实例配置

系统 SHALL 支持配置自建 Git 平台实例的域名，用于 URL 识别和 API base URL 推导。

#### Scenario: 配置自建 GitLab 实例

- **WHEN** 用户在设置中添加自建 GitLab 实例域名 `gitlab.company.local`
- **THEN** 后续输入 `https://gitlab.company.local/team/project` 时识别为 GitLab 平台
- **AND** API 请求使用 `https://gitlab.company.local/api/v4/...` 作为 base URL

#### Scenario: 多个自建实例

- **WHEN** 用户配置了多个自建 GitLab 实例域名
- **THEN** 每个 URL 按域名匹配对应实例
- **AND** 各实例使用各自的 base URL
