mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::error::DbError;
use repoharbor_core::models::*;
use repoharbor_core::repository::PlatformTokenRepository;
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::sync::Arc;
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
async fn test_root_path_change_does_not_write_dock_path_size() {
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
    // Storage statistics read the disk-scan snapshot, so a dock root change
    // must leave the dock's own size columns alone. Give the dock a non-zero
    // summed item size so a regression that writes them again would store a
    // visible value instead of Some(0).
    state
        .sync_item_repo
        .update_storage_size(&item.id, 4096)
        .await
        .unwrap();

    // Subscribe before the request: the completion event is the first
    // signal that follows every write the background task performs.
    let mut events = state.event_broadcaster.subscribe();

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

    let completed = tokio::time::timeout(std::time::Duration::from_secs(10), async {
        loop {
            match events.recv().await {
                Ok(event)
                    if event.event_type == "operation_completed"
                        && event.data["dock_id"].as_str() == Some(dock.id.as_str()) =>
                {
                    break;
                }
                Ok(_) => continue,
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                Err(tokio::sync::broadcast::error::RecvError::Closed) => {
                    panic!("event channel closed before the migration completed")
                }
            }
        }
    })
    .await;
    assert!(
        completed.is_ok(),
        "the dock migration task did not broadcast its completion"
    );

    // The migration itself was committed...
    let dock_after = state.dock_repo.get(&dock.id).await.unwrap().unwrap();
    assert_eq!(dock_after.root_path, new_root_path);
    // ...but it must not rewrite the dock's size columns.
    assert_eq!(
        dock_after.path_size, None,
        "a dock root change must not write dock path_size"
    );
    assert_eq!(
        dock_after.path_files_count, None,
        "a dock root change must not write dock path_files_count"
    );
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

// ---------------------------------------------------------------------------
// Drag-move 409 code triage (ER-24): the move endpoint has four distinct
// 409 semantics and every response must carry a machine-readable
// `error_code` so the frontend never mistakes a dock recovery need for a
// file conflict again.
// ---------------------------------------------------------------------------

async fn create_branch_item(state: &Arc<AppState>, dock_id: &str, repo_id: &str) -> SyncItem {
    state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo_id.to_string(),
            dock_id: dock_id.to_string(),
            item_type: "branch".to_string(),
            branch: "main".to_string(),
            source_path: String::new(),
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
        .unwrap()
}

async fn post_move(
    state: &Arc<AppState>,
    item_id: &str,
    body: serde_json::Value,
) -> (StatusCode, serde_json::Value) {
    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/sync-items/{item_id}/move"))
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json = serde_json::from_slice(&bytes).unwrap_or_default();
    (status, json)
}

async fn post_preview(state: &Arc<AppState>, item_id: &str) -> StatusCode {
    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/sync/preview")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"item_ids": [item_id]}).to_string(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    resp.status()
}

/// Token repository that stalls the first worker lookup so a submitted
/// preview task is guaranteed to still be registered as running while the
/// move request is in flight, then fails like a broken token store instead
/// of touching the network.
struct StallingTokenRepo;

#[async_trait::async_trait]
impl PlatformTokenRepository for StallingTokenRepo {
    async fn get_token(&self, _platform: &str) -> Result<Option<String>, DbError> {
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        Err(DbError::NotFound("token store unavailable".into()))
    }

    async fn upsert_token(&self, _platform: &str, _token: &str) -> Result<(), DbError> {
        Ok(())
    }

    async fn delete_token(&self, _platform: &str) -> Result<(), DbError> {
        Ok(())
    }
}

fn item_dir(root: &str) -> std::path::PathBuf {
    std::path::Path::new(root)
        .join("test")
        .join("test")
        .join("branch")
        .join("main")
}

#[tokio::test]
async fn test_move_source_dock_migration_failed_returns_migration_failed_code() {
    let state = common::setup_test_state().await;
    let old_root = tempfile::tempdir().unwrap();
    let new_root = tempfile::tempdir().unwrap();
    let dock_a = state
        .dock_repo
        .create(
            "dock-a",
            old_root.path().to_str().unwrap(),
            "{owner}/{repo}/{type}/{branch}",
        )
        .await
        .unwrap();
    let dock_b = state
        .dock_repo
        .create(
            "dock-b",
            new_root.path().to_str().unwrap(),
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
        .add_to_dock(&dock_a.id, &repo.id)
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock_b.id, &repo.id)
        .await
        .unwrap();
    let item = create_branch_item(&state, &dock_a.id, &repo.id).await;

    state
        .dock_repo
        .update_migration_state(&dock_a.id, "migration_failed")
        .await
        .unwrap();

    let (status, body) = post_move(
        &state,
        &item.id,
        serde_json::json!({"target_dock_id": dock_b.id, "move_files": true}),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        body["error_code"].as_str().unwrap(),
        "migration_failed",
        "source dock migration_failed must triage as migration_failed, got: {body}"
    );
    assert_eq!(body["error_category"].as_str().unwrap(), "conflict");
}

#[tokio::test]
async fn test_move_target_dock_migration_failed_returns_migration_failed_code() {
    let state = common::setup_test_state().await;
    let old_root = tempfile::tempdir().unwrap();
    let new_root = tempfile::tempdir().unwrap();
    let dock_a = state
        .dock_repo
        .create(
            "dock-a",
            old_root.path().to_str().unwrap(),
            "{owner}/{repo}/{type}/{branch}",
        )
        .await
        .unwrap();
    let dock_b = state
        .dock_repo
        .create(
            "dock-b",
            new_root.path().to_str().unwrap(),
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
        .add_to_dock(&dock_a.id, &repo.id)
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock_b.id, &repo.id)
        .await
        .unwrap();
    let item = create_branch_item(&state, &dock_a.id, &repo.id).await;

    state
        .dock_repo
        .update_migration_state(&dock_b.id, "migration_failed")
        .await
        .unwrap();

    let (status, body) = post_move(
        &state,
        &item.id,
        serde_json::json!({"target_dock_id": dock_b.id, "move_files": true}),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        body["error_code"].as_str().unwrap(),
        "migration_failed",
        "target dock migration_failed must triage as migration_failed, got: {body}"
    );
}

#[tokio::test]
async fn test_move_running_item_returns_sync_running_code() {
    let state = common::setup_test_state_with_token_repo(Arc::new(StallingTokenRepo)).await;
    let items = state
        .sync_item_repo
        .list(ItemFilter::default())
        .await
        .unwrap();
    let item_id = items[0].id.clone();
    let target_dock = state
        .dock_repo
        .create("move-target-dock", "C:/tmp/move-target", "flat")
        .await
        .unwrap();

    // The running map is populated synchronously when a preview submission
    // is accepted, so the item is guaranteed to be running here.
    let preview_status = post_preview(&state, &item_id).await;
    assert_eq!(preview_status, StatusCode::ACCEPTED);
    assert!(
        state.task_manager.is_item_running(&item_id).await,
        "the submitted preview task must still be running"
    );

    let (status, body) = post_move(
        &state,
        &item_id,
        serde_json::json!({"target_dock_id": target_dock.id, "move_files": true}),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        body["error_code"].as_str().unwrap(),
        "sync_running",
        "a running sync must triage as sync_running, got: {body}"
    );
}

#[tokio::test]
async fn test_move_files_existing_target_path_returns_path_exists_code() {
    let state = common::setup_test_state().await;
    let old_root = tempfile::tempdir().unwrap();
    let new_root = tempfile::tempdir().unwrap();
    let old_root_path = old_root.path().to_str().unwrap().to_string();
    let new_root_path = new_root.path().to_str().unwrap().to_string();
    let dock_a = state
        .dock_repo
        .create("dock-a", &old_root_path, "{owner}/{repo}/{type}/{branch}")
        .await
        .unwrap();
    let dock_b = state
        .dock_repo
        .create("dock-b", &new_root_path, "{owner}/{repo}/{type}/{branch}")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/test/test.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock_a.id, &repo.id)
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock_b.id, &repo.id)
        .await
        .unwrap();
    let item = create_branch_item(&state, &dock_a.id, &repo.id).await;

    let new_path = item_dir(&new_root_path);
    std::fs::create_dir_all(&new_path).unwrap();
    std::fs::write(new_path.join("marker.txt"), "stale").unwrap();

    // Without overwrite a file-placing move (move_files=true) must keep
    // refusing an existing target; config-only re-points are exempt.
    let (status, body) = post_move(
        &state,
        &item.id,
        serde_json::json!({"target_dock_id": dock_b.id, "move_files": true}),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        body["error_code"].as_str().unwrap(),
        "path_exists",
        "an existing target path must triage as path_exists, got: {body}"
    );
    assert!(
        body["error"].as_str().unwrap().contains("already exists"),
        "the message keeps the human-readable path context"
    );
}

#[tokio::test]
async fn test_move_config_only_to_occupied_target_path_succeeds() {
    let state = common::setup_test_state().await;
    let old_root = tempfile::tempdir().unwrap();
    let new_root = tempfile::tempdir().unwrap();
    let old_root_path = old_root.path().to_str().unwrap().to_string();
    let new_root_path = new_root.path().to_str().unwrap().to_string();
    let dock_a = state
        .dock_repo
        .create("dock-a", &old_root_path, "{owner}/{repo}/{type}/{branch}")
        .await
        .unwrap();
    let dock_b = state
        .dock_repo
        .create("dock-b", &new_root_path, "{owner}/{repo}/{type}/{branch}")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/test/test.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock_a.id, &repo.id)
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock_b.id, &repo.id)
        .await
        .unwrap();
    let item = create_branch_item(&state, &dock_a.id, &repo.id).await;

    let old_path = item_dir(&old_root_path);
    std::fs::create_dir_all(&old_path).unwrap();
    std::fs::write(old_path.join("file.txt"), "source-content").unwrap();

    // The target path is already occupied by pre-staged files. A config-only
    // move (move_files=false) never touches the filesystem, so re-pointing
    // the item must be accepted without overwrite consent.
    let new_path = item_dir(&new_root_path);
    std::fs::create_dir_all(&new_path).unwrap();
    std::fs::write(new_path.join("file.txt"), "pre-staged-content").unwrap();

    let (status, body) = post_move(
        &state,
        &item.id,
        serde_json::json!({"target_dock_id": dock_b.id, "move_files": false}),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(body["status"].as_str().unwrap(), "accepted");

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    loop {
        let current = state.sync_item_repo.get(&item.id).await.unwrap().unwrap();
        if current.dock_id == dock_b.id {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "move task did not move the item to the target dock in time"
        );
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }

    assert_eq!(
        std::fs::read_to_string(new_path.join("file.txt")).unwrap(),
        "pre-staged-content",
        "config-only move must leave pre-staged target files untouched"
    );
    assert!(
        old_path.join("file.txt").exists(),
        "config-only move must leave the source tree in place"
    );
}

#[tokio::test]
async fn test_move_cross_dock_conflict_returns_cross_dock_code_even_with_overwrite() {
    let state = common::setup_test_state().await;
    let shared_root = tempfile::tempdir().unwrap();
    let shared_root_path = shared_root.path().to_str().unwrap().to_string();
    let dock_a = state
        .dock_repo
        .create(
            "dock-a",
            &shared_root_path,
            "{owner}/{repo}/{type}/{branch}",
        )
        .await
        .unwrap();
    let dock_b = state
        .dock_repo
        .create(
            "dock-b",
            &shared_root_path,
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
        .add_to_dock(&dock_a.id, &repo.id)
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock_b.id, &repo.id)
        .await
        .unwrap();
    let item_a = create_branch_item(&state, &dock_a.id, &repo.id).await;
    let _item_b = create_branch_item(&state, &dock_b.id, &repo.id).await;

    // Both items resolve to the same path and nothing exists on disk, so
    // the path_exists guard cannot fire: the 409 must be the cross-dock
    // conflict itself, and overwrite must not bypass it.
    let (status, body) = post_move(
        &state,
        &item_a.id,
        serde_json::json!({
            "target_dock_id": dock_b.id,
            "move_files": true,
            "overwrite": true
        }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        body["error_code"].as_str().unwrap(),
        "cross_dock",
        "cross-dock overlap must triage as cross_dock, got: {body}"
    );
    assert!(
        body["error"]
            .as_str()
            .unwrap()
            .contains("Cross-dock path conflict"),
        "the message keeps the cross-dock context"
    );
}

#[tokio::test]
async fn test_move_overwrite_replaces_existing_target_files() {
    let state = common::setup_test_state().await;
    let old_root = tempfile::tempdir().unwrap();
    let new_root = tempfile::tempdir().unwrap();
    let old_root_path = old_root.path().to_str().unwrap().to_string();
    let new_root_path = new_root.path().to_str().unwrap().to_string();
    let dock_a = state
        .dock_repo
        .create("dock-a", &old_root_path, "{owner}/{repo}/{type}/{branch}")
        .await
        .unwrap();
    let dock_b = state
        .dock_repo
        .create("dock-b", &new_root_path, "{owner}/{repo}/{type}/{branch}")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/test/test.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock_a.id, &repo.id)
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock_b.id, &repo.id)
        .await
        .unwrap();
    let item = create_branch_item(&state, &dock_a.id, &repo.id).await;

    let old_path = item_dir(&old_root_path);
    std::fs::create_dir_all(&old_path).unwrap();
    std::fs::write(old_path.join("file.txt"), "source-content").unwrap();

    let new_path = item_dir(&new_root_path);
    std::fs::create_dir_all(&new_path).unwrap();
    std::fs::write(new_path.join("file.txt"), "stale-target-content").unwrap();

    let (status, body) = post_move(
        &state,
        &item.id,
        serde_json::json!({
            "target_dock_id": dock_b.id,
            "move_files": true,
            "overwrite": true
        }),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(body["status"].as_str().unwrap(), "accepted");

    // The move task moves the files before flipping the DB dock_id, so
    // waiting on the dock_id also guarantees the file replacement settled.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    loop {
        let current = state.sync_item_repo.get(&item.id).await.unwrap().unwrap();
        if current.dock_id == dock_b.id {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "move task did not move the item to the target dock in time"
        );
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }

    assert_eq!(
        std::fs::read_to_string(new_path.join("file.txt")).unwrap(),
        "source-content",
        "overwrite must really replace the stale target file (no 409 loop)"
    );
    assert!(
        !old_path.exists(),
        "the source tree must be removed after the overwrite move"
    );
}
