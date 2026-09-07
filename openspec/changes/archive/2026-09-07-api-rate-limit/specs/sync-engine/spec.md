## MODIFIED Requirements

### Requirement: Exception detection - source unavailable

系统 SHALL 在源仓库不可访问时暂停同步并返回分类错误。当错误原因为 GitHub API 限流时，系统 SHALL 在错误信息中包含配额恢复时间。

#### Scenario: Repository not found
- **WHEN** git clone 返回 HTTP 404 或 "Repository not found"
- **THEN** 系统返回错误，category 为 not_found
- **AND** 不执行任何文件变更

#### Scenario: Authentication failed
- **WHEN** git clone 返回 HTTP 401/403 或 "Authentication failed"
- **THEN** 系统返回错误，category 为 auth
- **AND** 不执行任何文件变更

#### Scenario: Network failure
- **WHEN** git clone 返回连接超时、DNS 失败或 "Could not resolve host"
- **THEN** 系统返回错误，category 为 network
- **AND** 不执行任何文件变更

#### Scenario: API rate limit with recovery time
- **WHEN** GitHub API 返回 403（配额耗尽）或 429
- **AND** 退避重试次数已耗尽
- **THEN** 系统返回错误，category 为 api_rate_limit
- **AND** 错误信息包含 `reset_at` 时间戳和恢复倒计时
- **AND** 不执行任何文件变更

## ADDED Requirements

### Requirement: API rate limit backoff and retry

系统 SHALL 在 GitHub API 触发限流时自动退避重试，退避期间释放并发资源。

#### Scenario: Auto-backoff on rate limit hit
- **WHEN** release 同步过程中 `fetch_releases()` 收到 403（配额耗尽）或 429
- **THEN** 系统释放当前任务持有的 Semaphore permit
- **AND** 等待至 `x-ratelimit-reset` 时间点后重试
- **AND** 重试时重新获取 Semaphore permit

#### Scenario: Other tasks proceed during backoff
- **WHEN** 任务 A 进入限流退避并释放 permit
- **AND** 任务 B 正在等待 Semaphore permit
- **THEN** 任务 B 获取到 permit 并开始执行

#### Scenario: Backoff retry exhausted
- **WHEN** 退避重试已执行 3 次仍收到限流响应
- **THEN** 系统返回 `SyncError::ApiRateLimit` 错误
- **AND** 错误信息包含配额恢复时间