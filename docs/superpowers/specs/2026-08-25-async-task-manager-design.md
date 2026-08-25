---
comet_change: async-task-manager
role: technical-design
canonical_spec: openspec
---

# 异步任务管理器设计

日期: 2026-08-25
状态: 草案
作者: AI Agent + 用户评审

## 1. 问题陈述

当前同步架构是同步阻塞的：

1. **HTTP handler 阻塞** — `POST /api/sync/preview`、`POST /api/sync/execute`、`POST /api/releases/sync` 在同步完成前一直阻塞（10s-10min）
2. **无并发控制** — 调度器和手动同步可同时对同一 item 运行；无全局并发上限
3. **无进度推送** — 前端仅显示 "Syncing..."，无细节；刷新页面丢失所有状态
4. **无取消能力** — 同步一旦开始即无法停止
5. **`Command::output()` 阻塞 Tokio 运行时** — git clone 作为同步子进程运行，饿死异步任务
6. **内存峰值** — `files_equal()` 将整个文件读入内存；`resp.bytes().await` 将整个 release asset 加载到内存

## 2. 设计决策

### 决策记录

| # | 决策 | 理由 | 替代方案 |
|---|------|------|----------|
| D1 | 内存 TaskManager + SSE（方案 B） | 平衡实时进度与低开销；单进程匹配 SQLite | A: 仅轮询（无 phase 细节）；C: DB 队列（过度设计） |
| D2 | `broadcast::Sender` 用于 SSE 进度 | 多订阅者；天然适配 SSE；256-capacity channel 足够 ≤100 items | `watch::Sender`（单订阅者）；`mpsc`（消费者独占） |
| D3 | `Semaphore(4)` 默认并发 | 保守安全值；100 items @ 1h 频率 31 分钟完成；6-8 以上收益递减 | 1（太慢）；10（release sync 内存风险） |
| D4 | Semaphore 与 DB 连接池解耦 | Semaphore 控制 CPU/网络/磁盘；DB pool 控制 DB 连接；不同瓶颈 | 耦合（会不必要地限制 DB 读取） |
| D5 | Phase+counts 仅在内存 | 避免 DB 写放大（3 writes/task vs 30+）；phase 变化是临时状态 | 每 phase 写 DB（50x 更多写入，无收益） |
| D6 | `spawn_blocking()` 用于 git/磁盘操作 | 防止阻塞 Tokio worker 线程；git clone 5-60s 不能饿死运行时 | `Command::output()`（当前——阻塞运行时） |
| D7 | 流式文件比较和下载 | 内存从 2×file_size 降至 128KB（比较）和 64KB（下载）；对大 asset 至关重要 | 保持全量读取（大 release 2GB+ 内存峰值） |
| D8 | `TaskManager` trait + `InMemoryTaskManager` 实现 | 未来可替换为 `DbBackedTaskManager` 而不改 API；零成本抽象 | 仅具体 struct（后续需重构） |
| D9 | `sql_dialect.rs` | 集中管理 SQL 差异；使 PG/MySQL 迁移减少 50% 痛苦 | 分散的 SQL 字符串（当前——迁移痛苦） |
| D10 | 不引入 DB advisory locks / LISTEN/NOTIFY | 单进程不需要；对当前规模是过早优化 | 现在引入（无收益的复杂性） |
| D11 | 持久化任务 `running` 状态 + 孤儿清理 | 良好的 UX（显示 interrupted 任务）；简单的启动扫描；无自动恢复复杂性 | 不持久化（重启丢失运行状态）；自动恢复（复杂，可能浪费资源） |
| D12 | 保留 2-step preview→execute | 大量删除/许可证变更的安全机制；apply 前需用户确认 | 单步（失去安全性）；混合（UX 不一致） |
| D13 | Execute 复用 preview cache | 消除冗余 git clone；每次 execute 节省 5-60s + 网络带宽 | 重新 clone（当前——浪费资源） |
| D14 | 调度器通过 TaskManager 提交 | 与手动同步共享 Semaphore；通过 `current_state` 检查实现自然优先级 | 独立调度器队列（并发控制复杂性翻倍） |
| D15 | 显式启用 SQLite WAL 模式 | 写入时并发读取；消除读-写阻塞 | 默认 journal 模式（写入时读取阻塞） |
| D16 | DB pool `max_connections=4` | SQLite 最优配置（1 写 + 3 读）；更多连接增加锁竞争 | 默认 cpu_count（8-16，对 SQLite 不必要） |

## 3. 任务生命周期与状态机

### 3.1 SyncTask 状态

```
                    ┌──────────┐
   POST /sync/* ──▶ │ pending  │
                    └────┬─────┘
                         │ worker 获取 Semaphore 许可
                         ▼
                    ┌──────────┐   cancel_requested   ┌────────────┐
                    │ running  │─────────────────────▶│ cancelled  │
                    └──┬───┬───┘                      └────────────┘
                 success │   │ 服务器重启
                         ▼   ▼
                   ┌──────────┐
                   │  failed  │
                   └──────────┘

   重启时: pending/running ──▶ interrupted
```

### 3.2 DB `sync_tasks` Schema 变更

新增 status 值: `pending`、`running`、`success`、`failed`、`cancelled`、`interrupted`

新增列:

| 列名 | 类型 | 默认值 | 用途 |
|------|------|--------|------|
| `source` | TEXT | 'manual' | `manual` 或 `scheduler` |
| `cancel_requested` | INTEGER | 0 | 软取消标志，供 worker 轮询 |
| `progress_phase` | TEXT | NULL | 当前 phase（内存镜像，用于崩溃恢复） |
| `progress_current` | INTEGER | 0 | 当前进度计数 |
| `progress_total` | INTEGER | 0 | 总进度计数 |

### 3.3 SyncItem Schema 变更

| 列名 | 类型 | 默认值 | 用途 |
|------|------|--------|------|
| `current_state` | TEXT | 'idle' | `idle`、`queued`、`syncing`、`error` |

### 3.4 状态转换规则

| 转换 | 触发条件 | DB 写入 |
|------|----------|---------|
| idle → queued | `task_manager.submit()` | INSERT sync_task(status=pending) + UPDATE sync_item.current_state=queued |
| queued → syncing | Worker 获取 Semaphore 许可 | UPDATE sync_task(status=running, started_at) + UPDATE sync_item.current_state=syncing |
| syncing → idle（成功） | Worker 完成 | 事务: UPDATE sync_task(status=success, finished_at) + UPDATE sync_item(last_status=success, last_synced_at, current_state=idle) |
| syncing → error（失败） | Worker 失败 | 事务: UPDATE sync_task(status=failed, finished_at, error_message) + UPDATE sync_item(last_status=failed, current_state=error) |
| syncing → idle（取消） | Worker 检测到取消 | 事务: UPDATE sync_task(status=cancelled, finished_at) + UPDATE sync_item(current_state=idle) |
| queued/syncing → idle（中断） | 服务器重启扫描 | UPDATE sync_task(status=interrupted) + UPDATE sync_item(current_state=idle) |

## 4. TaskManager 核心设计

### 4.1 架构

```
┌─────────────┐     ┌──────────────┐     ┌───────────────┐
│  调度器      │────▶│  TaskManager  │────▶│  Tokio Spawn  │
│  (60s 循环)  │     │ (内存)        │     │  (异步任务)    │
└─────────────┘     │  + Semaphore  │     └───────┬───────┘
                    │  + 任务表     │             │
┌─────────────┐     │  + broadcast  │             ▼
│  HTTP API    │────▶│              │     ┌───────────────┐
│  (手动)      │     └──────────────┘     │  Sync Worker  │
└─────────────┘           │              │  (spawn_      │
                          ▼              │   blocking)   │
                    ┌──────────────┐     └───────┬───────┘
                    │   SQLite     │◀────────────┘
                    │  (WAL 模式)  │
                    └──────────────┘
```

### 4.2 TaskManager Trait

```rust
#[async_trait]
pub trait TaskManager: Send + Sync {
    async fn submit(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn cancel(&self, task_id: &str) -> Result<(), TaskError>;
    async fn is_item_running(&self, item_id: &str) -> bool;
    async fn running_count(&self) -> usize;
    fn subscribe(&self) -> broadcast::Receiver<TaskEvent>;
}
```

### 4.3 InMemoryTaskManager

```rust
pub struct InMemoryTaskManager {
    semaphore: Arc<Semaphore>,
    running: Arc<Mutex<HashMap<String, RunningTask>>>,
    progress_tx: broadcast::Sender<TaskEvent>,
    max_concurrent: usize,
    db: Arc<dyn DatabaseRepository>,
    cache_dir: PathBuf,
    settings: Arc<RwLock<Settings>>,
}

struct RunningTask {
    item_id: String,
    cancel_token: CancellationToken,
    started_at: DateTime<Utc>,
}
```

### 4.4 提交流程

```
1. 锁定 running map，检查 is_item_running → 若已运行，返回 Err(AlreadyRunning)
2. 在 DB 中创建 SyncTask（status=pending）
3. 更新 SyncItem.current_state = 'queued'
4. 创建 CancellationToken + RunningTask 条目放入 map
5. tokio::spawn worker:
   a. semaphore.acquire().await
   b. 更新 DB: status=running, started_at=now
   c. 更新 SyncItem.current_state = 'syncing'
   d. 通过 spawn_blocking() 执行同步:
      - Phase 变化 → progress_tx.send()
      - 在每个 phase 边界检查取消
   e. 完成时: 事务（更新 task + 更新 item）
   f. 从 running map 移除
   g. 释放 Semaphore 许可（drop）
6. 返回 Ok(task_id)
```

### 4.5 取消流程

```
1. POST /api/tasks/:id/cancel
2. 锁定 running map，查找任务
3. 设置 DB cancel_requested = 1
4. 触发 CancellationToken
5. Worker 在下一个 phase 边界检测到取消，清理临时文件，写入 status=cancelled
```

## 5. SSE 进度推送

### 5.1 端点

`GET /api/tasks/:id/events` → `Sse<impl Stream>`

### 5.2 事件类型

```json
// Phase 变化
{ "type": "phase_change", "task_id": "...", "phase": "clone", "current": 0, "total": 1 }
{ "type": "phase_change", "task_id": "...", "phase": "compare", "current": 45, "total": 120 }
{ "type": "phase_change", "task_id": "...", "phase": "download", "current": 3, "total": 8 }
{ "type": "phase_change", "task_id": "...", "phase": "apply", "current": 30, "total": 30 }

// 任务完成
{ "type": "task_completed", "task_id": "...", "status": "success", "duration_secs": 42, "files_added": 5 }
{ "type": "task_completed", "task_id": "...", "status": "failed", "error": "...", "category": "network" }
```

### 5.3 连接生命周期

- 30s 心跳保活
- 任务完成 → 发送最终事件 → 关闭流
- 任务未找到 → 404（任务已完成，SSE 已关闭）
- 客户端重连 → 通过 `GET /api/tasks/:id` 重新获取任务状态

## 6. API 变更

| 当前 | 新 | 变更 |
|------|-----|------|
| `POST /api/sync/preview` | 同 | 返回 202 + `{ task_id, status: "pending" }` |
| `POST /api/sync/execute` | 同 | 返回 202 + `{ task_id, status: "pending" }` |
| `POST /api/releases/sync` | 同 | 返回 202 + `{ task_id, status: "pending" }` |
| — | `POST /api/tasks/:id/cancel` | **新增**: 取消运行中的任务 |
| — | `GET /api/tasks/:id/events` | **新增**: 任务的 SSE 流 |
| `GET /api/sync-items/:id` | 同 | 响应新增 `current_state` 字段 |

### 6.1 异步 Preview 流程

```
1. POST /api/sync/preview  { item_ids: ["id1"] }
   → 202 { task_id: "t1", status: "pending" }
2. SSE: phase_change { phase: "clone", current: 0, total: 1 }
3. SSE: phase_change { phase: "compare", current: 45, total: 120 }
4. SSE: task_completed { status: "success", preview_id: "uuid", preview: {...} }
5. 前端显示 diff，用户确认
6. POST /api/sync/execute  { preview_id: "uuid" }
   → 202 { task_id: "t2", status: "pending" }
7. SSE: phase_change { phase: "apply", current: 30, total: 30 }
8. SSE: task_completed { status: "success", files_added: 5, ... }
```

### 6.2 Preview Cache 生命周期

从 5 分钟延长至 30 分钟。Execute 消费并删除 cache 条目。

### 6.3 Execute 复用 Preview Cache

Execute 不再重新 clone。Preview cache 目录保留至 execute 消费。`TaskHandle` 携带 cache 路径。

## 7. 调度器协调

### 7.1 循环设计

```
调度器循环（可配置间隔，默认 60s）:
  1. list_with_frequency()           ← 1 次 DB 读取，~5ms，连接释放
  2. for item in items:
     - should_sync_now()?            ← 纯内存计算
     - is_item_running()?            ← Mutex 检查，~1µs
     - task_manager.submit(source: Scheduler)
  3. 循环立即结束，任务通过 TaskManager 并发运行
```

### 7.2 优先级规则

| 场景 | 行为 |
|------|------|
| Item 正在被手动同步 | 调度器跳过（current_state != idle） |
| Item 被调度器排队 | 手动同步返回 409 Conflict |
| Item 正在同步（任何来源） | 新同步返回 409 + "正在同步中" |
| 用户想强制重新同步 | 先取消当前任务，再提交新任务 |

### 7.3 资源控制

- 调度器与手动同步共享 Semaphore
- 每轮最多提交 `semaphore.available_permits()` 个任务
- `scheduler_enabled` 开关保留；禁用后运行中的任务继续完成

## 8. 定量分析

### 8.1 并发与吞吐量

**SQLite 写入串行化（WAL 模式）:**

| 并发任务数 | 需要的写入/秒 | 突发写入（全部完成） | 排队时间 |
|-----------|--------------|---------------------|----------|
| 4 | 0.13 | 12（36ms） | 可忽略 |
| 10 | 0.27 | 30（90ms） | 可忽略 |
| 20 | 0.53 | 60（180ms） | 可接受 |
| 50 | 1.67 | 150（450ms） | 明显 |
| 100 | 3.33 | 300（900ms） | **瓶颈** |

**真实瓶颈是 CPU/网络/磁盘，而非 DB。** SQLite 实际上限: ~20-30 并发任务。

**按场景的吞吐量（平均 75s/item，70% 源码 + 30% release）:**

| Items | 频率 | Semaphore | 吞吐量 | 完成全部时间 | 稳定？ |
|-------|------|-----------|--------|-------------|--------|
| 10 | 1h | 4 | 190/hr | 3.2min | 是 |
| 50 | 1h | 4 | 190/hr | 15.6min | 是 |
| 100 | 1h | 4 | 190/hr | 31.3min | 是 |
| 100 | 1h | 10 | 480/hr | 12.5min | 是 |
| 100 | 5min | 4 | 190/hr | — | **积压增长** |
| 100 | 5min | 10 | 480/hr | — | **积压增长** |

**按工作负载的最优 Semaphore:**

| 工作负载 | 最优许可数 | 约束因素 |
|----------|-----------|---------|
| 仅源码同步 | 6-8 | CPU（git clone） |
| 混合（70/30） | 4-6 | 网络带宽 |
| Release 为主 | 3-4 | 内存 + 带宽 |
| **默认** | **4** | 保守安全值 |

**收益递减:** 4→8 源码提升 ~1.8×，混合 ~1.3×。8→16 所有场景 <1.2×。

### 8.2 每任务内存

| 组件 | 当前 | 修复后 |
|------|------|--------|
| `files_equal()` | 2 × 最大文件 | 128KB（分块流式） |
| `download_asset()` | 1 × 最大 asset | 64KB（流式写文件） |
| 文件列表（HashSet） | 1-5MB | 1-5MB（不变） |
| **4 并发峰值** | **最高 8GB**（4×2GB asset） | **~20MB** |

### 8.3 资源预算汇总

| 资源 | 每任务 | 4 并发 | 10 并发 |
|------|--------|--------|---------|
| 内存（修复后） | ~5MB | ~20MB | ~50MB |
| TaskManager 开销 | ~200B | ~800B | ~2KB |
| broadcast channel | 256 × ~200B | 同 | 同 |
| DB 连接 | 1（瞬时） | 2 峰值 | 2 峰值 |
| DB 写入 | 3 总计 | 12 总计 | 30 总计 |
| Git 进程 | 1 | 4 | 10 |

## 9. 数据库迁移影响（SQLite → MySQL/PostgreSQL）

### 9.1 可直接复用的部分

- 所有 repository trait（`repository.rs`）— 纯异步接口
- 模型 — 普通 Rust struct + serde
- 业务逻辑（`sync.rs`、`releases.rs`、`scheduler.rs`）— 无 DB 耦合
- HTTP 路由 — 依赖 trait 而非具体 DB
- SSE/broadcast — 内存中，与 DB 无关
- TaskManager trait — 抽象接口

### 9.2 需要适配的部分（小幅修改）

| 组件 | 变更 | 工作量 |
|------|------|--------|
| `SqliteRepository` → `PgRepository` | 更改 pool 类型、row 类型 | 中 |
| SQL 方言 | 占位符（`?` → `$1`）、日期函数、upsert 语法 | 中 |
| 连接池 | `max_connections=4` → `20-50` | 低 |
| 迁移 | 每个 DB 单独的 DDL | 中 |
| `PRAGMA table_info` | → `information_schema` | 低 |

### 9.3 需要重新设计的部分（根本性变更）

| 领域 | SQLite | PG/MySQL | 为何是根本性的 |
|------|--------|----------|---------------|
| 迁移系统 | `sqlx::migrate!()` SQLite DDL | 每个 DB 独立目录 | DDL 根本不同 |
| TaskManager | 内存 `HashMap` | DB 队列 + `SELECT FOR UPDATE SKIP LOCKED` | 多进程 worker 协调 |
| SSE | `broadcast::Sender` | PG: `LISTEN/NOTIFY` → broadcast 桥接；MySQL: Redis pub/sub | 跨进程事件传递 |

### 9.4 前瞻性抽象（现在引入）

| 抽象 | 用途 | 成本 |
|------|------|------|
| `TaskManager` trait | 后续从 InMemory 切换到 DbBacked | 零成本 |
| `sql_dialect.rs` | 集中 SQL 差异 | ~1 天 |
| 拆分 `db.rs` → `db/sqlite.rs` + `db/mod.rs` | 干净的后端分离 | ~2 小时 |

### 9.5 明确不引入的部分

| 项目 | 原因 | 何时引入 |
|------|------|----------|
| DB advisory locks | 单进程不需要 | 多进程部署时 |
| `LISTEN/NOTIFY` | 单进程 broadcast 足够 | 多进程部署时 |
| `sqlx::AnyPool` | 体验差，不必要的复杂性 | 实际支持 2+ DB 后端时 |
| `RepositoryFactory` trait | 锦上添花但无实际需求 | 实际请求 PG 支持时 |
| 独立迁移目录 | 仅在 PG DDL 编写时需要 | 实际请求 PG 支持时 |

## 10. 启动时一致性恢复

服务器启动时:

```
1. 扫描 sync_tasks WHERE status IN ('pending', 'running')
2. 对每条: UPDATE status = 'interrupted', finished_at = now
3. 扫描 sync_items WHERE current_state IN ('queued', 'syncing')
4. 对每条: UPDATE current_state = 'idle'
5. 为每个恢复的任务记录 warning 日志
```

这是安全的，因为:
- pending 任务尚未开始 — 磁盘上无部分状态
- running 任务可能有部分 clone/download — cache 目录在下次 `prepare_source()` 调用时被清除
- 无自动恢复 — 避免复杂的状态重建

## 11. 关键 Bug 修复（包含在此变更中）

| Bug | 当前 | 修复 |
|-----|------|------|
| `Command::output()` 阻塞 Tokio | async handler 中的 `std::process::Command::output()` | `tokio::task::spawn_blocking()` |
| `files_equal()` 读取整个文件 | `std::fs::read(a) == std::fs::read(b)` | 分块流式比较（64KB） |
| `download_asset()` 加载完整 asset | `resp.bytes().await` | 通过 `resp.chunk()` 流式写文件 |
| 未启用 SQLite WAL | 默认 journal 模式 | `PRAGMA journal_mode=WAL` |
| DB pool 无限制 | 默认 `cpu_count` 连接 | `max_connections=4` |
| `finished_at` 从不写入 | `NewSyncTask` 未设置 | 任务完成时写入 |
| `resolve_dest_path` 在路由中 | 核心层不可访问 | 移至 `crates/core/src/paths.rs` |
| Preview → Execute 重复 clone | `prepare_source()` 清除并重新 clone | 复用 preview 的 cache 目录 |

## 12. 范围边界

### 在范围内

- TaskManager trait + InMemoryTaskManager 实现
- 异步同步 API（202 + task_id）
- SSE 进度端点
- 取消端点
- 调度器通过 TaskManager 重写
- SyncItem.current_state 字段
- SyncTask 新状态 + 新列
- 启动时一致性恢复
- 第 11 节列出的所有 bug 修复
- sql_dialect.rs
- db.rs 拆分为 db/sqlite.rs + db/mod.rs

### 在范围外

- 多进程 TaskManager（DbBackedTaskManager）
- LISTEN/NOTIFY 或 Redis pub/sub
- sqlx::AnyPool 或 RepositoryFactory
- 按 DB 分目录的迁移
- 批量同步 UI（前端可提交多个 item，每个获得独立任务）
- 调度器间隔配置 UI（代码中可配置，尚不在设置 UI 中）
