use crate::state::AppState;
use repoharbor_core::repository::{SyncItemRepository, SyncTaskRepository};
use repoharbor_core::task_manager::TaskSource;

pub async fn cleanup_orphaned_tasks(state: &AppState) {
    let task_db: &dyn SyncTaskRepository = &*state.db;
    let orphaned = match task_db.find_orphaned().await {
        Ok(tasks) => tasks,
        Err(e) => {
            tracing::error!("orphan cleanup: failed to scan: {}", e);
            return;
        }
    };
    if orphaned.is_empty() {
        return;
    }
    let ids: Vec<String> = orphaned.iter().map(|t| t.id.clone()).collect();
    tracing::warn!("orphan cleanup: found {} interrupted tasks", ids.len());
    for task in &orphaned {
        tracing::warn!(
            "orphan cleanup: marking task {} (item {}) as interrupted",
            task.id,
            task.sync_item_id
        );
    }
    if let Err(e) = task_db.mark_interrupted(&ids).await {
        tracing::error!("orphan cleanup: failed to mark interrupted: {}", e);
    }
    let item_db: &dyn SyncItemRepository = &*state.db;
    for task in &orphaned {
        if let Err(e) = item_db.update_current_state(&task.sync_item_id, "idle").await {
            tracing::error!(
                "orphan cleanup: failed to reset item {}: {}",
                task.sync_item_id,
                e
            );
        }
    }
}

pub async fn scheduler_tick(state: &AppState) {
    if !*state.scheduler_enabled.read().unwrap() {
        return;
    }
    let db: &dyn SyncItemRepository = &*state.db;
    let items = match db.list_with_frequency().await {
        Ok(items) => items,
        Err(e) => {
            tracing::error!("scheduler: failed to list items: {}", e);
            return;
        }
    };
    let now = chrono::Utc::now();
    let mut submitted = 0;
    let available = state.task_manager.available_permits();
    for item in items {
        if submitted >= available {
            break;
        }
        if !repoharbor_core::scheduler::should_sync_now(&item, now) {
            continue;
        }
        if state.task_manager.is_item_running(&item.id).await {
            continue;
        }
        tracing::info!("scheduler: submitting sync for item {}", item.id);
        let result = if item.item_type == "release" {
            state.task_manager.submit_release(
                item.id.clone(),
                TaskSource::Scheduler,
                None,
                None,
            ).await
        } else {
            state.task_manager.submit(
                item.id.clone(),
                TaskSource::Scheduler,
            ).await
        };
        match result {
            Ok(task_id) => {
                tracing::info!("scheduler: submitted task {} for item {}", task_id, item.id);
                submitted += 1;
            }
            Err(e) => {
                tracing::error!("scheduler: failed to submit sync for item {}: {:?}", item.id, e);
            }
        }
    }
}
