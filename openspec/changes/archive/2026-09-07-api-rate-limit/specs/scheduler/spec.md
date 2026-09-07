## MODIFIED Requirements

### Requirement: Scheduler loop

The scheduler SHALL submit sync tasks through the TaskManager instead of directly calling execute_sync_for_item, sharing the Semaphore with manual sync. 调度器 SHALL 在提交任务前检查 GitHub API 配额状态，配额不足时跳过 API 消耗型任务。

#### Scenario: Scheduler submits via TaskManager
- **WHEN** the scheduler's 60s interval fires
- **AND** an item's `should_sync_now()` returns true
- **AND** the item's `current_state` is `idle`
- **THEN** scheduler calls `task_manager.submit(item_id, source: Scheduler)`
- **AND** the task competes for Semaphore permits with manual syncs

#### Scenario: Scheduler skips running items
- **WHEN** the scheduler finds an item with `current_state` not `idle`
- **THEN** scheduler skips the item and continues to the next

#### Scenario: Scheduler respects available permits
- **WHEN** the scheduler loop iterates items
- **THEN** scheduler submits at most `semaphore.available_permits()` tasks per loop
- **AND** excess items are deferred to the next interval

#### Scenario: Scheduler skips API tasks when quota low
- **WHEN** 调度器 tick 触发
- **AND** 某同步项需要 GitHub API 调用
- **AND** 当前 GitHub API 剩余配额 < `api_quota_threshold` 设置值
- **THEN** 调度器跳过该同步项
- **AND** 在日志中记录跳过原因和预计恢复时间

#### Scenario: Scheduler submits non-API tasks regardless of quota
- **WHEN** 调度器 tick 触发
- **AND** 某同步项的同步操作不消耗 GitHub API 配额
- **AND** 当前 GitHub API 剩余配额 < `api_quota_threshold` 设置值
- **THEN** 调度器正常提交该同步项的任务