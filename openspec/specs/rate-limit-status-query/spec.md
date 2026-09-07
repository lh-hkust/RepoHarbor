# rate-limit-status-query Specification

## Purpose
提供 GitHub API 配额状态查询能力，让前端和调度器可以实时了解当前 API 剩余配额和恢复时间。

## Requirements

### Requirement: Quota status API endpoint

系统 SHALL 提供 `GET /api/github/quota` 端点，返回当前 GitHub API 配额状态。

#### Scenario: Query quota status

- **WHEN** 客户端发送 `GET /api/github/quota`
- **THEN** 系统返回 `{ "remaining": N, "limit": M, "reset_at": "2026-09-05T12:00:00Z", "reset_in_secs": N }`
- **AND** `remaining` 为当前剩余配额数
- **AND** `limit` 为配额上限
- **AND** `reset_at` 为配额恢复时间（UTC ISO 8601）
- **AND** `reset_in_secs` 为距离恢复的秒数

#### Scenario: No quota data available

- **WHEN** 客户端发送 `GET /api/github/quota`
- **AND** 系统尚未从任何 GitHub API 响应中获取配额信息
- **THEN** 系统返回 `{ "remaining": null, "limit": null, "reset_at": null, "reset_in_secs": null }`

#### Scenario: Quota data stale

- **WHEN** 客户端发送 `GET /api/github/quota`
- **AND** 配额数据已过期（`reset_at` 已过去）
- **THEN** 系统返回 `{ "remaining": null, "limit": null, "reset_at": null, "reset_in_secs": null }`
- **AND** 同时触发一次轻量 API 调用刷新配额状态

### Requirement: Proactive quota tracking

系统 SHALL 在每次 GitHub API 响应（无论成功或失败）中解析 rate limit headers，更新全局配额状态。

#### Scenario: Parse headers on successful response

- **WHEN** `fetch_releases()` 收到 HTTP 200 响应
- **THEN** 系统解析 `x-ratelimit-limit`、`x-ratelimit-remaining`、`x-ratelimit-reset` headers
- **AND** 更新全局配额状态

#### Scenario: Parse headers on error response

- **WHEN** `fetch_releases()` 收到 HTTP 403 或 429 响应
- **THEN** 系统解析 rate limit headers 并更新全局配额状态
- **AND** 即使请求失败也更新配额信息

#### Scenario: Missing headers handled gracefully

- **WHEN** GitHub API 响应不包含 rate limit headers
- **THEN** 系统保持当前配额状态不变
- **AND** 不报错

### Requirement: Frontend quota status display

前端 SHALL 在设置页面或状态栏显示当前 GitHub API 配额状态。

#### Scenario: Display quota in settings

- **WHEN** 用户打开设置页面
- **THEN** 设置页面显示"GitHub API 配额"区域
- **AND** 显示剩余配额数/配额上限（如 "45/60"）
- **AND** 显示配额恢复倒计时

#### Scenario: Quota low warning

- **WHEN** 剩余配额低于阈值
- **THEN** 配额显示区域使用警告样式（黄色或红色）
- **AND** 显示"配额不足"提示

#### Scenario: Quota unknown state

- **WHEN** 配额数据不可用
- **THEN** 显示"配额状态未知"文本
- **AND** 提供手动刷新按钮
