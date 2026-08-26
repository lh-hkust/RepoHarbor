## ADDED Requirements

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
