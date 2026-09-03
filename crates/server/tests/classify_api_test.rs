use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::SqliteRepository;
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

    let dock = DockRepository::create(&db, "test-dock", "C:/tmp/test", "flat")
        .await
        .unwrap();
    let repo = GitRepoRepository::create(&db, "https://github.com/test/test.git")
        .await
        .unwrap();
    GitRepoRepository::add_to_dock(&db, &dock.id, &repo.id)
        .await
        .unwrap();

    let _item = SyncItemRepository::create(
        &db,
        repoharbor_core::models::NewSyncItem {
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

    let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(repoharbor_core::models::Settings::default()));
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
#[ignore]
async fn test_classify_normal() {
    let state = setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/releases/classify")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"owner":"rust-lang","repo":"rust-analyzer"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    assert!(json["assets"].is_array());
    assert!(
        json["assets"].as_array().unwrap().len() > 0,
        "expected at least one asset"
    );
    assert!(json["summary"]["platforms"].is_array());
    assert!(json["summary"]["architectures"].is_array());

    let first_asset = &json["assets"][0];
    assert!(
        first_asset["name"].is_string(),
        "first asset name should be a string"
    );
}

#[tokio::test]
#[ignore]
async fn test_classify_not_found() {
    let state = setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/releases/classify")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"owner":"nonexistent-user-99999","repo":"nonexistent-repo-99999"})
                .to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    assert_eq!(json["category"].as_str().unwrap(), "not_found");
}

#[tokio::test]
#[ignore]
async fn test_classify_no_releases() {
    let state = setup_test_state().await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri("/api/releases/classify")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"owner":"torvalds","repo":"linux"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    assert_eq!(json["assets"].as_array().unwrap().len(), 0);
    assert_eq!(json["summary"]["platforms"].as_array().unwrap().len(), 0);
    assert_eq!(
        json["summary"]["architectures"].as_array().unwrap().len(),
        0
    );
}
