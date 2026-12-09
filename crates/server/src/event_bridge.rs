use crate::event_broadcaster::EventBroadcaster;
use repoharbor_core::models::Settings;
use repoharbor_core::repository::{GitRepoRepository, SyncItemRepository};
use repoharbor_core::task_manager::{TaskEvent, TaskManager};
use std::collections::HashMap;
use std::sync::{Arc, RwLock};

/// Resolves a sync item id into a human-readable name for notifications
/// (FB-17). Abstracted as a trait so the bridge loop stays testable without
/// full repository mocks.
#[async_trait::async_trait]
pub trait ItemNamer: Send + Sync {
    async fn item_name(&self, item_id: &str) -> String;
}

/// DB-backed implementation. Builds "owner/repo (branch)" for source items
/// and "owner/repo" otherwise — mirroring the frontend's sync-item display
/// name — and falls back to the raw id when lookups fail.
pub struct DbItemNamer {
    item_repo: Arc<dyn SyncItemRepository>,
    git_repo: Arc<dyn GitRepoRepository>,
    cache: tokio::sync::Mutex<HashMap<String, String>>,
}

impl DbItemNamer {
    pub fn new(
        item_repo: Arc<dyn SyncItemRepository>,
        git_repo: Arc<dyn GitRepoRepository>,
    ) -> Self {
        Self {
            item_repo,
            git_repo,
            cache: tokio::sync::Mutex::new(HashMap::new()),
        }
    }
}

#[async_trait::async_trait]
impl ItemNamer for DbItemNamer {
    async fn item_name(&self, item_id: &str) -> String {
        if let Some(cached) = self.cache.lock().await.get(item_id) {
            return cached.clone();
        }
        let name = match self.item_repo.get(item_id).await {
            Ok(Some(item)) => {
                let repo_part = match self.git_repo.get(&item.repo_id).await {
                    Ok(Some(repo)) => format!("{}/{}", repo.owner, repo.repo),
                    _ => String::new(),
                };
                let show_branch = item.item_type == "source" && !item.branch.trim().is_empty();
                match (repo_part.is_empty(), show_branch) {
                    (false, true) => format!("{repo_part} ({})", item.branch.trim()),
                    (false, false) => repo_part,
                    (true, true) => item.branch.trim().to_string(),
                    (true, false) => item_id.to_string(),
                }
            }
            _ => item_id.to_string(),
        };
        // Only cache successful resolutions so a transient DB failure can be
        // retried on the next event.
        if name != item_id {
            self.cache
                .lock()
                .await
                .insert(item_id.to_string(), name.clone());
        }
        name
    }
}

pub async fn run_event_bridge(
    task_manager: Arc<dyn TaskManager>,
    event_broadcaster: EventBroadcaster,
    settings: Arc<RwLock<Settings>>,
    item_namer: Arc<dyn ItemNamer>,
) {
    let mut rx = task_manager.subscribe();
    let mut dock_counters: HashMap<String, (usize, usize, usize)> = HashMap::new();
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
                task_id: _,
                dock_id,
                item_id,
                phase,
                current,
                total,
            } => {
                if notif_sync_events != Some(false) {
                    event_broadcaster
                        .broadcast_sync_progress(dock_id, item_id, phase, *current, *total);
                }
            }
            TaskEvent::CloneProgress {
                task_id: _,
                dock_id,
                item_id,
                percent: _,
                current,
                total,
            } => {
                if notif_sync_events != Some(false) {
                    event_broadcaster
                        .broadcast_sync_progress(dock_id, item_id, "clone", *current, *total);
                }
            }
            TaskEvent::TaskCompleted {
                task_id: _,
                dock_id,
                item_id,
                status,
                duration_secs,
                error,
                category,
                files_added: _,
                files_modified: _,
                files_deleted: _,
                preview_id: _,
                preview: _,
                checksum_mismatches: _,
            } => {
                let (started, succeeded, failed) = {
                    let entry = dock_counters.entry(dock_id.clone()).or_insert((0, 0, 0));
                    match status.as_str() {
                        "success" => {
                            entry.1 += 1;
                        }
                        "failed" => {
                            entry.2 += 1;
                        }
                        "cancelled" | "interrupted" => {
                            entry.2 += 1;
                        }
                        _ => {}
                    }
                    *entry
                };

                let all_done = started > 0 && succeeded + failed == started;

                match status.as_str() {
                    "success" => {
                        if all_done {
                            if notif_sync_events != Some(false) {
                                if failed == 0 {
                                    let item_name = item_namer.item_name(item_id).await;
                                    event_broadcaster.broadcast_sync_completed(
                                        dock_id,
                                        item_id,
                                        &item_name,
                                        *duration_secs as f64,
                                    );
                                } else if succeeded > 0 {
                                    event_broadcaster
                                        .broadcast_sync_partial(dock_id, succeeded, failed);
                                }
                            }
                            dock_counters.remove(dock_id);
                        }
                    }
                    "failed" => {
                        let cat = category.as_deref().unwrap_or("unknown");
                        let err_msg = error.as_deref().unwrap_or("");
                        match cat {
                            "auth" => {
                                if notif_auth_events != Some(false) {
                                    event_broadcaster.broadcast_auth_failed(item_id, err_msg);
                                }
                                if all_done {
                                    if notif_sync_events != Some(false) {
                                        if succeeded > 0 {
                                            event_broadcaster
                                                .broadcast_sync_partial(dock_id, succeeded, failed);
                                        } else {
                                            let item_name = item_namer.item_name(item_id).await;
                                            event_broadcaster.broadcast_sync_failed(
                                                dock_id, item_id, &item_name, err_msg,
                                            );
                                        }
                                    }
                                    dock_counters.remove(dock_id);
                                }
                            }
                            "api_rate_limit" => {
                                if notif_auth_events != Some(false) {
                                    event_broadcaster.broadcast_quota_exceeded("github", 0);
                                }
                                if all_done {
                                    if notif_sync_events != Some(false) {
                                        if succeeded > 0 {
                                            event_broadcaster
                                                .broadcast_sync_partial(dock_id, succeeded, failed);
                                        } else {
                                            let item_name = item_namer.item_name(item_id).await;
                                            event_broadcaster.broadcast_sync_failed(
                                                dock_id, item_id, &item_name, err_msg,
                                            );
                                        }
                                    }
                                    dock_counters.remove(dock_id);
                                }
                            }
                            _ => {
                                if all_done {
                                    if notif_sync_events != Some(false) {
                                        if succeeded > 0 {
                                            event_broadcaster
                                                .broadcast_sync_partial(dock_id, succeeded, failed);
                                        } else {
                                            let item_name = item_namer.item_name(item_id).await;
                                            event_broadcaster.broadcast_sync_failed(
                                                dock_id, item_id, &item_name, err_msg,
                                            );
                                        }
                                    }
                                    dock_counters.remove(dock_id);
                                }
                            }
                        }
                    }
                    "cancelled" | "interrupted" => {
                        if all_done {
                            if notif_sync_events != Some(false) {
                                if succeeded > 0 {
                                    event_broadcaster
                                        .broadcast_sync_partial(dock_id, succeeded, failed);
                                } else {
                                    let item_name = item_namer.item_name(item_id).await;
                                    event_broadcaster.broadcast_sync_failed(
                                        dock_id, item_id, &item_name, status,
                                    );
                                }
                            }
                            dock_counters.remove(dock_id);
                        }
                    }
                    _ => {}
                }
            }
            TaskEvent::TaskStarted {
                task_id: _,
                dock_id,
                item_id,
            } => {
                let entry = dock_counters.entry(dock_id.clone()).or_insert((0, 0, 0));
                if entry.0 == entry.1 + entry.2 {
                    *entry = (1, 0, 0);
                } else {
                    entry.0 += 1;
                }
                if notif_sync_events != Some(false) {
                    let item_name = item_namer.item_name(item_id).await;
                    event_broadcaster.broadcast_sync_started(dock_id, item_id, &item_name);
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
        task_info: Arc<Mutex<Option<RunningTaskInfo>>>,
    }

    /// Test double that maps ids to fixed display names.
    struct FixedItemNamer;

    #[async_trait]
    impl ItemNamer for FixedItemNamer {
        async fn item_name(&self, item_id: &str) -> String {
            match item_id {
                "item-1" => "octocat/hello-world (main)".to_string(),
                "item-2" => "alibaba/fastjson".to_string(),
                other => format!("repo-of-{other}"),
            }
        }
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
                    task_info: Arc::new(Mutex::new(None)),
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
            let guard = self.task_info.lock().unwrap();
            guard.clone()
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
            run_event_bridge(
                task_manager,
                broadcaster,
                settings,
                Arc::new(FixedItemNamer),
            )
            .await;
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
            run_event_bridge(
                task_manager,
                broadcaster,
                settings,
                Arc::new(FixedItemNamer),
            )
            .await;
        });

        tokio::time::sleep(tokio::time::Duration::from_millis(50)).await;

        {
            let guard = sender_shared.lock().unwrap();
            if let Some(ref sender) = *guard {
                for i in 0..10 {
                    let _ = sender.send(TaskEvent::PhaseChange {
                        task_id: format!("task-{i}"),
                        dock_id: "dock-test".to_string(),
                        item_id: "item-test".to_string(),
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

    #[tokio::test]
    async fn test_event_bridge_event_routing() {
        let (mock, sender_shared) = MockTaskManager::new(16);
        let broadcaster = EventBroadcaster::new(16);
        let mut rx = broadcaster.subscribe();
        let settings = Arc::new(RwLock::new(Settings::default()));

        let task_manager: Arc<dyn TaskManager> = Arc::new(mock);

        let bridge_handle = tokio::spawn(async move {
            run_event_bridge(
                task_manager,
                broadcaster,
                settings,
                Arc::new(FixedItemNamer),
            )
            .await;
        });

        tokio::time::sleep(tokio::time::Duration::from_millis(50)).await;

        // 1. Send TaskStarted → broadcasts sync_started
        {
            let guard = sender_shared.lock().unwrap();
            if let Some(ref sender) = *guard {
                let _ = sender.send(TaskEvent::TaskStarted {
                    task_id: "task-1".to_string(),
                    dock_id: "dock-1".to_string(),
                    item_id: "item-1".to_string(),
                });
            }
        }

        // First event: sync_started (from TaskStarted handler)
        let event = tokio::time::timeout(tokio::time::Duration::from_secs(2), rx.recv())
            .await
            .expect("timed out waiting for sync_started")
            .expect("broadcast channel closed");
        assert_eq!(event.event_type, "sync_started");
        assert_eq!(event.data["dock_id"], "dock-1");
        assert_eq!(event.data["item_id"], "item-1");
        // FB-17: the notification title must be a real item name, not the id.
        assert_eq!(event.data["item_name"], "octocat/hello-world (main)");
        assert!(
            event.data["message"]
                .as_str()
                .unwrap()
                .contains("octocat/hello-world"),
            "sync_started message should mention the item: {}",
            event.data["message"]
        );

        // 2. Send PhaseChange (clone, current=0) → broadcasts sync_progress
        {
            let guard = sender_shared.lock().unwrap();
            if let Some(ref sender) = *guard {
                let _ = sender.send(TaskEvent::PhaseChange {
                    task_id: "task-1".to_string(),
                    dock_id: "dock-1".to_string(),
                    item_id: "item-1".to_string(),
                    phase: "clone".to_string(),
                    current: 0,
                    total: 1,
                });
            }
        }

        // Second event: sync_progress (from PhaseChange handler)
        let event = tokio::time::timeout(tokio::time::Duration::from_secs(2), rx.recv())
            .await
            .expect("timed out waiting for sync_progress")
            .expect("broadcast channel closed");
        assert_eq!(event.event_type, "sync_progress");
        assert_eq!(event.data["dock_id"], "dock-1");
        assert_eq!(event.data["phase"], "clone");

        // 3. Send CloneProgress → broadcasts sync_progress
        {
            let guard = sender_shared.lock().unwrap();
            if let Some(ref sender) = *guard {
                let _ = sender.send(TaskEvent::CloneProgress {
                    task_id: "task-1".to_string(),
                    dock_id: "dock-1".to_string(),
                    item_id: "item-1".to_string(),
                    percent: 50,
                    current: 1,
                    total: 2,
                });
            }
        }

        let event = tokio::time::timeout(tokio::time::Duration::from_secs(2), rx.recv())
            .await
            .expect("timed out waiting for sync_progress from CloneProgress")
            .expect("broadcast channel closed");
        assert_eq!(event.event_type, "sync_progress");
        assert_eq!(event.data["dock_id"], "dock-1");
        assert_eq!(event.data["phase"], "clone");

        // 4. Send TaskCompleted (success) → broadcasts sync_completed
        {
            let guard = sender_shared.lock().unwrap();
            if let Some(ref sender) = *guard {
                let _ = sender.send(TaskEvent::TaskCompleted {
                    task_id: "task-1".to_string(),
                    dock_id: "dock-1".to_string(),
                    item_id: "item-1".to_string(),
                    status: "success".to_string(),
                    duration_secs: 42,
                    files_added: Some(10),
                    files_modified: Some(5),
                    files_deleted: Some(2),
                    error: None,
                    category: None,
                    preview_id: None,
                    preview: None,
                    checksum_mismatches: None,
                });
            }
        }

        let event = tokio::time::timeout(tokio::time::Duration::from_secs(2), rx.recv())
            .await
            .expect("timed out waiting for sync_completed")
            .expect("broadcast channel closed");
        assert_eq!(event.event_type, "sync_completed");
        assert_eq!(event.data["dock_id"], "dock-1");
        assert_eq!(event.data["item_id"], "item-1");
        // FB-17: completed notifications carry a readable name and summary.
        assert_eq!(event.data["item_name"], "octocat/hello-world (main)");
        assert!(
            event.data["message"].as_str().unwrap().contains("42.0s"),
            "sync_completed message should include the duration: {}",
            event.data["message"]
        );

        // Clean up
        {
            let mut guard = sender_shared.lock().unwrap();
            *guard = None;
        }

        tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;
        assert!(bridge_handle.is_finished());
        let _ = bridge_handle.await;
    }

    #[tokio::test]
    async fn test_event_bridge_multi_task_concurrent() {
        let (mock, sender_shared) = MockTaskManager::new(16);
        let broadcaster = EventBroadcaster::new(16);
        let mut rx = broadcaster.subscribe();
        let settings = Arc::new(RwLock::new(Settings::default()));

        let task_manager: Arc<dyn TaskManager> = Arc::new(mock);

        let bridge_handle = tokio::spawn(async move {
            run_event_bridge(
                task_manager,
                broadcaster,
                settings,
                Arc::new(FixedItemNamer),
            )
            .await;
        });

        tokio::time::sleep(tokio::time::Duration::from_millis(50)).await;

        {
            let guard = sender_shared.lock().unwrap();
            if let Some(ref sender) = *guard {
                let _ = sender.send(TaskEvent::TaskStarted {
                    task_id: "task-1".to_string(),
                    dock_id: "dock-1".to_string(),
                    item_id: "item-1".to_string(),
                });
                let _ = sender.send(TaskEvent::TaskStarted {
                    task_id: "task-2".to_string(),
                    dock_id: "dock-1".to_string(),
                    item_id: "item-2".to_string(),
                });
                let _ = sender.send(TaskEvent::PhaseChange {
                    task_id: "task-1".to_string(),
                    dock_id: "dock-1".to_string(),
                    item_id: "item-1".to_string(),
                    phase: "clone".to_string(),
                    current: 0,
                    total: 1,
                });
                let _ = sender.send(TaskEvent::PhaseChange {
                    task_id: "task-2".to_string(),
                    dock_id: "dock-1".to_string(),
                    item_id: "item-2".to_string(),
                    phase: "download".to_string(),
                    current: 0,
                    total: 1,
                });
            }
        }

        for i in 0..4 {
            let event = tokio::time::timeout(tokio::time::Duration::from_secs(2), rx.recv())
                .await
                .unwrap_or_else(|_| panic!("timed out waiting for event {i}"))
                .expect("broadcast channel closed");
            if i < 2 {
                assert_eq!(event.event_type, "sync_started");
            } else {
                assert_eq!(event.event_type, "sync_progress");
            }
        }

        {
            let guard = sender_shared.lock().unwrap();
            if let Some(ref sender) = *guard {
                let _ = sender.send(TaskEvent::TaskCompleted {
                    task_id: "task-1".to_string(),
                    dock_id: "dock-1".to_string(),
                    item_id: "item-1".to_string(),
                    status: "success".to_string(),
                    duration_secs: 10,
                    files_added: Some(5),
                    files_modified: Some(3),
                    files_deleted: Some(1),
                    error: None,
                    category: None,
                    preview_id: None,
                    preview: None,
                    checksum_mismatches: None,
                });
            }
        }

        let result = tokio::time::timeout(tokio::time::Duration::from_millis(300), rx.recv()).await;
        assert!(
            result.is_err(),
            "should not receive sync_completed when only 1 of 2 tasks done"
        );

        {
            let guard = sender_shared.lock().unwrap();
            if let Some(ref sender) = *guard {
                let _ = sender.send(TaskEvent::TaskCompleted {
                    task_id: "task-2".to_string(),
                    dock_id: "dock-1".to_string(),
                    item_id: "item-2".to_string(),
                    status: "success".to_string(),
                    duration_secs: 20,
                    files_added: Some(2),
                    files_modified: Some(1),
                    files_deleted: Some(0),
                    error: None,
                    category: None,
                    preview_id: None,
                    preview: None,
                    checksum_mismatches: None,
                });
            }
        }

        let event = tokio::time::timeout(tokio::time::Duration::from_secs(2), rx.recv())
            .await
            .expect("timed out waiting for sync_completed")
            .expect("broadcast channel closed");
        assert_eq!(event.event_type, "sync_completed");
        assert_eq!(event.data["dock_id"], "dock-1");

        {
            let mut guard = sender_shared.lock().unwrap();
            *guard = None;
        }

        tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;
        assert!(bridge_handle.is_finished());
        let _ = bridge_handle.await;
    }
}
