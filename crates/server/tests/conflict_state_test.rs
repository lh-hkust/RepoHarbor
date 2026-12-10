mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_server::routes;
use repoharbor_server::scheduler_loop::cleanup_orphaned_tasks;
use tower::ServiceExt;

async fn create_awaiting_task(
    state: &std::sync::Arc<repoharbor_server::state::AppState>,
    status: &str,
    error_message: Option<&str>,
) -> repoharbor_core::models::SyncTask {
    let item = state
        .sync_item_repo
        .list(repoharbor_core::models::ItemFilter::default())
        .await
        .unwrap()
        .into_iter()
        .next()
        .unwrap();
    state
        .sync_task_repo
        .create(repoharbor_core::models::NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(item.dock_id.clone()),
            status: status.to_string(),
            commit: None,
            files_added: 0,
            files_modified: 2,
            files_deleted: 0,
            error_message: error_message.map(|s| s.to_string()),
            error_category: if status == "awaiting_confirmation" {
                Some("checksum_mismatch".to_string())
            } else {
                None
            },
            source: "manual".to_string(),
        })
        .await
        .unwrap()
}

async fn get_task_status(
    state: &std::sync::Arc<repoharbor_server::state::AppState>,
    task_id: &str,
) -> repoharbor_core::models::SyncTask {
    state
        .sync_task_repo
        .get_by_id(task_id)
        .await
        .unwrap()
        .unwrap()
}

#[tokio::test]
async fn task_history_filter_returns_awaiting_confirmation_tasks() {
    let state = common::setup_test_state_with_data().await;
    let task = create_awaiting_task(
        &state,
        "awaiting_confirmation",
        Some("checksum conflict: 2 file(s) differ from the manifest; waiting for user decision"),
    )
    .await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/sync-tasks?status=awaiting_confirmation&limit=50")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let tasks = json.get("tasks").and_then(|t| t.as_array()).unwrap();
    assert!(
        tasks
            .iter()
            .any(|t| t.get("id").and_then(|v| v.as_str()) == Some(task.id.as_str())),
        "awaiting_confirmation tasks must be filterable in task history, got: {:?}",
        tasks
            .iter()
            .map(|t| t.get("status").and_then(|v| v.as_str()))
            .collect::<Vec<_>>()
    );
}

#[tokio::test]
async fn task_status_endpoint_reports_awaiting_state_with_conflict_detail() {
    let state = common::setup_test_state_with_data().await;
    let task = create_awaiting_task(
        &state,
        "awaiting_confirmation",
        Some("checksum conflict: 2 file(s) differ from the manifest; waiting for user decision"),
    )
    .await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("GET")
                .uri(format!("/api/tasks/{}/status", task.id))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json.get("state").and_then(|v| v.as_str()),
        Some("awaiting_confirmation")
    );
    assert!(
        json.get("error_message")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .contains("checksum conflict"),
        "the status endpoint must carry the conflict reason (T9), got: {:?}",
        json
    );
    assert_eq!(
        json.get("error_category").and_then(|v| v.as_str()),
        Some("checksum_mismatch")
    );
}

#[tokio::test]
async fn cancel_endpoint_cancels_awaiting_confirmation_task() {
    let state = common::setup_test_state_with_data().await;
    let task = create_awaiting_task(
        &state,
        "awaiting_confirmation",
        Some("checksum conflict: 2 file(s) differ from the manifest; waiting for user decision"),
    )
    .await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/tasks/{}/cancel", task.id))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json.get("status").and_then(|v| v.as_str()),
        Some("cancelled"),
        "cancelling a persisted conflict decision point is synchronous"
    );

    let updated = get_task_status(&state, &task.id).await;
    assert_eq!(updated.status, "cancelled");
    assert!(
        updated.error_category.is_some(),
        "the conflict reason stays visible after cancellation"
    );
}

#[tokio::test]
async fn cancel_endpoint_keeps_404_for_unknown_task() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/tasks/00000000-0000-0000-0000-000000000000/cancel")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn orphan_cleanup_leaves_awaiting_tasks_untouched() {
    let state = common::setup_test_state_with_data().await;
    let awaiting = create_awaiting_task(&state, "awaiting_confirmation", None).await;
    let stale_running = create_awaiting_task(&state, "running", None).await;

    cleanup_orphaned_tasks(&state).await;

    let still_awaiting = get_task_status(&state, &awaiting.id).await;
    assert_eq!(
        still_awaiting.status, "awaiting_confirmation",
        "startup recovery must not swallow an open conflict decision point"
    );
    let interrupted = get_task_status(&state, &stale_running.id).await;
    assert_eq!(interrupted.status, "interrupted");
}
