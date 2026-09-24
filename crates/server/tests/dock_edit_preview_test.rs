mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::*;
use repoharbor_server::routes;
use tower::ServiceExt;

#[tokio::test]
async fn test_edit_preview_returns_correct_structure() {
    let state = common::setup_test_state().await;

    let dock = state
        .dock_repo
        .create("test-dock", "C:/tmp/old-root", "flat")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/owner/repo.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();
    state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "branch".to_string(),
            branch: "main".to_string(),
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

    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/docks/{}/edit-preview", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"root_path": "C:/tmp/new-root"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    assert_eq!(json["dock_id"].as_str().unwrap(), dock.id);
    assert_eq!(json["dock_name"].as_str().unwrap(), "test-dock");
    assert_eq!(json["old_root_path"].as_str().unwrap(), "C:/tmp/old-root");
    assert_eq!(json["new_root_path"].as_str().unwrap(), "C:/tmp/new-root");
    assert!(json["root_path_changed"].as_bool().unwrap());
    assert!(!json["naming_strategy_changed"].as_bool().unwrap());
    assert!(json["affected_items"].is_array());
    assert!(!json["affected_items"].as_array().unwrap().is_empty());
    assert!(!json["has_running_tasks"].as_bool().unwrap());
    assert!(json["running_item_ids"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn test_edit_preview_custom_path_item() {
    let state = common::setup_test_state().await;

    let dock = state
        .dock_repo
        .create("custom-dock", "C:/tmp/dock", "{owner}/{repo}/{type}")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/owner/custom-repo.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();
    state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "branch".to_string(),
            branch: "main".to_string(),
            source_path: "".to_string(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: Some("C:/custom/location".to_string()),
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();

    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/docks/{}/edit-preview", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"naming_strategy": "{owner}/{repo}"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    let items = json["affected_items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert!(items[0]["is_custom_path"].as_bool().unwrap());
    assert!(!items[0]["has_local_files"].as_bool().unwrap());
}

#[tokio::test]
async fn test_edit_preview_not_found() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/docks/nonexistent-id/edit-preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"root_path": "C:/tmp/new"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}
