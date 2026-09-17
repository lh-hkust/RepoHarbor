mod common;

use repoharbor_core::models::{ItemFilter, NewSyncTask};
use repoharbor_server::scheduler_loop::cleanup_orphaned_tasks;
use repoharbor_server::state::AppState;
use std::sync::Arc;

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

#[tokio::test]
async fn test_cleanup_no_orphans() {
    let state = common::setup_test_state_with_data().await;
    cleanup_orphaned_tasks(&state).await;

    let orphaned = state.sync_task_repo.find_orphaned().await.unwrap();
    assert!(orphaned.is_empty());
}

#[tokio::test]
async fn test_cleanup_with_orphaned_tasks() {
    let state = common::setup_test_state_with_data().await;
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

    let orphaned = state.sync_task_repo.find_orphaned().await.unwrap();
    assert_eq!(orphaned.len(), 2);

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
}

#[tokio::test]
async fn test_cleanup_resets_current_state() {
    let state = common::setup_test_state_with_data().await;
    let item_id = get_item_id(&state).await;
    let dock_id = get_dock_id(&state).await;

    state
        .sync_item_repo
        .update_current_state(&item_id, "queued")
        .await
        .unwrap();

    let _task = state
        .sync_task_repo
        .create(make_new_task(&item_id, &dock_id, "running"))
        .await
        .unwrap();

    let fetched = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(fetched.current_state, "queued");

    cleanup_orphaned_tasks(&state).await;

    let fetched_after = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(fetched_after.current_state, "idle");
}
