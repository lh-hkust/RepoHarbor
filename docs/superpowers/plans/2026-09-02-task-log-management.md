---
change: task-log-management
design-doc: docs/superpowers/specs/2026-09-02-task-log-management-design.md
base-ref: 47d35470e0da2b1fc7ed04e96712023e401bc623
archived-with: 2026-09-02-task-log-management
---

# Task Log Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add filtered log cleanup (by dock, date, status, source), auto-cleanup in scheduler tick, and a dedicated frontend "日志管理" tab.

**Architecture:** Backend extends `SyncTaskRepository` trait with `cleanup_tasks_with_filter` and `cleanup_tasks_preview` using dynamic SQL with `sqlx::query` + `.bind()`. Auto-cleanup uses `Mutex<Option<Instant>>` on `AppState` for in-memory timing. Frontend adds a new `'logs'` tab to `SettingsView.tsx` with filter UI and migrates log retention settings from the `'program'` tab.

**Tech Stack:** Rust (axum, sqlx, tokio), React/TypeScript frontend

## Global Constraints

- Language: zh-CN (UI text in Chinese, code comments in English)
- No new crate dependencies
- No changes to `sync_tasks` table schema
- Existing `cleanup_old_tasks` must remain unchanged (fallback strategy)
- All SQL user input must use `.bind()` parameter binding (no string interpolation of values)
- `status` parameter is always array format `string[]`

---

### Task 1: TaskCleanupFilter struct + trait methods

**Files:**
- Modify: `crates/core/src/models.rs` (add struct after `Settings` ~line 214)
- Modify: `crates/core/src/repository.rs:51` (add two methods to `SyncTaskRepository` trait)

**Interfaces:**
- Produces: `TaskCleanupFilter` struct, `cleanup_tasks_with_filter` trait method, `cleanup_tasks_preview` trait method

- [x] **Step 1: Add TaskCleanupFilter struct to models.rs**

Add after the `Settings` struct (after line 214, before `#[cfg(test)]`):

```rust
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct TaskCleanupFilter {
    pub dock_id: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub status: Option<Vec<String>>,
    pub source: Option<String>,
}
```

- [x] **Step 2: Add trait methods to SyncTaskRepository**

In `crates/core/src/repository.rs`, add after line 51 (`cleanup_old_tasks` line):

```rust
async fn cleanup_tasks_with_filter(&self, filter: &TaskCleanupFilter) -> Result<u64, DbError>;
async fn cleanup_tasks_preview(&self, filter: &TaskCleanupFilter) -> Result<i64, DbError>;
```

Also add `use repoharbor_core::models::TaskCleanupFilter;` — but since the trait is in `repository.rs` which already imports from `models`, check existing imports. The file likely has `use crate::models::*;` or similar. Verify and add `TaskCleanupFilter` to the import if needed.

- [x] **Step 3: Build to verify compilation**

Run: `cargo build -p repoharbor-core`
Expected: FAIL — `cleanup_tasks_with_filter` and `cleanup_tasks_preview` not implemented for `SqliteRepository`. This is expected; implementation is in Task 2.

- [x] **Step 4: Commit**

```bash
git add crates/core/src/models.rs crates/core/src/repository.rs
git commit -m "feat: add TaskCleanupFilter struct and trait methods"
```

---

### Task 2: SQLite implementation — cleanup_tasks_with_filter + cleanup_tasks_preview

**Files:**
- Modify: `crates/core/src/db/sqlite.rs` (add implementations after `cleanup_old_tasks` ~line 278)
- Test: `crates/core/tests/db_test.rs` (add tests at end of file)

**Interfaces:**
- Consumes: `TaskCleanupFilter` from Task 1
- Produces: Working `cleanup_tasks_with_filter` and `cleanup_tasks_preview` implementations

- [x] **Step 1: Implement cleanup_tasks_with_filter**

Add after `cleanup_old_tasks` (after line 278) in the `impl SyncTaskRepository for SqliteRepository` block:

```rust
async fn cleanup_tasks_with_filter(&self, filter: &repoharbor_core::models::TaskCleanupFilter) -> Result<u64, DbError> {
    let mut sql = String::from("DELETE FROM sync_tasks WHERE 1=1");
    let mut has_status = false;
    if filter.dock_id.is_some() { sql.push_str(" AND dock_id = ?"); }
    if filter.start_date.is_some() { sql.push_str(" AND started_at >= ?"); }
    if filter.end_date.is_some() { sql.push_str(" AND started_at <= ?"); }
    if let Some(ref statuses) = filter.status {
        if !statuses.is_empty() {
            let placeholders = vec!["?"; statuses.len()].join(", ");
            sql.push_str(&format!(" AND status IN ({})", placeholders));
            has_status = true;
        }
    }
    if filter.source.is_some() { sql.push_str(" AND source = ?"); }

    let mut query = sqlx::query(&sql);
    if let Some(ref v) = filter.dock_id { query = query.bind(v); }
    if let Some(ref v) = filter.start_date { query = query.bind(v); }
    if let Some(ref v) = filter.end_date { query = query.bind(v); }
    if has_status {
        if let Some(ref statuses) = filter.status {
            for s in statuses { query = query.bind(s); }
        }
    }
    if let Some(ref v) = filter.source { query = query.bind(v); }

    let result = query.execute(&self.pool).await?;
    Ok(result.rows_affected())
}
```

- [x] **Step 2: Implement cleanup_tasks_preview**

Add right after `cleanup_tasks_with_filter`:

```rust
async fn cleanup_tasks_preview(&self, filter: &repoharbor_core::models::TaskCleanupFilter) -> Result<i64, DbError> {
    let mut sql = String::from("SELECT COUNT(*) as cnt FROM sync_tasks WHERE 1=1");
    let mut has_status = false;
    if filter.dock_id.is_some() { sql.push_str(" AND dock_id = ?"); }
    if filter.start_date.is_some() { sql.push_str(" AND started_at >= ?"); }
    if filter.end_date.is_some() { sql.push_str(" AND started_at <= ?"); }
    if let Some(ref statuses) = filter.status {
        if !statuses.is_empty() {
            let placeholders = vec!["?"; statuses.len()].join(", ");
            sql.push_str(&format!(" AND status IN ({})", placeholders));
            has_status = true;
        }
    }
    if filter.source.is_some() { sql.push_str(" AND source = ?"); }

    let mut query = sqlx::query(&sql);
    if let Some(ref v) = filter.dock_id { query = query.bind(v); }
    if let Some(ref v) = filter.start_date { query = query.bind(v); }
    if let Some(ref v) = filter.end_date { query = query.bind(v); }
    if has_status {
        if let Some(ref statuses) = filter.status {
            for s in statuses { query = query.bind(s); }
        }
    }
    if let Some(ref v) = filter.source { query = query.bind(v); }

    let row = query.fetch_one(&self.pool).await?;
    let count: i64 = row.get("cnt");
    Ok(count)
}
```

- [x] **Step 3: Write unit tests for cleanup_tasks_with_filter**

Add to `crates/core/tests/db_test.rs` at the end of the file:

```rust
#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_dock() {
    let db = setup_test_db().await;
    let (dock1, _repo1, item1) = setup_item(&db).await;
    let (dock2, _repo2, item2) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item1.id, &dock1.id, "success")).await.unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item2.id, &dock2.id, "success")).await.unwrap();
    let filter = TaskCleanupFilter { dock_id: Some(dock1.id.clone()), ..Default::default() };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter).await.unwrap();
    assert_eq!(deleted, 1);
    let remaining = SyncTaskRepository::list_by_item(&db, &item2.id, 10).await.unwrap();
    assert_eq!(remaining.len(), 1);
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_status() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "failed")).await.unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success")).await.unwrap();
    let _t3 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "interrupted")).await.unwrap();
    let filter = TaskCleanupFilter { status: Some(vec!["failed".to_string(), "interrupted".to_string()]), ..Default::default() };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter).await.unwrap();
    assert_eq!(deleted, 2);
    let remaining = SyncTaskRepository::list_by_item(&db, &item.id, 10).await.unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].status, "success");
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_source() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let mut t1 = make_new_task(&item.id, &dock.id, "success");
    t1.source = "scheduler".to_string();
    let _t1 = SyncTaskRepository::create(&db, t1).await.unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success")).await.unwrap();
    let filter = TaskCleanupFilter { source: Some("scheduler".to_string()), ..Default::default() };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter).await.unwrap();
    assert_eq!(deleted, 1);
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_no_match() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success")).await.unwrap();
    let filter = TaskCleanupFilter { dock_id: Some("nonexistent".to_string()), ..Default::default() };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter).await.unwrap();
    assert_eq!(deleted, 0);
}
```

- [x] **Step 4: Write unit tests for cleanup_tasks_preview**

Add to `crates/core/tests/db_test.rs`:

```rust
#[tokio::test]
async fn test_cleanup_tasks_preview_returns_count_without_deleting() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "failed")).await.unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success")).await.unwrap();
    let filter = TaskCleanupFilter { status: Some(vec!["failed".to_string()]), ..Default::default() };
    let count = SyncTaskRepository::cleanup_tasks_preview(&db, &filter).await.unwrap();
    assert_eq!(count, 1);
    let remaining = SyncTaskRepository::list_by_item(&db, &item.id, 10).await.unwrap();
    assert_eq!(remaining.len(), 2);
}
```

- [x] **Step 5: Run tests to verify they pass**

Run: `cargo test -p repoharbor-core --test db_test`
Expected: All tests PASS

- [x] **Step 6: Commit**

```bash
git add crates/core/src/db/sqlite.rs crates/core/tests/db_test.rs
git commit -m "feat: implement cleanup_tasks_with_filter and cleanup_tasks_preview"
```

---

### Task 3: Settings + AppState + auto-cleanup in scheduler_tick

**Files:**
- Modify: `crates/core/src/models.rs` (add `log_auto_cleanup_interval` to `Settings`)
- Modify: `crates/server/src/state.rs` (add `last_log_cleanup` field, update `AppState::new`)
- Modify: `crates/server/src/scheduler_loop.rs` (add auto-cleanup logic at end of `scheduler_tick`)
- Modify: `crates/server/src/routes/settings.rs` (add `log_auto_cleanup_interval` to update handler)

**Interfaces:**
- Consumes: `cleanup_old_tasks` (existing)
- Produces: `log_auto_cleanup_interval` setting, `last_log_cleanup` on AppState, auto-cleanup in scheduler_tick

- [x] **Step 1: Add log_auto_cleanup_interval to Settings struct**

In `crates/core/src/models.rs`, add to `Settings` struct (after `log_retention_count`):

```rust
#[serde(default = "default_log_auto_cleanup_interval")]
pub log_auto_cleanup_interval: u32,
```

Add the default function after `default_log_retention_count`:

```rust
fn default_log_auto_cleanup_interval() -> u32 { 300 }
```

Update `Default::default()`:

```rust
log_auto_cleanup_interval: 300,
```

- [x] **Step 2: Add last_log_cleanup to AppState**

In `crates/server/src/state.rs`, add to `AppState` struct:

```rust
pub last_log_cleanup: Arc<std::sync::Mutex<Option<std::time::Instant>>>,
```

In `AppState::new()`, add to the return value:

```rust
last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
```

Also add to settings loading:

```rust
log_auto_cleanup_interval: settings_map.get("log_auto_cleanup_interval").and_then(|v| v.parse().ok()).unwrap_or(300),
```

- [x] **Step 3: Add auto-cleanup to scheduler_tick**

In `crates/server/src/scheduler_loop.rs`, add at the end of `scheduler_tick` (after the for loop, before the closing `}`):

```rust
let interval = {
    let settings = state.settings.read().unwrap();
    settings.log_auto_cleanup_interval
};
let should_cleanup = {
    let mut last = state.last_log_cleanup.lock().unwrap();
    match *last {
        None => true,
        Some(t) => t.elapsed().as_secs() >= interval as u64,
    }
};
if should_cleanup {
    let (retention_days, retention_count) = {
        let settings = state.settings.read().unwrap();
        (settings.log_retention_days, settings.log_retention_count)
    };
    let db: &dyn SyncTaskRepository = &*state.db;
    let deleted = db.cleanup_old_tasks(retention_days, retention_count).await.unwrap_or(0);
    if deleted > 0 {
        tracing::info!("auto log cleanup: deleted {} tasks", deleted);
    }
    *state.last_log_cleanup.lock().unwrap() = Some(std::time::Instant::now());
}
```

Also add the import at the top of the file:
```rust
use repoharbor_core::repository::SyncTaskRepository;
```
(Check if it's already imported — the file already uses `SyncItemRepository` from the same module.)

- [x] **Step 4: Add log_auto_cleanup_interval to settings update handler**

In `crates/server/src/routes/settings.rs`, find the settings update handler and add:

```rust
if let Some(v) = &new_settings.log_auto_cleanup_interval {
    db.set("log_auto_cleanup_interval", &v.to_string()).await?;
}
```

(Check the existing pattern for `log_retention_days` and follow the same pattern.)

- [x] **Step 5: Build to verify compilation**

Run: `cargo build -p repoharbor-server`
Expected: PASS

- [x] **Step 6: Commit**

```bash
git add crates/core/src/models.rs crates/server/src/state.rs crates/server/src/scheduler_loop.rs crates/server/src/routes/settings.rs
git commit -m "feat: add auto-cleanup in scheduler_tick with configurable interval"
```

---

### Task 4: API handler modification

**Files:**
- Modify: `crates/server/src/routes/tasks.rs` (rewrite `cleanup_logs` handler)
- Test: `crates/server/tests/task_log_test.rs` (new file)

**Interfaces:**
- Consumes: `TaskCleanupFilter`, `cleanup_tasks_with_filter`, `cleanup_tasks_preview` from Tasks 1-2
- Produces: Modified `POST /api/logs/cleanup` accepting filter body

- [x] **Step 1: Add LogCleanupRequest struct and rewrite handler**

In `crates/server/src/routes/tasks.rs`, replace the existing `cleanup_logs` handler (lines 44-52):

```rust
#[derive(Debug, serde::Deserialize)]
pub struct LogCleanupRequest {
    pub dock_id: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub status: Option<Vec<String>>,
    pub source: Option<String>,
    pub dry_run: Option<bool>,
}

pub async fn cleanup_logs(
    State(state): State<Arc<AppState>>,
    body: Option<Json<LogCleanupRequest>>,
) -> Json<serde_json::Value> {
    let req = body.map(|b| b.0).unwrap_or_default();
    let filter = repoharbor_core::models::TaskCleanupFilter {
        dock_id: req.dock_id,
        start_date: req.start_date,
        end_date: req.end_date,
        status: req.status,
        source: req.source,
    };
    let has_filter = filter.dock_id.is_some()
        || filter.start_date.is_some()
        || filter.end_date.is_some()
        || filter.status.is_some()
        || filter.source.is_some();
    let db: &dyn SyncTaskRepository = &*state.db;

    if req.dry_run.unwrap_or(false) {
        let count = db.cleanup_tasks_preview(&filter).await.unwrap_or(0);
        Json(serde_json::json!({ "would_delete": count }))
    } else if has_filter {
        let deleted = db.cleanup_tasks_with_filter(&filter).await.unwrap_or(0);
        Json(serde_json::json!({ "deleted": deleted }))
    } else {
        let (retention_days, retention_count) = {
            let settings = state.settings.read().unwrap();
            (settings.log_retention_days, settings.log_retention_count)
        };
        let deleted = db.cleanup_old_tasks(retention_days, retention_count).await.unwrap_or(0);
        Json(serde_json::json!({ "deleted": deleted }))
    }
}
```

Add the import at the top:
```rust
use repoharbor_core::repository::SyncTaskRepository;
```
(Check if already imported.)

- [x] **Step 2: Write integration tests**

Create `crates/server/tests/task_log_test.rs`:

```rust
mod common;
use common::setup_test_state;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use tower::ServiceExt;

#[tokio::test]
async fn test_cleanup_no_filter_fallback() {
    let state = setup_test_state().await;
    let response = app_with_state(state.clone())
        .oneshot(Request::builder()
            .method("POST")
            .uri("/api/logs/cleanup")
            .body(Body::empty())
            .unwrap())
        .await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}

#[tokio::test]
async fn test_cleanup_dry_run_returns_would_delete() {
    let state = setup_test_state().await;
    let response = app_with_state(state.clone())
        .oneshot(Request::builder()
            .method("POST")
            .uri("/api/logs/cleanup")
            .header("content-type", "application/json")
            .body(Body::from(r#"{"dry_run": true, "status": ["failed"]}"#))
            .unwrap())
        .await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(json.get("would_delete").is_some());
}

#[tokio::test]
async fn test_cleanup_with_filter_returns_deleted() {
    let state = setup_test_state().await;
    let response = app_with_state(state.clone())
        .oneshot(Request::builder()
            .method("POST")
            .uri("/api/logs/cleanup")
            .header("content-type", "application/json")
            .body(Body::from(r#"{"status": ["failed"]}"#))
            .unwrap())
        .await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(json.get("deleted").is_some());
}
```

Note: Check `crates/server/tests/` for existing test helper patterns (`setup_test_state`, `app_with_state`). Follow the pattern from `async_api_test.rs` or similar.

- [x] **Step 3: Run tests**

Run: `cargo test -p repoharbor-server --test task_log_test`
Expected: All tests PASS

- [x] **Step 4: Commit**

```bash
git add crates/server/src/routes/tasks.rs crates/server/tests/task_log_test.rs
git commit -m "feat: modify cleanup_logs API to accept filter parameters"
```

---

### Task 5: Frontend API + domain types

**Files:**
- Modify: `frontend/src/domain.ts` (add `LogCleanupFilter` interface, add `log_auto_cleanup_interval` to `Settings`)
- Modify: `frontend/src/api.ts` (modify `cleanupLogs` to accept filter)

**Interfaces:**
- Produces: `LogCleanupFilter` type, modified `cleanupLogs` function

- [x] **Step 1: Add LogCleanupFilter interface to domain.ts**

In `frontend/src/domain.ts`, add:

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

Add `log_auto_cleanup_interval: number;` to the `Settings` interface.

- [x] **Step 2: Modify cleanupLogs in api.ts**

In `frontend/src/api.ts`, replace the existing `cleanupLogs` line:

```typescript
cleanupLogs: (filter?: LogCleanupFilter) =>
  req<{ deleted?: number; would_delete?: number }>('/logs/cleanup', {
    method: 'POST',
    body: filter ? JSON.stringify(filter) : undefined,
  }),
```

Add the import: `import type { LogCleanupFilter } from './domain';` (or adjust existing import).

- [x] **Step 3: Build frontend to verify**

Run: `cd frontend && npm run build`
Expected: PASS (or type check passes)

- [x] **Step 4: Commit**

```bash
git add frontend/src/domain.ts frontend/src/api.ts
git commit -m "feat: add LogCleanupFilter type and modify cleanupLogs API"
```

---

### Task 6: Frontend — new "日志管理" tab

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx` (add new tab, migrate log settings)

**Interfaces:**
- Consumes: `LogCleanupFilter`, modified `cleanupLogs` from Task 5

- [x] **Step 1: Add 'logs' tab type**

In `SettingsView.tsx`, change the Tab type:

```typescript
type Tab = 'program' | 'docks' | 'appearance' | 'advanced' | 'logs';
```

Add tab button in the tab bar (follow existing pattern).

- [x] **Step 2: Create the logs tab content**

Add the logs tab JSX with:
- Dock dropdown selector (load from existing docks API)
- Date range inputs (start_date, end_date)
- Status checkboxes (success, failed, cancelled, interrupted)
- Source dropdown (manual, scheduler)
- Preview cleanup button (calls cleanupLogs with dry_run=true, shows count)
- Confirm cleanup button (calls cleanupLogs with filter)
- Auto cleanup interval input (bound to settings.log_auto_cleanup_interval)
- Log retention days/count inputs (migrated from program tab)

- [x] **Step 3: Remove log retention settings from program tab**

Remove `log_retention_days` input, `log_retention_count` input, and the cleanup button from the `'program'` tab section.

- [x] **Step 4: Add i18n keys**

Add Chinese translations for new labels: "日志管理", "渡口", "开始日期", "结束日期", "状态", "来源", "预览清理", "确认清理", "自动清理间隔", "将删除 N 条日志", "已清理 N 条日志".

- [x] **Step 5: Build frontend**

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 6: Commit**

```bash
git add frontend/src/components/SettingsView.tsx frontend/src/i18n.ts
git commit -m "feat: add '日志管理' tab with filter UI and migrate log retention settings"
```

---

### Task 7: Build + test verification

**Files:**
- No file changes — verification only

- [x] **Step 1: Run cargo build**

Run: `cargo build`
Expected: PASS (no new warnings beyond pre-existing)

- [x] **Step 2: Run cargo test**

Run: `cargo test`
Expected: All tests PASS (existing + new)

- [x] **Step 3: Run frontend build**

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 4: Commit any remaining changes**

```bash
git add -A
git commit -m "test: verify build and test pass for task-log-management"
```

---

### Task 8: Verify-fail fixes (integration code review issues)

**Base-ref:** 2db78d787961d4df3aa268bd5f5f3c1678dd8ab1

**Background:** Verify phase integration code review found 2 CRITICAL + 4 IMPORTANT issues. All must be fixed before re-entering verify.

**Files allowed to modify:**
- `crates/core/src/db/sqlite.rs` — C1, C2, I4
- `crates/server/src/routes/tasks.rs` — C1, I2, I3
- `frontend/src/i18n.ts` — I1
- `frontend/src/components/SettingsView.tsx` — I1
- Test files for regression coverage

**Risk signals:** security-sensitive (SQL + data loss), public API

- [x] **Step 1: Fix C1 — Empty status array deletes ALL tasks**

In `crates/server/src/routes/tasks.rs`, normalize empty status array to None before checking `has_filter`:
```rust
// After mapping LogCleanupRequest to TaskCleanupFilter:
if filter.status.as_ref().map_or(false, |s| s.is_empty()) {
    filter.status = None;
}
```
Add a regression test: `{"status": []}` should NOT delete all tasks.

- [x] **Step 2: Fix C2 — end_date filter excludes same-day records**

In `crates/core/src/db/sqlite.rs`, for both `cleanup_tasks_with_filter` and `cleanup_tasks_preview` (or in the shared helper after I4 extraction), append `T23:59:59.999Z` to `end_date` before binding:
```rust
if let Some(ref d) = filter.end_date {
    let end = format!("{}T23:59:59.999Z", d);
    query = query.bind(end);
}
```

- [x] **Step 3: Fix I1 — Unit mismatch (seconds vs hours label)**

In `frontend/src/i18n.ts`: Change `logAutoCleanupInterval` label from "hours" to "seconds" in both EN and ZH sections.
In `frontend/src/components/SettingsView.tsx`: Change fallback from `?? 24` to `?? 300`.

- [x] **Step 4: Fix I2 — dry_run with no filter gives misleading count**

In `crates/server/src/routes/tasks.rs`, when `dry_run=true` and `!has_filter`, return `{ would_delete: 0, message: "filter required for preview" }` instead of counting all tasks.

- [x] **Step 5: Fix I3 — Database errors silently swallowed**

In `crates/server/src/routes/tasks.rs`, replace `.unwrap_or(0)` with proper error handling. Return `500 Internal Server Error` with error message when database call fails.

- [x] **Step 6: Fix I4 — DRY violation in SQL construction**

In `crates/core/src/db/sqlite.rs`, extract a helper method that builds the `(sql_string, binds)` tuple from `TaskCleanupFilter`. Both `cleanup_tasks_with_filter` and `cleanup_tasks_preview` use this helper, only differing in the SQL operation prefix (`DELETE` vs `SELECT COUNT(*)`).

- [x] **Step 7: Run cargo build + cargo test**

Run: `cargo build && cargo test`
Expected: All tests PASS

- [x] **Step 8: Run frontend build**

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 9: Commit**

```bash
git add -A
git commit -m "fix: resolve 6 code review issues (C1 C2 I1 I2 I3 I4)"
```

---

### Task 9: Minor code review fixes (M1 M2 M3)

**Base-ref:** d5f65e2

**Background:** Second integration code review found 3 Minor non-blocking issues.

**Files allowed to modify:**
- `crates/server/src/scheduler_loop.rs` — M1
- `crates/core/src/db/sqlite.rs` — M2
- `frontend/src/components/SettingsView.tsx` — M3

**Risk signals:** none (defense-in-depth + UX polish)

- [x] **Step 1: Fix M1 — Scheduler silently swallows DB errors**

In `crates/server/src/scheduler_loop.rs`, replace `db.cleanup_old_tasks(...).await.unwrap_or(0)` with `match`:
- On success: log deleted count, update `last_log_cleanup`
- On error: log with `tracing::error!`, do NOT update `last_log_cleanup` (allow retry on next tick)

- [x] **Step 2: Fix M2 — build_cleanup_filter_where defense-in-depth for empty status**

In `crates/core/src/db/sqlite.rs`, at the top of `build_cleanup_filter_where`, add guard:
```rust
// Defense-in-depth: normalize empty status array to None
let status = filter.status.as_ref().and_then(|s| if s.is_empty() { None } else { Some(s) });
```
Then use `status` instead of `filter.status` in the WHERE clause construction.

- [x] **Step 3: Fix M3 — handleConfirmCleanup doesn't refresh log list**

In `frontend/src/components/SettingsView.tsx`, after successful cleanup, refresh the log list. Look for existing refresh/load functions (e.g., `loadLogs()`, `refresh()`, or similar) and call it after `cleanupLogs()` succeeds.

- [x] **Step 4: Run cargo build + cargo test**

Run: `cargo build && cargo test`
Expected: All tests PASS

- [x] **Step 5: Run frontend build**

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 6: Commit**

```bash
git add -A
git commit -m "fix: resolve 3 minor code review issues (M1 M2 M3)"
```

---

### Task 10: Third-round minor fixes (N1 N2 N3)

**Base-ref:** 5fcd3b9

**Background:** Third integration code review found 3 Minor non-blocking issues (non-regressions).

**Files allowed to modify:**
- `frontend/src/components/SettingsView.tsx` — N1, N3
- `crates/server/tests/scheduler_test.rs` — N2
- `crates/server/src/routes/settings.rs` — N3 (backend validation)

**Risk signals:** none (UX + test coverage + validation)

- [x] **Step 1: Fix N1 — Confirm button enabled when preview returns 0**

In `frontend/src/components/SettingsView.tsx`, disable the confirm cleanup button when `logPreviewResult === 0` (not just when null). The button should only be enabled when `logPreviewResult > 0`.

- [x] **Step 2: Fix N2 — Add test for scheduler error path**

In `crates/server/tests/scheduler_test.rs`, add a test that verifies:
- When `cleanup_old_tasks` returns an error, `last_log_cleanup` is NOT updated
- The error is logged (can verify via `tracing` test harness or just verify state)

- [x] **Step 3: Fix N3 — Add min validation for log_auto_cleanup_interval**

In `frontend/src/components/SettingsView.tsx`: Add `min="60"` attribute to the auto cleanup interval input.
In `crates/server/src/routes/settings.rs`: Add backend validation — if `log_auto_cleanup_interval < 60`, return error or clamp to 60.

- [x] **Step 4: Run cargo build + cargo test**

Run: `cargo build && cargo test`
Expected: All tests PASS

- [x] **Step 5: Run frontend build**

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 6: Commit**

```bash
git add -A
git commit -m "fix: resolve 3 minor issues (N1 N2 N3) — button state, test coverage, validation"
```
