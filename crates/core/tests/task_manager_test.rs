mod common;
use common::{commit_file, create_test_git_repo, setup_test_db};
use repoharbor_core::error::DbError;
use repoharbor_core::git::{CliGitBackend, GitBackend};
use repoharbor_core::load_monitor::{LoadMonitor, NoopLoadMonitor};
use repoharbor_core::models::{ChecksumMismatch, NewSyncItem, Settings};
use repoharbor_core::task_manager::{
    InMemoryTaskManager, TaskError, TaskEvent, TaskManager, TaskManagerConfig, TaskSource,
};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, RwLock};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Mutex;

#[test]
fn test_task_source_display() {
    assert_eq!(TaskSource::Manual.to_string(), "manual");
    assert_eq!(TaskSource::Scheduler.to_string(), "scheduler");
}

#[test]
fn test_task_source_from_str() {
    let manual: TaskSource = "manual".parse().unwrap();
    assert!(matches!(manual, TaskSource::Manual));

    let scheduler: TaskSource = "scheduler".parse().unwrap();
    assert!(matches!(scheduler, TaskSource::Scheduler));

    let invalid = "invalid".parse::<TaskSource>();
    assert!(invalid.is_err());
}

#[test]
fn test_task_error_already_running() {
    let err = TaskError::AlreadyRunning("item1".into());
    assert_eq!(format!("{}", err), "item item1 is already running");
}

#[test]
fn test_task_error_not_found() {
    let err = TaskError::NotFound("task123".into());
    assert_eq!(format!("{}", err), "task task123 not found");
}

#[test]
fn test_task_error_to_db_error() {
    let db_err = DbError::from(TaskError::AlreadyRunning("x".into()));
    assert!(matches!(db_err, DbError::Conflict(_)));

    let db_err2 = DbError::from(TaskError::NotFound("y".into()));
    assert!(matches!(db_err2, DbError::NotFound(_)));
}

#[test]
fn test_task_error_dock_migration_to_db_error() {
    let db_err = DbError::from(TaskError::DockMigrationInProgress("dock1".into()));
    assert!(matches!(db_err, DbError::Conflict(_)));
}

#[test]
fn test_task_event_phase_change_serialization() {
    let event = TaskEvent::PhaseChange {
        task_id: "t1".into(),
        dock_id: "dock-1".to_string(),
        item_id: "item-1".to_string(),
        phase: "scanning".into(),
        current: 5,
        total: 10,
    };
    let json = serde_json::to_string(&event).unwrap();
    assert!(json.contains("\"type\":\"phase_change\""));
    assert!(json.contains("\"task_id\":\"t1\""));
    assert!(json.contains("\"phase\":\"scanning\""));
    assert!(json.contains("\"current\":5"));
    assert!(json.contains("\"total\":10"));
}

#[test]
fn test_task_event_task_completed_serialization() {
    let event = TaskEvent::TaskCompleted {
        task_id: "t2".into(),
        dock_id: "dock-1".to_string(),
        item_id: "item-1".to_string(),
        status: "completed".into(),
        duration_secs: 42,
        files_added: Some(10),
        files_modified: Some(3),
        files_deleted: None,
        error: None,
        category: None,
        preview_id: None,
        preview: None,
        checksum_mismatches: None,
    };
    let json = serde_json::to_string(&event).unwrap();
    assert!(json.contains("\"type\":\"task_completed\""));
    assert!(json.contains("\"task_id\":\"t2\""));
    assert!(json.contains("\"status\":\"completed\""));
    assert!(json.contains("\"duration_secs\":42"));
    assert!(json.contains("\"files_added\":10"));
    assert!(json.contains("\"files_deleted\":null"));
}

#[test]
fn test_task_event_task_started_serialization() {
    let event = TaskEvent::TaskStarted {
        task_id: "t3".into(),
        dock_id: "dock-1".to_string(),
        item_id: "item-1".to_string(),
    };
    let json = serde_json::to_string(&event).unwrap();
    assert!(json.contains("\"type\":\"task_started\""));
    assert!(json.contains("\"task_id\":\"t3\""));
    assert!(json.contains("\"dock_id\":\"dock-1\""));
    assert!(json.contains("\"item_id\":\"item-1\""));
}

async fn setup_manager(max_concurrent: usize) -> InMemoryTaskManager {
    let db = setup_test_db().await;
    let cache_dir_tmp = tempfile::tempdir().unwrap();
    let cache_dir = cache_dir_tmp.path().to_path_buf();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
    let last_activity_at = Arc::new(AtomicU64::new(0));
    let load_monitor: Arc<dyn LoadMonitor> = Arc::new(NoopLoadMonitor);
    let git_backend: Arc<dyn GitBackend> = Arc::new(CliGitBackend::new(None));
    InMemoryTaskManager::new(
        Arc::clone(&db.sync_item_repo),
        Arc::clone(&db.sync_task_repo),
        Arc::clone(&db.dock_repo),
        Arc::clone(&db.git_repo),
        cache_dir,
        settings,
        preview_cache,
        TaskManagerConfig {
            max_concurrent_syncs: max_concurrent,
            ..Default::default()
        },
        dock_migration_locks,
        repoharbor_core::quota::QuotaTracker::new(),
        Arc::clone(&db.platform_token_repo),
        load_monitor,
        last_activity_at,
        git_backend,
    )
}

#[tokio::test]
async fn test_task_manager_new() {
    let manager = setup_manager(4).await;
    assert_eq!(manager.available_permits(), 4);
}

#[tokio::test]
async fn test_task_manager_running_count_zero() {
    let manager = setup_manager(4).await;
    assert_eq!(manager.running_count().await, 0);
}

#[tokio::test]
async fn test_task_manager_is_item_running_false() {
    let manager = setup_manager(4).await;
    assert!(!manager.is_item_running("nonexistent").await);
}

#[tokio::test]
async fn test_task_manager_subscribe() {
    let manager = setup_manager(4).await;
    let _rx = manager.subscribe();
}

#[tokio::test]
async fn test_task_manager_submit_not_found() {
    let manager = setup_manager(4).await;
    let result = manager
        .submit("nonexistent-item-id".to_string(), TaskSource::Manual)
        .await;
    assert!(matches!(result, Err(TaskError::NotFound(_))));
}

#[test]
fn test_task_completed_has_checksum_mismatches_field() {
    let mismatch = ChecksumMismatch {
        path: "v1.0/file.tar.gz".to_string(),
        old_checksum: "aaa".to_string(),
        new_checksum: "bbb".to_string(),
    };
    let event = TaskEvent::TaskCompleted {
        task_id: "t3".into(),
        dock_id: "dock-1".to_string(),
        item_id: "item-1".to_string(),
        status: "success".into(),
        duration_secs: 5,
        files_added: Some(1),
        files_modified: None,
        files_deleted: None,
        error: None,
        category: None,
        preview_id: None,
        preview: None,
        checksum_mismatches: Some(vec![mismatch]),
    };
    let json = serde_json::to_string(&event).unwrap();
    assert!(json.contains("checksum_mismatches"));
    assert!(json.contains("v1.0/file.tar.gz"));
}

#[test]
fn test_task_completed_checksum_mismatches_none_serializes_null() {
    let event = TaskEvent::TaskCompleted {
        task_id: "t4".into(),
        dock_id: "dock-1".to_string(),
        item_id: "item-1".to_string(),
        status: "success".into(),
        duration_secs: 0,
        files_added: None,
        files_modified: None,
        files_deleted: None,
        error: None,
        category: None,
        preview_id: None,
        preview: None,
        checksum_mismatches: None,
    };
    let json = serde_json::to_string(&event).unwrap();
    assert!(json.contains("\"checksum_mismatches\":null"));
}

#[test]
fn test_settings_default_scheduled_checksum_action_is_skip_mismatched() {
    let settings = Settings::default();
    assert_eq!(
        settings.scheduled_checksum_action.as_deref(),
        Some("skip_mismatched")
    );
}

#[tokio::test]
async fn test_storage_size_updated_after_sync_success() {
    let db = setup_test_db().await;
    let cache_dir_tmp = tempfile::tempdir().unwrap();
    let cache_dir = cache_dir_tmp.path().to_path_buf();
    let dock_root_tmp = tempfile::tempdir().unwrap();
    let dock_root = dock_root_tmp.path().to_path_buf();

    // Create a source git repo with some files
    let source_repo = create_test_git_repo();
    commit_file(source_repo.path(), "file1.txt", "hello world");
    commit_file(source_repo.path(), "file2.txt", "another file");
    let repo_url = source_repo.path().to_string_lossy().to_string();

    // Create dock
    let dock = db
        .dock_repo
        .create("test-dock", &dock_root.to_string_lossy(), "{owner}/{repo}")
        .await
        .unwrap();

    // Create git repo record
    let git_repo = db.git_repo.create(&repo_url, &[]).await.unwrap();

    // Create sync item
    let item = db
        .sync_item_repo
        .create(repoharbor_core::models::NewSyncItem {
            repo_id: git_repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "repo".to_string(),
            branch: String::new(),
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
        .unwrap();

    // Set up task manager
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
    let last_activity_at = Arc::new(AtomicU64::new(0));
    let load_monitor: Arc<dyn LoadMonitor> = Arc::new(NoopLoadMonitor);
    let git_backend: Arc<dyn GitBackend> = Arc::new(CliGitBackend::new(None));
    let manager = InMemoryTaskManager::new(
        Arc::clone(&db.sync_item_repo),
        Arc::clone(&db.sync_task_repo),
        Arc::clone(&db.dock_repo),
        Arc::clone(&db.git_repo),
        cache_dir,
        settings,
        preview_cache,
        TaskManagerConfig {
            max_concurrent_syncs: 2,
            ..Default::default()
        },
        dock_migration_locks,
        repoharbor_core::quota::QuotaTracker::new(),
        Arc::clone(&db.platform_token_repo),
        load_monitor,
        last_activity_at,
        git_backend,
    );

    // Submit sync task
    let _task_id = manager
        .submit(item.id.clone(), TaskSource::Manual)
        .await
        .expect("submit should succeed");

    // Poll for completion (up to 10 seconds)
    let mut waited = 0u64;
    loop {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        waited += 50;
        if waited > 10_000 {
            panic!("sync did not complete within 10 seconds");
        }
        let updated = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
        if updated.current_state == "idle" || updated.current_state == "error" {
            break;
        }
    }

    // Verify storage_size was updated
    let updated = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert_eq!(
        updated.last_status.as_deref(),
        Some("success"),
        "sync should have succeeded"
    );
    assert!(
        updated.storage_size > 0,
        "storage_size should be > 0 after successful sync, got {}",
        updated.storage_size
    );
}

async fn wait_for_task_completed(
    rx: &mut tokio::sync::broadcast::Receiver<TaskEvent>,
    task_id: &str,
    timeout_secs: u64,
) -> TaskEvent {
    let deadline = tokio::time::Instant::now() + tokio::time::Duration::from_secs(timeout_secs);
    loop {
        match tokio::time::timeout_at(deadline, rx.recv()).await {
            Ok(Ok(event)) => {
                if event.task_id() == task_id && matches!(event, TaskEvent::TaskCompleted { .. }) {
                    return event;
                }
            }
            Ok(Err(tokio::sync::broadcast::error::RecvError::Lagged(_))) => continue,
            Ok(Err(tokio::sync::broadcast::error::RecvError::Closed)) => {
                panic!("broadcast channel closed before TaskCompleted for task {task_id}");
            }
            Err(_) => panic!("timeout waiting for TaskCompleted event for task {task_id}"),
        }
    }
}

/// reqwest clients honor HTTP(S)_PROXY/ALL_PROXY by default. Tests that talk
/// to a loopback mock must never be routed through a corporate proxy, so make
/// sure NO_PROXY covers loopback for this test process.
fn ensure_no_proxy_covers_loopback() {
    let loopback = "127.0.0.1,localhost,::1";
    let current = std::env::var("NO_PROXY").unwrap_or_default();
    if current.is_empty() {
        std::env::set_var("NO_PROXY", loopback);
    } else if !current.contains("127.0.0.1") {
        std::env::set_var("NO_PROXY", format!("{current},{loopback}"));
    }
}

/// Minimal loopback stand-in for the GitHub REST API used by the release sync
/// pipeline: `GET /repos/{owner}/{repo}/releases` lists one release whose
/// asset's `browser_download_url` points back at this server, and
/// `GET /releases/download/{tag}/{asset}` serves the given bytes. Returns the
/// server's base URL. The release worker reaches it because
/// `create_platform("github", Some(base_url))` reroutes the GitHub API root.
async fn spawn_github_release_mock(asset_bytes: Vec<u8>) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("failed to bind mock listener");
    let addr = listener
        .local_addr()
        .expect("failed to read mock listener address");
    let base = format!("http://{addr}");

    let releases_json = serde_json::json!([{
        "tag_name": "v1.0.0",
        "name": "v1.0.0",
        "assets": [{
            "name": "artifact.bin",
            "browser_download_url": format!("{base}/releases/download/v1.0.0/artifact.bin"),
            "size": asset_bytes.len(),
        }],
        "published_at": "2026-12-01T00:00:00Z",
    }])
    .to_string();

    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let json = releases_json.clone();
            let bytes = asset_bytes.clone();
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 1024];
                loop {
                    match socket.read(&mut chunk).await {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            buf.extend_from_slice(&chunk[..n]);
                            if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                                break;
                            }
                        }
                    }
                }
                let request = String::from_utf8_lossy(&buf);
                let response = if request.starts_with("GET /repos/") {
                    let mut resp =
                        format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", json.len())
                            .into_bytes();
                    resp.extend_from_slice(json.as_bytes());
                    resp
                } else if request.starts_with("GET /releases/download/") {
                    let mut resp =
                        format!("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", bytes.len())
                            .into_bytes();
                    resp.extend_from_slice(&bytes);
                    resp
                } else {
                    "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                        .as_bytes()
                        .to_vec()
                };
                let _ = socket.write_all(&response).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    base
}

#[tokio::test]
async fn test_source_sync_does_not_update_dock_path_size() {
    let db = setup_test_db().await;
    let cache_dir_tmp = tempfile::tempdir().unwrap();
    let cache_dir = cache_dir_tmp.path().to_path_buf();
    let dock_root_tmp = tempfile::tempdir().unwrap();
    let dock_root = dock_root_tmp.path().to_path_buf();

    // Real temp git repository as the sync source.
    let source_repo = create_test_git_repo();
    commit_file(source_repo.path(), "file1.txt", "hello world");
    commit_file(source_repo.path(), "file2.txt", "another file");
    let repo_url = source_repo.path().to_string_lossy().to_string();

    let dock = db
        .dock_repo
        .create("test-dock", &dock_root.to_string_lossy(), "{owner}/{repo}")
        .await
        .unwrap();
    let git_repo = db.git_repo.create(&repo_url, &[]).await.unwrap();
    let item = db
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: git_repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "repo".to_string(),
            branch: String::new(),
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
        .unwrap();

    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
    let last_activity_at = Arc::new(AtomicU64::new(0));
    let load_monitor: Arc<dyn LoadMonitor> = Arc::new(NoopLoadMonitor);
    let git_backend: Arc<dyn GitBackend> = Arc::new(CliGitBackend::new(None));
    let manager = InMemoryTaskManager::new(
        Arc::clone(&db.sync_item_repo),
        Arc::clone(&db.sync_task_repo),
        Arc::clone(&db.dock_repo),
        Arc::clone(&db.git_repo),
        cache_dir,
        settings,
        preview_cache,
        TaskManagerConfig {
            max_concurrent_syncs: 2,
            ..Default::default()
        },
        dock_migration_locks,
        repoharbor_core::quota::QuotaTracker::new(),
        Arc::clone(&db.platform_token_repo),
        load_monitor,
        last_activity_at,
        git_backend,
    );

    let mut rx = manager.subscribe();
    let task_id = manager
        .submit(item.id.clone(), TaskSource::Manual)
        .await
        .expect("submit should succeed");
    let event = wait_for_task_completed(&mut rx, &task_id, 30).await;
    match event {
        TaskEvent::TaskCompleted { status, .. } => {
            assert_eq!(status, "success", "source sync should succeed");
        }
        _ => unreachable!(),
    }

    // The item's own size is measured and recorded...
    let updated = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(
        updated.storage_size > 0,
        "storage_size should be > 0 after successful sync, got {}",
        updated.storage_size
    );

    // ...but the sync must not rewrite the dock's columns anymore.
    let dock_after = db.dock_repo.get(&dock.id).await.unwrap().unwrap();
    assert_eq!(
        dock_after.path_size, None,
        "sync must not write dock path_size"
    );
    assert_eq!(
        dock_after.path_files_count, None,
        "sync must not write dock path_files_count"
    );
}

#[tokio::test]
async fn test_release_sync_records_storage_size() {
    ensure_no_proxy_covers_loopback();

    let db = setup_test_db().await;
    let asset_bytes = b"repoharbor-release-size-test-payload".to_vec();
    let mock_base = spawn_github_release_mock(asset_bytes).await;

    let dock_root_tmp = tempfile::tempdir().unwrap();
    let dock = db
        .dock_repo
        .create(
            "release-size-dock",
            &dock_root_tmp.path().to_string_lossy(),
            "{owner}/{repo}/{type}",
        )
        .await
        .unwrap();
    // Host-based platform detection cannot recognize the mock host, so the
    // repo is created with platform "unknown" and corrected explicitly; the
    // release worker then derives api base = mock_base from the repo URL.
    let repo = db
        .git_repo
        .create(&format!("{mock_base}/test/test.git"), &[])
        .await
        .unwrap();
    db.git_repo
        .update_platform(&repo.id, "github")
        .await
        .unwrap();
    let item = db
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "release".to_string(),
            branch: String::new(),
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
        .unwrap();

    let cache_dir_tmp = tempfile::tempdir().unwrap();
    let cache_dir = cache_dir_tmp.path().to_path_buf();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
    let last_activity_at = Arc::new(AtomicU64::new(0));
    let load_monitor: Arc<dyn LoadMonitor> = Arc::new(NoopLoadMonitor);
    let git_backend: Arc<dyn GitBackend> = Arc::new(CliGitBackend::new(None));
    let manager = InMemoryTaskManager::new(
        Arc::clone(&db.sync_item_repo),
        Arc::clone(&db.sync_task_repo),
        Arc::clone(&db.dock_repo),
        Arc::clone(&db.git_repo),
        cache_dir,
        settings,
        preview_cache,
        TaskManagerConfig {
            max_concurrent_syncs: 2,
            ..Default::default()
        },
        dock_migration_locks,
        repoharbor_core::quota::QuotaTracker::new(),
        Arc::clone(&db.platform_token_repo),
        load_monitor,
        last_activity_at,
        git_backend,
    );

    let mut rx = manager.subscribe();
    let task_id = manager
        .submit_release(item.id.clone(), TaskSource::Manual, None, None)
        .await
        .expect("submit_release should succeed");
    let event = wait_for_task_completed(&mut rx, &task_id, 30).await;
    match event {
        TaskEvent::TaskCompleted { status, .. } => {
            assert_eq!(
                status, "success",
                "release sync against the local mock must succeed"
            );
        }
        _ => unreachable!(),
    }

    let updated = db.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert!(
        updated.storage_size > 0,
        "release storage_size should be > 0 after successful sync, got {}",
        updated.storage_size
    );
}
