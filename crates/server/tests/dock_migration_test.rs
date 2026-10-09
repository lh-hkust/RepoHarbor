mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::*;
use repoharbor_server::routes;
use tower::ServiceExt;

#[tokio::test]
async fn test_safe_attribute_update_no_migration() {
    let state = common::setup_test_state().await;
    let dock = state
        .dock_repo
        .create("test-dock", "C:/tmp/test", "flat")
        .await
        .unwrap();
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("PATCH")
        .uri(format!("/api/docks/{}", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(r#"{"name":"renamed-dock"}"#))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["dock"]["name"].as_str().unwrap(), "renamed-dock");
    assert!(json["migration_summary"].is_null());
}

#[tokio::test]
async fn test_root_path_change_move_files_false_resets_state() {
    let state = common::setup_test_state().await;
    let old_root = tempfile::tempdir().unwrap();
    let old_root_path = old_root.path().to_str().unwrap().to_string();
    let new_root = tempfile::tempdir().unwrap();
    let new_root_path = new_root.path().to_str().unwrap().to_string();
    let dock = state
        .dock_repo
        .create(
            "test-dock",
            &old_root_path,
            "{owner}/{repo}/{type}/{branch}",
        )
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/test/test.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();
    let item = state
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
    state
        .sync_item_repo
        .update_current_state(&item.id, "syncing")
        .await
        .unwrap();
    let old_item_path = std::path::Path::new(&old_root_path)
        .join("test")
        .join("test")
        .join("branch")
        .join("main");
    std::fs::create_dir_all(&old_item_path).unwrap();

    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("PATCH")
        .uri(format!("/api/docks/{}", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"root_path": new_root_path, "move_files": false}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"].as_str().unwrap(), "accepted");
    assert!(json["task_id"].as_str().is_some());

    tokio::time::sleep(std::time::Duration::from_millis(500)).await;

    let updated_item = state.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert_eq!(updated_item.current_state, "idle");
}

#[tokio::test]
async fn test_duplicate_root_path_allowed() {
    let state = common::setup_test_state().await;
    let dir1 = tempfile::tempdir().unwrap();
    let dir2 = tempfile::tempdir().unwrap();
    let path1 = dir1.path().to_string_lossy().to_string();
    let path2 = dir2.path().to_string_lossy().to_string();
    let dock1 = state
        .dock_repo
        .create("dock-one", &path1, "flat")
        .await
        .unwrap();
    let _dock2 = state
        .dock_repo
        .create("dock-two", &path2, "flat")
        .await
        .unwrap();

    let app = routes::create_router(state);
    let req = Request::builder()
        .method("PATCH")
        .uri(format!("/api/docks/{}", dock1.id))
        .header("content-type", "application/json")
        .body(Body::from(format!(
            r#"{{"root_path":"{}"}}"#,
            path2.replace('\\', "/")
        )))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);
}

#[tokio::test]
async fn test_dock_snapshot_populated_on_task_create() {
    let state = common::setup_test_state().await;
    let dock = state
        .dock_repo
        .create("test-dock", "C:/tmp/test", "flat")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/test/test.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();
    let item = state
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

    let task = state
        .sync_task_repo
        .create(NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(dock.id.clone()),
            status: "pending".to_string(),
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

    assert!(task.runtime_config_snapshot.is_some());
    let snapshot: serde_json::Value =
        serde_json::from_str(task.runtime_config_snapshot.as_ref().unwrap()).unwrap();
    assert_eq!(snapshot["root_path"].as_str().unwrap(), "C:/tmp/test");
    assert_eq!(snapshot["naming_strategy"].as_str().unwrap(), "flat");
}
