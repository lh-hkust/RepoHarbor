# scheduler Specification

## Purpose
TBD - created by archiving change async-task-manager. Update Purpose after archive.

## Requirements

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

### Requirement: Scheduler-manual sync priority
The scheduler SHALL defer to manual syncs by checking `current_state` before submitting.

#### Scenario: Manual sync in progress
- **WHEN** an item is being manually synced (current_state = `syncing`)
- **AND** the scheduler tick fires
- **THEN** scheduler skips the item

#### Scenario: Scheduler-queued item blocks manual sync
- **WHEN** an item is queued by the scheduler (current_state = `queued`)
- **AND** user clicks manual sync
- **THEN** system returns `409 Conflict`
- **AND** user is informed the item is queued

### Requirement: Scheduler resource control
The scheduler SHALL share the TaskManager's Semaphore with manual sync and respect the `scheduler_enabled` toggle.

#### Scenario: Scheduler disabled during running tasks
- **WHEN** `scheduler_enabled` is set to false
- **AND** tasks are still running
- **THEN** no new tasks are submitted by the scheduler
- **AND** running tasks continue to completion

### Requirement: Dock-level scheduler filtering

调度器 SHALL 在全局 `scheduler_enabled` 开启时，额外检查每个同步项所属渡口的 `scheduler_enabled` 字段。调度关闭的渡口下的同步项 SHALL 不被调度执行。

#### Scenario: Scheduler skips items in disabled dock

- **WHEN** 全局 `scheduler_enabled` 为 true
- **AND** 某渡口的 `scheduler_enabled` 为 false
- **AND** 该渡口下有设置了同步频率的同步项
- **AND** 调度器的 60 秒 tick 触发
- **THEN** 调度器不提交该渡口下任何同步项的任务

#### Scenario: Scheduler includes items in enabled dock

- **WHEN** 全局 `scheduler_enabled` 为 true
- **AND** 某渡口的 `scheduler_enabled` 为 true
- **AND** 该渡口下的同步项的 `should_sync_now()` 返回 true
- **AND** 同步项的 `current_state` 为 `idle`
- **THEN** 调度器通过 `task_manager.submit(item_id, source: Scheduler)` 提交任务

#### Scenario: Scheduler includes items without dock assignment

- **WHEN** 同步项的 `dock_id` 为 NULL（遗留数据）
- **AND** 全局 `scheduler_enabled` 为 true
- **AND** 该同步项的 `should_sync_now()` 返回 true
- **THEN** 调度器正常提交该同步项的任务（不受渡口级开关影响）

### Requirement: Dock scheduler toggle cancels running tasks

当渡口的 `scheduler_enabled` 从 true 变为 false 时，系统 SHALL 立即取消该渡口下所有正在运行的同步任务。

#### Scenario: Toggle off cancels running sync

- **WHEN** 用户将某渡口的 `scheduler_enabled` 从 true 改为 false
- **AND** 该渡口下有同步项正在运行（current_state 为 syncing）
- **THEN** 系统调用 `task_manager.cancel()` 取消该运行中的任务
- **AND** 返回更新后的 Dock 对象

#### Scenario: Toggle on does not start tasks

- **WHEN** 用户将某渡口的 `scheduler_enabled` 从 false 改为 true
- **THEN** 系统不立即触发同步
- **AND** 等待下一次调度 tick 自然触发
