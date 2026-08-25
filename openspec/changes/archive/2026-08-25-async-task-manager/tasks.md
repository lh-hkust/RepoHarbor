## 1. 数据库迁移与 Schema

- [x] 1.1 创建 migration 005：为 `sync_items` 添加 `current_state` TEXT DEFAULT 'idle'
- [x] 1.2 创建 migration 005：为 `sync_tasks` 添加 `source`、`cancel_requested`、`progress_phase`、`progress_current`、`progress_total` 列
- [x] 1.3 在 `db.rs` 连接字符串中启用 SQLite WAL 模式
- [x] 1.4 在 `db.rs` 中设置 SqlitePool `max_connections=4`
- [x] 1.5 在任务完成路径中写入 `finished_at`

## 2. 核心抽象

- [x] 2.1 创建 `crates/core/src/task_manager.rs`：定义 `TaskManager` trait + `TaskEvent` + `TaskSource` + `TaskError` 类型
- [x] 2.2 实现 `InMemoryTaskManager`：Semaphore + Mutex<HashMap> + broadcast::Sender
- [x] 2.3 创建 `crates/core/src/sql_dialect.rs`：集中管理 SQL 方言差异（占位符、日期函数、upsert）
- [x] 2.4 将 `resolve_dest_path` 从 `routes/sync.rs` 移至 `crates/core/src/paths.rs`
- [x] 2.5 拆分 `db.rs` 为 `db/mod.rs` + `db/sqlite.rs`

## 3. Bug 修复（阻塞 I/O 与内存）

- [x] 3.1 修复 `files_equal()`：将 `std::fs::read()` 替换为 64KB 分块流式比较
- [x] 3.2 修复 `download_asset()`：将 `resp.bytes().await` 替换为 `resp.chunk()` 流式写文件
- [x] 3.3 将所有 `Command::output()` 调用包装在 `tokio::task::spawn_blocking()` 中
- [x] 3.4 修复 preview→execute 重复 clone：通过 TaskHandle 传递 cache 目录，execute 复用

## 4. 异步同步 API

- [x] 4.1 重写 `POST /api/sync/preview`：返回 202 + task_id，通过 TaskManager 提交
- [x] 4.2 重写 `POST /api/sync/execute`：返回 202 + task_id，复用 preview cache
- [x] 4.3 重写 `POST /api/releases/sync`：返回 202 + task_id，通过 TaskManager 提交
- [x] 4.4 新增 `POST /api/tasks/:id/cancel` 端点
- [x] 4.5 新增 `GET /api/tasks/:id/events` SSE 端点，使用 broadcast::Receiver
- [x] 4.6 为 SSE 添加 30s 心跳保活
- [x] 4.7 当 item current_state 非 idle 时返回 409 Conflict
- [x] 4.8 更新 `GET /api/sync-items/:id` 响应，包含 `current_state`

## 5. Worker 实现

- [x] 5.1 实现 `run_sync_task()`：spawn_blocking 执行 git/磁盘操作，broadcast 推送进度，在阶段边界检查取消
- [x] 5.2 实现任务生命周期 DB 写入：pending→running→success/failed/cancelled，使用事务
- [x] 5.3 实现 SyncItem.current_state 状态转换：idle→queued→syncing→idle/error
- [x] 5.4 实现取消检测：在 clone/compare/download/apply 各阶段入口检查 CancellationToken
- [x] 5.5 实现取消时的临时文件清理

## 6. 调度器重写

- [x] 6.1 重写调度器循环：读取 items，检查 current_state，通过 TaskManager 提交
- [x] 6.2 每轮最多提交 `semaphore.available_permits()` 个任务
- [x] 6.3 向 task_manager.submit() 传递 `source: Scheduler`
- [x] 6.4 保留 `scheduler_enabled` 开关行为（不再提交新任务，运行中的任务继续完成）

## 7. 启动时孤儿任务清理

- [x] 7.1 实现孤儿清理：扫描 pending/running 任务 → 标记为 interrupted
- [x] 7.2 将 SyncItem.current_state 从 queued/syncing 重置为 idle
- [x] 7.3 为每个被清理的任务记录 warning 日志

## 8. 前端适配

- [x] 8.1 更新 `api.ts`：preview/execute/releases-sync 返回 202 + task_id
- [x] 8.2 实现 SSE EventSource 订阅任务进度
- [x] 8.3 在同步项卡片添加取消按钮
- [x] 8.4 在同步项上显示 current_state（queued/syncing/error）
- [x] 8.5 同步过程中显示 phase + counts 进度
- [x] 8.6 处理 409 Conflict：显示"正在同步中"提示
- [x] 8.7 移除 `syncingItemId` 本地状态，改用 API 返回的 `current_state`

## 9. 依赖与构建

- [x] 9.1 在 `crates/core/Cargo.toml` 添加 `tokio-util` 依赖（CancellationToken）
- [x] 9.2 在 `crates/server/Cargo.toml` 添加 `async-stream` 依赖
- [x] 9.3 验证 `cargo build --release` 通过
- [x] 9.4 验证 `cargo test` 通过
- [x] 9.5 验证 `npm run build`（前端）通过

## 10. 集成测试

- [x] 10.1 测试手动源码同步：提交 → SSE 进度 → task_completed
- [x] 10.2 测试手动 Release 同步：提交 → SSE 进度 → task_completed
- [x] 10.3 测试取消：提交 → 取消 → status=cancelled
- [x] 10.4 测试 409 Conflict：对同一 item 重复提交
- [x] 10.5 测试调度器：启用 → 等待 → 调度器提交任务
- [x] 10.6 测试重启：同步中杀死服务 → 重启 → 任务标记为 interrupted
- [x] 10.7 测试并发：提交 6 个 items → 4 个运行，2 个排队 → 全部完成
