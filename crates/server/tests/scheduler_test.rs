mod common;

use repoharbor_core::models::*;
use repoharbor_core::task_manager::TaskManager;
use repoharbor_server::scheduler_loop::scheduler_tick;
use sea_orm::ConnectionTrait;
use std::sync::Arc;

async fn setup_scheduler_test_state(
    max_concurrent: usize,
    scheduler_enabled: bool,
) -> Arc<repoharbor_server::state::AppState> {
    let state = common::setup_test_state_with_concurrency(max_concurrent).await;
    *state.scheduler_enabled.write().unwrap() = scheduler_enabled;

    let dock_dir = tempfile::tempdir().expect("failed to create temp dir for test");
    let dock = state
        .dock_repo
        .create("test-dock", dock_dir.path().to_str().unwrap(), "flat")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/test/test.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();

    let _item = state
        .sync_item_repo
        .create(NewSyncItem {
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
            sync_frequency: Some("1d".to_string()),
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();

    state
}

#[tokio::test]
async fn test_available_permits_through_trait() {
    let state = setup_scheduler_test_state(4, true).await;
    let tm: &dyn TaskManager = &*state.task_manager;
    assert_eq!(tm.available_permits(), 4);
}

#[tokio::test]
async fn test_scheduler_tick_disabled() {
    let state = setup_scheduler_test_state(4, false).await;
    scheduler_tick(&state).await;
    assert_eq!(state.task_manager.running_count().await, 0);
}

#[tokio::test]
async fn test_scheduler_tick_no_permits() {
    let state = setup_scheduler_test_state(0, true).await;
    scheduler_tick(&state).await;
    assert_eq!(state.task_manager.running_count().await, 0);
}

#[tokio::test]
async fn test_scheduler_tick_triggers_auto_cleanup() {
    let state = setup_scheduler_test_state(4, true).await;
    assert!(state.last_log_cleanup.lock().unwrap().is_none());
    scheduler_tick(&state).await;
    assert!(state.last_log_cleanup.lock().unwrap().is_some());
}

#[tokio::test]
async fn test_scheduler_tick_cleanup_error_leaves_last_log_cleanup_unchanged() {
    let state = common::setup_test_state_with_concurrency(4).await;

    state
        .db
        .execute_unprepared("DROP TABLE sync_tasks")
        .await
        .unwrap();

    assert!(state.last_log_cleanup.lock().unwrap().is_none());
    scheduler_tick(&state).await;
    assert!(state.last_log_cleanup.lock().unwrap().is_none());
}
