use crate::state::AppState;
use repoharbor_core::repository::SyncItemRepository;
use repoharbor_core::task_manager::TaskSource;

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
        match state.task_manager.submit(
            item.id.clone(),
            TaskSource::Scheduler,
        ).await {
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
