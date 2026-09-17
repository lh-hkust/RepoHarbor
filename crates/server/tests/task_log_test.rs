mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_server::routes;
use tower::ServiceExt;

#[tokio::test]
async fn test_cleanup_no_filter_fallback() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logs/cleanup")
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
    assert!(json.get("deleted").is_some());
}

#[tokio::test]
async fn test_cleanup_dry_run_returns_would_delete() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logs/cleanup")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"dry_run": true, "status": ["failed"]}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(
        json.get("would_delete").is_some(),
        "response should contain 'would_delete' key, got: {:?}",
        json
    );
}

#[tokio::test]
async fn test_cleanup_with_filter_returns_deleted() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logs/cleanup")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"status": ["failed"]}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(
        json.get("deleted").is_some(),
        "response should contain 'deleted' key, got: {:?}",
        json
    );
}

#[tokio::test]
async fn test_cleanup_empty_status_array_does_not_delete_all() {
    let state = common::setup_test_state_with_data().await;
    let dock = state
        .dock_repo
        .list()
        .await
        .unwrap()
        .into_iter()
        .next()
        .unwrap();
    let item = state
        .sync_item_repo
        .list(repoharbor_core::models::ItemFilter::default())
        .await
        .unwrap()
        .into_iter()
        .next()
        .unwrap();
    let _t1 = state
        .sync_task_repo
        .create(repoharbor_core::models::NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(dock.id.clone()),
            status: "success".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        })
        .await
        .unwrap();
    let _t2 = state
        .sync_task_repo
        .create(repoharbor_core::models::NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(dock.id.clone()),
            status: "failed".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        })
        .await
        .unwrap();

    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logs/cleanup")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"status": []}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let deleted = json.get("deleted").and_then(|v| v.as_u64()).unwrap_or(999);
    assert_eq!(
        deleted, 0,
        "empty status array should not delete any tasks, got deleted={}",
        deleted
    );

    let tasks = state
        .sync_task_repo
        .list_by_item(&item.id, 100)
        .await
        .unwrap();
    assert_eq!(
        tasks.len(),
        2,
        "both tasks should still exist after cleanup with empty status"
    );
}

#[tokio::test]
async fn test_cleanup_dry_run_no_filter_returns_zero() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state.clone());

    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/logs/cleanup")
                .header("content-type", "application/json")
                .body(Body::from(r#"{"dry_run": true}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let would_delete = json
        .get("would_delete")
        .and_then(|v| v.as_u64())
        .unwrap_or(999);
    assert_eq!(
        would_delete, 0,
        "dry_run with no filter should return 0, not count all"
    );
    let message = json.get("message").and_then(|v| v.as_str()).unwrap_or("");
    assert!(
        message.contains("filter required"),
        "should have filter required message, got: {}",
        message
    );
}
