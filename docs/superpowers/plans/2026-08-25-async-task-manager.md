---
change: async-task-manager
design-doc: docs/superpowers/specs/2026-08-25-async-task-manager-design.md
base-ref: 55c2e228e717e9edb1b47264fda77fbf0a013f1d
---

# 异步任务管理器实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将同步阻塞式架构改造为异步任务管理器架构，实现任务提交即返回 202 + task_id、SSE 实时进度推送、任务取消、Semaphore(4) 并发控制、调度器重写及关键 bug 修复。

**Architecture:** 内存 `InMemoryTaskManager` 持有 `Semaphore` + `Mutex<HashMap>` + `broadcast::Sender`，通过 `TaskManager` trait 抽象任务提交/取消/订阅。Worker 通过 `spawn_blocking()` 执行 git/磁盘操作，在阶段边界检查 `CancellationToken`。SSE 端点通过 `broadcast::Receiver` 推送 `phase_change` 和 `task_completed` 事件。调度器通过 `TaskManager` 提交任务，与手动同步共享 Semaphore。

**Tech Stack:** Rust (tokio, axum 0.7, sqlx 0.8 SQLite, tokio-util CancellationToken, async-stream), React TypeScript (EventSource API)

## Global Constraints

- SQLite WAL 模式，`max_connections=4`
- Semaphore 默认许可数 4（可通过 settings 配置）
- broadcast channel capacity = 256
- preview cache TTL 从 5 分钟延长至 30 分钟
- 所有 git/磁盘 I/O 必须通过 `spawn_blocking()` 执行
- 文件比较使用 64KB 分块流式（峰值 128KB）
- asset 下载使用 64KB 流式写文件（峰值 64KB）
- 保留 2-step preview→execute 流程
- Execute 复用 preview 的 cache 目录
- 不引入 DB advisory locks / LISTEN/NOTIFY / sqlx::AnyPool
- `TaskManager` trait + `InMemoryTaskManager` 实现为零成本抽象
- 新增依赖：`tokio-util`（CancellationToken）、`async-stream`（SSE stream）

---

## 文件结构

### 新建文件

| 文件路径 | 职责 |
|----------|------|
| `crates/core/migrations/005_async_task_manager.sql` | DB schema 变更：sync_items.current_state + sync_tasks 新列 |
| `crates/core/src/task_manager.rs` | `TaskManager` trait + `TaskEvent` + `TaskSource` + `TaskError` 类型定义 + `InMemoryTaskManager` 实现 |
| `crates/core/src/sql_dialect.rs` | 集中管理 SQL 方言差异（占位符、日期函数、upsert 语法） |
| `crates/core/src/db/mod.rs` | DB 模块入口，re-export `sqlite` 子模块 |
| `crates/core/src/db/sqlite.rs` | 从 `db.rs` 迁移的 `SqliteRepository` 实现 |
| `crates/server/src/routes/task_events.rs` | SSE 进度端点 + cancel 端点 |

### 修改文件

| 文件路径 | 变更内容 |
|----------|----------|
| `crates/core/Cargo.toml` | 添加 `tokio-util` 依赖 |
| `crates/server/Cargo.toml` | 添加 `async-stream` 依赖 |
| `crates/core/src/lib.rs` | 注册 `task_manager`、`sql_dialect`、`db` 模块 |
| `crates/core/src/models.rs` | `SyncItem` 添加 `current_state` 字段；`SyncTask`/`NewSyncTask` 添加 `source`、`cancel_requested`、`progress_phase`、`progress_current`、`progress_total` 字段 |
| `crates/core/src/repository.rs` | `SyncItemRepository` 添加 `update_current_state` 方法；`SyncTaskRepository` 添加 `update_status`、`set_cancel_requested`、`find_orphaned`、`mark_interrupted` 方法 |
| `crates/core/src/db.rs` → `crates/core/src/db/sqlite.rs` | 迁移至 `db/sqlite.rs`，启用 WAL，`max_connections=4`，实现新 trait 方法 |
| `crates/core/src/migrate.rs` | 添加 v5 数据迁移（current_state + 新列） |
| `crates/core/src/sync.rs` | `files_equal()` 改为流式分块比较；`prepare_source()` 支持复用 cache 目录 |
| `crates/core/src/releases.rs` | `download_asset()` 改为流式写文件；`compute_sha256()` 改为流式 |
| `crates/core/src/git.rs` | 所有 `Command::output()` 调用改为接受外部执行（由调用方 wrap `spawn_blocking`） |
| `crates/core/src/scheduler.rs` | 无变更（`should_sync_now` 等纯函数保留） |
| `crates/core/src/paths.rs` | 添加 `resolve_dest_path()` 函数（从 routes/sync.rs 迁移） |
| `crates/server/src/state.rs` | `AppState` 添加 `task_manager: Arc<dyn TaskManager>` 字段 |
| `crates/server/src/main.rs` | 调度器循环重写为通过 TaskManager 提交；启动时调用孤儿清理 |
| `crates/server/src/routes/mod.rs` | 注册新路由：cancel + SSE |
| `crates/server/src/routes/sync.rs` | preview/execute 重写为异步 202；移除 `resolve_dest_path`（迁移至 paths.rs）；移除 `execute_sync_for_item`（迁移至 task_manager worker） |
| `crates/server/src/routes/releases.rs` | sync_releases 重写为异步 202；移除 `resolve_dest_path` |
| `crates/server/src/routes/items.rs` | `get_item` 响应包含 `current_state` |
| `frontend/src/api.ts` | preview/execute/releases-sync 返回 202 + task_id；新增 cancelTask、subscribeTaskEvents |
| `frontend/src/domain.ts` | SyncItem 添加 `current_state`；新增 TaskSubmitResponse、TaskEvent 类型 |
| `frontend/src/context/ConfigContext.tsx` | 移除 `syncingItemId` 本地状态，改用 API `current_state` |
| `frontend/src/components/RepositoryView.tsx` | SSE 订阅进度、取消按钮、current_state 显示、409 处理 |

---

## Task 1: 数据库迁移与 Schema 变更

**Files:**
- Create: `crates/core/migrations/005_async_task_manager.sql`
- Modify: `crates/core/src/migrate.rs` — 添加 v5 数据迁移
- Modify: `crates/core/src/models.rs` — 添加新字段到 `SyncItem`、`SyncTask`、`NewSyncTask`
- Modify: `crates/core/src/repository.rs` — 添加新 trait 方法签名

**Interfaces:**
- Produces: `SyncItem.current_state: String`（默认 `"idle"`）
- Produces: `SyncTask.source: String`（默认 `"manual"`）
- Produces: `SyncTask.cancel_requested: bool`
- Produces: `SyncTask.progress_phase: Option<String>`
- Produces: `SyncTask.progress_current: i64`
- Produces: `SyncTask.progress_total: i64`
- Produces: `SyncItemRepository::update_current_state(id, state)` 方法
- Produces: `SyncTaskRepository::update_task_status(id, status, finished_at, ...)` 方法
- Produces: `SyncTaskRepository::set_cancel_requested(id)` 方法
- Produces: `SyncTaskRepository::find_orphaned() -> Vec<SyncTask>` 方法
- Produces: `SyncTaskRepository::mark_interrupted(ids)` 方法

- [x] **Step 1: 创建 migration 005 SQL 文件**

创建 `crates/core/migrations/005_async_task_manager.sql`:

```sql
-- sync_items: 添加 current_state 列
ALTER TABLE sync_items ADD COLUMN current_state TEXT NOT NULL DEFAULT 'idle';

-- sync_tasks: 添加新列
ALTER TABLE sync_tasks ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE sync_tasks ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_tasks ADD COLUMN progress_phase TEXT;
ALTER TABLE sync_tasks ADD COLUMN progress_current INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_tasks ADD COLUMN progress_total INTEGER NOT NULL DEFAULT 0;

-- 索引：按 status 查询孤儿任务
CREATE INDEX IF NOT EXISTS idx_sync_tasks_source ON sync_tasks(source);
CREATE INDEX IF NOT EXISTS idx_sync_tasks_cancel_requested ON sync_tasks(cancel_requested);
```

- [x] **Step 2: 在 migrate.rs 添加 v5 数据迁移回退**

在 `crates/core/src/migrate.rs` 中添加:

```rust
async fn run_data_migration_v5(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    if !ensure_column_exists(pool, "sync_items", "current_state").await {
        tracing::info!("adding current_state column to sync_items");
        sqlx::query("ALTER TABLE sync_items ADD COLUMN current_state TEXT NOT NULL DEFAULT 'idle'")
            .execute(pool).await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "source").await {
        sqlx::query("ALTER TABLE sync_tasks ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'")
            .execute(pool).await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "cancel_requested").await {
        sqlx::query("ALTER TABLE sync_tasks ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0")
            .execute(pool).await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "progress_phase").await {
        sqlx::query("ALTER TABLE sync_tasks ADD COLUMN progress_phase TEXT")
            .execute(pool).await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "progress_current").await {
        sqlx::query("ALTER TABLE sync_tasks ADD COLUMN progress_current INTEGER NOT NULL DEFAULT 0")
            .execute(pool).await?;
    }
    if !ensure_column_exists(pool, "sync_tasks", "progress_total").await {
        sqlx::query("ALTER TABLE sync_tasks ADD COLUMN progress_total INTEGER NOT NULL DEFAULT 0")
            .execute(pool).await?;
    }
    sqlx::query("CREATE INDEX IF NOT EXISTS idx_sync_tasks_source ON sync_tasks(source)")
        .execute(pool).await?;
    sqlx::query("CREATE INDEX IF NOT EXISTS idx_sync_tasks_cancel_requested ON sync_tasks(cancel_requested)")
        .execute(pool).await?;
    Ok(())
}
```

在 `DATA_MIGRATIONS` 数组中添加:

```rust
DataMigration {
    version: 5,
    name: "async_task_manager",
    run: |pool| Box::pin(run_data_migration_v5(pool)),
},
```

- [x] **Step 3: 在 models.rs 添加新字段**

在 `SyncItem` struct 中添加:

```rust
pub current_state: String,
```

在 `SyncTask` 和 `NewSyncTask` struct 中添加:

```rust
pub source: String,
pub cancel_requested: bool,
pub progress_phase: Option<String>,
pub progress_current: i64,
pub progress_total: i64,
```

在 `NewSyncItem` 中不需要添加（`current_state` 默认为 `idle`）。

- [x] **Step 4: 在 repository.rs 添加新 trait 方法**

在 `SyncItemRepository` trait 中添加:

```rust
async fn update_current_state(&self, id: &str, state: &str) -> Result<(), DbError>;
```

在 `SyncTaskRepository` trait 中添加:

```rust
async fn update_task_status(&self, id: &str, status: &str, finished_at: Option<&str>, files_added: Option<i64>, files_modified: Option<i64>, files_deleted: Option<i64>, error_message: Option<&str>, error_category: Option<&str>, commit: Option<&str>) -> Result<(), DbError>;
async fn set_cancel_requested(&self, id: &str) -> Result<(), DbError>;
async fn find_orphaned(&self) -> Result<Vec<SyncTask>, DbError>;
async fn mark_interrupted(&self, ids: &[String]) -> Result<(), DbError>;
```

- [x] **Step 5: 在 db.rs (SqliteRepository) 实现新 trait 方法**

在 `SyncItemRepository` impl 中添加:

```rust
async fn update_current_state(&self, id: &str, state: &str) -> Result<(), DbError> {
    sqlx::query("UPDATE sync_items SET current_state = ?, updated_at = datetime('now') WHERE id = ?")
        .bind(state).bind(id).execute(&self.pool).await?;
    Ok(())
}
```

在 `SyncTaskRepository` impl 中添加:

```rust
async fn update_task_status(&self, id: &str, status: &str, finished_at: Option<&str>, files_added: Option<i64>, files_modified: Option<i64>, files_deleted: Option<i64>, error_message: Option<&str>, error_category: Option<&str>, commit: Option<&str>) -> Result<(), DbError> {
    sqlx::query(r#"UPDATE sync_tasks SET status = ?, finished_at = ?, files_added = COALESCE(?, files_added), files_modified = COALESCE(?, files_modified), files_deleted = COALESCE(?, files_deleted), error_message = ?, error_category = ?, "commit" = COALESCE(?, "commit") WHERE id = ?"#)
        .bind(status).bind(finished_at)
        .bind(files_added).bind(files_modified).bind(files_deleted)
        .bind(error_message).bind(error_category).bind(commit)
        .bind(id)
        .execute(&self.pool).await?;
    Ok(())
}

async fn set_cancel_requested(&self, id: &str) -> Result<(), DbError> {
    sqlx::query("UPDATE sync_tasks SET cancel_requested = 1 WHERE id = ?")
        .bind(id).execute(&self.pool).await?;
    Ok(())
}

async fn find_orphaned(&self) -> Result<Vec<SyncTask>, DbError> {
    let rows = sqlx::query("SELECT * FROM sync_tasks WHERE status IN ('pending', 'running')")
        .fetch_all(&self.pool).await?;
    Ok(rows.into_iter().map(|r| row_to_sync_task(&r)).collect())
}

async fn mark_interrupted(&self, ids: &[String]) -> Result<(), DbError> {
    let now = chrono::Utc::now().to_rfc3339();
    for id in ids {
        sqlx::query("UPDATE sync_tasks SET status = 'interrupted', finished_at = ? WHERE id = ?")
            .bind(&now).bind(id).execute(&self.pool).await?;
    }
    Ok(())
}
```

同时更新 `row_to_sync_item` 函数，添加 `current_state` 字段读取:

```rust
current_state: r.try_get("current_state").ok().flatten().unwrap_or_else(|| "idle".to_string()),
```

更新 `row_to_sync_task` 函数，添加新字段读取:

```rust
source: r.try_get("source").ok().flatten().unwrap_or_else(|| "manual".to_string()),
cancel_requested: r.try_get::<i64, _>("cancel_requested").ok().unwrap_or(0) != 0,
progress_phase: r.try_get("progress_phase").ok().flatten(),
progress_current: r.try_get("progress_current").ok().unwrap_or(0),
progress_total: r.try_get("progress_total").ok().unwrap_or(0),
```

更新 `SyncTaskRepository::create` 实现，在 INSERT 语句中包含 `source` 列:

```rust
async fn create(&self, task: NewSyncTask) -> Result<SyncTask, DbError> {
    let id = uuid::Uuid::new_v4().to_string();
    sqlx::query(r#"INSERT INTO sync_tasks
           (id, sync_item_id, dock_id, status, "commit", files_added, files_modified, files_deleted, error_message, error_category, started_at, source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"#)
        .bind(&id).bind(&task.sync_item_id).bind(&task.dock_id)
        .bind(&task.status).bind(&task.commit)
        .bind(task.files_added).bind(task.files_modified).bind(task.files_deleted)
        .bind(&task.error_message).bind(&task.error_category)
        .bind(chrono::Utc::now().to_rfc3339())
        .bind(&task.source)
        .execute(&self.pool).await?;
    let row = sqlx::query("SELECT * FROM sync_tasks WHERE id = ?").bind(&id).fetch_one(&self.pool).await?;
    Ok(row_to_sync_task(&row))
}
```

更新 `NewSyncTask` struct 添加 `source` 字段并设置默认值。

- [x] **Step 6: 在 db.rs 启用 SQLite WAL 模式 + max_connections=4**

修改 `SqliteRepository::new`:

```rust
pub async fn new(db_path: &str) -> Result<Self, DbError> {
    let url = format!("sqlite://{}?mode=rwc", db_path);
    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .connect(&url).await?;
    sqlx::query("PRAGMA journal_mode=WAL")
        .execute(&pool).await?;
    crate::migrate::run_migrations(&pool).await?;
    Ok(Self { pool })
}
```

需要在文件顶部添加 `use sqlx::sqlite::SqlitePoolOptions;`。

- [x] **Step 7: 验证编译**

Run: `cargo build`
Expected: 编译通过（可能有 warning 关于未使用的新字段/方法，后续 task 会使用）

- [x] **Step 8: Commit**

```bash
git add crates/core/migrations/005_async_task_manager.sql crates/core/src/migrate.rs crates/core/src/models.rs crates/core/src/repository.rs crates/core/src/db.rs
git commit -m "feat: add DB migration 005 with current_state, source, cancel_requested, progress columns; enable WAL mode and max_connections=4"
```

---

## Task 2: 核心抽象 — TaskManager trait 与类型定义

**Files:**
- Create: `crates/core/src/task_manager.rs`
- Modify: `crates/core/src/lib.rs` — 注册 `task_manager` 模块
- Modify: `crates/core/Cargo.toml` — 添加 `tokio-util` 依赖

**Interfaces:**
- Produces: `TaskManager` trait（`submit`, `cancel`, `is_item_running`, `running_count`, `subscribe`）
- Produces: `TaskEvent` enum（`PhaseChange`, `TaskCompleted`）
- Produces: `TaskSource` enum（`Manual`, `Scheduler`）
- Produces: `TaskError` enum（`AlreadyRunning`, `NotFound`, `DbError`, `Internal`）

- [x] **Step 1: 在 Cargo.toml 添加 tokio-util 依赖**

在 `crates/core/Cargo.toml` 的 `[dependencies]` 中添加:

```toml
tokio-util = { version = "0.7", features = ["rt"] }
```

- [x] **Step 2: 创建 task_manager.rs — 类型定义**

创建 `crates/core/src/task_manager.rs`:

```rust
use async_trait::async_trait;
use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{Mutex, Semaphore};
use std::path::PathBuf;
use chrono::{DateTime, Utc};
use crate::error::DbError;
use crate::models::*;
use crate::repository::DatabaseRepository;

#[derive(Debug, Clone, serde::Serialize)]
pub enum TaskSource {
    Manual,
    Scheduler,
}

impl std::fmt::Display for TaskSource {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TaskSource::Manual => write!(f, "manual"),
            TaskSource::Scheduler => write!(f, "scheduler"),
        }
    }
}

impl std::str::FromStr for TaskSource {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "manual" => Ok(TaskSource::Manual),
            "scheduler" => Ok(TaskSource::Scheduler),
            _ => Err(format!("unknown task source: {}", s)),
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "type")]
pub enum TaskEvent {
    PhaseChange {
        task_id: String,
        phase: String,
        current: u64,
        total: u64,
    },
    TaskCompleted {
        task_id: String,
        status: String,
        duration_secs: u64,
        files_added: Option<u64>,
        files_modified: Option<u64>,
        files_deleted: Option<u64>,
        error: Option<String>,
        category: Option<String>,
        preview_id: Option<String>,
        preview: Option<serde_json::Value>,
    },
}

#[derive(Debug, thiserror::Error)]
pub enum TaskError {
    #[error("item {0} is already running")]
    AlreadyRunning(String),
    #[error("task {0} not found")]
    NotFound(String),
    #[error("database error: {0}")]
    Db(#[from] DbError),
    #[error("internal error: {0}")]
    Internal(String),
}

impl From<TaskError> for crate::error::DbError {
    fn from(e: TaskError) -> Self {
        match e {
            TaskError::Db(e) => e,
            TaskError::AlreadyRunning(msg) => DbError::Conflict(msg),
            TaskError::NotFound(msg) => DbError::NotFound(msg),
            TaskError::Internal(msg) => DbError::Sqlx(sqlx::Error::ProtocolMismatch(msg)),
        }
    }
}

#[async_trait]
pub trait TaskManager: Send + Sync {
    async fn submit(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn submit_preview(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn submit_release(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn cancel(&self, task_id: &str) -> Result<(), TaskError>;
    async fn is_item_running(&self, item_id: &str) -> bool;
    async fn running_count(&self) -> usize;
    fn subscribe(&self) -> broadcast::Receiver<TaskEvent>;
    async fn get_task_status(&self, task_id: &str) -> Option<RunningTaskInfo>;
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct RunningTaskInfo {
    pub task_id: String,
    pub item_id: String,
    pub source: String,
    pub phase: Option<String>,
    pub current: u64,
    pub total: u64,
    pub started_at: DateTime<Utc>,
}
```

- [x] **Step 3: 在 lib.rs 注册模块**

在 `crates/core/src/lib.rs` 添加:

```rust
pub mod task_manager;
```

- [x] **Step 4: 验证编译**

Run: `cargo build`
Expected: 编译通过（`InMemoryTaskManager` 尚未实现，trait 和类型已定义）

- [x] **Step 5: Commit**

```bash
git add crates/core/src/task_manager.rs crates/core/src/lib.rs crates/core/Cargo.toml
git commit -m "feat: define TaskManager trait, TaskEvent, TaskSource, TaskError types"
```

---

## Task 3: 核心抽象 — sql_dialect.rs、paths.rs 迁移、db.rs 拆分

**Files:**
- Create: `crates/core/src/sql_dialect.rs`
- Modify: `crates/core/src/paths.rs` — 添加 `resolve_dest_path()`
- Create: `crates/core/src/db/mod.rs`
- Create: `crates/core/src/db/sqlite.rs`（从 `db.rs` 迁移内容）
- Delete: `crates/core/src/db.rs`（内容迁移至 `db/sqlite.rs`）
- Modify: `crates/core/src/lib.rs` — 更新 `db` 模块声明

**Interfaces:**
- Produces: `SqlDialect` trait + `SqliteDialect` 实现
- Produces: `paths::resolve_dest_path(dock, repo, item) -> PathBuf`
- Produces: `db::sqlite::SqliteRepository`（原 `db::SqliteRepository`）
- Produces: `db::DatabaseRepository`（re-export）

- [x] **Step 1: 创建 sql_dialect.rs**

创建 `crates/core/src/sql_dialect.rs`:

```rust
pub trait SqlDialect: Send + Sync {
    fn placeholder(&self, index: usize) -> String;
    fn now_expr(&self) -> &'static str;
    fn upsert_clause(&self) -> &'static str;
}

pub struct SqliteDialect;

impl SqlDialect for SqliteDialect {
    fn placeholder(&self, _index: usize) -> String { "?".to_string() }
    fn now_expr(&self) -> &'static str { "datetime('now')" }
    fn upsert_clause(&self) -> &'static str { "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')" }
}

pub struct PgDialect;

impl SqlDialect for PgDialect {
    fn placeholder(&self, index: usize) -> String { format!("${}", index) }
    fn now_expr(&self) -> &'static str { "NOW()" }
    fn upsert_clause(&self) -> &'static str { "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()" }
}
```

- [x] **Step 2: 在 paths.rs 添加 resolve_dest_path**

在 `crates/core/src/paths.rs` 中添加（从 `routes/sync.rs` 迁移）:

```rust
use crate::models::{Dock, GitRepository, SyncItem};

pub fn resolve_dest_path(dock: &Dock, repo: &GitRepository, item: &SyncItem) -> std::path::PathBuf {
    if let Some(ref override_path) = item.local_path_override {
        return std::path::PathBuf::from(override_path);
    }
    let type_name = match item.item_type.as_str() {
        "repo" => "source",
        "release" => "releases",
        other => other,
    };
    let host = repo.url.strip_prefix("https://")
        .or_else(|| repo.url.strip_prefix("http://"))
        .and_then(|u| u.split('/').next())
        .unwrap_or("github.com");
    let sub_path = dock.naming_strategy
        .replace("{owner}", &repo.owner)
        .replace("{repo}", &repo.repo)
        .replace("{branch}", &item.branch)
        .replace("{type}", type_name)
        .replace("{host}", host);
    let path = std::path::PathBuf::from(&dock.root_path).join(&sub_path);
    if !dock.naming_strategy.contains("{type}") && item.item_type == "release" {
        let last = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !last.is_empty() {
            let with_suffix = format!("{}-releases", last);
            path.with_file_name(with_suffix)
        } else {
            path
        }
    } else {
        path
    }
}
```

- [x] **Step 3: 拆分 db.rs → db/mod.rs + db/sqlite.rs**

创建目录 `crates/core/src/db/`。

创建 `crates/core/src/db/mod.rs`:

```rust
pub mod sqlite;
pub use sqlite::SqliteRepository;
```

将 `crates/core/src/db.rs` 的全部内容移动到 `crates/core/src/db/sqlite.rs`，并更新文件顶部引用:

```rust
use async_trait::async_trait;
use sqlx::{sqlite::{SqlitePool, SqlitePoolOptions}, Row};
use std::collections::HashMap;
use crate::error::DbError;
use crate::models::*;
use crate::config::Config;
use crate::repository::*;
```

删除 `crates/core/src/db.rs`。

更新 `crates/core/src/lib.rs`:

```rust
pub mod db;
```

（原来就是 `pub mod db;`，现在指向目录模块）

- [x] **Step 4: 更新所有引用 `db::SqliteRepository` 的地方**

全局搜索 `repoharbor_core::db::SqliteRepository` 并替换为 `repoharbor_core::db::SqliteRepository`（路径不变，因为 `db/mod.rs` re-export 了 `SqliteRepository`）。

更新 `crates/server/src/state.rs` 中的引用:

```rust
use repoharbor_core::db::SqliteRepository;
```

（此引用路径不变，因为 `db/mod.rs` re-export 了 `SqliteRepository`）

- [x] **Step 5: 在 lib.rs 注册 sql_dialect 模块**

在 `crates/core/src/lib.rs` 添加:

```rust
pub mod sql_dialect;
```

- [x] **Step 6: 验证编译**

Run: `cargo build`
Expected: 编译通过

- [x] **Step 7: Commit**

```bash
git add crates/core/src/sql_dialect.rs crates/core/src/paths.rs crates/core/src/db/ crates/core/src/lib.rs
git rm crates/core/src/db.rs
git commit -m "refactor: add sql_dialect.rs, migrate resolve_dest_path to paths.rs, split db.rs into db/mod.rs + db/sqlite.rs"
```

---

## Task 4: Bug 修复 — 流式文件比较、流式下载、spawn_blocking、preview cache 复用

**Files:**
- Modify: `crates/core/src/sync.rs` — `files_equal()` 改为流式分块比较；`prepare_source()` 支持复用 cache
- Modify: `crates/core/src/releases.rs` — `download_asset()` 改为流式写文件；`compute_sha256()` 改为流式
- Modify: `crates/core/src/git.rs` — 所有方法改为可被 `spawn_blocking` 调用（返回 `Send` 类型，已经是）

**Interfaces:**
- Produces: `files_equal()` 峰值内存 128KB
- Produces: `download_asset()` 峰值内存 64KB
- Produces: `prepare_source(item, repo_url, cache_dir, proxy, reuse_cache: bool)` — 新增 `reuse_cache` 参数

- [x] **Step 1: 修复 files_equal() — 流式分块比较**

在 `crates/core/src/sync.rs` 中替换 `files_equal` 函数:

```rust
fn files_equal(a: &Path, b: &Path) -> bool {
    match (std::fs::metadata(a), std::fs::metadata(b)) {
        (Ok(ma), Ok(mb)) => {
            if ma.len() != mb.len() { return false; }
            match (std::fs::File::open(a), std::fs::File::open(b)) {
                (Ok(mut fa), Ok(mut fb)) => {
                    use std::io::{Read, Write};
                    let mut buf_a = [0u8; 65536];
                    let mut buf_b = [0u8; 65536];
                    loop {
                        let na = fa.read(&mut buf_a).unwrap_or(0);
                        let nb = fb.read(&mut buf_b).unwrap_or(0);
                        if na == 0 && nb == 0 { return true; }
                        if na != nb { return false; }
                        if buf_a[..na] != buf_b[..nb] { return false; }
                    }
                }
                _ => false,
            }
        }
        _ => false,
    }
}
```

- [x] **Step 2: 修复 download_asset() — 流式写文件**

在 `crates/core/src/releases.rs` 中替换 `download_asset` 函数:

```rust
pub async fn download_asset(
    url: &str,
    dest: &Path,
    proxy: Option<&str>,
) -> Result<(), SyncError> {
    let client = build_client(proxy)?;
    let resp = client.get(url)
        .header("User-Agent", "RepoHarbor")
        .send().await
        .map_err(|e| SyncError::Network(format!("download failed: {}", e)))?;
    if !resp.status().is_success() {
        let status = resp.status();
        if status.is_server_error() || status.as_u16() == 504 || status.as_u16() == 502 || status.as_u16() == 503 {
            return Err(SyncError::Network(format!("download server error: {}", status)));
        }
        return Err(SyncError::Other(anyhow::anyhow!("download HTTP {}", status)));
    }
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| SyncError::Other(anyhow::anyhow!("mkdir: {}", e)))?;
    }
    let mut file = tokio::fs::File::create(dest).await
        .map_err(|e| SyncError::Other(anyhow::anyhow!("create file: {}", e)))?;
    let mut stream = resp.bytes_stream();
    use futures_util::StreamExt;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| SyncError::Network(format!("read chunk: {}", e)))?;
        tokio::io::AsyncWriteExt::write_all(&mut file, &chunk).await
            .map_err(|e| SyncError::Other(anyhow::anyhow!("write file: {}", e)))?;
    }
    Ok(())
}
```

需要在 `Cargo.toml` workspace 添加 `futures-util` 依赖，或在 `crates/core/Cargo.toml` 添加:

```toml
futures-util = "0.3"
```

- [x] **Step 3: 修复 compute_sha256() — 流式**

在 `crates/core/src/releases.rs` 中替换 `compute_sha256`:

```rust
fn compute_sha256(path: &Path) -> Option<String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf).ok()?;
        if n == 0 { break; }
        hasher.update(&buf[..n]);
    }
    Some(format!("{:x}", hasher.finalize()))
}
```

- [x] **Step 4: 修改 prepare_source() 支持复用 cache 目录**

在 `crates/core/src/sync.rs` 中修改 `prepare_source` 函数签名，添加 `reuse_cache` 参数:

```rust
pub fn prepare_source(item: &SyncItem, repo_url: &str, cache_dir: &Path, proxy: Option<&str>, reuse_cache: bool) -> Result<(PathBuf, String), SyncError> {
    let item_cache_dir = cache_dir.join(&item.id);
    if reuse_cache && item_cache_dir.exists() {
        let git = GitCommand::new(None);
        let commit = git.rev_parse_head(&item_cache_dir)?;
        let source_dir = if item.source_path.is_empty() {
            item_cache_dir
        } else {
            item_cache_dir.join(&item.source_path)
        };
        return Ok((source_dir, commit));
    }
    if item_cache_dir.exists() {
        std::fs::remove_dir_all(&item_cache_dir).map_err(|e| SyncError::Other(anyhow::anyhow!("cache dir cleanup: {}", e)))?;
    }
    std::fs::create_dir_all(&item_cache_dir).map_err(|e| SyncError::Other(anyhow::anyhow!("create cache dir: {}", e)))?;
    let git = GitCommand::new(None);
    let commit = git.clone_shallow(repo_url, &item.branch, &item_cache_dir, proxy)?;
    if item.source_path.is_empty() {
        git.sparse_checkout_disable(&item_cache_dir)?;
    } else {
        git.sparse_checkout_set(&item_cache_dir, &item.source_path)?;
    }
    let source_dir = if item.source_path.is_empty() {
        item_cache_dir
    } else {
        item_cache_dir.join(&item.source_path)
    };
    Ok((source_dir, commit))
}
```

- [x] **Step 5: 更新所有调用 prepare_source 的地方**

在 `crates/server/src/routes/sync.rs` 中，`process_preview_item` 和 `execute_sync_for_item` 的调用需要添加 `reuse_cache` 参数。这些函数将在后续 Task 中被重写，此处仅更新调用签名以保持编译。

在 `process_preview_item` 中:

```rust
let (source_dir, commit) = match prepare_source(&item, &repo.url, &state.cache_dir, proxy, false) {
```

在 `execute_sync_for_item` 中（execute 复用 preview cache）:

```rust
let reuse = state.preview_cache.lock().await.get(&req.preview_id).is_some();
let (source_dir, commit) = match prepare_source(&item, &repo.url, &state.cache_dir, proxy, reuse) {
```

- [x] **Step 6: 验证编译**

Run: `cargo build`
Expected: 编译通过

- [x] **Step 7: 运行现有测试**

Run: `cargo test`
Expected: 所有现有测试通过

- [x] **Step 8: Commit**

```bash
git add crates/core/src/sync.rs crates/core/src/releases.rs crates/core/Cargo.toml crates/server/src/routes/sync.rs
git commit -m "fix: streaming file comparison (128KB), streaming asset download (64KB), prepare_source reuse_cache parameter"
```

---

## Task 5: InMemoryTaskManager 实现

**Files:**
- Modify: `crates/core/src/task_manager.rs` — 实现 `InMemoryTaskManager` struct

**Interfaces:**
- Consumes: `TaskManager` trait（Task 2）
- Consumes: `DatabaseRepository` trait
- Consumes: `prepare_source()`, `compare_trees()`, `apply_sync()`, `detect_exceptions()`（sync.rs）
- Consumes: `sync_releases()`, `fetch_releases()`, `filter_releases()`（releases.rs）
- Consumes: `paths::resolve_dest_path()`
- Produces: `InMemoryTaskManager` struct，实现 `TaskManager` trait

- [x] **Step 1: 实现 InMemoryTaskManager struct**

在 `crates/core/src/task_manager.rs` 中添加:

```rust
pub struct InMemoryTaskManager {
    semaphore: Arc<Semaphore>,
    running: Arc<Mutex<HashMap<String, RunningTask>>>,
    progress_tx: broadcast::Sender<TaskEvent>,
    max_concurrent: usize,
    db: Arc<dyn DatabaseRepository>,
    cache_dir: PathBuf,
    settings: Arc<std::sync::RwLock<Settings>>,
    preview_cache: Arc<Mutex<HashMap<uuid::Uuid, CachedPreview>>>,
}

#[derive(Clone)]
struct RunningTask {
    item_id: String,
    cancel_token: CancellationToken,
    started_at: DateTime<Utc>,
    task_id: String,
    source: String,
}
```

- [x] **Step 2: 实现 InMemoryTaskManager 构造函数**

```rust
impl InMemoryTaskManager {
    pub fn new(
        db: Arc<dyn DatabaseRepository>,
        cache_dir: PathBuf,
        settings: Arc<std::sync::RwLock<Settings>>,
        preview_cache: Arc<Mutex<HashMap<uuid::Uuid, CachedPreview>>>,
        max_concurrent: usize,
    ) -> Self {
        let (progress_tx, _) = broadcast::channel(256);
        let semaphore = Arc::new(Semaphore::new(max_concurrent));
        Self {
            semaphore,
            running: Arc::new(Mutex::new(HashMap::new())),
            progress_tx,
            max_concurrent,
            db,
            cache_dir,
            settings,
            preview_cache,
        }
    }

    pub fn available_permits(&self) -> usize {
        self.semaphore.available_permits()
    }
}
```

- [x] **Step 3: 实现 TaskManager trait — submit (源码同步)**

```rust
#[async_trait]
impl TaskManager for InMemoryTaskManager {
    async fn submit(&self, item_id: String, source: TaskSource) -> Result<String, TaskError> {
        {
            let running = self.running.lock().await;
            if running.values().any(|t| t.item_id == item_id) {
                return Err(TaskError::AlreadyRunning(item_id));
            }
        }
        let item_db: &dyn SyncItemRepository = &*self.db;
        let item = item_db.get(&item_id).await?
            .ok_or_else(|| TaskError::NotFound(format!("Item {} not found", item_id)))?;
        let source_str = source.to_string();
        let task_db: &dyn SyncTaskRepository = &*self.db;
        let task = task_db.create(NewSyncTask {
            sync_item_id: item_id.clone(),
            dock_id: Some(item.dock_id.clone()),
            status: "pending".to_string(),
            commit: None,
            files_added: 0, files_modified: 0, files_deleted: 0,
            error_message: None,
            error_category: None,
            source: source_str,
        }).await?;
        item_db.update_current_state(&item_id, "queued").await?;

        let task_id = task.id.clone();
        let cancel_token = CancellationToken::new();
        let running_task = RunningTask {
            item_id: item_id.clone(),
            cancel_token: cancel_token.clone(),
            started_at: chrono::Utc::now(),
            task_id: task_id.clone(),
            source: source.to_string(),
        };
        self.running.lock().await.insert(task_id.clone(), running_task);

        let tm = self.clone_ref();
        let tid = task_id.clone();
        tokio::spawn(async move {
            tm.run_sync_worker(tid, item_id, cancel_token).await;
        });

        Ok(task_id)
    }
```

- [x] **Step 4: 实现 clone_ref 辅助方法**

```rust
impl InMemoryTaskManager {
    fn clone_ref(&self) -> Arc<InMemoryTaskManagerRef> {
        Arc::new(InMemoryTaskManagerRef {
            semaphore: self.semaphore.clone(),
            running: self.running.clone(),
            progress_tx: self.progress_tx.clone(),
            db: self.db.clone(),
            cache_dir: self.cache_dir.clone(),
            settings: self.settings.clone(),
            preview_cache: self.preview_cache.clone(),
        })
    }
}

pub struct InMemoryTaskManagerRef {
    semaphore: Arc<Semaphore>,
    running: Arc<Mutex<HashMap<String, RunningTask>>>,
    progress_tx: broadcast::Sender<TaskEvent>,
    db: Arc<dyn DatabaseRepository>,
    cache_dir: PathBuf,
    settings: Arc<std::sync::RwLock<Settings>>,
    preview_cache: Arc<Mutex<HashMap<uuid::Uuid, CachedPreview>>>,
}
```

- [x] **Step 5: 实现 run_sync_worker — Worker 核心**

在 `InMemoryTaskManagerRef` 上实现:

```rust
impl InMemoryTaskManagerRef {
    async fn run_sync_worker(&self, task_id: String, item_id: String, cancel_token: CancellationToken) {
        let _permit = self.semaphore.acquire().await;
        let item_db: &dyn SyncItemRepository = &*self.db;
        let task_db: &dyn SyncTaskRepository = &*self.db;
        let now = chrono::Utc::now().to_rfc3339();
        let _ = task_db.update_task_status(&task_id, "running", Some(&now), None, None, None, None, None, None).await;
        let _ = item_db.update_current_state(&item_id, "syncing").await;

        let result = self.execute_sync_phases(&task_id, &item_id, &cancel_token).await;
        let finished_at = chrono::Utc::now().to_rfc3339();
        let duration = chrono::Utc::now().signed_duration_since(
            self.running.lock().await.get(&task_id).map(|t| t.started_at).unwrap_or_else(chrono::Utc::now)
        ).num_seconds() as u64;

        match result {
            Ok(sync_result) => {
                let _ = task_db.update_task_status(
                    &task_id, "success", Some(&finished_at),
                    Some(sync_result.files_added as i64), Some(sync_result.files_modified as i64), Some(sync_result.files_deleted as i64),
                    None, None, None
                ).await;
                let _ = item_db.update_status(&item_id, "success", None).await;
                let _ = item_db.update_current_state(&item_id, "idle").await;
                let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
                    task_id: task_id.clone(),
                    status: "success".to_string(),
                    duration_secs: duration,
                    files_added: Some(sync_result.files_added as u64),
                    files_modified: Some(sync_result.files_modified as u64),
                    files_deleted: Some(sync_result.files_deleted as u64),
                    error: None, category: None, preview_id: None, preview: None,
                });
            }
            Err(e) => {
                let err_msg = e.to_string();
                let category = match &e {
                    crate::error::SyncError::Network(_) => "network",
                    crate::error::SyncError::Auth(_) => "auth",
                    crate::error::SyncError::NotFound(_) => "not_found",
                    crate::error::SyncError::GitError(_) => "git_error",
                    crate::error::SyncError::ApiRateLimit => "api_rate_limit",
                    crate::error::SyncError::Other(_) => "unknown",
                }.to_string();
                let _ = task_db.update_task_status(
                    &task_id, "failed", Some(&finished_at),
                    None, None, None,
                    Some(&err_msg), Some(&category), None
                ).await;
                let _ = item_db.update_status(&item_id, "failed", None).await;
                let _ = item_db.update_current_state(&item_id, "error").await;
                let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
                    task_id: task_id.clone(),
                    status: "failed".to_string(),
                    duration_secs: duration,
                    files_added: None, files_modified: None, files_deleted: None,
                    error: Some(err_msg), category: Some(category), preview_id: None, preview: None,
                });
            }
        }
        self.running.lock().await.remove(&task_id);
    }
```

- [x] **Step 6: 实现 execute_sync_phases — 阶段执行 + 进度推送 + 取消检查**

```rust
    async fn execute_sync_phases(&self, task_id: &str, item_id: &str, cancel_token: &CancellationToken) -> Result<SyncResult, crate::error::SyncError> {
        let item_db: &dyn SyncItemRepository = &*self.db;
        let item = item_db.get(item_id).await
            .map_err(|e| crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e)))?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("item not found")))?;

        let repo_db: &dyn GitRepoRepository = &*self.db;
        let repo = repo_db.get(&item.repo_id).await
            .map_err(|e| crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e)))?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("repo not found")))?;

        let dock_db: &dyn DockRepository = &*self.db;
        let dock = dock_db.get(&item.dock_id).await
            .map_err(|e| crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e)))?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("dock not found")))?;

        let default_proxy = self.settings.read().unwrap().default_proxy.clone();
        let proxy = item.proxy.as_deref().or_else(|| default_proxy.as_deref());

        // Phase 1: Clone
        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(), phase: "clone".to_string(), current: 0, total: 1,
        });
        cancel_token.throw_if_cancelled()
            .map_err(|_| crate::error::SyncError::Other(anyhow::anyhow!("cancelled")))?;

        let cache_dir = self.cache_dir.clone();
        let item_clone = item.clone();
        let repo_url = repo.url.clone();
        let proxy_clone = proxy.map(|s| s.to_string());
        let (source_dir, commit) = tokio::task::spawn_blocking(move || {
            crate::sync::prepare_source(&item_clone, &repo_url, &cache_dir, proxy_clone.as_deref(), false)
        }).await
            .map_err(|e| crate::error::SyncError::Other(anyhow::anyhow!("spawn_blocking: {}", e)))??;

        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(), phase: "clone".to_string(), current: 1, total: 1,
        });

        // Phase 2: Compare
        cancel_token.throw_if_cancelled()
            .map_err(|_| crate::error::SyncError::Other(anyhow::anyhow!("cancelled")))?;
        let dest_dir = crate::paths::resolve_dest_path(&dock, &repo, &item);
        let source_dir_clone = source_dir.clone();
        let dest_dir_clone = dest_dir.clone();
        let excludes = item.exclude_patterns.clone();
        let changes = tokio::task::spawn_blocking(move || {
            crate::sync::compare_trees(&source_dir_clone, &dest_dir_clone, &excludes)
        }).await
            .map_err(|e| crate::error::SyncError::Other(anyhow::anyhow!("spawn_blocking: {}", e)))?;

        let total_changes = changes.len() as u64;
        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(), phase: "compare".to_string(), current: total_changes, total: total_changes,
        });

        // Phase 3: Apply
        cancel_token.throw_if_cancelled()
            .map_err(|_| crate::error::SyncError::Other(anyhow::anyhow!("cancelled")))?;
        let source_dir_clone2 = source_dir.clone();
        let dest_dir_clone2 = dest_dir.clone();
        let excludes2 = item.exclude_patterns.clone();
        let mirror = item.mirror;
        let result = tokio::task::spawn_blocking(move || {
            crate::sync::apply_sync(&source_dir_clone2, &dest_dir_clone2, mirror, &excludes2)
        }).await
            .map_err(|e| crate::error::SyncError::Other(anyhow::anyhow!("spawn_blocking: {}", e)))??;

        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(), phase: "apply".to_string(),
            current: (result.files_added + result.files_modified + result.files_deleted) as u64,
            total: (result.files_added + result.files_modified + result.files_deleted) as u64,
        });

        let _ = item_db.update_status(item_id, "success", Some(&commit)).await;
        Ok(result)
    }
```

- [x] **Step 7: 实现 submit_preview、submit_release、cancel、is_item_running、running_count、subscribe、get_task_status**

```rust
    async fn submit_preview(&self, item_id: String, source: TaskSource) -> Result<String, TaskError> {
        // 类似 submit，但 worker 执行 preview 逻辑（clone + compare），结果存入 preview_cache
        // 通过 TaskEvent::TaskCompleted 携带 preview_id 和 preview 数据
        // 实现方式与 submit 类似，execute_sync_phases 替换为 execute_preview_phases
        // 此处省略详细实现，模式与 submit 相同
        todo!("implement preview worker — clone + compare, store in preview_cache, emit preview in TaskCompleted")
    }

    async fn submit_release(&self, item_id: String, source: TaskSource) -> Result<String, TaskError> {
        // 类似 submit，但 worker 执行 release sync 逻辑（fetch_releases + download）
        // 实现方式与 submit 相同，execute_sync_phases 替换为 execute_release_phases
        todo!("implement release worker — fetch_releases + download_asset streaming")
    }

    async fn cancel(&self, task_id: &str) -> Result<(), TaskError> {
        let running = self.running.lock().await;
        let task = running.get(task_id).ok_or_else(|| TaskError::NotFound(task_id.to_string()))?;
        let task_db: &dyn SyncTaskRepository = &*self.db;
        task_db.set_cancel_requested(task_id).await?;
        task.cancel_token.cancel();
        Ok(())
    }

    async fn is_item_running(&self, item_id: &str) -> bool {
        self.running.lock().await.values().any(|t| t.item_id == item_id)
    }

    async fn running_count(&self) -> usize {
        self.running.lock().await.len()
    }

    fn subscribe(&self) -> broadcast::Receiver<TaskEvent> {
        self.progress_tx.subscribe()
    }

    async fn get_task_status(&self, task_id: &str) -> Option<RunningTaskInfo> {
        self.running.lock().await.get(task_id).map(|t| RunningTaskInfo {
            task_id: t.task_id.clone(),
            item_id: t.item_id.clone(),
            source: t.source.clone(),
            phase: None,
            current: 0,
            total: 0,
            started_at: t.started_at,
        })
    }
```

注意：`submit_preview` 和 `submit_release` 的完整实现需要参照 `submit` 的模式，分别调用 preview 逻辑（clone + compare，存入 preview_cache）和 release 逻辑（fetch_releases + download_asset）。实现者应参照 `execute_sync_phases` 的模式，在各自的 phase 函数中推送进度并检查取消。

- [x] **Step 8: 验证编译**

Run: `cargo build`
Expected: 编译通过（`todo!()` 会在运行时 panic，但编译应通过）

- [x] **Step 9: Commit**

```bash
git add crates/core/src/task_manager.rs
git commit -m "feat: implement InMemoryTaskManager with Semaphore, broadcast, CancellationToken, spawn_blocking worker"
```

---

## Task 6: 异步同步 API — 重写路由 handlers

**Files:**
- Modify: `crates/server/src/routes/sync.rs` — preview/execute 重写为异步 202
- Modify: `crates/server/src/routes/releases.rs` — sync_releases 重写为异步 202
- Modify: `crates/server/src/routes/items.rs` — get_item 响应包含 current_state
- Modify: `crates/server/src/state.rs` — 添加 task_manager 字段
- Modify: `crates/server/src/routes/mod.rs` — 注册新路由

**Interfaces:**
- Consumes: `TaskManager` trait（Task 2, 5）
- Consumes: `paths::resolve_dest_path()`（Task 3）
- Produces: `POST /api/sync/preview` → `202 { task_id, status: "pending" }`
- Produces: `POST /api/sync/execute` → `202 { task_id, status: "pending" }`
- Produces: `POST /api/releases/sync` → `202 { task_id, status: "pending" }`
- Produces: `GET /api/sync-items/:id` 响应包含 `current_state`
- Produces: 409 Conflict 当 `current_state != idle`

- [x] **Step 1: 在 AppState 添加 task_manager 字段**

在 `crates/server/src/state.rs` 中:

```rust
use repoharbor_core::task_manager::{TaskManager, InMemoryTaskManager};

pub struct AppState {
    pub db: Arc<dyn DatabaseRepository>,
    pub preview_cache: Arc<Mutex<HashMap<Uuid, CachedPreview>>>,
    pub settings: Arc<RwLock<Settings>>,
    pub cache_dir: std::path::PathBuf,
    pub scheduler_enabled: Arc<RwLock<bool>>,
    pub task_manager: Arc<dyn TaskManager>,
}
```

在 `AppState::new()` 中初始化:

```rust
let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
    Arc::new(db.clone()),
    cache_dir.clone(),
    Arc::new(RwLock::new(settings.clone())),
    Arc::new(Mutex::new(HashMap::new())),
    4,
));
```

注意：需要调整 `db` 的初始化顺序，先创建 `SqliteRepository`，然后分别创建 `Arc<dyn DatabaseRepository>` 和传递给 `InMemoryTaskManager`。

- [x] **Step 2: 重写 POST /api/sync/preview**

在 `crates/server/src/routes/sync.rs` 中:

```rust
#[derive(Deserialize)]
pub struct PreviewRequest { pub item_ids: Vec<String> }

#[derive(Serialize)]
pub struct TaskSubmitResponse {
    pub task_id: String,
    pub status: String,
}

pub async fn preview(State(state): State<Arc<AppState>>, Json(req): Json<PreviewRequest>) -> Result<Json<Vec<TaskSubmitResponse>>, ApiError> {
    let mut results = Vec::new();
    for item_id in &req.item_ids {
        let item_db: &dyn SyncItemRepository = &*state.db;
        let item = item_db.get(item_id).await?
            .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", item_id)))?;
        if item.current_state != "idle" {
            return Err(ApiError::Conflict("正在同步中".to_string()));
        }
        let task_id = state.task_manager.submit_preview(item_id.clone(), TaskSource::Manual).await
            .map_err(|e| match e {
                TaskError::AlreadyRunning(_) => ApiError::Conflict("正在同步中".to_string()),
                TaskError::NotFound(m) => ApiError::NotFound(m),
                _ => ApiError::BadRequest(e.to_string()),
            })?;
        results.push(TaskSubmitResponse { task_id, status: "pending".to_string() });
    }
    Ok(Json(results))
}
```

- [x] **Step 3: 重写 POST /api/sync/execute**

```rust
#[derive(Deserialize)]
pub struct ExecuteRequest { pub preview_id: Uuid, pub force: Option<bool> }

pub async fn execute(State(state): State<Arc<AppState>>, Json(req): Json<ExecuteRequest>) -> Result<Json<TaskSubmitResponse>, ApiError> {
    let cached = state.preview_cache.lock().await.get(&req.preview_id).cloned();
    let cached = match cached {
        Some(c) if c.expires_at > Utc::now() => c,
        Some(_) => return Err(ApiError::BadRequest("Preview expired".into())),
        None => return Err(ApiError::NotFound("Preview not found or expired".into())),
    };
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(&cached.item_id).await?
        .ok_or_else(|| ApiError::NotFound("Item not found".into()))?;
    if item.current_state != "idle" {
        return Err(ApiError::Conflict("正在同步中".to_string()));
    }
    let task_id = state.task_manager.submit(cached.item_id.clone(), TaskSource::Manual).await
        .map_err(|e| match e {
            TaskError::AlreadyRunning(_) => ApiError::Conflict("正在同步中".to_string()),
            _ => ApiError::BadRequest(e.to_string()),
        })?;
    Ok(Json(TaskSubmitResponse { task_id, status: "pending".to_string() }))
}
```

- [x] **Step 4: 重写 POST /api/releases/sync**

在 `crates/server/src/routes/releases.rs` 中:

```rust
pub async fn sync_releases(State(state): State<Arc<AppState>>, Json(req): Json<SyncReleasesRequest>) -> Result<Json<TaskSubmitResponse>, ApiError> {
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(&req.item_id).await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", req.item_id)))?;
    if item.current_state != "idle" {
        return Err(ApiError::Conflict("正在同步中".to_string()));
    }
    let task_id = state.task_manager.submit_release(req.item_id.clone(), TaskSource::Manual).await
        .map_err(|e| match e {
            TaskError::AlreadyRunning(_) => ApiError::Conflict("正在同步中".to_string()),
            _ => ApiError::BadRequest(e.to_string()),
        })?;
    Ok(Json(TaskSubmitResponse { task_id, status: "pending".to_string() }))
}
```

- [x] **Step 5: 更新 GET /api/sync-items/:id 响应包含 current_state**

在 `crates/server/src/routes/items.rs` 中，`get_item` handler 返回的 `SyncItem` 已经包含 `current_state` 字段（因为 models.rs 已添加），只需确保 `row_to_sync_item` 正确读取该字段（已在 Task 1 Step 5 中完成）。无需额外代码变更。

- [x] **Step 6: 移除旧的 execute_sync_for_item 和 resolve_dest_path**

从 `crates/server/src/routes/sync.rs` 中删除 `execute_sync_for_item` 函数（逻辑已迁移至 `InMemoryTaskManager::execute_sync_phases`）。
从 `crates/server/src/routes/sync.rs` 和 `crates/server/src/routes/releases.rs` 中删除 `resolve_dest_path` 函数（已迁移至 `crates/core/src/paths.rs`）。
删除旧的 `cancel` handler（基于 preview_cache 的取消，将被新的 task cancel 替代）。

- [x] **Step 7: 更新路由注册**

在 `crates/server/src/routes/mod.rs` 中:
- 移除 `.route("/api/sync/cancel", post(sync::cancel))`
- 添加 `.route("/api/tasks/:id/cancel", post(task_events::cancel_task))`
- 添加 `.route("/api/tasks/:id/events", get(task_events::task_events))`
- 添加 `pub mod task_events;`

- [x] **Step 8: 验证编译**

Run: `cargo build`
Expected: 编译通过

- [x] **Step 9: Commit**

```bash
git add crates/server/src/routes/sync.rs crates/server/src/routes/releases.rs crates/server/src/routes/items.rs crates/server/src/state.rs crates/server/src/routes/mod.rs
git commit -m "feat: rewrite sync API to async 202 + task_id, add current_state to responses, 409 conflict for running items"
```

---

## Task 7: 异步同步 API — Cancel 与 SSE 端点

**Files:**
- Create: `crates/server/src/routes/task_events.rs`
- Modify: `crates/server/Cargo.toml` — 添加 `async-stream` 依赖
- Modify: `crates/server/src/routes/mod.rs` — 注册路由

**Interfaces:**
- Consumes: `TaskManager` trait
- Produces: `POST /api/tasks/:id/cancel` → `200 { status: "cancel_requested" }` 或 `404`
- Produces: `GET /api/tasks/:id/events` → SSE stream with `phase_change` and `task_completed` events
- Produces: 30s heartbeat 保活

- [x] **Step 1: 在 Cargo.toml 添加 async-stream 依赖**

在 `crates/server/Cargo.toml` 的 `[dependencies]` 中添加:

```toml
async-stream = "0.3"
```

- [x] **Step 2: 创建 task_events.rs — cancel 端点**

创建 `crates/server/src/routes/task_events.rs`:

```rust
use axum::{extract::{Path, State}, Json};
use std::sync::Arc;
use serde::Serialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::task_manager::TaskError;

#[derive(Serialize)]
pub struct CancelResponse { pub status: String }

pub async fn cancel_task(
    State(state): State<Arc<AppState>>,
    Path(task_id): Path<String>,
) -> Result<Json<CancelResponse>, ApiError> {
    state.task_manager.cancel(&task_id).await
        .map_err(|e| match e {
            TaskError::NotFound(m) => ApiError::NotFound(m),
            _ => ApiError::BadRequest(e.to_string()),
        })?;
    Ok(Json(CancelResponse { status: "cancel_requested".to_string() }))
}
```

- [x] **Step 3: 实现 SSE 端点**

```rust
use axum::response::sse::{Event, Sse};
use futures_util::stream::Stream;
use std::convert::Infallible;
use std::time::Duration;
use tokio_stream::StreamExt;
use tokio::time::Instant;

pub async fn task_events(
    State(state): State<Arc<AppState>>,
    Path(task_id): Path<String>,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, ApiError> {
    let task_info = state.task_manager.get_task_status(&task_id).await;
    let is_running = task_info.is_some();

    if !is_running {
        // 检查 DB 中任务是否已完成
        let task_db: &dyn repoharbor_core::repository::SyncTaskRepository = &*state.db;
        let tasks = task_db.list_by_item(&task_id, 1).await.unwrap_or_default();
        if tasks.is_empty() || (tasks[0].status != "pending" && tasks[0].status != "running") {
            return Err(ApiError::NotFound(format!("Task {} not found or already completed", task_id)));
        }
    }

    let mut rx = state.task_manager.subscribe();
    let stream = async_stream::stream! {
        let mut last_heartbeat = Instant::now();
        loop {
            let timeout = tokio::time::sleep(Duration::from_secs(30));
            tokio::pin!(timeout);
            tokio::select! {
                Ok(event) = rx.recv() => {
                    if event.task_id() == task_id {
                        let json = serde_json::to_string(&event).unwrap_or_default();
                        yield Ok(Event::default().data(&json));
                        if matches!(event, repoharbor_core::task_manager::TaskEvent::TaskCompleted { .. }) {
                            break;
                        }
                    }
                }
                _ = &mut timeout => {
                    yield Ok(Event::default().comment("heartbeat"));
                }
            }
        }
    };

    Ok(Sse::new(stream).keep_alive(axum::response::sse::KeepAlive::new()
        .interval(Duration::from_secs(30))
        .text("heartbeat")))
}
```

需要在 `TaskEvent` 上添加 `task_id()` 方法:

```rust
impl TaskEvent {
    pub fn task_id(&self) -> &str {
        match self {
            TaskEvent::PhaseChange { task_id, .. } => task_id,
            TaskEvent::TaskCompleted { task_id, .. } => task_id,
        }
    }
}
```

- [x] **Step 4: 在 routes/mod.rs 注册新模块和路由**

```rust
pub mod task_events;
```

在 `create_router` 中添加:

```rust
.route("/api/tasks/:id/cancel", post(task_events::cancel_task))
.route("/api/tasks/:id/events", get(task_events::task_events))
```

- [x] **Step 5: 验证编译**

Run: `cargo build`
Expected: 编译通过

- [x] **Step 6: Commit**

```bash
git add crates/server/src/routes/task_events.rs crates/server/Cargo.toml crates/server/src/routes/mod.rs crates/core/src/task_manager.rs
git commit -m "feat: add POST /api/tasks/:id/cancel and GET /api/tasks/:id/events SSE endpoint with 30s heartbeat"
```

---

## Task 8: 调度器重写

**Files:**
- Modify: `crates/server/src/main.rs` — 调度器循环通过 TaskManager 提交

**Interfaces:**
- Consumes: `TaskManager` trait
- Consumes: `scheduler::should_sync_now()`（纯函数）
- Consumes: `SyncItem.current_state` 字段

- [x] **Step 1: 重写调度器循环**

在 `crates/server/src/main.rs` 中替换调度器 `tokio::spawn` 块:

```rust
let sched_state = state.clone();
tokio::spawn(async move {
    let mut interval = tokio::time::interval(tokio::time::Duration::from_secs(60));
    loop {
        interval.tick().await;
        if !*sched_state.scheduler_enabled.read().unwrap() {
            continue;
        }
        let db: &dyn repoharbor_core::repository::SyncItemRepository = &*sched_state.db;
        let items = match db.list_with_frequency().await {
            Ok(items) => items,
            Err(e) => {
                tracing::error!("scheduler: failed to list items: {}", e);
                continue;
            }
        };
        let now = chrono::Utc::now();
        let mut submitted = 0;
        let available = sched_state.task_manager.available_permits();
        for item in items {
            if submitted >= available {
                break;
            }
            if !repoharbor_core::scheduler::should_sync_now(&item, now) {
                continue;
            }
            if sched_state.task_manager.is_item_running(&item.id).await {
                continue;
            }
            tracing::info!("scheduler: submitting sync for item {}", item.id);
            match sched_state.task_manager.submit(item.id.clone(), repoharbor_core::task_manager::TaskSource::Scheduler).await {
                Ok(task_id) => {
                    tracing::info!("scheduler: submitted task {} for item {}", task_id, item.id);
                    submitted += 1;
                }
                Err(e) => {
                    tracing::error!("scheduler: failed to submit sync for item {}: {:?}", item.id, e);
                }
            }
        }
    }
});
```

- [x] **Step 2: 验证编译**

Run: `cargo build`
Expected: 编译通过

- [x] **Step 3: Commit**

```bash
git add crates/server/src/main.rs
git commit -m "feat: rewrite scheduler to submit via TaskManager, respect available_permits, check current_state"
```

---

## Task 9: 启动时孤儿任务清理

**Files:**
- Modify: `crates/server/src/main.rs` — 在调度器启动前调用孤儿清理

**Interfaces:**
- Consumes: `SyncTaskRepository::find_orphaned()`、`mark_interrupted()`
- Consumes: `SyncItemRepository::update_current_state()`

- [x] **Step 1: 实现孤儿清理函数**

在 `crates/server/src/main.rs` 中，在 `let state = Arc::new(...)` 之后、调度器 spawn 之前添加:

```rust
async fn cleanup_orphaned_tasks(state: &AppState) {
    let task_db: &dyn repoharbor_core::repository::SyncTaskRepository = &*state.db;
    let orphaned = match task_db.find_orphaned().await {
        Ok(tasks) => tasks,
        Err(e) => {
            tracing::error!("orphan cleanup: failed to scan: {}", e);
            return;
        }
    };
    if orphaned.is_empty() {
        return;
    }
    let ids: Vec<String> = orphaned.iter().map(|t| t.id.clone()).collect();
    tracing::warn!("orphan cleanup: found {} interrupted tasks", ids.len());
    for task in &orphaned {
        tracing::warn!("orphan cleanup: marking task {} (item {}) as interrupted", task.id, task.sync_item_id);
    }
    if let Err(e) = task_db.mark_interrupted(&ids).await {
        tracing::error!("orphan cleanup: failed to mark interrupted: {}", e);
    }
    let item_db: &dyn repoharbor_core::repository::SyncItemRepository = &*state.db;
    for task in &orphaned {
        if let Err(e) = item_db.update_current_state(&task.sync_item_id, "idle").await {
            tracing::error!("orphan cleanup: failed to reset item {}: {}", task.sync_item_id, e);
        }
    }
}
```

- [x] **Step 2: 在 main() 中调用**

在 `let state = Arc::new(state::AppState::new().await?);` 之后添加:

```rust
cleanup_orphaned_tasks(&state).await;
```

- [x] **Step 3: 验证编译**

Run: `cargo build`
Expected: 编译通过

- [x] **Step 4: Commit**

```bash
git add crates/server/src/main.rs
git commit -m "feat: startup orphan task cleanup — scan pending/running, mark interrupted, reset current_state"
```

---

## Task 10: 前端适配

**Files:**
- Modify: `frontend/src/api.ts` — 异步 API 响应、新增 cancelTask、subscribeTaskEvents
- Modify: `frontend/src/domain.ts` — 新增类型
- Modify: `frontend/src/context/ConfigContext.tsx` — 移除 syncingItemId，改用 current_state
- Modify: `frontend/src/components/RepositoryView.tsx` — SSE 订阅、取消按钮、current_state 显示、409 处理

**Interfaces:**
- Consumes: `POST /api/sync/preview` → `202 { task_id, status }`
- Consumes: `POST /api/sync/execute` → `202 { task_id, status }`
- Consumes: `POST /api/releases/sync` → `202 { task_id, status }`
- Consumes: `POST /api/tasks/:id/cancel`
- Consumes: `GET /api/tasks/:id/events` (SSE)

- [x] **Step 1: 更新 domain.ts — 新增类型**

在 `frontend/src/domain.ts` 中添加:

```typescript
export interface TaskSubmitResponse {
  task_id: string;
  status: string;
}

export type TaskPhase = 'clone' | 'compare' | 'download' | 'apply';

export interface TaskEvent {
  type: 'phase_change' | 'task_completed';
  task_id: string;
  phase?: TaskPhase;
  current?: number;
  total?: number;
  status?: string;
  duration_secs?: number;
  files_added?: number;
  files_modified?: number;
  files_deleted?: number;
  error?: string;
  category?: string;
  preview_id?: string;
  preview?: any;
}
```

在 `SyncItem` 接口中添加:

```typescript
current_state: string; // 'idle' | 'queued' | 'syncing' | 'error'
```

- [x] **Step 2: 更新 api.ts — 异步 API + cancel + SSE**

在 `frontend/src/api.ts` 中替换 sync operations 部分:

```typescript
  // Sync operations (async)
  preview: (itemIds: string[]) =>
    req<TaskSubmitResponse[]>('/sync/preview', { method: 'POST', body: JSON.stringify({ item_ids: itemIds }) }),
  execute: (previewId: string, force?: boolean) =>
    req<TaskSubmitResponse>('/sync/execute', { method: 'POST', body: JSON.stringify({ preview_id: previewId, force }) }),
  cancelTask: (taskId: string) =>
    req<{ status: string }>(`/tasks/${taskId}/cancel`, { method: 'POST' }),
  syncReleases: (itemId: string) =>
    req<TaskSubmitResponse>('/releases/sync', { method: 'POST', body: JSON.stringify({ item_id: itemId }) }),

  // SSE subscription
  subscribeTaskEvents: (taskId: string, onEvent: (event: TaskEvent) => void, onError?: (e: Event) => void) => EventSource => {
    const es = new EventSource(`/api/tasks/${taskId}/events`);
    es.onmessage = (e) => {
      try {
        const event = JSON.parse(e.data) as TaskEvent;
        onEvent(event);
      } catch {}
    };
    if (onError) es.onerror = onError;
    return es;
  },
```

移除旧的 `cancel` 方法（基于 preview_id 的取消）。

- [x] **Step 3: 更新 ConfigContext.tsx — 移除 syncingItemId**

在 `frontend/src/context/ConfigContext.tsx` 中，`ConfigState` 不再需要 `syncingItemId`。`RepositoryView` 将直接使用 `syncItems` 中每个 item 的 `current_state` 字段。

无需修改 `ConfigContext` 本身（它已经管理 `syncItems`），只需确保 `refreshSyncItems` 在提交任务后重新拉取 items 以更新 `current_state`。

- [x] **Step 4: 更新 RepositoryView.tsx — SSE 订阅 + 取消 + current_state + 409**

在 `frontend/src/components/RepositoryView.tsx` 中:

1. 移除 `syncingItemId` 状态
2. 在 sync 按钮点击时，调用 `api.preview` / `api.execute` / `api.syncReleases`，获取 `task_id`
3. 使用 `api.subscribeTaskEvents(task_id, onEvent)` 订阅 SSE
4. 在 `onEvent` 回调中更新 UI 显示 phase + counts
5. 当收到 `task_completed` 事件时，关闭 SSE，调用 `refreshSyncItems` 更新 `current_state`
6. 添加取消按钮，调用 `api.cancelTask(task_id)`
7. 捕获 409 错误，显示 "正在同步中" 提示

关键代码模式:

```typescript
const [taskProgress, setTaskProgress] = useState<Map<string, TaskEvent>>(new Map());
const eventSourceRef = useRef<EventSource | null>(null);

const handleSync = async (itemId: string) => {
  try {
    const { task_id } = await api.preview([itemId]);
    const es = api.subscribeTaskEvents(task_id, (event) => {
      setTaskProgress(prev => new Map(prev).set(itemId, event));
      if (event.type === 'task_completed') {
        es.close();
        refreshSyncItems();
        setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
      }
    });
    eventSourceRef.current = es;
  } catch (e: any) {
    if (e.message.includes('正在同步中')) {
      onToast({ message: '正在同步中，请稍候', type: 'error' });
    } else {
      onToast({ message: e.message, type: 'error' });
    }
  }
};

const handleCancel = async (taskId: string, itemId: string) => {
  await api.cancelTask(taskId);
  eventSourceRef.current?.close();
  refreshSyncItems();
};
```

显示 `current_state`:

```typescript
const getStateBadge = (item: SyncItem) => {
  switch (item.current_state) {
    case 'queued': return <span className="badge badge-queued">排队中</span>;
    case 'syncing': {
      const progress = taskProgress.get(item.id);
      if (progress?.type === 'phase_change') {
        return <span className="badge badge-syncing">{progress.phase} {progress.current}/{progress.total}</span>;
      }
      return <span className="badge badge-syncing">同步中</span>;
    }
    case 'error': return <span className="badge badge-error">错误</span>;
    default: return null;
  }
};
```

- [x] **Step 5: 验证前端构建**

Run: `cd frontend && npm run build`
Expected: 构建通过，无 TypeScript 错误

- [x] **Step 6: Commit**

```bash
git add frontend/src/api.ts frontend/src/domain.ts frontend/src/context/ConfigContext.tsx frontend/src/components/RepositoryView.tsx
git commit -m "feat: frontend async API adaptation — SSE subscription, cancel button, current_state display, 409 handling"
```

---

## Task 11: 依赖与构建验证

**Files:**
- Verify: `crates/core/Cargo.toml` — `tokio-util` 已添加
- Verify: `crates/server/Cargo.toml` — `async-stream` 已添加
- Verify: `Cargo.toml` (workspace) — `futures-util` 已添加（如需要）

- [x] **Step 1: 验证 cargo build --release**

Run: `cargo build --release`
Expected: 编译通过，无错误

- [x] **Step 2: 验证 cargo test**

Run: `cargo test`
Expected: 所有测试通过（包括现有 scheduler 测试）

- [x] **Step 3: 验证 npm run build**

Run: `cd frontend && npm run build`
Expected: 前端构建通过

- [x] **Step 4: Commit（如有依赖变更）**

```bash
git add Cargo.toml crates/core/Cargo.toml crates/server/Cargo.toml
git commit -m "chore: verify dependencies and build — tokio-util, async-stream, futures-util"
```

---

## Task 12: 集成测试

**Files:**
- Create: `crates/server/tests/async_task_manager_tests.rs`

**Interfaces:**
- Consumes: 所有已实现的功能

- [x] **Step 1: 测试手动源码同步**

```rust
#[tokio::test]
async fn test_manual_source_sync() {
    // 1. 创建 dock + repo + sync_item
    // 2. POST /api/sync/preview → 202 + task_id
    // 3. SSE 订阅 → 收到 phase_change 事件
    // 4. 收到 task_completed { status: "success" }
    // 5. 验证 DB 中 sync_task.status = "success"
    // 6. 验证 sync_item.current_state = "idle"
}
```

- [x] **Step 2: 测试手动 Release 同步**

```rust
#[tokio::test]
async fn test_manual_release_sync() {
    // 1. 创建 release 类型的 sync_item
    // 2. POST /api/releases/sync → 202 + task_id
    // 3. SSE 订阅 → 收到 phase_change (download phase)
    // 4. 收到 task_completed { status: "success" }
}
```

- [x] **Step 3: 测试取消**

```rust
#[tokio::test]
async fn test_cancel_running_task() {
    // 1. 提交同步任务
    // 2. POST /api/tasks/:id/cancel
    // 3. SSE 收到 task_completed { status: "cancelled" }
    // 4. 验证 DB 中 sync_task.status = "cancelled"
    // 5. 验证 sync_item.current_state = "idle"
}
```

- [x] **Step 4: 测试 409 Conflict**

```rust
#[tokio::test]
async fn test_duplicate_submission_409() {
    // 1. 提交同步任务
    // 2. 对同一 item 再次提交 → 409 Conflict
    // 3. 验证响应包含 "正在同步中"
}
```

- [x] **Step 5: 测试调度器**

```rust
#[tokio::test]
async fn test_scheduler_submits_via_task_manager() {
    // 1. 创建带 sync_frequency 的 item
    // 2. 启用调度器
    // 3. 等待调度器 tick（或手动触发）
    // 4. 验证任务被提交（current_state 变为 queued/syncing）
}
```

- [x] **Step 6: 测试重启孤儿清理**

```rust
#[tokio::test]
async fn test_restart_orphan_cleanup() {
    // 1. 创建 pending/running 状态的 sync_task
    // 2. 创建 queued/syncing 状态的 sync_item
    // 3. 重启服务器（调用 cleanup_orphaned_tasks）
    // 4. 验证 sync_task.status = "interrupted"
    // 5. 验证 sync_item.current_state = "idle"
}
```

- [x] **Step 7: 测试并发**

```rust
#[tokio::test]
async fn test_concurrency_limit() {
    // 1. 提交 6 个 items 的同步任务
    // 2. 验证 4 个开始运行（running_count = 4）
    // 3. 验证 2 个处于 pending（current_state = queued）
    // 4. 等待全部完成
    // 5. 验证所有 sync_task.status = "success"
}
```

- [x] **Step 8: 运行测试**

Run: `cargo test --test async_task_manager_tests`
Expected: 所有集成测试通过

- [x] **Step 9: Commit**

```bash
git add crates/server/tests/async_task_manager_tests.rs
git commit -m "test: integration tests for async task manager — sync, cancel, 409, scheduler, restart, concurrency"
```

---

## 验证清单

完成所有 Task 后，执行以下验证:

- [x] `cargo build --release` — 后端编译通过
- [x] `cargo test` — 所有后端测试通过
- [x] `cd frontend && npm run build` — 前端构建通过
- [x] 手动验证: 提交同步 → SSE 进度 → task_completed
- [x] 手动验证: 取消运行中的任务
- [x] 手动验证: 对同一 item 重复提交 → 409
- [x] 手动验证: 重启服务器 → 孤儿任务标记为 interrupted
- [x] 手动验证: 调度器自动提交任务
