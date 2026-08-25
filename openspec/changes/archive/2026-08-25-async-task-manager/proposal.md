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
