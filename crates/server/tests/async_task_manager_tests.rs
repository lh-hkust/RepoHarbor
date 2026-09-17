mod common;

use repoharbor_core::models::*;
use repoharbor_core::task_manager::{TaskError, TaskEvent, TaskSource};
use repoharbor_server::scheduler_loop::{cleanup_orphaned_tasks, scheduler_tick};
use repoharbor_server::state::AppState;
use std::sync::Arc;
use tokio::sync::broadcast;
use tokio::time::{timeout_at, Duration, Instant};

async fn setup_test_state(max_concurrent: usize) -> Arc<AppState> {
    let state = common::setup_test_state_with_concurrency(max_concurrent).await;
    common::create_standard_test_data(&state).await;
    state
}

async fn get_item_id(state: &Arc<AppState>) -> String {
    let items = state
        .sync_item_repo
        .list(ItemFilter::default())
        .await
        .unwrap();
    items[0].id.clone()
}

async fn get_dock_id(state: &Arc<AppState>) -> String {
    let docks = state.dock_repo.list().await.unwrap();
    docks[0].id.clone()
}

async fn create_extra_item(state: &Arc<AppState>, branch: &str) -> String {
    let docks = state.dock_repo.list().await.unwrap();
    let repos = state.git_repo.list().await.unwrap();
    let item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repos[0].id.clone(),
            dock_id: docks[0].id.clone(),
            item_type: "branch".to_string(),
            branch: branch.to_string(),
            source_path: "".to_string(),
            mirror: false,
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
    item.id
}

fn make_new_task(item_id: &str, dock_id: &str, status: &str) -> NewSyncTask {
    NewSyncTask {
        sync_item_id: item_id.to_string(),
        dock_id: Some(dock_id.to_string()),
        status: status.to_string(),
        commit: None,
        files_added: 0,
        files_modified: 0,
        files_deleted: 0,
        error_message: None,
        error_category: None,
        source: "manual".to_string(),
    }
}

async fn wait_for_task_completed(
    rx: &mut broadcast::Receiver<TaskEvent>,
    task_id: &str,
    timeout_secs: u64,
) -> TaskEvent {
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    loop {
        match timeout_at(deadline, rx.recv()).await {
            Ok(Ok(event)) => {
                if event.task_id() == task_id {
                    if matches!(event, TaskEvent::TaskCompleted { .. }) {
                        return event;
                    }
                }
            }
            Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
            Ok(Err(broadcast::error::RecvError::Closed)) => {
                panic!(
                    "broadcast channel closed before TaskCompleted for task {}",
                    task_id
                );
            }
            Err(_) => {
                panic!(
                    "timeout waiting for TaskCompleted event for task {}",
                    task_id
                );
            }
        }
    }
}

#[tokio::test]
async fn test_manual_source_sync_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;

    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await
        .unwrap();

    let event = wait_for_task_completed(&mut rx, &task_id, 30).await;
    match event {
        TaskEvent::TaskCompleted { status, .. } => {
            assert_eq!(status, "failed", "task should fail (fake repo URL)");
        }
        _ => unreachable!(),
    }

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 1)
        .await
        .unwrap();
    assert_eq!(tasks[0].status, "failed");

    let item = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(item.current_state, "error");
}

#[tokio::test]
async fn test_manual_release_sync_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;

    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit_release(item_id.clone(), TaskSource::Manual, None, None)
        .await
        .unwrap();

    let event = wait_for_task_completed(&mut rx, &task_id, 30).await;
    match event {
        TaskEvent::TaskCompleted { status, .. } => {
            assert_eq!(status, "failed", "task should fail (fake repo URL)");
        }
        _ => unreachable!(),
    }

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 1)
        .await
        .unwrap();
    assert_eq!(tasks[0].status, "failed");
}

#[tokio::test]
async fn test_concurrency_limit() {
    let state = setup_test_state(0).await;

    let mut item_ids = vec![get_item_id(&state).await];
    item_ids.push(create_extra_item(&state, "dev").await);
    item_ids.push(create_extra_item(&state, "feature").await);

    for item_id in &item_ids {
        let _ = state
            .task_manager
            .submit(item_id.clone(), TaskSource::Manual)
            .await
            .unwrap();
    }

    assert_eq!(state.task_manager.running_count().await, 3);
    assert_eq!(state.task_manager.available_permits(), 0);
}

#[tokio::test]
async fn test_cancel_e2e() {
    let state = setup_test_state(0).await;
    let item_id = get_item_id(&state).await;

    let task_id = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await
        .unwrap();

    state.task_manager.cancel(&task_id).await.unwrap();

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 1)
        .await
        .unwrap();
    assert!(
        tasks[0].cancel_requested,
        "cancel_requested should be true after cancel()"
    );
}

#[tokio::test]
async fn test_duplicate_submission_409_e2e() {
    let state = setup_test_state(0).await;
    let item_id = get_item_id(&state).await;

    let _first = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await
        .unwrap();

    let second = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await;

    assert!(
        matches!(second, Err(TaskError::AlreadyRunning(_))),
        "second submission for same item should return AlreadyRunning"
    );
}

#[tokio::test]
async fn test_scheduler_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;

    state
        .sync_item_repo
        .update(
            &item_id,
            ItemPatch {
                sync_frequency: Some("1d".to_string()),
                ..Default::default()
            },
        )
        .await
        .unwrap();

    scheduler_tick(&state).await;

    assert!(
        state.task_manager.running_count().await > 0,
        "scheduler should have submitted a task"
    );

    let item = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_ne!(
        item.current_state, "idle",
        "current_state should have changed from idle after scheduler tick"
    );
}

#[tokio::test]
async fn test_orphan_cleanup_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;
    let dock_id = get_dock_id(&state).await;

    let _pending = state
        .sync_task_repo
        .create(make_new_task(&item_id, &dock_id, "pending"))
        .await
        .unwrap();
    let _running = state
        .sync_task_repo
        .create(make_new_task(&item_id, &dock_id, "running"))
        .await
        .unwrap();

    state
        .sync_item_repo
        .update_current_state(&item_id, "queued")
        .await
        .unwrap();

    let orphaned_before = state.sync_task_repo.find_orphaned().await.unwrap();
    assert_eq!(orphaned_before.len(), 2);

    cleanup_orphaned_tasks(&state).await;

    let orphaned_after = state.sync_task_repo.find_orphaned().await.unwrap();
    assert!(orphaned_after.is_empty());

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 10)
        .await
        .unwrap();
    for t in &tasks {
        assert_eq!(t.status, "interrupted");
    }

    let item = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(item.current_state, "idle");
}
