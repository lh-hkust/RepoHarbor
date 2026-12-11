//! Terminal-state behaviour of the task manager (T19, FB-23 / ER-23): a
//! worker panic must leave the item syncable again, the decision on a parked
//! `awaiting_confirmation` task must announce how that task settled, and
//! dismissing a parked task must announce its cancellation.

mod common;

use common::setup_test_db;
use repoharbor_core::error::DbError;
use repoharbor_core::git::{CliGitBackend, GitBackend};
use repoharbor_core::load_monitor::{LoadMonitor, NoopLoadMonitor};
use repoharbor_core::models::{
    ChecksumAction, ChecksumMismatch, NewSyncItem, NewSyncTask, Settings, SyncResult, SyncTask,
};
use repoharbor_core::repository::PlatformTokenRepository;
use repoharbor_core::task_manager::{
    InMemoryTaskManager, TaskEvent, TaskManager, TaskManagerConfig, TaskSource,
    ERROR_CATEGORY_CHECKSUM_MISMATCH, ERROR_CATEGORY_PANIC, PANIC_ERROR_MESSAGE,
    TASK_STATUS_AWAITING_CONFIRMATION, TASK_STATUS_CANCELLED, TASK_STATUS_PARTIAL,
};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use tokio::sync::broadcast;
use tokio::time::{timeout_at, Duration, Instant};

struct Fixtures {
    dock_id: String,
    item_id: String,
}

async fn make_fixtures(db: &common::TestDb) -> Fixtures {
    let dock_root = tempfile::tempdir().unwrap();
    let dock = db
        .dock_repo
        .create(
            "terminal-events-dock",
            &dock_root.path().to_string_lossy(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();
    // A host no platform detector recognises: the worker skips the repo
    // size lookup, so the tests never touch the network.
    let repo = db
        .git_repo
        .create("http://127.0.0.1:1/test/terminal-events.git", &[])
        .await
        .unwrap();
    let item = db
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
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
        .unwrap();
    Fixtures {
        dock_id: dock.id,
        item_id: item.id,
    }
}

/// Token repository that panics on lookup while armed. The token lookup is
/// the first repository call a sync worker makes after reading its item, so
/// this injects a panic inside the worker task before any network or git
/// I/O happens.
struct PanickingTokenRepo {
    inner: Arc<dyn PlatformTokenRepository>,
    armed: AtomicBool,
}

impl PanickingTokenRepo {
    fn new(inner: Arc<dyn PlatformTokenRepository>) -> Self {
        Self {
            inner,
            armed: AtomicBool::new(false),
        }
    }

    fn arm(&self, armed: bool) {
        self.armed.store(armed, Ordering::SeqCst);
    }
}

#[async_trait::async_trait]
impl PlatformTokenRepository for PanickingTokenRepo {
    async fn get_token(&self, platform: &str) -> Result<Option<String>, DbError> {
        if self.armed.load(Ordering::SeqCst) {
            panic!("injected token lookup panic");
        }
        self.inner.get_token(platform).await
    }

    async fn upsert_token(&self, platform: &str, token: &str) -> Result<(), DbError> {
        self.inner.upsert_token(platform, token).await
    }

    async fn delete_token(&self, platform: &str) -> Result<(), DbError> {
        self.inner.delete_token(platform).await
    }
}

fn build_manager(
    db: &common::TestDb,
    token_repo: Arc<dyn PlatformTokenRepository>,
) -> InMemoryTaskManager {
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(tokio::sync::Mutex::new(HashMap::new()));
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
        token_repo,
        load_monitor,
        Arc::new(AtomicU64::new(0)),
        git_backend,
    )
}

async fn wait_for_task_completed(
    rx: &mut broadcast::Receiver<TaskEvent>,
    task_id: &str,
) -> TaskEvent {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match timeout_at(deadline, rx.recv()).await {
            Ok(Ok(event)) => {
                if event.task_id() == task_id && matches!(event, TaskEvent::TaskCompleted { .. }) {
                    return event;
                }
            }
            Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
            Ok(Err(broadcast::error::RecvError::Closed)) => {
                panic!("broadcast channel closed before TaskCompleted for task {task_id}")
            }
            Err(_) => panic!("timeout waiting for TaskCompleted event for task {task_id}"),
        }
    }
}

#[tokio::test]
async fn panicking_worker_fails_task_and_resets_item_state() {
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let token_repo = Arc::new(PanickingTokenRepo::new(db.platform_token_repo.clone()));
    let manager = build_manager(&db, token_repo.clone());
    let mut rx = manager.subscribe();

    token_repo.arm(true);
    let task_id = manager
        .submit(fx.item_id.clone(), TaskSource::Manual)
        .await
        .unwrap();

    let TaskEvent::TaskCompleted {
        status,
        error,
        category,
        dock_id: event_dock_id,
        ..
    } = wait_for_task_completed(&mut rx, &task_id).await
    else {
        panic!("worker must settle with a TaskCompleted event");
    };
    assert_eq!(status, "failed", "a panicked worker is a failed task");
    assert_eq!(event_dock_id, fx.dock_id);
    assert_eq!(
        category.as_deref(),
        Some(ERROR_CATEGORY_PANIC),
        "the failure must be attributable to a panic"
    );
    assert_eq!(
        error.as_deref(),
        Some(PANIC_ERROR_MESSAGE),
        "the event must carry a user-facing reason, not the panic payload"
    );

    let task = db
        .sync_task_repo
        .get_by_id(&task_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(task.status, "failed");
    assert_eq!(task.error_category.as_deref(), Some(ERROR_CATEGORY_PANIC));
    assert!(task.finished_at.is_some(), "the task must be closed");

    let item = db.sync_item_repo.get(&fx.item_id).await.unwrap().unwrap();
    assert_eq!(
        item.current_state, "error",
        "the item must not stay in syncing after a worker panic (ER-23)"
    );
    assert_eq!(item.last_status.as_deref(), Some("failed"));

    // The route guard rejects a sync unless the item is `idle` or `error`,
    // so an immediate retry must be accepted and settle again.
    assert_eq!(manager.running_count().await, 0);
    let retry_id = manager
        .submit(fx.item_id.clone(), TaskSource::Manual)
        .await
        .expect("an item recovered from a worker panic must be syncable again");
    let TaskEvent::TaskCompleted {
        status, category, ..
    } = wait_for_task_completed(&mut rx, &retry_id).await
    else {
        panic!("retry must settle with a TaskCompleted event");
    };
    assert_eq!(status, "failed");
    assert_eq!(category.as_deref(), Some(ERROR_CATEGORY_PANIC));

    let item = db.sync_item_repo.get(&fx.item_id).await.unwrap().unwrap();
    assert_eq!(item.current_state, "error");
}

/// A task row for a release run of the item, the way `submit_task` records
/// it while the run is in progress.
async fn create_run_task(db: &common::TestDb, fx: &Fixtures) -> SyncTask {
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
                path: format!("v1.0/asset-{i}.zip"),
                old_checksum: "old".to_string(),
                new_checksum: "new".to_string(),
            })
            .collect(),
    }
}

/// Park a checksum conflict on a fresh run of the item, the way a release
/// sync does when it finishes with mismatches and no action.
async fn park_conflict(
    db: &common::TestDb,
    fx: &Fixtures,
    manager: &InMemoryTaskManager,
) -> SyncTask {
    let run = create_run_task(db, fx).await;
    let status = manager
        .settle_release_outcome(
            &run.id,
            &fx.item_id,
            &fx.dock_id,
            &mismatch_result(2),
            None,
            chrono::Utc::now(),
        )
        .await;
    assert_eq!(status, TASK_STATUS_AWAITING_CONFIRMATION);
    run
}

/// Everything the manager broadcast to `rx` so far. The manager sends its
/// events before the awaited call returns, so nothing arrives afterwards.
fn drain(rx: &mut broadcast::Receiver<TaskEvent>) -> Vec<TaskEvent> {
    let mut events = Vec::new();
    while let Ok(event) = rx.try_recv() {
        events.push(event);
    }
    events
}

#[tokio::test]
async fn decision_events_match_how_the_parked_task_settled() {
    // keep-existing (skip-mismatched behaves the same) with local files
    // kept: the parked task ends as `partial` and reports exactly that.
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let manager = build_manager(&db, db.platform_token_repo.clone());
    let parked = park_conflict(&db, &fx, &manager).await;
    let mut rx = manager.subscribe();
    let decision = create_run_task(&db, &fx).await;

    let status = manager
        .settle_release_outcome(
            &decision.id,
            &fx.item_id,
            &fx.dock_id,
            &mismatch_result(1),
            Some(&ChecksumAction::KeepExisting),
            chrono::Utc::now(),
        )
        .await;

    assert_eq!(
        status, "success",
        "the decision run itself did what the user asked"
    );
    let events = drain(&mut rx);
    let [event] = events.as_slice() else {
        panic!("the settled parked task must report itself once, got {events:?}");
    };
    let TaskEvent::TaskCompleted {
        task_id,
        dock_id,
        item_id,
        status,
        error,
        category,
        ..
    } = event
    else {
        panic!("a settled parked task must announce a TaskCompleted event");
    };
    assert_eq!(task_id, &parked.id);
    assert_eq!(dock_id, &fx.dock_id);
    assert_eq!(item_id, &fx.item_id);
    assert_eq!(status.as_str(), TASK_STATUS_PARTIAL);
    let row = db
        .sync_task_repo
        .get_by_id(&parked.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        row.status, TASK_STATUS_PARTIAL,
        "the event must match the task row"
    );
    assert_eq!(
        error, &row.error_message,
        "the event must carry the conflict detail persisted on the task"
    );
    assert_eq!(category, &row.error_category);
    assert_eq!(category.as_deref(), Some(ERROR_CATEGORY_CHECKSUM_MISMATCH));

    // overwrite: the parked task ends as `success` and stays silent, because
    // the decision run's own event already reports that outcome.
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let manager = build_manager(&db, db.platform_token_repo.clone());
    let parked = park_conflict(&db, &fx, &manager).await;
    let mut rx = manager.subscribe();
    let decision = create_run_task(&db, &fx).await;

    manager
        .settle_release_outcome(
            &decision.id,
            &fx.item_id,
            &fx.dock_id,
            &mismatch_result(2),
            Some(&ChecksumAction::Overwrite),
            chrono::Utc::now(),
        )
        .await;

    let row = db
        .sync_task_repo
        .get_by_id(&parked.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(row.status, "success");
    let events = drain(&mut rx);
    assert!(
        events.is_empty(),
        "a parked task resolved to success must not report itself, got {events:?}"
    );
}

#[tokio::test]
async fn dismissing_an_awaiting_task_announces_its_cancellation() {
    let db = setup_test_db().await;
    let fx = make_fixtures(&db).await;
    let manager = build_manager(&db, db.platform_token_repo.clone());
    let parked = park_conflict(&db, &fx, &manager).await;
    let mut rx = manager.subscribe();

    manager.cancel(&parked.id).await.unwrap();

    let events = drain(&mut rx);
    let [event] = events.as_slice() else {
        panic!("a dismissed task must report itself once, got {events:?}");
    };
    let TaskEvent::TaskCompleted {
        task_id,
        dock_id,
        item_id,
        status,
        error,
        category,
        ..
    } = event
    else {
        panic!("a dismissed task must announce a TaskCompleted event");
    };
    assert_eq!(task_id, &parked.id);
    assert_eq!(dock_id, &fx.dock_id);
    assert_eq!(item_id, &fx.item_id);
    assert_eq!(status.as_str(), TASK_STATUS_CANCELLED);
    assert!(
        error.is_none() && category.is_none(),
        "a dismissal is the outcome the user asked for, not a failure"
    );
    let row = db
        .sync_task_repo
        .get_by_id(&parked.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(row.status, "cancelled", "the event must match the task row");
}
