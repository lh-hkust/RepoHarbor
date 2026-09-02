## MODIFIED Requirements

### Requirement: Startup orphan cleanup

系统 SHALL scan for orphaned tasks on server startup and mark them as interrupted. 系统 SHALL 在 scheduler tick 中执行自动日志清理，使用 `log_auto_cleanup_interval` 设置控制清理频率。

#### Scenario: Restart with running tasks
- **WHEN** server starts and finds tasks with status `pending` or `running`
- **THEN** system updates those tasks to status=`interrupted` with `finished_at=now`
- **AND** system updates corresponding SyncItems to `current_state=idle`
- **AND** system logs a warning for each reconciled task

#### Scenario: Automatic log cleanup in scheduler tick
- **WHEN** scheduler tick 累计时间达到 `log_auto_cleanup_interval` 设置值
- **THEN** system 执行天数+数量策略日志清理
- **AND** system 通过 tracing 记录清理的日志数量
