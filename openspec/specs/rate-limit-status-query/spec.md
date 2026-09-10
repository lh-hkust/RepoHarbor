# rate-limit-status-query Specification

## Purpose
提供 GitHub API 配额状态查询能力，让前端和调度器可以实时了解当前 API 剩余配额和恢复时间。

## Requirements

### Requirement: Quota status API endpoint

系统 SHALL 提供 `GET /api/platforms/{platform}/quota` 端点，返回指定平台的 API 配额状态。`{platform}` 为 `github` 或 `gitlab`。系统 SHALL 保留 `GET /api/github/quota` 作为向后兼容的别名，内部转发到 `GET /api/platforms/github/quota`。

#### Scenario: Query quota status

- **WHEN** 客户端发送 `GET /api/platforms/github/quota`
- **THEN** 系统返回 `{ "remaining": N, "limit": M, "reset_at": "2026-09-05T12:00:00Z", "reset_in_secs": N }`
- **AND** `remaining` 为当前 GitHub 剩余配额数
- **AND** `limit` 为配额上限
- **AND** `reset_at` 为配额恢复时间（UTC ISO 8601）
- **AND** `reset_in_secs` 为距离恢复的秒数

#### Scenario: Query GitLab quota status

- **WHEN** 客户端发送 `GET /api/platforms/gitlab/quota`
- **THEN** 系统返回 GitLab 平台的配额状态
- **AND** 返回格式与 GitHub 一致

#### Scenario: No quota data available

- **WHEN** 客户端发送 `GET /api/platforms/{platform}/quota`
- **AND** 系统尚未从任何该平台 API 响应中获取配额信息
- **THEN** 系统返回 `{ "remaining": null, "limit": null, "reset_at": null, "reset_in_secs": null }`

#### Scenario: Quota data stale

- **WHEN** 客户端发送 `GET /api/platforms/{platform}/quota`
- **AND** 该平台配额数据已过期（`reset_at` 已过去）
- **THEN** 系统返回 `{ "remaining": null, "limit": null, "reset_at": null, "reset_in_secs": null }`
- **AND** 同时触发一次轻量 API 调用刷新该平台配额状态

### Requirement: Proactive quota tracking

系统 SHALL 在每次平台 API 响应（无论成功或失败）中解析对应平台的 rate limit headers，更新该平台的配额状态。不同平台使用不同的 header 格式：GitHub 使用 `x-ratelimit-*` 小写头，GitLab 使用 `RateLimit-*` 头。

#### Scenario: Parse headers on successful response

- **WHEN** GitHub API 实现的 `fetch_releases()` 收到 HTTP 200 响应
- **THEN** 系统解析 `x-ratelimit-limit`、`x-ratelimit-remaining`、`x-ratelimit-reset` headers
- **AND** 更新 GitHub 平台的配额状态
- **WHEN** GitLab API 实现的 `fetch_releases()` 收到 HTTP 200 响应
- **THEN** 系统解析 `RateLimit-Limit`、`RateLimit-Remaining`、`RateLimit-Reset` headers
- **AND** 更新 GitLab 平台的配额状态

#### Scenario: Parse headers on error response

- **WHEN** 平台 API 实现收到 HTTP 403 或 429 响应
- **THEN** 系统解析对应平台的 rate limit headers 并更新该平台配额状态
- **AND** 即使请求失败也更新配额信息

#### Scenario: Missing headers handled gracefully

- **WHEN** 平台 API 响应不包含 rate limit headers
- **THEN** 系统保持该平台当前配额状态不变
- **AND** 不报错

### Requirement: Frontend quota status display

前端 SHALL 在设置页面显示所有已启用平台的 API 配额状态，每个平台独立显示。

#### Scenario: Display quota in settings

- **WHEN** 用户打开设置页面
- **THEN** 设置页面显示"API 配额"区域
- **AND** 每个已启用平台显示独立的配额信息（剩余配额/配额上限）
- **AND** 显示配额恢复倒计时

#### Scenario: Quota low warning

- **WHEN** 某平台剩余配额低于阈值
- **THEN** 该平台配额显示区域使用警告样式（黄色或红色）
- **AND** 显示"配额不足"提示

#### Scenario: Quota unknown state

- **WHEN** 某平台配额数据不可用
- **THEN** 显示该平台"配额状态未知"文本
- **AND** 提供手动刷新按钮
