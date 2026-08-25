# Comet Design Handoff

- Change: async-task-manager
- Phase: design
- Mode: compact
- Context hash: 0dcc60b7f48c91b0d2e606737adaeb339fa48c16ce7e4923a69cac9fafb5fcfc

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/async-task-manager/proposal.md

- Source: openspec/changes/async-task-manager/proposal.md
- Lines: 1-41
- SHA256: c31f0b63663935b8c05ed697847661a905c5eb0aea04d658987748200ca400f7

```md
## Why

当前同步架构是同步阻塞的：HTTP handler 在 sync 完成前一直阻塞（10s-10min），无并发控制、无进度推送、无取消能力。`Command::output()` 阻塞 Tokio 运行时线程，`files_equal()` 和 `resp.bytes().await` 将整个文件/asset 读入内存（最差 8GB+）。这限制了系统从个人用途（10 items）扩展到面向互联网服务（100 items, ~10 并发）的能力。

## What Changes

- 新增 `TaskManager` trait + `InMemoryTaskManager` 实现，提供异步任务提交、取消、进度广播
- **BREAKING**: 同步 API 从阻塞式改为异步式（`POST /api/sync/preview`、`POST /api/sync/execute`、`POST /api/releases/sync` 返回 202 + task_id）
- 新增 `GET /api/tasks/:id/events` SSE 端点推送任务进度（phase + counts）
- 新增 `POST /api/tasks/:id/cancel` 取消运行中的任务
- `sync_tasks` 表新增 `source`、`cancel_requested`、`progress_phase`、`progress_current`、`progress_total` 列
- `sync_items` 表新增 `current_state` 列（`idle`/`queued`/`syncing`/`error`）
- `sync_tasks.status` 新增 `pending`、`running`、`cancelled`、`interrupted` 值
- 调度器重写：通过 TaskManager 提交任务，与手动同步共享 Semaphore(4)
- 服务重启时扫描 pending/running 任务标记为 interrupted
- 修复 `Command::output()` 阻塞 → `spawn_blocking()`
- 修复 `files_equal()` 全量读取 → 流式分块比较（128KB）
- 修复 `download_asset()` 全量加载 → 流式写文件（64KB）
- 启用 SQLite WAL 模式 + `max_connections=4`
- Execute 复用 Preview 的 cache 目录，消除冗余 git clone
- 新增 `sql_dialect.rs` 集中管理 SQL 方言差异
- 拆分 `db.rs` → `db/sqlite.rs` + `db/mod.rs`

## Capabilities

### New Capabilities
- `async-task-management`: 异步任务管理器——任务提交、取消、并发控制（Semaphore）、进度广播（broadcast channel）、启动时孤儿任务清理
- `sse-progress`: SSE 实时进度推送——phase + counts 事件、task_completed 事件、30s 心跳保活

### Modified Capabilities
- `sync-execution`: 同步执行流程从阻塞式改为异步式——preview/execute/releases-sync 返回 202 + task_id，execute 复用 preview cache
- `scheduler`: 调度器从直接调用 execute_sync_for_item 改为通过 TaskManager 提交任务，共享 Semaphore

## Impact

- **后端 API**: 3 个端点改为异步 202 响应，2 个新增端点（cancel + SSE）
- **DB schema**: 2 张表新增列，1 张表新增 status 值
- **前端**: 需适配异步 API 响应、SSE 订阅、取消按钮、current_state 显示
- **依赖**: 新增 `tokio-util`（CancellationToken）、`async-stream`（SSE stream）
- **核心 crate**: 新增 `task_manager.rs`、`sql_dialect.rs`、`paths.rs`；拆分 `db.rs`
- **设计文档**: `docs/superpowers/specs/2026-08-25-async-task-manager-design.md` 已完成

```

## openspec/changes/async-task-manager/design.md

- Source: openspec/changes/async-task-manager/design.md
- Lines: 1-68
- SHA256: e443be420f0b7755b08e3b5678ed7e976e4c0134db721b40a876e7a38b30eccb

```md
## Context

当前同步架构是同步阻塞的，存在 6 个核心问题：HTTP handler 阻塞、无并发控制、无进度推送、无取消能力、`Command::output()` 阻塞 Tokio 线程、内存峰值过高。详细设计文档见 `docs/superpowers/specs/2026-08-25-async-task-manager-design.md`，包含 16 条决策记录和定量分析。

## Goals / Non-Goals

**Goals:**
- 异步任务管理：提交即返回 202 + task_id，后台执行
- 实时进度推送：SSE 推送 phase + counts
- 任务取消：软取消（CancellationToken + 阶段边界检查）
- 并发控制：Semaphore(4) + per-item 互斥（current_state 检查）
- 调度器重写：通过 TaskManager 提交，与手动同步共享 Semaphore
- 启动时孤儿任务清理
- 8 个关键 bug 修复（见 design spec Section 11）
- 前瞻性抽象：TaskManager trait、sql_dialect.rs

**Non-Goals:**
- 多进程 TaskManager（DbBackedTaskManager）
- LISTEN/NOTIFY 或 Redis pub/sub
- sqlx::AnyPool 或 RepositoryFactory
- 按数据库分目录的 migration
- 批量同步 UI

## Decisions

### D1: In-memory TaskManager + SSE（Approach B）
选择内存 TaskManager + SSE，平衡实时进度与低开销。单进程匹配 SQLite。替代方案：poll-only（无 phase detail）、DB-backed queue（overkill）。

### D2: broadcast::Sender 用于 SSE 进度
多订阅者，256-capacity channel 足够 ≤100 items。替代方案：watch::Sender（单订阅者）、mpsc（消费者独占）。

### D3: Semaphore(4) 默认并发
保守安全值；100 items @ 1h 频率 31 分钟完成。4→8 仅提升 ~1.8×（源码）/~1.3×（混合），8→16 <1.2×。

### D4: Semaphore 与 DB 连接池解耦
Semaphore 控制 CPU/网络/磁盘；DB pool 控制 DB 连接。不同瓶颈，不应耦合。

### D5: Phase+counts 仅在内存
避免 DB 写放大（3 writes/task vs 30+）。Phase 变化是临时状态。

### D6: spawn_blocking() 用于 git/磁盘操作
防止阻塞 Tokio worker 线程。git clone 5-60s 不能阻塞运行时。

### D7: 流式文件比较和下载
`files_equal()` 改 64KB 分块流式比较（内存从 2×file → 128KB）。`download_asset()` 改 `resp.chunk()` 流式写文件（内存从 1×asset → 64KB）。

### D8: TaskManager trait + InMemoryTaskManager
零成本抽象，未来可替换为 DbBackedTaskManager 而不改 API。

### D9: sql_dialect.rs
集中管理 SQL 方言差异（占位符、日期函数、upsert），使 PG/MySQL 迁移减少 50% 痛苦。

### D10-D16: 见设计文档 Section 2
- D10: 不引入 DB advisory locks / LISTEN/NOTIFY
- D11: 持久化 running 状态 + 孤儿清理
- D12: 保留 2-step preview→execute
- D13: Execute 复用 preview cache
- D14: 调度器通过 TaskManager 提交
- D15: 启用 SQLite WAL 模式
- D16: DB pool max_connections=4

## Risks / Trade-offs

- [内存状态丢失 on crash] → DB 记录存活，重启时标记 interrupted
- [SSE 增加代码复杂度] → moderate，但 phase+counts 是用户需求
- [单进程限制] → 匹配 SQLite 单写者模型，未来迁移 PG 时再引入多进程
- [preview cache 30min 过期] → 用户可能需要重新 preview，但比 5min 更宽松
- [Semaphore(4) 可能不足] → 可配置，通过 settings 调整

```

## openspec/changes/async-task-manager/tasks.md

- Source: openspec/changes/async-task-manager/tasks.md
- Lines: 1-82
- SHA256: 8307e8fce7264de65aa10b75a2e04927ee392e37ce72362be5f74ea749c8f13c

[TRUNCATED]

```md
## 1. 数据库迁移与 Schema

- [ ] 1.1 创建 migration 005：为 `sync_items` 添加 `current_state` TEXT DEFAULT 'idle'
- [ ] 1.2 创建 migration 005：为 `sync_tasks` 添加 `source`、`cancel_requested`、`progress_phase`、`progress_current`、`progress_total` 列
- [ ] 1.3 在 `db.rs` 连接字符串中启用 SQLite WAL 模式
- [ ] 1.4 在 `db.rs` 中设置 SqlitePool `max_connections=4`
- [ ] 1.5 在任务完成路径中写入 `finished_at`

## 2. 核心抽象

- [ ] 2.1 创建 `crates/core/src/task_manager.rs`：定义 `TaskManager` trait + `TaskEvent` + `TaskSource` + `TaskError` 类型
- [ ] 2.2 实现 `InMemoryTaskManager`：Semaphore + Mutex<HashMap> + broadcast::Sender
- [ ] 2.3 创建 `crates/core/src/sql_dialect.rs`：集中管理 SQL 方言差异（占位符、日期函数、upsert）
- [ ] 2.4 将 `resolve_dest_path` 从 `routes/sync.rs` 移至 `crates/core/src/paths.rs`
- [ ] 2.5 拆分 `db.rs` 为 `db/mod.rs` + `db/sqlite.rs`

## 3. Bug 修复（阻塞 I/O 与内存）

- [ ] 3.1 修复 `files_equal()`：将 `std::fs::read()` 替换为 64KB 分块流式比较
- [ ] 3.2 修复 `download_asset()`：将 `resp.bytes().await` 替换为 `resp.chunk()` 流式写文件
- [ ] 3.3 将所有 `Command::output()` 调用包装在 `tokio::task::spawn_blocking()` 中
- [ ] 3.4 修复 preview→execute 重复 clone：通过 TaskHandle 传递 cache 目录，execute 复用

## 4. 异步同步 API

- [ ] 4.1 重写 `POST /api/sync/preview`：返回 202 + task_id，通过 TaskManager 提交
- [ ] 4.2 重写 `POST /api/sync/execute`：返回 202 + task_id，复用 preview cache
- [ ] 4.3 重写 `POST /api/releases/sync`：返回 202 + task_id，通过 TaskManager 提交
- [ ] 4.4 新增 `POST /api/tasks/:id/cancel` 端点
- [ ] 4.5 新增 `GET /api/tasks/:id/events` SSE 端点，使用 broadcast::Receiver
- [ ] 4.6 为 SSE 添加 30s 心跳保活
- [ ] 4.7 当 item current_state 非 idle 时返回 409 Conflict
- [ ] 4.8 更新 `GET /api/sync-items/:id` 响应，包含 `current_state`

## 5. Worker 实现

- [ ] 5.1 实现 `run_sync_task()`：spawn_blocking 执行 git/磁盘操作，broadcast 推送进度，在阶段边界检查取消
- [ ] 5.2 实现任务生命周期 DB 写入：pending→running→success/failed/cancelled，使用事务
- [ ] 5.3 实现 SyncItem.current_state 状态转换：idle→queued→syncing→idle/error
- [ ] 5.4 实现取消检测：在 clone/compare/download/apply 各阶段入口检查 CancellationToken
- [ ] 5.5 实现取消时的临时文件清理

## 6. 调度器重写

- [ ] 6.1 重写调度器循环：读取 items，检查 current_state，通过 TaskManager 提交
- [ ] 6.2 每轮最多提交 `semaphore.available_permits()` 个任务
- [ ] 6.3 向 task_manager.submit() 传递 `source: Scheduler`
- [ ] 6.4 保留 `scheduler_enabled` 开关行为（不再提交新任务，运行中的任务继续完成）

## 7. 启动时孤儿任务清理

- [ ] 7.1 实现孤儿清理：扫描 pending/running 任务 → 标记为 interrupted
- [ ] 7.2 将 SyncItem.current_state 从 queued/syncing 重置为 idle
- [ ] 7.3 为每个被清理的任务记录 warning 日志

## 8. 前端适配

- [ ] 8.1 更新 `api.ts`：preview/execute/releases-sync 返回 202 + task_id
- [ ] 8.2 实现 SSE EventSource 订阅任务进度
- [ ] 8.3 在同步项卡片添加取消按钮
- [ ] 8.4 在同步项上显示 current_state（queued/syncing/error）
- [ ] 8.5 同步过程中显示 phase + counts 进度
- [ ] 8.6 处理 409 Conflict：显示"正在同步中"提示
- [ ] 8.7 移除 `syncingItemId` 本地状态，改用 API 返回的 `current_state`

## 9. 依赖与构建

- [ ] 9.1 在 `crates/core/Cargo.toml` 添加 `tokio-util` 依赖（CancellationToken）
- [ ] 9.2 在 `crates/server/Cargo.toml` 添加 `async-stream` 依赖
- [ ] 9.3 验证 `cargo build --release` 通过
- [ ] 9.4 验证 `cargo test` 通过
- [ ] 9.5 验证 `npm run build`（前端）通过

## 10. 集成测试

- [ ] 10.1 测试手动源码同步：提交 → SSE 进度 → task_completed
- [ ] 10.2 测试手动 Release 同步：提交 → SSE 进度 → task_completed
- [ ] 10.3 测试取消：提交 → 取消 → status=cancelled
- [ ] 10.4 测试 409 Conflict：对同一 item 重复提交
- [ ] 10.5 测试调度器：启用 → 等待 → 调度器提交任务

```

Full source: openspec/changes/async-task-manager/tasks.md

## openspec/changes/async-task-manager/specs/async-task-management/spec.md

- Source: openspec/changes/async-task-manager/specs/async-task-management/spec.md
- Lines: 1-82
- SHA256: 453c7eccdf7d7ee1614a4da386e44121f879b9ca6eb0709810f7469952d217e8

[TRUNCATED]

```md
## ADDED Requirements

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
The system SHALL scan for orphaned tasks on server startup and mark them as interrupted.

#### Scenario: Restart with running tasks
- **WHEN** server starts and finds tasks with status `pending` or `running`
- **THEN** system updates those tasks to status=`interrupted` with `finished_at=now`
- **AND** system updates corresponding SyncItems to `current_state=idle`
- **AND** system logs a warning for each reconciled task

### Requirement: TaskManager trait abstraction
The system SHALL define a `TaskManager` trait that abstracts task submission, cancellation, and progress subscription, enabling future DB-backed implementations.

#### Scenario: InMemoryTaskManager implementation
- **WHEN** the server starts with SQLite backend

```

Full source: openspec/changes/async-task-manager/specs/async-task-management/spec.md

## openspec/changes/async-task-manager/specs/scheduler/spec.md

- Source: openspec/changes/async-task-manager/specs/scheduler/spec.md
- Lines: 1-43
- SHA256: d0825220b7443f0dcdb3baa18b0f14ed697a2ecdd523664e154ad6be84e1012c

```md
## MODIFIED Requirements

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

```

## openspec/changes/async-task-manager/specs/sse-progress/spec.md

- Source: openspec/changes/async-task-manager/specs/sse-progress/spec.md
- Lines: 1-36
- SHA256: 6db8c11b7996d879bc3679057a8ca1ac2d688aafe36701a5e73339973dd6b39c

```md
## ADDED Requirements

### Requirement: SSE progress endpoint
The system SHALL provide a Server-Sent Events endpoint for real-time task progress updates.

#### Scenario: Subscribe to task progress
- **WHEN** client connects to `GET /api/tasks/:id/events` for a running task
- **THEN** system sends SSE events with `phase_change` type containing `{ phase, current, total }`
- **AND** system sends a final `task_completed` event with `{ status, duration_secs, ... }`

#### Scenario: Task not found
- **WHEN** client connects to `GET /api/tasks/:id/events` for a task not in the running map
- **THEN** system returns `404 Not Found`

#### Scenario: Heartbeat keep-alive
- **WHEN** a SSE connection is open but no progress events for 30 seconds
- **THEN** system sends a heartbeat comment to keep the connection alive

#### Scenario: Stream closes on completion
- **WHEN** a task completes and the `task_completed` event has been sent
- **THEN** system closes the SSE stream

### Requirement: Progress event types
The system SHALL emit two types of SSE events: `phase_change` and `task_completed`.

#### Scenario: Phase change event
- **WHEN** a worker transitions from clone → compare → download → apply phases
- **THEN** system sends `{ "type": "phase_change", "task_id": "...", "phase": "compare", "current": 45, "total": 120 }`

#### Scenario: Task completed event on success
- **WHEN** a task completes successfully
- **THEN** system sends `{ "type": "task_completed", "task_id": "...", "status": "success", "duration_secs": 42, "files_added": 5 }`

#### Scenario: Task completed event on failure
- **WHEN** a task fails
- **THEN** system sends `{ "type": "task_completed", "task_id": "...", "status": "failed", "error": "...", "category": "network" }`

```

## openspec/changes/async-task-manager/specs/sync-execution/spec.md

- Source: openspec/changes/async-task-manager/specs/sync-execution/spec.md
- Lines: 1-74
- SHA256: a0c8b6d1200f053723e4adf91e6f1c820eb1a4b3ea3a69002c2885f0a7a25a0d

```md
## MODIFIED Requirements

### Requirement: Preview-Execute flow
The system SHALL execute sync in two steps: preview (clone + compare) and execute (apply), both returning asynchronously with HTTP 202 + task_id.

#### Scenario: Async preview
- **WHEN** client sends `POST /api/sync/preview` with item_ids
- **THEN** system returns `202 { task_id, status: "pending" }`
- **AND** system executes preview asynchronously, pushing progress via SSE
- **AND** on completion, SSE sends `task_completed` with `preview_id` and preview data

#### Scenario: Async execute
- **WHEN** client sends `POST /api/sync/execute` with preview_id
- **THEN** system returns `202 { task_id, status: "pending" }`
- **AND** system reuses the preview's cache directory (no re-clone)
- **AND** system pushes apply progress via SSE

#### Scenario: Preview cache lifetime
- **WHEN** a preview is generated
- **THEN** the preview cache entry expires after 30 minutes (extended from 5 minutes)
- **AND** execute consumes and deletes the cache entry

#### Scenario: Execute reuses preview cache
- **WHEN** execute is called after preview
- **THEN** system reuses the cache directory from preview instead of re-cloning
- **AND** the cache path is passed through the TaskHandle

### Requirement: Release sync flow
The system SHALL execute release sync asynchronously, returning HTTP 202 + task_id.

#### Scenario: Async release sync
- **WHEN** client sends `POST /api/releases/sync` with item_id
- **THEN** system returns `202 { task_id, status: "pending" }`
- **AND** system executes release sync asynchronously with SSE progress

### Requirement: Blocking I/O elimination
The system SHALL use `tokio::task::spawn_blocking()` for all git subprocess and file I/O operations.

#### Scenario: Git clone does not block runtime
- **WHEN** a worker executes `prepare_source()` which runs `git clone`
- **THEN** the git clone runs on a blocking thread pool, not the Tokio async runtime
- **AND** other async tasks (HTTP handlers, DB queries) continue to execute

### Requirement: Streaming file comparison
The system SHALL compare files using chunked streaming reads instead of loading entire files into memory.

#### Scenario: Large file comparison
- **WHEN** comparing two files larger than 64KB
- **THEN** system reads and compares 64KB chunks sequentially
- **AND** peak memory per comparison is 128KB (two chunks)

### Requirement: Streaming asset download
The system SHALL download release assets by streaming to file instead of loading entire asset into memory.

#### Scenario: Large asset download
- **WHEN** downloading a release asset larger than 64KB
- **THEN** system streams the response body to a file in 64KB chunks
- **AND** peak memory per download is 64KB

### Requirement: SQLite WAL mode
The system SHALL enable SQLite WAL journal mode for concurrent read access during writes.

#### Scenario: Concurrent read during write
- **WHEN** a sync task writes to the database while the scheduler reads items
- **THEN** the read operation does not block on the write lock
- **AND** both operations complete successfully

### Requirement: DB connection pool limit
The system SHALL configure the SQLite connection pool with `max_connections=4`.

#### Scenario: Pool size enforcement
- **WHEN** the server starts
- **THEN** the SqlitePool is configured with max_connections=4
- **AND** no more than 4 concurrent DB connections are opened

```
