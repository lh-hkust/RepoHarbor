//! Mass-deletion guard end to end (U4b). A full sync a scheduler or a
//! manual execute triggers must not silently apply a mass deletion: the run
//! parks the task as `awaiting_confirmation`, leaves the files untouched,
//! and reports an error-level notification. Only an explicitly forced run
//! applies the deletion, and the parked decision points resolve when a sync
//! of the item completes. A preview that detected exceptions is a decision
//! point too — it must not be recorded as success or announce a completion.

mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::NewSyncItem;
use repoharbor_core::paths::resolve_dest_path;
use repoharbor_core::scheduler::should_sync_now;
use repoharbor_core::task_manager::{
    TaskEvent, TaskSource, ERROR_CATEGORY_MASS_DELETION, TASK_STATUS_AWAITING_CONFIRMATION,
};
use repoharbor_server::event_bridge::{run_event_bridge, DbItemNamer};
use repoharbor_server::event_broadcaster::SystemEvent;
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::broadcast;
use tokio::time::{sleep, timeout_at, Instant};
use tower::ServiceExt;

/// Everything one guard test needs: a state with a real local git repo as
/// the sync source (the item syncs its `content/` subtree so the comparison
/// sees exactly the files the test manages), the resolved destination, an
/// event-bridge task feeding the broadcaster, and a log collector that keeps
/// every notification so late assertions cannot lose events.
struct GuardFixture {
    state: Arc<AppState>,
    item_id: String,
    source: PathBuf,
    dest: PathBuf,
    notifications: Arc<Mutex<Vec<SystemEvent>>>,
    bridge: tokio::task::JoinHandle<()>,
    _source_dir: tempfile::TempDir,
    _dock_root: tempfile::TempDir,
}

impl Drop for GuardFixture {
    fn drop(&mut self) {
        self.bridge.abort();
    }
}

fn git(source: &Path, args: &[&str]) {
    let output = Command::new("git")
        .args(args)
        .current_dir(source)
        .output()
        .expect("git command should spawn");
    assert!(
        output.status.success(),
        "git {:?} failed: {}",
        args,
        String::from_utf8_lossy(&output.stderr)
    );
}

fn commit_all(source: &Path, message: &str) {
    git(source, &["add", "-A"]);
    git(source, &["commit", "-m", message]);
}

async fn fixture(file_count: usize) -> GuardFixture {
    let state = common::setup_test_state().await;

    let source_dir = tempfile::tempdir().unwrap();
    let source = source_dir.path().to_path_buf();
    git(&source, &["init"]);
    git(&source, &["config", "user.email", "guard@test.local"]);
    git(&source, &["config", "user.name", "Guard Test"]);
    let content = source.join("content");
    std::fs::create_dir_all(&content).unwrap();
    for i in 0..file_count {
        std::fs::write(content.join(format!("file{i}.txt")), format!("content {i}")).unwrap();
    }
    commit_all(&source, "initial content");

    let dock_root = tempfile::tempdir().unwrap();
    let dock = state
        .dock_repo
        .create(
            "guard-dock",
            dock_root.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();
    let repo_url = source.to_string_lossy().to_string();
    let repo = state.git_repo.create(&repo_url, &[]).await.unwrap();
    let item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "repo".to_string(),
            branch: String::new(),
            source_path: "content".to_string(),
            // Mirror mode is the destructive path: deletions propagate to
            // the dock. That is exactly what the guard must protect.
            mirror: true,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: Some("1d".to_string()),
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();
    let dest = resolve_dest_path(&dock, &repo, &item);

    // The bridge turns task events into the notifications the assertions
    // check. Start it before any task runs, then let a collector keep every
    // broadcast event.
    let bridge = tokio::spawn(run_event_bridge(
        state.task_manager.clone(),
        state.event_broadcaster.clone(),
        state.settings.clone(),
        Arc::new(DbItemNamer::new(
            state.sync_item_repo.clone(),
            state.git_repo.clone(),
        )),
    ));
    sleep(Duration::from_millis(200)).await;
    let mut notif_rx: broadcast::Receiver<SystemEvent> = state.event_broadcaster.subscribe();
    let notifications: Arc<Mutex<Vec<SystemEvent>>> = Arc::new(Mutex::new(Vec::new()));
    let log = notifications.clone();
    tokio::spawn(async move {
        loop {
            match notif_rx.recv().await {
                Ok(event) => log.lock().unwrap().push(event),
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    });

    GuardFixture {
        state,
        item_id: item.id,
        source,
        dest,
        notifications,
        bridge,
        _source_dir: source_dir,
        _dock_root: dock_root,
    }
}

/// Remove `count` files from the source `content/` tree and commit, so the
/// next clone carries a mass deletion.
fn mass_delete(fx: &GuardFixture, count: usize) {
    for i in 0..count {
        std::fs::remove_file(fx.source.join("content").join(format!("file{i}.txt"))).unwrap();
    }
    commit_all(&fx.source, "mass delete");
}

async fn wait_for_task_completed(
    rx: &mut broadcast::Receiver<TaskEvent>,
    task_id: &str,
) -> TaskEvent {
    let deadline = Instant::now() + Duration::from_secs(20);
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

/// Wait (bounded) until a notification matching `event_type` (and containing
/// `fragment` in its message when given) reached the log. Non-matching
/// notifications stay in the log.
async fn wait_for_notification(
    log: &Arc<Mutex<Vec<SystemEvent>>>,
    event_type: &str,
    fragment: Option<&str>,
) -> SystemEvent {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(event) = log
            .lock()
            .unwrap()
            .iter()
            .find(|e| {
                e.event_type == event_type
                    && fragment
                        .map(|f| e.data["message"].as_str().unwrap_or("").contains(f))
                        .unwrap_or(true)
            })
            .cloned()
        {
            return event;
        }
        assert!(
            Instant::now() < deadline,
            "timeout waiting for a {event_type} notification"
        );
        sleep(Duration::from_millis(50)).await;
    }
}

/// Give the bridge a moment to flush the terminal event, then take the whole
/// notification log.
async fn take_notifications(log: &Arc<Mutex<Vec<SystemEvent>>>) -> Vec<SystemEvent> {
    sleep(Duration::from_millis(300)).await;
    std::mem::take(&mut *log.lock().unwrap())
}

fn dest_file(fx: &GuardFixture, i: usize) -> PathBuf {
    fx.dest.join(format!("file{i}.txt"))
}

/// Drive one full sync through the manager and settle its outcome.
async fn run_sync(fx: &GuardFixture, source: TaskSource, force: bool) -> (String, TaskEvent) {
    let mut rx = fx.state.task_manager.subscribe();
    let task_id = fx
        .state
        .task_manager
        .submit_with_force(fx.item_id.clone(), source, force)
        .await
        .expect("submit should succeed");
    let event = wait_for_task_completed(&mut rx, &task_id).await;
    (task_id, event)
}

/// V1: a scheduler-triggered sync that would apply a mass deletion is parked
/// instead — the task awaits confirmation, the files survive on disk, the
/// item reports the decision point and throttles the scheduler, and an
/// error-level notification carries the counts.
#[tokio::test]
async fn scheduled_sync_parks_mass_deletion_without_applying() {
    let fx = fixture(10).await;

    // Baseline: the first scheduled sync applies the initial content.
    let (_, first) = run_sync(&fx, TaskSource::Scheduler, false).await;
    let TaskEvent::TaskCompleted { status, .. } = &first else {
        panic!("expected a terminal event");
    };
    assert_eq!(status, "success");
    for i in 0..10 {
        assert!(dest_file(&fx, i).exists(), "file {i} should be synced");
    }
    // Absorb the baseline completion notification, then start from a clean
    // log so the later "no completion" assertion is about the guarded sync.
    wait_for_notification(&fx.notifications, "sync_completed", None).await;
    take_notifications(&fx.notifications).await;

    // The upstream deletes 8 of the 10 files; the next scheduled sync must
    // refuse to apply them.
    mass_delete(&fx, 8);
    let (parked_id, parked) = run_sync(&fx, TaskSource::Scheduler, false).await;
    let TaskEvent::TaskCompleted {
        status,
        error,
        category,
        ..
    } = &parked
    else {
        panic!("expected a terminal event");
    };
    assert_eq!(
        status, TASK_STATUS_AWAITING_CONFIRMATION,
        "a guarded sync parks as a decision point, not a success or a failure"
    );
    let detail = error.as_deref().unwrap_or_default();
    assert!(detail.contains("mass deletion warning"), "detail: {detail}");
    assert!(
        detail.contains("8 of 8"),
        "counts must be reported: {detail}"
    );
    assert!(detail.contains("100%"), "ratio must be reported: {detail}");
    assert_eq!(category.as_deref(), Some(ERROR_CATEGORY_MASS_DELETION));

    // Disk assertion: nothing was deleted.
    for i in 0..8 {
        assert!(
            dest_file(&fx, i).exists(),
            "the guard must not delete file {i}"
        );
    }

    // DB assertions: the parked row and the item state.
    let row = fx
        .state
        .sync_task_repo
        .get_by_id(&parked_id)
        .await
        .unwrap()
        .expect("parked task row");
    assert_eq!(row.status, TASK_STATUS_AWAITING_CONFIRMATION);
    assert_eq!(row.error_category.as_deref(), Some("mass_deletion"));
    let item = fx
        .state
        .sync_item_repo
        .get(&fx.item_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(item.current_state, "idle");
    assert_eq!(item.last_status.as_deref(), Some("awaiting_confirmation"));
    // The parked attempt throttles the scheduler like a finished sync would
    // (T9 semantics): no re-submission on the next tick.
    assert!(
        item.last_synced_at.is_some(),
        "the parked run must bump last_synced_at"
    );
    assert!(
        !should_sync_now(&item, chrono::Utc::now()),
        "the scheduler must back off while the decision is open"
    );

    // Notification: an error-level sync_failed with the guard's reason, and
    // no completion notification for the parked sync.
    let failure =
        wait_for_notification(&fx.notifications, "sync_failed", Some("mass deletion")).await;
    assert!(
        failure.data["message"]
            .as_str()
            .unwrap_or_default()
            .contains("8 of 8"),
        "notification message: {}",
        failure.data["message"]
    );
    let queued = take_notifications(&fx.notifications).await;
    assert!(
        queued.iter().all(|e| e.event_type != "sync_completed"),
        "the parked sync must not broadcast a completion notification"
    );
}

/// V2: the confirmation channel. A forced run applies the confirmed
/// deletion, records the real outcome, and resolves the parked decision
/// point.
#[tokio::test]
async fn forced_sync_applies_the_confirmed_deletion_and_resolves_the_park() {
    let fx = fixture(10).await;
    run_sync(&fx, TaskSource::Scheduler, false).await;
    mass_delete(&fx, 8);
    let (parked_id, parked) = run_sync(&fx, TaskSource::Scheduler, false).await;
    assert_eq!(
        match &parked {
            TaskEvent::TaskCompleted { status, .. } => status.as_str(),
            _ => "",
        },
        TASK_STATUS_AWAITING_CONFIRMATION
    );

    let (forced_id, forced) = run_sync(&fx, TaskSource::Manual, true).await;
    let TaskEvent::TaskCompleted {
        status,
        files_deleted,
        ..
    } = &forced
    else {
        panic!("expected a terminal event");
    };
    assert_eq!(status, "success", "a forced run applies the deletion");
    assert_eq!(
        *files_deleted,
        Some(8),
        "the confirmed deletions are applied"
    );
    for i in 0..8 {
        assert!(!dest_file(&fx, i).exists(), "file {i} must now be deleted");
    }
    assert!(dest_file(&fx, 8).exists() && dest_file(&fx, 9).exists());

    // The parked decision point is settled by the confirming run.
    let row = fx
        .state
        .sync_task_repo
        .get_by_id(&parked_id)
        .await
        .unwrap()
        .expect("parked task row");
    assert_eq!(row.status, "success", "the parked task resolves to success");
    let forced_row = fx
        .state
        .sync_task_repo
        .get_by_id(&forced_id)
        .await
        .unwrap()
        .expect("forced task row");
    assert_eq!(forced_row.status, "success");

    // A clean later sync leaves no awaiting rows behind (regression guard
    // for the resolve step).
    let (_, clean) = run_sync(&fx, TaskSource::Scheduler, false).await;
    assert_eq!(
        match &clean {
            TaskEvent::TaskCompleted { status, .. } => status.as_str(),
            _ => "",
        },
        "success"
    );
}

/// V2 (route level): `POST /api/sync/execute` with `force = true` is the
/// confirmation API a client uses after a preview detected the mass
/// deletion.
#[tokio::test]
async fn execute_route_with_force_applies_the_parked_deletion() {
    let fx = fixture(10).await;
    // Establish the initial content through a preview + guarded execute, the
    // same two-phase flow the frontend drives.
    let mut rx = fx.state.task_manager.subscribe();
    let app = routes::create_router(fx.state.clone());
    let first = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sync/preview")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({ "item_ids": [fx.item_id] }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(first.status(), StatusCode::ACCEPTED);
    let body: serde_json::Value = serde_json::from_slice(
        &axum::body::to_bytes(first.into_body(), usize::MAX)
            .await
            .unwrap(),
    )
    .unwrap();
    let preview_task_id = body[0]["task_id"].as_str().unwrap().to_string();
    let preview_event = wait_for_task_completed(&mut rx, &preview_task_id).await;
    let preview_id = match &preview_event {
        TaskEvent::TaskCompleted { preview_id, .. } => preview_id.clone().unwrap(),
        _ => panic!("expected a preview terminal event"),
    };
    // The first preview is clean, so a plain execute applies it.
    let execute = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sync/execute")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({ "preview_id": preview_id }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(execute.status(), StatusCode::ACCEPTED);
    let execute_body: serde_json::Value = serde_json::from_slice(
        &axum::body::to_bytes(execute.into_body(), usize::MAX)
            .await
            .unwrap(),
    )
    .unwrap();
    let execute_task_id = execute_body["task_id"].as_str().unwrap().to_string();
    let executed = wait_for_task_completed(&mut rx, &execute_task_id).await;
    assert_eq!(
        match &executed {
            TaskEvent::TaskCompleted { status, .. } => status.as_str(),
            _ => "",
        },
        "success"
    );
    for i in 0..10 {
        assert!(dest_file(&fx, i).exists());
    }

    // The upstream deletes 8 files; the next preview detects the mass
    // deletion and parks — and without force the execute would park too.
    mass_delete(&fx, 8);
    let guarded = app
        .clone()
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sync/preview")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({ "item_ids": [fx.item_id] }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(guarded.status(), StatusCode::ACCEPTED);
    let guarded_body: serde_json::Value = serde_json::from_slice(
        &axum::body::to_bytes(guarded.into_body(), usize::MAX)
            .await
            .unwrap(),
    )
    .unwrap();
    let guarded_task_id = guarded_body[0]["task_id"].as_str().unwrap().to_string();
    let guarded_event = wait_for_task_completed(&mut rx, &guarded_task_id).await;
    let guarded_preview_id = match &guarded_event {
        TaskEvent::TaskCompleted {
            status, preview_id, ..
        } => {
            assert_eq!(
                status, TASK_STATUS_AWAITING_CONFIRMATION,
                "an exception preview parks instead of succeeding"
            );
            preview_id.clone().unwrap()
        }
        _ => panic!("expected a preview terminal event"),
    };

    // force = true: the confirmation applies the deletion.
    let confirmed = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sync/execute")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({ "preview_id": guarded_preview_id, "force": true })
                        .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(confirmed.status(), StatusCode::ACCEPTED);
    let confirmed_body: serde_json::Value = serde_json::from_slice(
        &axum::body::to_bytes(confirmed.into_body(), usize::MAX)
            .await
            .unwrap(),
    )
    .unwrap();
    let confirmed_task_id = confirmed_body["task_id"].as_str().unwrap().to_string();
    let confirmed_event = wait_for_task_completed(&mut rx, &confirmed_task_id).await;
    assert_eq!(
        match &confirmed_event {
            TaskEvent::TaskCompleted { status, .. } => status.as_str(),
            _ => "",
        },
        "success",
        "a forced execute applies the confirmed deletion"
    );
    for i in 0..8 {
        assert!(!dest_file(&fx, i).exists(), "file {i} must be deleted");
    }
}

/// V3: without an anomaly, every behavior stays exactly as before — the sync
/// succeeds, the item reports success, and the notification is a completion.
#[tokio::test]
async fn clean_sync_behavior_is_unchanged() {
    let fx = fixture(4).await;

    let (task_id, event) = run_sync(&fx, TaskSource::Scheduler, false).await;
    let TaskEvent::TaskCompleted { status, error, .. } = &event else {
        panic!("expected a terminal event");
    };
    assert_eq!(status, "success");
    assert!(error.is_none());
    for i in 0..4 {
        assert!(dest_file(&fx, i).exists());
    }

    let row = fx
        .state
        .sync_task_repo
        .get_by_id(&task_id)
        .await
        .unwrap()
        .expect("task row");
    assert_eq!(row.status, "success");
    assert!(row.error_message.is_none());
    let item = fx
        .state
        .sync_item_repo
        .get(&fx.item_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(item.last_status.as_deref(), Some("success"));

    let completed = wait_for_notification(&fx.notifications, "sync_completed", None).await;
    assert_eq!(completed.data["item_id"], fx.item_id);
    let queued = take_notifications(&fx.notifications).await;
    assert!(
        queued.iter().all(|e| e.event_type != "sync_failed"),
        "a clean sync must not produce a failure notification"
    );
    assert!(
        queued
            .iter()
            .all(|e| e.event_type != "sync_awaiting" || e.data["item_id"] != fx.item_id),
        "a clean sync must not park anything"
    );
}

/// V4: a preview that detects exceptions is not recorded as success and does
/// not broadcast a completion — it parks as a decision point with the
/// exception summary.
#[tokio::test]
async fn preview_with_mass_deletion_parks_instead_of_succeeding() {
    let fx = fixture(10).await;
    run_sync(&fx, TaskSource::Scheduler, false).await;
    // Absorb the baseline completion so the later "no completion"
    // assertion is about the parked preview alone.
    wait_for_notification(&fx.notifications, "sync_completed", None).await;
    take_notifications(&fx.notifications).await;
    mass_delete(&fx, 8);

    let mut rx = fx.state.task_manager.subscribe();
    let app = routes::create_router(fx.state.clone());
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/sync/preview")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({ "item_ids": [fx.item_id] }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::ACCEPTED);
    let body: serde_json::Value = serde_json::from_slice(
        &axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap(),
    )
    .unwrap();
    let task_id = body[0]["task_id"].as_str().unwrap().to_string();

    let event = wait_for_task_completed(&mut rx, &task_id).await;
    let TaskEvent::TaskCompleted {
        status,
        error,
        category,
        preview,
        ..
    } = &event
    else {
        panic!("expected a terminal event");
    };
    assert_eq!(
        status, TASK_STATUS_AWAITING_CONFIRMATION,
        "an exception preview is a decision point, not a success"
    );
    let detail = error.as_deref().unwrap_or_default();
    assert!(detail.contains("mass deletion warning"), "detail: {detail}");
    assert!(
        detail.contains("8 of 8"),
        "counts must be reported: {detail}"
    );
    assert_eq!(category.as_deref(), Some(ERROR_CATEGORY_MASS_DELETION));
    // The preview payload keeps flowing so the confirm dialog (U4a) can show
    // the actual changes.
    assert!(
        preview.is_some(),
        "the preview payload must stay on the event"
    );

    let row = fx
        .state
        .sync_task_repo
        .get_by_id(&task_id)
        .await
        .unwrap()
        .expect("preview task row");
    assert_eq!(row.status, TASK_STATUS_AWAITING_CONFIRMATION);
    assert_eq!(row.error_category.as_deref(), Some("mass_deletion"));
    assert!(
        row.error_message
            .as_deref()
            .is_some_and(|m| m.contains("mass deletion warning")),
        "row error_message: {:?}",
        row.error_message
    );
    // The files are untouched by a preview either way.
    for i in 0..8 {
        assert!(dest_file(&fx, i).exists());
    }

    // The notification is the error-level guard warning, not a completion.
    wait_for_notification(&fx.notifications, "sync_failed", Some("mass deletion")).await;
    let queued = take_notifications(&fx.notifications).await;
    assert!(
        queued.iter().all(|e| e.event_type != "sync_completed"),
        "an exception preview must not broadcast a completion notification"
    );
}

/// Dismissing the decision point cancels the parked task, clears the item's
/// parked state, and still deletes nothing.
#[tokio::test]
async fn cancelling_a_mass_deletion_park_dismisses_the_decision() {
    let fx = fixture(10).await;
    run_sync(&fx, TaskSource::Scheduler, false).await;
    mass_delete(&fx, 8);
    let (parked_id, parked) = run_sync(&fx, TaskSource::Scheduler, false).await;
    assert_eq!(
        match &parked {
            TaskEvent::TaskCompleted { status, .. } => status.as_str(),
            _ => "",
        },
        TASK_STATUS_AWAITING_CONFIRMATION
    );

    let app = routes::create_router(fx.state.clone());
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/tasks/{parked_id}/cancel"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let row = fx
        .state
        .sync_task_repo
        .get_by_id(&parked_id)
        .await
        .unwrap()
        .expect("parked task row");
    assert_eq!(row.status, "cancelled");
    let item = fx
        .state
        .sync_item_repo
        .get(&fx.item_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        item.last_status.as_deref(),
        Some("cancelled"),
        "dismissing the decision point must clear the item's parked state"
    );
    for i in 0..8 {
        assert!(dest_file(&fx, i).exists(), "cancelling deletes nothing");
    }
}
