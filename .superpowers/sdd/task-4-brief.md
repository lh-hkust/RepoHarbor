# Task 4: API handler modification

## Task Description

Rewrite the `cleanup_logs` handler to accept filter parameters via `POST /api/logs/cleanup`
with a JSON body. When no filter is provided, fall back to the existing days+count strategy.
When `dry_run: true`, return a preview count without deleting.

## Files

- Modify: `crates/server/src/routes/tasks.rs` (rewrite `cleanup_logs` handler)
- Test: `crates/server/tests/task_log_test.rs` (new file)

## Interfaces

- Consumes: `TaskCleanupFilter`, `cleanup_tasks_with_filter`, `cleanup_tasks_preview` from Task 1-2
- Produces: Modified `POST /api/logs/cleanup` accepting filter body

## Step 1: Add LogCleanupRequest struct and rewrite handler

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

## Step 2: Write integration tests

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

## Step 3: Run tests

Run: `cargo test -p repoharbor-server --test task_log_test`
Expected: All tests PASS

## Step 4: Commit

```bash
git add crates/server/src/routes/tasks.rs crates/server/tests/task_log_test.rs
git commit -m "feat: modify cleanup_logs API to accept filter parameters"
```

## Global Constraints

- Language: zh-CN (UI text in Chinese, code comments in English)
- No new crate dependencies
- No changes to `sync_tasks` table schema
- Existing `cleanup_old_tasks` must remain unchanged (fallback strategy)
- All SQL user input must use `.bind()` parameter binding (no string interpolation of values)
- `status` parameter is always array format `string[]`
