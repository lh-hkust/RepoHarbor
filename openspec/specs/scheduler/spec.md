# scheduler Specification

## Purpose
TBD - created by archiving change async-task-manager. Update Purpose after archive.
## Requirements
### Requirement: Scheduler loop
The scheduler SHALL submit sync tasks through the TaskManager instead of directly calling execute_sync_for_item, sharing the Semaphore with manual sync.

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

