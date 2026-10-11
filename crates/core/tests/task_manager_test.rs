mod common;
use common::{commit_file, create_test_git_repo, setup_test_db};
use repoharbor_core::error::DbError;
use repoharbor_core::git::{CliGitBackend, GitBackend};
use repoharbor_core::load_monitor::{LoadMonitor, NoopLoadMonitor};
use repoharbor_core::models::{ChecksumMismatch, Settings};
use repoharbor_core::task_manager::{
    InMemoryTaskManager, TaskError, TaskEvent, TaskManager, TaskManagerConfig, TaskSource,
};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, RwLock};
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
