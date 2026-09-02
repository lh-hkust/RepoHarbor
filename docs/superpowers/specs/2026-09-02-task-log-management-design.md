---
comet_change: task-log-management
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-02-task-log-management
status: final
---

# Design Doc: Task Log Management

## 1. 概述

本设计文档对 `task-log-management` change 进行深度技术细化。OpenSpec delta spec 是能力规格的事实源，本文档聚焦实现方案、技术风险、测试策略和边界条件。

## 2. 后端数据层设计

### 2.1 TaskCleanupFilter 结构体

新增于 `crates/core/src/models.rs`：

```rust
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TaskCleanupFilter {
    pub dock_id: Option<String>,
    pub start_date: Option<String>,  // ISO 8601 date: YYYY-MM-DD
    pub end_date: Option<String>,
    pub status: Option<Vec<String>>,  // 统一数组格式
    pub source: Option<String>,
}
```

设计要点：
- 所有字段 `Option`，不传则不过滤该维度
- `status` 统一用 `Vec<String>`，不支持单值字符串（Spec Patch）
- 日期格式 ISO 8601 date（YYYY-MM-DD），对应 `started_at` 字段

### 2.2 Trait 方法签名

在 `SyncTaskRepository` trait 新增（`crates/core/src/repository.rs`）：

```rust
async fn cleanup_tasks_with_filter(&self, filter: &TaskCleanupFilter) -> Result<u64, DbError>;
async fn cleanup_tasks_preview(&self, filter: &TaskCleanupFilter) -> Result<i64, DbError>;
```

### 2.3 SQLite 实现

在 `SqliteRepository` 实现（`crates/core/src/db/sqlite.rs`）：

**cleanup_tasks_with_filter** — 动态 SQL DELETE：

```rust
async fn cleanup_tasks_with_filter(&self, filter: &TaskCleanupFilter) -> Result<u64, DbError> {
    let mut sql = String::from("DELETE FROM sync_tasks WHERE 1=1");
    if filter.dock_id.is_some() { sql.push_str(" AND dock_id = ?"); }
    if filter.start_date.is_some() { sql.push_str(" AND started_at >= ?"); }
    if filter.end_date.is_some() { sql.push_str(" AND started_at <= ?"); }
    if filter.status.is_some() { sql.push_str(" AND status IN (?, ...)"); }
    if filter.source.is_some() { sql.push_str(" AND source = ?"); }

    let mut query = sqlx::query(&sql);
    if let Some(ref v) = filter.dock_id { query = query.bind(v); }
    if let Some(ref v) = filter.start_date { query = query.bind(v); }
    if let Some(ref v) = filter.end_date { query = query.bind(v); }
    if let Some(ref statuses) = filter.status {
        for s in statuses { query = query.bind(s); }
    }
    if let Some(ref v) = filter.source { query = query.bind(v); }

    let result = query.execute(&self.pool).await?;
    Ok(result.rows_affected())
}
```

**cleanup_tasks_preview** — 同条件 SELECT COUNT(*)：

用 `SELECT COUNT(*) as cnt FROM sync_tasks WHERE 1=1` + 相同条件追加，返回计数不删除。

**关键安全措施**：所有用户输入通过 `.bind()` 参数绑定，不拼接值到 SQL 字符串，完全防止 SQL 注入。

### 2.4 现有 cleanup_old_tasks 保持不变

作为自动清理的兜底策略，不修改现有实现。

## 3. 自动清理设计

### 3.1 AppState 扩展

在 `crates/server/src/state.rs` 的 `AppState` 新增：

```rust
pub last_log_cleanup: Mutex<Option<Instant>>,
```

### 3.2 scheduler_tick 集成

在 `scheduler_tick`（`crates/server/src/scheduler_loop.rs`）末尾新增自动清理逻辑：

```rust
// 自动日志清理
let should_cleanup = {
    let mut last = state.last_log_cleanup.lock().unwrap();
    match *last {
        None => true,  // 重启后首次 tick 立即执行
        Some(t) => t.elapsed().as_secs() >= interval,
    }
};
if should_cleanup {
    let deleted = db.cleanup_old_tasks(days, count).await.unwrap_or(0);
    tracing::info!("auto log cleanup: deleted {} tasks", deleted);
    *state.last_log_cleanup.lock().unwrap() = Some(Instant::now());
}
```

设计要点：
- 重启后 `last_log_cleanup` 为 `None`，首 tick 立即执行清理（幂等安全）
- `interval` 从 `state.settings` 读取 `log_auto_cleanup_interval`
- 自动清理始终用天数+数量策略，不应用筛选（兜底策略）
- 通过 tracing 记录清理数量

### 3.3 Settings 扩展

在 `Settings` 结构体新增 `log_auto_cleanup_interval: u32`（默认 300）。

持久化通过 settings 表键值对，与现有 `log_retention_days`/`log_retention_count` 模式一致。

前端 `Settings` 类型同步新增字段。

## 4. API 层设计

### 4.1 LogCleanupRequest

新增请求体结构（`crates/server/src/routes/tasks.rs`）：

```rust
#[derive(Debug, Deserialize)]
pub struct LogCleanupRequest {
    pub dock_id: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub status: Option<Vec<String>>,
    pub source: Option<String>,
    pub dry_run: Option<bool>,
}
```

### 4.2 cleanup_logs handler 改造

```rust
pub async fn cleanup_logs(
    State(state): State<Arc<AppState>>,
    body: Option<Json<LogCleanupRequest>>,
) -> Json<serde_json::Value> {
    let req = body.map(|b| b.0).unwrap_or_default();
    let filter = TaskCleanupFilter { /* 从 req 映射 */ };
    let has_filter = filter.dock_id.is_some() || /* ... */;

    if req.dry_run.unwrap_or(false) {
        let count = db.cleanup_tasks_preview(&filter).await.unwrap_or(0);
        Json(json!({ "would_delete": count }))
    } else if has_filter {
        let deleted = db.cleanup_tasks_with_filter(&filter).await.unwrap_or(0);
        Json(json!({ "deleted": deleted }))
    } else {
        // 兜底：天数+数量策略
        let (days, count) = { /* 从 settings 读取 */ };
        let deleted = db.cleanup_old_tasks(days, count).await.unwrap_or(0);
        Json(json!({ "deleted": deleted }))
    }
}
```

## 5. 前端设计

### 5.1 新标签页

`Tab` type 增加 `'logs'`。新标签页结构：

- **筛选区域**：渡口下拉（从 docks API 加载）、日期范围（两个 date input）、状态多选（checkbox group）、来源下拉（select）
- **操作区域**：预览清理按钮（调用 dry_run API，显示"将删除 N 条"）、确认清理按钮（实际执行）
- **配置区域**：自动清理间隔输入框、日志保留天数/数量输入框（从"程序"页迁移）

### 5.2 API 函数改造

`frontend/src/api.ts` 的 `cleanupLogs` 改为接受可选筛选参数：

```typescript
cleanupLogs: (filter?: LogCleanupFilter) =>
  req<{ deleted?: number; would_delete?: number }>('/logs/cleanup', {
    method: 'POST',
    body: filter ? JSON.stringify(filter) : undefined,
  }),
```

### 5.3 域类型

`frontend/src/domain.ts` 新增：

```typescript
export interface LogCleanupFilter {
  dock_id?: string;
  start_date?: string;
  end_date?: string;
  status?: string[];
  source?: string;
  dry_run?: boolean;
}
```

### 5.4 "程序"标签页清理

从"程序"标签页移除：`log_retention_days` 输入框、`log_retention_count` 输入框、清理按钮。这些全部迁移到新的"日志管理"标签页。

## 6. 测试策略

### 6.1 单元测试

| 测试目标 | 测试场景 |
|---------|---------|
| cleanup_tasks_with_filter | dock_id only、date range only、status[] only、source only、全组合、无筛选 |
| cleanup_tasks_preview | 返回正确数量、不实际删除记录 |
| 自动清理间隔 | None 时立即执行、未到间隔跳过、到间隔执行 |

### 6.2 集成测试

| 测试场景 | 验证点 |
|---------|--------|
| dry_run 不删除 | 返回 would_delete 数量，DB 记录不变 |
| 筛选删除 | 仅删除符合条件的记录 |
| 无筛选兜底 | 使用天数+数量策略 |
| 自动清理 | scheduler_tick 触发清理 |

## 7. Spec Patch

### task-log-management/spec.md 修改

"按状态筛选清理日志" requirement 中：
- 原文："支持的状态值包括 `success`、`failed`、`cancelled`、`interrupted`"
- 改为："status 参数统一使用数组格式，不支持单值字符串。支持的状态值包括 `success`、`failed`、`cancelled`、`interrupted`"

"按状态清理" scenario：
- 原文：`{ status: "failed" }`
- 改为：`{ status: ["failed"] }`

## 8. 技术债

数据访问层缺少 ORM 框架，当前用手写 SQL + sqlx。动态 SQL 拼接虽然通过 `.bind()` 保证安全，但可维护性不如 ORM。记录为后续独立 change 优化项。
