use crate::event_broadcaster::EventBroadcaster;
use repoharbor_core::models::Settings;
use repoharbor_core::task_manager::{TaskEvent, TaskManager};
use std::sync::{Arc, RwLock};

pub async fn run_event_bridge(
    task_manager: Arc<dyn TaskManager>,
    event_broadcaster: EventBroadcaster,
    settings: Arc<RwLock<Settings>>,
) {
    let mut rx = task_manager.subscribe();
    let mut success_count: usize = 0;
    let mut failure_count: usize = 0;
    loop {
        let task_event = match rx.recv().await {
            Ok(event) => event,
            Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                tracing::warn!(
                    skipped = n,
                    "event_bridge: broadcast lagged, skipping missed events"
                );
                continue;
            }
            Err(tokio::sync::broadcast::error::RecvError::Closed) => {
                tracing::info!("event_bridge: broadcast channel closed, shutting down");
                break;
            }
        };
        let notif_sync_events;
        let notif_auth_events;

        {
            let settings_guard = settings.read().unwrap_or_else(|e| e.into_inner());
            notif_sync_events = settings_guard.notif_sync_events;
            notif_auth_events = settings_guard.notif_auth_events;
        }

        match &task_event {
            TaskEvent::PhaseChange {
                task_id,
                phase,
                current,
                total,
                ..
            } => {
                let task_info = task_manager.get_task_status(task_id).await;
                let dock_id = task_info
                    .as_ref()
                    .map(|s| s.dock_id.clone())
                    .unwrap_or_default();
                let item_id = task_info
                    .as_ref()
                    .map(|s| s.item_id.clone())
                    .unwrap_or_default();

                if notif_sync_events != Some(false) {
                    event_broadcaster
                        .broadcast_sync_progress(&dock_id, &item_id, phase, *current, *total);
                }

                if phase == "clone" && *current == 0 && notif_sync_events != Some(false) {
                    success_count = 0;
                    failure_count = 0;
                    event_broadcaster.broadcast_sync_started(&dock_id, &item_id, &item_id);
                }
            }
            TaskEvent::CloneProgress {
                task_id,
                item_id,
                percent: _,
                current,
                total,
            } => {
                let task_info = task_manager.get_task_status(task_id).await;
                let dock_id = task_info
                    .as_ref()
                    .map(|s| s.dock_id.clone())
                    .unwrap_or_default();

                if notif_sync_events != Some(false) {
                    event_broadcaster
                        .broadcast_sync_progress(&dock_id, item_id, "clone", *current, *total);
                }
            }
            TaskEvent::TaskCompleted {
                task_id,
                status,
                duration_secs,
                error,
                category,
                ..
            } => {
                let task_info = task_manager.get_task_status(task_id).await;
                let dock_id = task_info
                    .as_ref()
                    .map(|s| s.dock_id.clone())
                    .unwrap_or_default();
                let item_id = task_info
                    .as_ref()
                    .map(|s| s.item_id.clone())
                    .unwrap_or_default();

                match status.as_str() {
                    "success" => {
                        success_count += 1;
                        if failure_count > 0 && notif_sync_events != Some(false) {
                            event_broadcaster.broadcast_sync_partial(
                                &dock_id,
                                success_count,
                                failure_count,
                            );
                        } else if notif_sync_events != Some(false) {
                            event_broadcaster.broadcast_sync_completed(
                                &dock_id,
                                &item_id,
                                &item_id,
                                *duration_secs as f64,
                            );
                        }
                    }
                    "failed" => {
                        failure_count += 1;
                        let cat = category.as_deref().unwrap_or("unknown");
                        let err_msg = error.as_deref().unwrap_or("");
                        match cat {
                            "auth" => {
                                if notif_auth_events != Some(false) {
                                    event_broadcaster.broadcast_auth_failed(&item_id, err_msg);
                                }
                            }
                            "api_rate_limit" => {
                                if notif_auth_events != Some(false) {
                                    event_broadcaster.broadcast_quota_exceeded("github", 0);
                                }
                            }
                            _ => {
                                if success_count > 0 && notif_sync_events != Some(false) {
                                    event_broadcaster.broadcast_sync_partial(
                                        &dock_id,
                                        success_count,
                                        failure_count,
                                    );
                                } else if notif_sync_events != Some(false) {
                                    event_broadcaster.broadcast_sync_failed(
                                        &dock_id, &item_id, &item_id, err_msg,
                                    );
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }
}
