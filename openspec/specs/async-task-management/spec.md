# async-task-management Specification

## Purpose
TBD - created by archiving change async-task-manager. Update Purpose after archive.

## Requirements

### Requirement: Async task submission
The system SHALL accept sync requests and return immediately with HTTP 202 and a task_id, without blocking until sync completion.

#### Scenario: Submit source sync preview
- **WHEN** client sends `POST /api/sync/preview` with `{ item_ids: ["id1"] }`
- **THEN** system returns `202 { task_id: "...", status: "pending" }` immediately
- **AND** system creates a SyncTask with status=`pending` in the database
- **AND** system sets SyncItem.current_state=`queued`

#### Scenario: Submit release sync
- **WHEN** client sends `POST /api/releases/sync` with `{ item_id: "id1" }`
- **THEN** system returns `202 { task_id: "...", status: "pending" }` immediately

#### Scenario: Reject duplicate submission
- **WHEN** client submits sync for an item where SyncItem.current_state is not `idle`
- **THEN** system returns `409 Conflict` with message "正在同步中"

### Requirement: Concurrency control via Semaphore
The system SHALL limit concurrent sync tasks using a Semaphore with configurable permit count (default 4).

#### Scenario: Respect concurrency limit
- **WHEN** 4 tasks are running and a 5th task is submitted
- **THEN** the 5th task waits for a Semaphore permit before starting execution
- **AND** the 5th task's status remains `pending` in the database

#### Scenario: Release permit on completion
- **WHEN** a running task completes (success, failure, or cancellation)
- **THEN** system releases the Semaphore permit immediately
- **AND** the next pending task acquires the permit and starts

### Requirement: Per-item mutual exclusion
The system SHALL prevent concurrent execution of sync tasks for the same SyncItem.

#### Scenario: Block duplicate item sync
- **WHEN** a task is running for item X and another sync is submitted for item X
- **THEN** system returns `409 Conflict`

### Requirement: Task cancellation
The system SHALL allow cancellation of running tasks via soft-cancel mechanism.

#### Scenario: Cancel running task
- **WHEN** client sends `POST /api/tasks/:id/cancel` for a running task
- **THEN** system sets `cancel_requested=1` in the database
- **AND** system triggers the CancellationToken
- **AND** worker detects cancellation at the next phase boundary
- **AND** system updates task status to `cancelled` and SyncItem.current_state to `idle`

#### Scenario: Cancel non-existent task
- **WHEN** client sends `POST /api/tasks/:id/cancel` for a task not in the running map
- **THEN** system returns `404 Not Found`

### Requirement: Task state machine
The system SHALL manage SyncTask lifecycle through states: `pending` → `running` → `success`/`failed`/`cancelled`/`interrupted`.

#### Scenario: Successful task lifecycle
- **WHEN** a task is submitted and completes successfully
- **THEN** task transitions: `pending` → `running` → `success`
- **AND** SyncItem transitions: `queued` → `syncing` → `idle` (with last_status=`success`)

#### Scenario: Failed task lifecycle
- **WHEN** a task fails during execution
- **THEN** task transitions: `pending` → `running` → `failed`
- **AND** SyncItem transitions: `queued` → `syncing` → `error` (with last_status=`failed`)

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

### Requirement: TaskManager trait abstraction
The system SHALL define a `TaskManager` trait that abstracts task submission, cancellation, and progress subscription, enabling future DB-backed implementations.

#### Scenario: InMemoryTaskManager implementation
- **WHEN** the server starts with SQLite backend
- **THEN** system uses `InMemoryTaskManager` which holds running tasks in a `Mutex<HashMap>`
- **AND** the trait interface remains compatible with a future `DbBackedTaskManager`
