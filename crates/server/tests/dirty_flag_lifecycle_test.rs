use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformTokenRepo, SettingsRepo,
    StorageSnapshotRepo, StorageStatsCacheRepo, SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::models::*;
use repoharbor_core::paths;
use repoharbor_core::platform::{github::GitHubPlatform, gitlab::GitLabPlatform, PlatformRegistry};
use repoharbor_core::repository::{
    ConfigRepository, DestinationRepository, DockRepository, GitRepoRepository,
    PlatformTokenRepository, SettingsRepository, StorageSnapshotRepository,
    StorageStatsCacheRepository, SyncItemRepository, SyncTaskRepository,
};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use sea_orm::{ConnectionTrait, Database};
use sea_orm_migration::MigratorTrait;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use tower::ServiceExt;

async fn setup_test_state() -> Arc<AppState> {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    let db_conn = Database::connect(&format!("sqlite://{}?mode=rwc", path))
        .await
        .unwrap();
    db_conn
        .execute_unprepared("PRAGMA journal_mode=WAL")
        .await
        .unwrap();
    Migrator::up(&db_conn, None).await.unwrap();

    let dock_repo: Arc<dyn DockRepository> = Arc::new(DockRepo::new(db_conn.clone()));
    let git_repo: Arc<dyn GitRepoRepository> = Arc::new(GitRepoRepo::new(db_conn.clone()));
    let sync_item_repo: Arc<dyn SyncItemRepository> = Arc::new(SyncItemRepo::new(db_conn.clone()));
    let sync_task_repo: Arc<dyn SyncTaskRepository> = Arc::new(SyncTaskRepo::new(db_conn.clone()));
    let config_repo: Arc<dyn ConfigRepository> = Arc::new(ConfigRepo::new(db_conn.clone()));
    let destination_repo: Arc<dyn DestinationRepository> =
        Arc::new(DestinationRepo::new(db_conn.clone()));
    let settings_repo: Arc<dyn SettingsRepository> = Arc::new(SettingsRepo::new(db_conn.clone()));
    let platform_token_repo: Arc<dyn PlatformTokenRepository> =
        Arc::new(PlatformTokenRepo::new(db_conn.clone()));
    let storage_snapshot_repo: Arc<dyn StorageSnapshotRepository> =
        Arc::new(StorageSnapshotRepo::new(db_conn.clone()));
    let storage_stats_cache_repo: Arc<dyn StorageStatsCacheRepository> =
        Arc::new(StorageStatsCacheRepo::new(db_conn.clone()));

    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let task_manager: Arc<dyn repoharbor_core::task_manager::TaskManager> =
        Arc::new(repoharbor_core::task_manager::InMemoryTaskManager::new(
            sync_item_repo.clone(),
            sync_task_repo.clone(),
            dock_repo.clone(),
            git_repo.clone(),
            cache_dir.clone(),
            settings.clone(),
            preview_cache.clone(),
            4,
            dock_migration_locks.clone(),
            repoharbor_core::quota::QuotaTracker::new(),
            platform_token_repo.clone(),
        ));

    Arc::new(AppState {
        dock_repo,
        git_repo,
        sync_item_repo,
        sync_task_repo,
        config_repo,
        destination_repo,
        settings_repo,
        storage_snapshot_repo,
        storage_stats_cache_repo,
        preview_cache,
        settings,
        cache_dir,
        data_dir: std::path::PathBuf::from("/tmp/test_data"),
        snapshot_in_progress: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_snapshot_at: Arc::new(std::sync::Mutex::new(None)),
        scheduler_enabled: Arc::new(RwLock::new(true)),
        task_manager,
        dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
        quota_tracker: repoharbor_core::quota::QuotaTracker::new(),
        platform_quota: repoharbor_core::quota::PlatformQuotaTracker::new(),
        platform_registry: {
            let mut r = PlatformRegistry::new();
            r.register(Box::new(GitHubPlatform));
            r.register(Box::new(GitLabPlatform::new()));
            Arc::new(r)
        },
        platform_token_repo,
        gitlab_instances: vec![],
    })
}

async fn setup_item_with_mirror(state: &Arc<AppState>, mirror: bool) -> (String, String) {
    let dock_root = tempfile::tempdir().unwrap().keep();
    let dock_root_str = dock_root.to_str().unwrap();

    let dock = state
        .dock_repo
        .create("test-dock", dock_root_str, "{owner}/{repo}/{branch}")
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

    let item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "branch".to_string(),
            branch: "main".to_string(),
            source_path: "".to_string(),
            mirror,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
        })
        .await
        .unwrap();

    (item.id, dock.id)
}

async fn get_item(state: &Arc<AppState>, item_id: &str) -> SyncItem {
    state.sync_item_repo.get(item_id).await.unwrap().unwrap()
}

#[tokio::test]
async fn test_config_preview_branch_change() {
    let state = setup_test_state().await;
    let (item_id, _) = setup_item_with_mirror(&state, true).await;
    let app = routes::create_router(state);

    let req = Request::builder()
        .method("POST")
        .uri(&format!("/api/sync-items/{}/config-preview", item_id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"branch": "develop"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();

    assert_eq!(json["has_impact"].as_bool().unwrap(), true);
    assert_eq!(json["path_changed"].as_bool().unwrap(), true);
    assert_eq!(json["change_type"].as_str().unwrap(), "path_change");
    let fields = json["dangerous_fields_changed"].as_array().unwrap();
    assert!(fields.iter().any(|f| f.as_str().unwrap() == "branch"));
    assert!(json["orphan_path"].as_str().is_some());
}

#[tokio::test]
async fn test_update_item_marks_dirty_on_branch_change() {
    let state = setup_test_state().await;
    let (item_id, _) = setup_item_with_mirror(&state, true).await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PATCH")
        .uri(&format!("/api/sync-items/{}", item_id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"branch": "develop"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["branch"].as_str().unwrap(), "develop");

    let item = get_item(&state, &item_id).await;
    assert_eq!(item.branch, "develop");
    assert_eq!(item.dirty, true);
}

#[tokio::test]
async fn test_update_item_non_dangerous_no_dirty() {
    let state = setup_test_state().await;
    let (item_id, _) = setup_item_with_mirror(&state, true).await;
    let app = routes::create_router(state.clone());

    let req = Request::builder()
        .method("PATCH")
        .uri(&format!("/api/sync-items/{}", item_id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"sync_frequency": "hourly"}).to_string(),
        ))
        .unwrap();

    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    let item = get_item(&state, &item_id).await;
    assert_eq!(item.sync_frequency.as_deref(), Some("hourly"));
    assert_eq!(item.dirty, false);
}

/// Waits until Phase 0 (dirty cleanup) has completed.
/// Phase 0 is the first thing execute_sync_phases runs, before any git operations.
/// We subscribe BEFORE submit to avoid missing events, then wait for the
/// "clone" PhaseChange event (Phase 1 start) or TaskCompleted.
/// Falls back to a 2-second sleep if no events are received.
async fn wait_for_phase0(
    rx: &mut tokio::sync::broadcast::Receiver<repoharbor_core::task_manager::TaskEvent>,
    task_id: &str,
) {
    let deadline = tokio::time::Instant::now() + tokio::time::Duration::from_secs(5);
    loop {
        match tokio::time::timeout_at(deadline, rx.recv()).await {
            Ok(Ok(event)) => {
                if event.task_id() != task_id {
                    continue;
                }
                match &event {
                    repoharbor_core::task_manager::TaskEvent::PhaseChange { phase, .. }
                        if phase == "clone" =>
                    {
                        return;
                    }
                    repoharbor_core::task_manager::TaskEvent::TaskCompleted { .. } => return,
                    _ => continue,
                }
            }
            Ok(Err(_)) => continue,
            Err(_) => {
                tokio::time::sleep(tokio::time::Duration::from_secs(2)).await;
                return;
            }
        }
    }
}

async fn create_dest_path(state: &Arc<AppState>, item: &SyncItem) -> std::path::PathBuf {
    let dock = state.dock_repo.get(&item.dock_id).await.unwrap().unwrap();
    let repo = state.git_repo.get(&item.repo_id).await.unwrap().unwrap();
    paths::resolve_dest_path(&dock, &repo, &item)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn test_dirty_mirror_cleanup_via_submit_clears_dirty_and_deletes_path() {
    let state = setup_test_state().await;
    let (item_id, _) = setup_item_with_mirror(&state, true).await;

    let item = get_item(&state, &item_id).await;
    let dest_path = create_dest_path(&state, &item).await;
    std::fs::create_dir_all(&dest_path).unwrap();
    std::fs::write(dest_path.join("file.txt"), "content").unwrap();
    assert!(dest_path.exists());

    state
        .sync_item_repo
        .mark_dirty(&item_id, Some(dest_path.to_string_lossy().to_string()))
        .await
        .unwrap();

    let item = get_item(&state, &item_id).await;
    assert_eq!(item.dirty, true);
    assert_eq!(item.mirror, true);

    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit(
            item_id.clone(),
            repoharbor_core::task_manager::TaskSource::Manual,
        )
        .await
        .unwrap();
    wait_for_phase0(&mut rx, &task_id).await;

    let item_after = get_item(&state, &item_id).await;
    assert_eq!(
        item_after.dirty, false,
        "dirty should be cleared after successful cleanup"
    );
    assert!(
        !dest_path.exists(),
        "dest path should be deleted by cleanup"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn test_dirty_non_mirror_via_submit_keeps_dirty() {
    let state = setup_test_state().await;
    let (item_id, _) = setup_item_with_mirror(&state, false).await;

    state
        .sync_item_repo
        .mark_dirty(&item_id, None)
        .await
        .unwrap();

    let item = get_item(&state, &item_id).await;
    assert_eq!(item.dirty, true);
    assert_eq!(item.mirror, false);

    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit(
            item_id.clone(),
            repoharbor_core::task_manager::TaskSource::Manual,
        )
        .await
        .unwrap();
    wait_for_phase0(&mut rx, &task_id).await;

    let item_after = get_item(&state, &item_id).await;
    assert_eq!(
        item_after.dirty, true,
        "dirty should remain for non-mirror (KeepDirtyWarn)"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn test_not_dirty_via_submit_no_cleanup() {
    let state = setup_test_state().await;
    let (item_id, _) = setup_item_with_mirror(&state, true).await;

    let item = get_item(&state, &item_id).await;
    assert_eq!(item.dirty, false);

    let dest_path = create_dest_path(&state, &item).await;
    std::fs::create_dir_all(&dest_path).unwrap();
    std::fs::write(dest_path.join("file.txt"), "content").unwrap();
    assert!(dest_path.exists());

    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit(
            item_id.clone(),
            repoharbor_core::task_manager::TaskSource::Manual,
        )
        .await
        .unwrap();
    wait_for_phase0(&mut rx, &task_id).await;

    let item_after = get_item(&state, &item_id).await;
    assert_eq!(item_after.dirty, false, "dirty should remain false");
    assert!(
        dest_path.exists(),
        "path should NOT be deleted when not dirty"
    );

    std::fs::remove_dir_all(&dest_path).ok();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn test_cleanup_failure_via_submit_dirty_remains() {
    let state = setup_test_state().await;
    let (item_id, _) = setup_item_with_mirror(&state, true).await;

    let item = get_item(&state, &item_id).await;
    let dest_path = create_dest_path(&state, &item).await;
    if let Some(parent) = dest_path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(&dest_path, "not a directory").unwrap();
    assert!(dest_path.exists());

    state
        .sync_item_repo
        .mark_dirty(&item_id, Some(dest_path.to_string_lossy().to_string()))
        .await
        .unwrap();

    let item = get_item(&state, &item_id).await;
    assert_eq!(item.dirty, true);
    assert_eq!(item.mirror, true);

    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit(
            item_id.clone(),
            repoharbor_core::task_manager::TaskSource::Manual,
        )
        .await
        .unwrap();
    wait_for_phase0(&mut rx, &task_id).await;

    let item_after = get_item(&state, &item_id).await;
    assert_eq!(
        item_after.dirty, true,
        "dirty should remain when cleanup fails (path is file, not dir)"
    );
    assert!(
        dest_path.exists(),
        "file should still exist after failed cleanup"
    );

    std::fs::remove_file(&dest_path).ok();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn test_complete_flow_preview_update_dirty_cleanup() {
    let state = setup_test_state().await;
    let (item_id, _) = setup_item_with_mirror(&state, true).await;
    let app = routes::create_router(state.clone());

    // Step 1: Preview branch change
    let req = Request::builder()
        .method("POST")
        .uri(&format!("/api/sync-items/{}/config-preview", item_id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"branch": "develop"}).to_string(),
        ))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["has_impact"].as_bool().unwrap(), true);
    assert_eq!(json["path_changed"].as_bool().unwrap(), true);

    // Step 2: Create content at OLD path (branch="main")
    let item_before = get_item(&state, &item_id).await;
    let old_path = create_dest_path(&state, &item_before).await;
    std::fs::create_dir_all(&old_path).unwrap();
    std::fs::write(old_path.join("file.txt"), "content").unwrap();
    assert!(old_path.exists());

    // Step 3: Update item (branch change) — should mark dirty with old_path
    let req = Request::builder()
        .method("PATCH")
        .uri(&format!("/api/sync-items/{}", item_id))
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({"branch": "develop"}).to_string(),
        ))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let item = get_item(&state, &item_id).await;
    assert_eq!(item.branch, "develop");
    assert_eq!(
        item.dirty, true,
        "dirty should be true after dangerous field change"
    );
    assert_eq!(
        item.dirty_old_path,
        Some(old_path.to_string_lossy().to_string())
    );

    // Step 4: Verify NEW path is different and does NOT exist yet
    let new_path = create_dest_path(&state, &item).await;
    assert_ne!(old_path, new_path, "old and new paths should differ");

    // Step 5: Trigger cleanup via task submit (Phase 0 dirty cleanup runs before git clone)
    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit(
            item_id.clone(),
            repoharbor_core::task_manager::TaskSource::Manual,
        )
        .await
        .unwrap();
    wait_for_phase0(&mut rx, &task_id).await;

    // Step 6: Verify OLD path is deleted (orphan cleanup)
    let item_after = get_item(&state, &item_id).await;
    assert_eq!(
        item_after.dirty, false,
        "dirty should be cleared after cleanup"
    );
    assert!(
        !old_path.exists(),
        "OLD path should be deleted by orphan cleanup"
    );
    assert!(
        !new_path.exists(),
        "NEW path should NOT be pre-deleted by cleanup"
    );
}
