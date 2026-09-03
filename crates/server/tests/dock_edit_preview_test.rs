use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::SqliteRepository;
use repoharbor_core::models::*;
use repoharbor_core::repository::{
    DatabaseRepository, DockRepository, GitRepoRepository, SyncItemRepository,
};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use tower::ServiceExt;

async fn setup_test_state() -> Arc<AppState> {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    let db = SqliteRepository::new(&path).await.unwrap();

    let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let task_manager: Arc<dyn repoharbor_core::task_manager::TaskManager> =
        Arc::new(repoharbor_core::task_manager::InMemoryTaskManager::new(
            db_arc.clone(),
            cache_dir.clone(),
            settings.clone(),
            preview_cache.clone(),
            4,
            dock_migration_locks.clone(),
        ));

    Arc::new(AppState {
        db: db_arc,
        preview_cache,
        settings,
        cache_dir,
        scheduler_enabled: Arc::new(RwLock::new(true)),
        task_manager,
        dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
    })
}

#[tokio::test]
async fn test_edit_preview_returns_correct_structure() {
    let state = setup_test_state().await;

    let dock = DockRepository::create(&*state.db, "test-dock", "C:/tmp/old-root", "flat")
        .await
        .unwrap();
    let repo = GitRepoRepository::create(&*state.db, "https://github.com/owner/repo.git")
        .await
        .unwrap();
    GitRepoRepository::add_to_dock(&*state.db, &dock.id, &repo.id)
        .await
        .unwrap();
    SyncItemRepository::create(
        &*state.db,
        NewSyncItem {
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
        },
    )
    .await
    .unwrap();

    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri(&format!("/api/docks/{}/edit-preview", dock.id))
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
    assert_eq!(json["has_running_tasks"].as_bool().unwrap(), false);
    assert!(json["running_item_ids"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn test_edit_preview_custom_path_item() {
    let state = setup_test_state().await;

    let dock = DockRepository::create(
        &*state.db,
        "custom-dock",
        "C:/tmp/dock",
        "{owner}/{repo}/{type}",
    )
    .await
    .unwrap();
    let repo = GitRepoRepository::create(&*state.db, "https://github.com/owner/custom-repo.git")
        .await
        .unwrap();
    GitRepoRepository::add_to_dock(&*state.db, &dock.id, &repo.id)
        .await
        .unwrap();
    SyncItemRepository::create(
        &*state.db,
        NewSyncItem {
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
        },
    )
    .await
    .unwrap();

    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri(&format!("/api/docks/{}/edit-preview", dock.id))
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
    assert_eq!(items[0]["is_custom_path"].as_bool().unwrap(), true);
    assert_eq!(items[0]["has_local_files"].as_bool().unwrap(), false);
}

#[tokio::test]
async fn test_edit_preview_not_found() {
    let state = setup_test_state().await;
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
