mod common;

use common::setup_test_db;
use repoharbor_core::git::{CliGitBackend, GitBackend};
use repoharbor_core::load_monitor::{LoadMonitor, NoopLoadMonitor};
use repoharbor_core::models::{
    ChecksumAction, ChecksumMismatch, NewSyncItem, NewSyncTask, Settings, SyncResult,
};
use repoharbor_core::task_manager::{
    conflict_resolution, is_unresolved_checksum_conflict, record_release_outcome,
    InMemoryTaskManager, TaskError, TaskManager, TaskManagerConfig,
    TASK_STATUS_AWAITING_CONFIRMATION, TASK_STATUS_PARTIAL,
};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;

struct Fixtures {
    dock_id: String,
    item_id: String,
}

async fn make_fixtures(db: &common::TestDb) -> Fixtures {
    let dock_root = tempfile::tempdir().unwrap();
    let dock = db
        .dock_repo
        .create(
            "conflict-dock",
            &dock_root.path().to_string_lossy(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();
    let repo = db
        .git_repo
        .create("https://github.com/test/conflict.git", &[])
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
    Fixtures {
        dock_id: dock.id,
        item_id: item.id,
    }
}

async fn create_running_task(
    db: &common::TestDb,
    fx: &Fixtures,
) -> repoharbor_core::models::SyncTask {
    db.sync_task_repo
        .create(NewSyncTask {
            sync_item_id: fx.item_id.clone(),
            dock_id: Some(fx.dock_id.clone()),
            status: "running".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        })
        .await
        .unwrap()
}

fn mismatch_result(mismatch_count: usize) -> SyncResult {
    SyncResult {
        files_added: 0,
        files_modified: mismatch_count,
        files_deleted: 0,
        checksum_mismatches: (0..mismatch_count)
            .map(|i| ChecksumMismatch {
                path: format!("v1.0/asset-{}.zip", i),
                old_checksum: "old".to_string(),
                new_checksum: "new".to_string(),
            })
            .collect(),
    }
}

async fn drive_awaiting(db: &common::TestDb, fx: &Fixtures) -> repoharbor_core::models::SyncTask {
    let task = create_running_task(db, fx).await;
    record_release_outcome(
        &*db.sync_task_repo,
        &task.id,
        &fx.item_id,
        &mismatch_result(2),
        None,
        chrono::Utc::now(),
    )
    .await
    .unwrap();
    task
}

fn build_manager(db: &common::TestDb) -> InMemoryTaskManager {
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
    let load_monitor: Arc<dyn LoadMonitor> = Arc::new(NoopLoadMonitor);
    let git_backend: Arc<dyn GitBackend> = Arc::new(CliGitBackend::new(None));
    InMemoryTaskManager::new(
        Arc::clone(&db.sync_item_repo),
        Arc::clone(&db.sync_task_repo),
        Arc::clone(&db.dock_repo),
        Arc::clone(&db.git_repo),
        std::env::temp_dir(),
        settings,
        preview_cache,
        TaskManagerConfig::default(),
        dock_migration_locks,
        repoharbor_core::quota::QuotaTracker::new(),
        Arc::clone(&db.platform_token_repo),
        load_monitor,
        Arc::new(AtomicU64::new(0)),
        git_backend,
    )
}

#[tokio::test]
async fn mismatch_without_action_parks_task_in_awaiting_confirmation() {
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let task = create_running_task(&db, &fx).await;

    record_release_outcome(
        &*db.sync_task_repo,
        &task.id,
        &fx.item_id,
        &mismatch_result(2),
        None,
        chrono::Utc::now(),
    )
    .await
    .unwrap();

    let updated = db
        .sync_task_repo
        .get_by_id(&task.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        updated.status, TASK_STATUS_AWAITING_CONFIRMATION,
        "a zero-decision conflict must not be recorded as success (ER-06)"
    );
    assert_eq!(
        updated.error_category.as_deref(),
        Some("checksum_mismatch"),
        "the conflict reason must be carried on the task row"
    );
    assert!(
        updated
            .error_message
            .as_deref()
            .unwrap_or_default()
            .contains("checksum conflict"),
        "conflict detail expected, got: {:?}",
        updated.error_message
    );
    assert_eq!(updated.files_modified, 2, "real file stats are preserved");
    assert!(updated.finished_at.is_some());
}

#[tokio::test]
async fn explicit_overwrite_resolves_awaiting_to_success() {
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let awaiting = drive_awaiting(&db, &fx).await;
    let follow_up = create_running_task(&db, &fx).await;

    record_release_outcome(
        &*db.sync_task_repo,
        &follow_up.id,
        &fx.item_id,
        &mismatch_result(2),
        Some(&ChecksumAction::Overwrite),
        chrono::Utc::now(),
    )
    .await
    .unwrap();

    let resolved = db
        .sync_task_repo
        .get_by_id(&awaiting.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        resolved.status, "success",
        "overwrite decision resolved the conflict"
    );
    assert!(
        resolved.error_message.is_none(),
        "success resolution clears the conflict detail"
    );
    assert_eq!(resolved.error_category, None);

    let action_task = db
        .sync_task_repo
        .get_by_id(&follow_up.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(action_task.status, "success");
}

#[tokio::test]
async fn keep_existing_with_preserved_files_resolves_awaiting_to_partial() {
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let awaiting = drive_awaiting(&db, &fx).await;
    let follow_up = create_running_task(&db, &fx).await;

    record_release_outcome(
        &*db.sync_task_repo,
        &follow_up.id,
        &fx.item_id,
        &mismatch_result(1),
        Some(&ChecksumAction::KeepExisting),
        chrono::Utc::now(),
    )
    .await
    .unwrap();

    let resolved = db
        .sync_task_repo
        .get_by_id(&awaiting.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        resolved.status, TASK_STATUS_PARTIAL,
        "kept local files leave the item diverging from the remote"
    );
    assert!(
        resolved
            .error_message
            .as_deref()
            .unwrap_or_default()
            .contains("kept local version"),
        "partial resolution explains what was kept, got: {:?}",
        resolved.error_message
    );

    let action_task = db
        .sync_task_repo
        .get_by_id(&follow_up.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        action_task.status, "success",
        "the action run itself did what the user asked"
    );
}

#[tokio::test]
async fn clean_run_resolves_awaiting_to_success() {
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let awaiting = drive_awaiting(&db, &fx).await;
    let follow_up = create_running_task(&db, &fx).await;

    record_release_outcome(
        &*db.sync_task_repo,
        &follow_up.id,
        &fx.item_id,
        &SyncResult {
            files_added: 1,
            files_modified: 0,
            files_deleted: 0,
            checksum_mismatches: vec![],
        },
        Some(&ChecksumAction::SkipMismatched),
        chrono::Utc::now(),
    )
    .await
    .unwrap();

    let resolved = db
        .sync_task_repo
        .get_by_id(&awaiting.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        resolved.status, "success",
        "a clean follow-up sync supersedes the conflict"
    );
}

#[tokio::test]
async fn actionless_mismatch_run_keeps_prior_awaiting_open() {
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let first = drive_awaiting(&db, &fx).await;
    let second = create_running_task(&db, &fx).await;

    record_release_outcome(
        &*db.sync_task_repo,
        &second.id,
        &fx.item_id,
        &mismatch_result(1),
        None,
        chrono::Utc::now(),
    )
    .await
    .unwrap();

    let still_awaiting = db
        .sync_task_repo
        .find_awaiting_by_item(&fx.item_id)
        .await
        .unwrap();
    assert_eq!(
        still_awaiting.len(),
        2,
        "both conflict decision points stay open"
    );
    assert!(still_awaiting.iter().any(|t| t.id == first.id));
    assert!(still_awaiting.iter().any(|t| t.id == second.id));
}

#[tokio::test]
async fn cancel_marks_awaiting_task_cancelled() {
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let manager = build_manager(&db);
    let awaiting = drive_awaiting(&db, &fx).await;

    manager.cancel(&awaiting.id).await.unwrap();

    let updated = db
        .sync_task_repo
        .get_by_id(&awaiting.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        updated.status, "cancelled",
        "explicit dialog cancel must not leave the conflict as success/awaiting"
    );
    assert!(
        updated.finished_at.is_some(),
        "the run's own finish time is preserved"
    );
    assert!(
        updated.error_category.is_some(),
        "the conflict reason stays visible on the cancelled record"
    );
}

#[tokio::test]
async fn cancel_keeps_not_found_for_terminal_tasks() {
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let manager = build_manager(&db);
    let task = create_running_task(&db, &fx).await;
    db.sync_task_repo
        .update_task_status(
            &task.id,
            "success",
            Some(&chrono::Utc::now().to_rfc3339()),
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .await
        .unwrap();

    let err = manager.cancel(&task.id).await.unwrap_err();
    assert!(matches!(err, TaskError::NotFound(_)));
    let missing = manager.cancel("no-such-task").await.unwrap_err();
    assert!(matches!(missing, TaskError::NotFound(_)));
}

#[tokio::test]
async fn awaiting_task_is_not_running_and_survives_orphan_scan() {
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let manager = build_manager(&db);
    let awaiting = drive_awaiting(&db, &fx).await;

    assert!(
        !manager.is_item_running(&fx.item_id).await,
        "an awaiting task must not block new syncs of the item"
    );
    assert_eq!(manager.running_count().await, 0);

    let orphaned = db.sync_task_repo.find_orphaned().await.unwrap();
    assert!(
        orphaned.iter().all(|t| t.id != awaiting.id),
        "startup orphan recovery only owns pending/running, not awaiting"
    );
}

#[test]
fn unresolved_conflict_requires_mismatches_without_action() {
    assert!(is_unresolved_checksum_conflict(1, None));
    assert!(!is_unresolved_checksum_conflict(0, None));
    assert!(!is_unresolved_checksum_conflict(
        2,
        Some(&ChecksumAction::Overwrite)
    ));
    assert!(!is_unresolved_checksum_conflict(
        2,
        Some(&ChecksumAction::SkipMismatched)
    ));
}

#[test]
fn conflict_resolution_maps_actions_to_terminal_statuses() {
    let overwrite = conflict_resolution(Some(&ChecksumAction::Overwrite), 2);
    assert_eq!(overwrite.status, "success");
    assert!(overwrite.error_message.is_none());

    let keep = conflict_resolution(Some(&ChecksumAction::KeepExisting), 1);
    assert_eq!(keep.status, TASK_STATUS_PARTIAL);
    assert!(keep.error_message.unwrap().contains("kept local version"));

    let skip_clean = conflict_resolution(Some(&ChecksumAction::SkipMismatched), 0);
    assert_eq!(skip_clean.status, "success");

    let none = conflict_resolution(None, 1);
    assert_eq!(none.status, "success");
}
