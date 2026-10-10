use crate::event_broadcaster::EventBroadcaster;
use repoharbor_core::models::Settings;
use repoharbor_core::task_manager::{TaskEvent, TaskManager};
use std::collections::HashMap;
use std::sync::{Arc, RwLock};

pub async fn run_event_bridge(
    task_manager: Arc<dyn TaskManager>,
    event_broadcaster: EventBroadcaster,
    settings: Arc<RwLock<Settings>>,
) {
    let mut rx = task_manager.subscribe();
    let mut dock_counters: HashMap<String, (usize, usize)> = HashMap::new();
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
                    dock_counters.insert(dock_id.clone(), (0, 0));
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

                let entry = dock_counters.entry(dock_id.clone()).or_insert((0, 0));
                match status.as_str() {
                    "success" => {
                        entry.0 += 1;
                        if entry.1 > 0 && notif_sync_events != Some(false) {
                            event_broadcaster.broadcast_sync_partial(&dock_id, entry.0, entry.1);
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
                        entry.1 += 1;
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
                                if entry.0 > 0 && notif_sync_events != Some(false) {
                                    event_broadcaster
                                        .broadcast_sync_partial(&dock_id, entry.0, entry.1);
                                } else if notif_sync_events != Some(false) {
                                    event_broadcaster.broadcast_sync_failed(
                                        &dock_id, &item_id, &item_id, err_msg,
                                    );
                                }
                            }
                        }
                    }
                    "cancelled" | "interrupted" => {
                        if notif_sync_events != Some(false) {
                            event_broadcaster
                                .broadcast_sync_failed(&dock_id, &item_id, &item_id, status);
                        }
                    }
                    _ => {}
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use async_trait::async_trait;
    use repoharbor_core::models::ChecksumAction;
    use repoharbor_core::task_manager::{RunningTaskInfo, TaskError, TaskSource};
    use std::path::PathBuf;
    use std::sync::Mutex;

    struct MockTaskManager {
        sender: Arc<Mutex<Option<tokio::sync::broadcast::Sender<TaskEvent>>>>,
    }

    impl MockTaskManager {
        fn new(
            capacity: usize,
        ) -> (
            Self,
            Arc<Mutex<Option<tokio::sync::broadcast::Sender<TaskEvent>>>>,
        ) {
            let (sender, _) = tokio::sync::broadcast::channel(capacity);
            let shared = Arc::new(Mutex::new(Some(sender)));
            (
                Self {
                    sender: shared.clone(),
                },
                shared,
            )
        }
    }

    #[async_trait]
    impl TaskManager for MockTaskManager {
        async fn submit(&self, _item_id: String, _source: TaskSource) -> Result<String, TaskError> {
            unimplemented!()
        }
        async fn submit_preview(
            &self,
            _item_id: String,
            _source: TaskSource,
        ) -> Result<String, TaskError> {
            unimplemented!()
        }
        async fn submit_release_preview(
            &self,
            _item_id: String,
            _source: TaskSource,
        ) -> Result<String, TaskError> {
            unimplemented!()
        }
        async fn submit_release(
            &self,
            _item_id: String,
            _source: TaskSource,
            _checksum_action: Option<ChecksumAction>,
            _preview_id: Option<String>,
        ) -> Result<String, TaskError> {
            unimplemented!()
        }
        async fn cancel(&self, _task_id: &str) -> Result<(), TaskError> {
            unimplemented!()
        }
        async fn is_item_running(&self, _item_id: &str) -> bool {
            false
        }
        async fn get_running_task_id_for_item(&self, _item_id: &str) -> Option<String> {
            None
        }
        async fn running_count(&self) -> usize {
            0
        }
        fn subscribe(&self) -> tokio::sync::broadcast::Receiver<TaskEvent> {
            let guard = self.sender.lock().unwrap();
            guard.as_ref().unwrap().subscribe()
        }
        async fn get_task_status(&self, _task_id: &str) -> Option<RunningTaskInfo> {
            None
        }
        fn available_permits(&self) -> usize {
            0
        }
        fn available_release_permits(&self) -> usize {
            0
        }
        fn effective_max_concurrency(&self) -> usize {
            0
        }
        fn max_concurrent_release_syncs(&self) -> usize {
            0
        }
        async fn update_cache_dir(&self, _new_path: PathBuf) -> Result<(), TaskError> {
            unimplemented!()
        }
        async fn clear_cache(&self) -> Result<u64, TaskError> {
            unimplemented!()
        }
        async fn get_cache_size(&self) -> u64 {
            0
        }
    }

    #[tokio::test]
    async fn test_event_bridge_breaks_on_closed() {
        let (mock, sender_shared) = MockTaskManager::new(16);
        let broadcaster = EventBroadcaster::new(16);
        let settings = Arc::new(RwLock::new(Settings::default()));

        let task_manager: Arc<dyn TaskManager> = Arc::new(mock);

        let handle = tokio::spawn(async move {
            run_event_bridge(task_manager, broadcaster, settings).await;
        });

        tokio::time::sleep(tokio::time::Duration::from_millis(50)).await;

        {
            let mut guard = sender_shared.lock().unwrap();
            *guard = None;
        }

        tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;
        assert!(
            handle.is_finished(),
            "event_bridge should exit when broadcast channel is closed"
        );
        let _ = handle.await;
    }

    #[tokio::test]
    async fn test_event_bridge_continues_on_lagged() {
        let (mock, sender_shared) = MockTaskManager::new(2);
        let broadcaster = EventBroadcaster::new(16);
        let settings = Arc::new(RwLock::new(Settings::default()));

        let task_manager: Arc<dyn TaskManager> = Arc::new(mock);
        let bridge_handle = tokio::spawn(async move {
            run_event_bridge(task_manager, broadcaster, settings).await;
        });

        tokio::time::sleep(tokio::time::Duration::from_millis(50)).await;

        {
            let guard = sender_shared.lock().unwrap();
            if let Some(ref sender) = *guard {
                for i in 0..10 {
                    let _ = sender.send(TaskEvent::PhaseChange {
                        task_id: format!("task-{i}"),
                        phase: "test".to_string(),
                        current: 0,
                        total: 1,
                    });
                }
            }
        }

        tokio::time::sleep(tokio::time::Duration::from_millis(300)).await;
        assert!(
            !bridge_handle.is_finished(),
            "event_bridge should continue running after lagged events"
        );

        {
            let mut guard = sender_shared.lock().unwrap();
            *guard = None;
        }

        tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;
        assert!(bridge_handle.is_finished());
        let _ = bridge_handle.await;
    }
}
