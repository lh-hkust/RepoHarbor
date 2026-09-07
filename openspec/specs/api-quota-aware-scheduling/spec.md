# api-quota-aware-scheduling Specification

## Purpose
在 GitHub API 配额不足时主动暂停 API 消耗型同步任务，避免触发限流错误，提升调度效率和用户体验。

## Requirements

### Requirement: Quota-aware task gating

调度器 SHALL 在提交 API 消耗型同步任务前检查当前 GitHub API 配额状态。当剩余配额低于阈值时，调度器 SHALL 跳过该任务，不提交到 TaskManager。

#### Scenario: Quota sufficient allows task submission

- **WHEN** 调度器 tick 触发
- **AND** 某同步项的 `should_sync_now()` 返回 true
- **AND** 当前 GitHub API 剩余配额 >= 配额阈值（默认 5）
- **THEN** 调度器正常提交该同步项的任务

#### Scenario: Quota low skips release sync

- **WHEN** 调度器 tick 触发
- **AND** 某 release 类型同步项的 `should_sync_now()` 返回 true
- **AND** 当前 GitHub API 剩余配额 < 配额阈值
- **THEN** 调度器跳过该同步项，不提交任务
- **AND** 在日志中记录跳过原因（配额不足）

#### Scenario: Quota low skips repo sync that needs API

- **WHEN** 调度器 tick 触发
- **AND** 某同步项需要 GitHub API 调用（如首次 clone 需要探测仓库）
- **AND** 当前 GitHub API 剩余配额 < 配额阈值
- **THEN** 调度器跳过该同步项

#### Scenario: Quota low allows non-API sync

- **WHEN** 调度器 tick 触发
- **AND** 某同步项的同步操作不消耗 GitHub API 配额（如已有本地缓存的 git pull）
- **AND** 当前 GitHub API 剩余配额 < 配额阈值
- **THEN** 调度器正常提交该同步项的任务

### Requirement: Quota threshold configuration

系统 SHALL 支持配置配额阈值，当剩余配额低于该值时触发配额门控。默认阈值为 5。

#### Scenario: Default threshold

- **WHEN** 系统启动且未配置配额阈值
- **THEN** 配额阈值为 5

#### Scenario: Custom threshold via settings

- **WHEN** 用户通过 `PUT /api/settings` 设置 `api_quota_threshold` 为 10
- **THEN** 调度器在剩余配额 < 10 时跳过 API 消耗型任务

### Requirement: Quota recovery time awareness

调度器 SHALL 在配额不足时记录配额恢复时间，并在日志中提示预计恢复时刻。

#### Scenario: Log recovery time on skip

- **WHEN** 调度器因配额不足跳过任务
- **AND** 配额状态中包含 `reset_at` 时间戳
- **THEN** 日志记录"配额不足，跳过同步项 X，预计 N 分钟后恢复"
