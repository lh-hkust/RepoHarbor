# api-rate-limit-backoff Specification

## Purpose
在 GitHub API 触发限流时自动退避并重试，退避期间释放并发资源（Semaphore permit），不阻塞其他任务执行。

## Requirements

### Requirement: Automatic backoff on rate limit

系统 SHALL 在 GitHub API 返回 403（配额耗尽）或 429 状态码时自动启动退避重试流程，而非立即返回错误。

#### Scenario: 403 with rate limit triggers backoff

- **WHEN** `fetch_releases()` 收到 HTTP 403 响应
- **AND** `x-ratelimit-remaining` 为 "0"
- **THEN** 系统启动退避重试流程
- **AND** 从 `x-ratelimit-reset` header 解析配额恢复时间

#### Scenario: 429 triggers backoff

- **WHEN** GitHub API 返回 HTTP 429（Too Many Requests）
- **THEN** 系统启动退避重试流程
- **AND** 从 `x-ratelimit-reset` header 解析配额恢复时间

#### Scenario: 403 without rate limit treated as auth error

- **WHEN** `fetch_releases()` 收到 HTTP 403 响应
- **AND** `x-ratelimit-remaining` 不为 "0"
- **THEN** 系统返回 `SyncError::Auth` 错误，不启动退避

### Requirement: Semaphore release during backoff

系统 SHALL 在退避等待期间释放 Semaphore permit，允许其他任务使用并发资源。

#### Scenario: Release permit on backoff start

- **WHEN** 任务执行中触发限流退避
- **THEN** 系统释放该任务持有的 Semaphore permit
- **AND** 任务状态保持为 `running`（但标记为 `backoff`）

#### Scenario: Re-acquire permit after backoff

- **WHEN** 退避等待结束
- **THEN** 系统重新获取 Semaphore permit
- **AND** 继续执行重试的 API 调用

#### Scenario: Other tasks proceed during backoff

- **WHEN** 任务 A 进入限流退避并释放 permit
- **AND** 任务 B 正在等待 Semaphore permit
- **THEN** 任务 B 获取到 permit 并开始执行

### Requirement: Backoff timing based on reset header

系统 SHALL 使用 `x-ratelimit-reset` header 计算退避等待时间，而非固定退避间隔。

#### Scenario: Wait until reset time

- **WHEN** 限流响应包含 `x-ratelimit-reset` header
- **THEN** 系统等待至 `reset_at` 时间点后再重试
- **AND** 在 `reset_at` 前额外等待 1 秒作为安全余量

#### Scenario: No reset header uses exponential backoff

- **WHEN** 限流响应不包含 `x-ratelimit-reset` header
- **THEN** 系统使用指数退避策略（初始 30 秒，最大 5 分钟）
- **AND** 最多重试 3 次

### Requirement: Backoff retry limit

系统 SHALL 限制退避重试次数，超过限制后返回限流错误。

#### Scenario: Retry succeeds within limit

- **WHEN** 退避重试在第 N 次（N <= 3）成功
- **THEN** 任务正常完成，返回成功结果

#### Scenario: Retry exhausted

- **WHEN** 退避重试已执行 3 次仍收到限流响应
- **THEN** 系统返回 `SyncError::ApiRateLimit` 错误
- **AND** 错误信息包含配额恢复时间

### Requirement: Rate limit error includes recovery time

`SyncError::ApiRateLimit` SHALL 携带配额恢复时间信息，供前端和调度器使用。

#### Scenario: Error contains reset timestamp

- **WHEN** 限流错误最终返回
- **AND** 之前获取到了 `x-ratelimit-reset` 信息
- **THEN** 错误信息包含 `reset_at` 时间戳
- **AND** 错误描述包含"配额将在 HH:MM:SS 后恢复"

#### Scenario: Error without reset info

- **WHEN** 限流错误最终返回
- **AND** 未获取到 `x-ratelimit-reset` 信息
- **THEN** 错误信息包含"配额恢复时间未知"
