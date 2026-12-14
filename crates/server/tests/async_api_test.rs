mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::{CachedPreview, ItemFilter, NewSyncItem};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;

async fn get_item_id(state: &Arc<AppState>) -> String {
    let items = state
        .sync_item_repo
        .list(ItemFilter::default())
        .await
        .unwrap();
    items[0].id.clone()
}

#[tokio::test]
async fn test_preview_404_not_found() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/preview")
        .header("content-type", "application/json")
        .body(Body::from(r#"{"item_ids":["nonexistent-id"]}"#))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_preview_409_conflict() {
    let state = common::setup_test_state_with_data().await;
    let item_id = get_item_id(&state).await;

    state
        .sync_item_repo
        .update_current_state(&item_id, "syncing")
        .await
        .unwrap();

    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_ids": [item_id]}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["error_code"].as_str().unwrap(),
        "sync_running",
        "a mid-sync item must triage as sync_running, got: {json}"
    );
    assert_eq!(json["error_category"].as_str().unwrap(), "conflict");
    assert_eq!(
        json["error"].as_str().unwrap(),
        "sync_in_progress",
        "the message stays byte-identical to the legacy conflict response"
    );
}

#[tokio::test]
async fn test_preview_202_with_task_id() {
    let state = common::setup_test_state_with_data().await;
    let item_id = get_item_id(&state).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_ids": [item_id]}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let results = json.as_array().unwrap();
    assert_eq!(results.len(), 1);
    assert!(!results[0]["task_id"].as_str().unwrap().is_empty());
    assert_eq!(results[0]["status"].as_str().unwrap(), "pending");
}

#[tokio::test]
async fn test_release_sync_404_not_found() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/releases/sync")
        .header("content-type", "application/json")
        .body(Body::from(r#"{"item_id":"nonexistent-id"}"#))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_release_sync_409_conflict() {
    let state = common::setup_test_state_with_data().await;
    let item_id = get_item_id(&state).await;

    state
        .sync_item_repo
        .update_current_state(&item_id, "syncing")
        .await
        .unwrap();

    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/releases/sync")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_id": item_id}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_release_sync_202_with_task_id() {
    let state = common::setup_test_state_with_data().await;
    let item_id = get_item_id(&state).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/releases/sync")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_id": item_id}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(!json["task_id"].as_str().unwrap().is_empty());
    assert_eq!(json["status"].as_str().unwrap(), "pending");
}

#[tokio::test]
async fn test_preview_batch_pre_validation_no_orphans() {
    let state = common::setup_test_state_with_data().await;
    let item_id = get_item_id(&state).await;

    state
        .sync_item_repo
        .update_current_state(&item_id, "syncing")
        .await
        .unwrap();

    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_ids": [item_id, "nonexistent-id"]}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);

    let tm = &state.task_manager;
    assert_eq!(tm.running_count().await, 0);
}

async fn insert_test_preview(state: &Arc<AppState>, item_id: &str) -> Uuid {
    let preview_id = Uuid::new_v4();
    let now = chrono::Utc::now();
    let cached = CachedPreview {
        preview_id,
        item_id: item_id.to_string(),
        commit: "test-commit".to_string(),
        cache_dir: tempfile::tempdir()
            .expect("failed to create temp dir for test")
            .keep(),
        changes: vec![],
        exceptions: vec![],
        created_at: now,
        expires_at: now + chrono::Duration::minutes(10),
        release_preview: None,
    };
    state.preview_cache.lock().await.insert(preview_id, cached);
    preview_id
}

#[tokio::test]
async fn test_execute_invalid_checksum_action_returns_400() {
    let state = common::setup_test_state_with_data().await;
    let item_id = get_item_id(&state).await;
    let preview_id = insert_test_preview(&state, &item_id).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/execute?checksum_action=invalid")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"preview_id": preview_id}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn test_execute_valid_checksum_action_branch_item() {
    let state = common::setup_test_state_with_data().await;
    let item_id = get_item_id(&state).await;
    let preview_id = insert_test_preview(&state, &item_id).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/execute?checksum_action=overwrite")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"preview_id": preview_id}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);
}

#[tokio::test]
async fn test_execute_release_item_with_checksum_action() {
    let state = common::setup_test_state_with_data().await;

    let items = state
        .sync_item_repo
        .list(ItemFilter::default())
        .await
        .unwrap();
    let dock_id = items[0].dock_id.clone();
    let repo_id = items[0].repo_id.clone();

    let release_item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id,
            dock_id,
            item_type: "release".to_string(),
            branch: "".to_string(),
            source_path: "".to_string(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();

    let preview_id = insert_test_preview(&state, &release_item.id).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/execute?checksum_action=keep_existing")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"preview_id": preview_id}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);
}
