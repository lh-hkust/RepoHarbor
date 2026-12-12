use crate::event_broadcaster::EventBroadcaster;
use repoharbor_core::models::Settings;
use repoharbor_core::repository::{GitRepoRepository, SyncItemRepository};
use repoharbor_core::task_manager::{
    TaskEvent, TaskManager, ERROR_CATEGORY_MASS_DELETION, TASK_STATUS_AWAITING_CONFIRMATION,
    TASK_STATUS_CANCELLED, TASK_STATUS_INTERRUPTED, TASK_STATUS_PARTIAL,
};
use std::collections::{HashMap, HashSet};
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

/// How a settled task counts towards its dock batch (T5/T19). Cancelled,
/// interrupted, awaiting and partial tasks are settled, but they are
/// neither a success nor a failure, so they never inflate the failure count
/// of a batch summary.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Succeeded,
    Failed,
    /// A checksum conflict is parked on a user decision.
    Awaiting,
    /// Finished with intentionally preserved local files.
    Partial,
    /// Stopped before producing a result: a user cancel, or an
    /// interruption such as a service restart.
    Cancelled,
    Unknown,
}

fn classify(status: &str) -> Outcome {
    match status {
        "success" => Outcome::Succeeded,
        "failed" => Outcome::Failed,
        TASK_STATUS_AWAITING_CONFIRMATION => Outcome::Awaiting,
        TASK_STATUS_PARTIAL => Outcome::Partial,
        TASK_STATUS_CANCELLED | TASK_STATUS_INTERRUPTED => Outcome::Cancelled,
        _ => Outcome::Unknown,
    }
}

/// The tasks of one dock that started together, counted by real outcome.
#[derive(Debug, Default)]
struct DockBatch {
    /// Tasks of the batch that have not settled yet.
    pending: HashSet<String>,
    succeeded: usize,
    failed: usize,
    /// The success and the failure that settled last, so the batch-level
    /// notification names the right item even when a cancelled or awaiting
    /// task is the one that completes the batch.
    last_success: Option<BatchSuccess>,
    last_failure: Option<BatchFailure>,
}

#[derive(Debug, Clone)]
struct BatchSuccess {
    item_id: String,
    duration_secs: u64,
}

#[derive(Debug, Clone)]
struct BatchFailure {
    item_id: String,
    error: String,
}

impl DockBatch {
    fn record(&mut self, outcome: Outcome, item_id: &str, duration_secs: u64, error: Option<&str>) {
        match outcome {
            Outcome::Succeeded => {
                self.succeeded += 1;
                self.last_success = Some(BatchSuccess {
                    item_id: item_id.to_string(),
                    duration_secs,
                });
            }
            Outcome::Failed => {
                self.failed += 1;
                self.last_failure = Some(BatchFailure {
                    item_id: item_id.to_string(),
                    error: error.unwrap_or_default().to_string(),
                });
            }
            Outcome::Awaiting | Outcome::Partial | Outcome::Cancelled | Outcome::Unknown => {}
        }
    }
}

/// The facts about one settled task that its notifications are built from.
struct SettledTask<'a> {
    task_id: &'a str,
    dock_id: &'a str,
    item_id: &'a str,
    status: &'a str,
    duration_secs: u64,
    error: Option<&'a str>,
    category: Option<&'a str>,
    mismatch_count: usize,
}

/// Detail line of a `sync_awaiting` notification: the parked reason when the
/// task carries one (a preview parked on its exceptions, U4b), otherwise the
/// checksum-conflict phrasing a release conflict parks with (T9).
fn awaiting_detail(task: &SettledTask<'_>) -> String {
    if let Some(error) = task.error {
        return error.to_string();
    }
    if task.mismatch_count > 0 {
        format!(
            "{} file(s) differ from the checksum manifest",
            task.mismatch_count
        )
    } else {
        "a checksum conflict is waiting for a decision".to_string()
    }
}

/// Events for one settled task, sent the moment it settles. The success or
/// failure of a task tracked by a dock batch is reported by the batch
/// summary instead; a `standalone` task has no batch, so it is reported
/// here. Cancellations, awaiting confirmations and partial results are
/// always reported here, one event per task.
async fn report_settled_task(
    task: &SettledTask<'_>,
    standalone: bool,
    event_broadcaster: &EventBroadcaster,
    item_namer: &dyn ItemNamer,
    notif_auth_events: Option<bool>,
) {
    match classify(task.status) {
        Outcome::Succeeded => {
            if standalone {
                let item_name = item_namer.item_name(task.item_id).await;
                event_broadcaster.broadcast_sync_completed(
                    task.dock_id,
                    task.item_id,
                    &item_name,
                    task.duration_secs as f64,
                );
            }
        }
        Outcome::Failed => {
            let category = task.category.unwrap_or("unknown");
            let error = task.error.unwrap_or("");
            match category {
                "auth" => {
                    if notif_auth_events != Some(false) {
                        event_broadcaster.broadcast_auth_failed(task.item_id, error);
                    }
                }
                "api_rate_limit" => {
                    if notif_auth_events != Some(false) {
                        event_broadcaster.broadcast_quota_exceeded("github", 0);
                    }
                }
                _ => {}
            }
            if standalone {
                let item_name = item_namer.item_name(task.item_id).await;
                event_broadcaster.broadcast_sync_failed(
                    task.dock_id,
                    task.item_id,
                    &item_name,
                    error,
                );
            }
        }
        Outcome::Awaiting => {
            let item_name = item_namer.item_name(task.item_id).await;
            // U4b: a mass-deletion guard park is a safety stop, not a
            // checksum decision point. Report it through the error-level
            // `sync_failed` channel so it lands in the notification center
            // and raises the unread-failure banner (FB-38) instead of a
            // transient toast: the item paused itself and needs a decision.
            if task.category == Some(ERROR_CATEGORY_MASS_DELETION) {
                event_broadcaster.broadcast_sync_failed(
                    task.dock_id,
                    task.item_id,
                    &item_name,
                    task.error.unwrap_or("mass deletion detected"),
                );
            } else {
                event_broadcaster.broadcast_sync_awaiting(
                    task.dock_id,
                    task.task_id,
                    task.item_id,
                    &item_name,
                    &awaiting_detail(task),
                );
            }
        }
        Outcome::Partial => {
            let item_name = item_namer.item_name(task.item_id).await;
            event_broadcaster.broadcast_sync_partial_item(
                task.dock_id,
                task.task_id,
                task.item_id,
                &item_name,
                task.error.unwrap_or("local files were kept"),
            );
        }
        Outcome::Cancelled => {
            let item_name = item_namer.item_name(task.item_id).await;
            event_broadcaster.broadcast_sync_cancelled(
                task.dock_id,
                task.task_id,
                task.item_id,
                &item_name,
                task.status == TASK_STATUS_INTERRUPTED,
            );
        }
        Outcome::Unknown => {
            tracing::warn!(
                task_id = %task.task_id,
                item_id = %task.item_id,
                status = %task.status,
                "event_bridge: ignored task completion with unknown status"
            );
        }
    }
}

/// Batch-level notification once every task of a dock batch settled. A
/// batch with both successes and failures reports both counts; a batch of
/// only successes or only failures names the item that settled last. A
/// batch without any success or failure was already reported task by task.
async fn report_batch(
    batch: &DockBatch,
    dock_id: &str,
    event_broadcaster: &EventBroadcaster,
    item_namer: &dyn ItemNamer,
) {
    if batch.succeeded > 0 && batch.failed > 0 {
        event_broadcaster.broadcast_sync_partial(dock_id, batch.succeeded, batch.failed);
    } else if let Some(failure) = &batch.last_failure {
        let item_name = item_namer.item_name(&failure.item_id).await;
        event_broadcaster.broadcast_sync_failed(
            dock_id,
            &failure.item_id,
            &item_name,
            &failure.error,
        );
    } else if let Some(success) = &batch.last_success {
        let item_name = item_namer.item_name(&success.item_id).await;
        event_broadcaster.broadcast_sync_completed(
            dock_id,
            &success.item_id,
            &item_name,
            success.duration_secs as f64,
        );
    }
}

pub async fn run_event_bridge(
    task_manager: Arc<dyn TaskManager>,
    event_broadcaster: EventBroadcaster,
    settings: Arc<RwLock<Settings>>,
    item_namer: Arc<dyn ItemNamer>,
) {
    let mut rx = task_manager.subscribe();
    let mut dock_batches: HashMap<String, DockBatch> = HashMap::new();
    loop {
        let task_event = match rx.recv().await {
            Ok(event) => event,
            Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                // The skipped events may be task starts or completions, so
                // the per-dock accounting can no longer be trusted. Drop it:
                // later completions are then reported on their own instead
                // of feeding a batch that would never complete.
                dock_batches.clear();
                tracing::warn!(
                    skipped = n,
                    "event_bridge: broadcast lagged, dropped dock batch state"
                );
                continue;
            }
            Err(tokio::sync::broadcast::error::RecvError::Closed) => {
                tracing::info!("event_bridge: broadcast channel closed, shutting down");
                break;
            }
        };
        let (notif_sync_events, notif_auth_events) = {
            let settings_guard = settings.read().unwrap_or_else(|e| e.into_inner());
            (
                settings_guard.notif_sync_events,
                settings_guard.notif_auth_events,
            )
        };
        let sync_notifications = notif_sync_events != Some(false);

        match &task_event {
            TaskEvent::PhaseChange {
                task_id: _,
                dock_id,
                item_id,
                phase,
                current,
                total,
            } => {
                if sync_notifications {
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
                if sync_notifications {
                    event_broadcaster
                        .broadcast_sync_progress(dock_id, item_id, "clone", *current, *total);
                }
            }
            TaskEvent::TaskCompleted {
                task_id,
                dock_id,
                item_id,
                status,
                duration_secs,
                error,
                category,
                checksum_mismatches,
                ..
            } => {
                // A task belongs to a dock batch only while that batch still
                // waits for it. A completion no batch expects — the bridge
                // restarted or lagged since the task started, or a parked
                // conflict task reporting later how a decision settled it
                // (T19a) — is reported on its own and leaves the batches
                // untouched: it is counted by none of them.
                let standalone = match dock_batches.get_mut(dock_id) {
                    Some(batch) => !batch.pending.remove(task_id),
                    None => true,
                };
                if !standalone {
                    if let Some(batch) = dock_batches.get_mut(dock_id) {
                        batch.record(classify(status), item_id, *duration_secs, error.as_deref());
                    }
                }
                if sync_notifications {
                    let settled = SettledTask {
                        task_id,
                        dock_id,
                        item_id,
                        status,
                        duration_secs: *duration_secs,
                        error: error.as_deref(),
                        category: category.as_deref(),
                        mismatch_count: checksum_mismatches.as_ref().map_or(0, Vec::len),
                    };
                    report_settled_task(
                        &settled,
                        standalone,
                        &event_broadcaster,
                        item_namer.as_ref(),
                        notif_auth_events,
                    )
                    .await;
                }
                let batch_done = !standalone
                    && dock_batches
                        .get(dock_id)
                        .is_some_and(|b| b.pending.is_empty());
                if batch_done {
                    if let Some(batch) = dock_batches.remove(dock_id) {
                        if sync_notifications {
                            report_batch(&batch, dock_id, &event_broadcaster, item_namer.as_ref())
                                .await;
                        }
                    }
                }
            }
            TaskEvent::TaskStarted {
                task_id,
                dock_id,
                item_id,
            } => {
                dock_batches
                    .entry(dock_id.clone())
                    .or_default()
                    .pending
                    .insert(task_id.clone());
                if sync_notifications {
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
    use crate::event_broadcaster::SystemEvent;
    use async_trait::async_trait;
    use repoharbor_core::models::{ChecksumAction, ChecksumMismatch};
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

    // --- outcome accounting (T19, FB-23 / FB-28) --------------------------

    const DOCK: &str = "dock-1";

    fn started_event(task_id: &str, item_id: &str) -> TaskEvent {
        TaskEvent::TaskStarted {
            task_id: task_id.to_string(),
            dock_id: DOCK.to_string(),
            item_id: item_id.to_string(),
        }
    }

    fn completed_event(task_id: &str, item_id: &str, status: &str) -> TaskEvent {
        TaskEvent::TaskCompleted {
            task_id: task_id.to_string(),
            dock_id: DOCK.to_string(),
            item_id: item_id.to_string(),
            status: status.to_string(),
            duration_secs: 7,
            files_added: None,
            files_modified: None,
            files_deleted: None,
            error: None,
            category: None,
            preview_id: None,
            preview: None,
            checksum_mismatches: None,
        }
    }

    fn with_error(mut event: TaskEvent, error: &str) -> TaskEvent {
        if let TaskEvent::TaskCompleted { error: slot, .. } = &mut event {
            *slot = Some(error.to_string());
        }
        event
    }

    fn with_category(mut event: TaskEvent, category: &str) -> TaskEvent {
        if let TaskEvent::TaskCompleted { category: slot, .. } = &mut event {
            *slot = Some(category.to_string());
        }
        event
    }

    fn with_mismatches(mut event: TaskEvent, count: usize) -> TaskEvent {
        if let TaskEvent::TaskCompleted {
            checksum_mismatches: slot,
            ..
        } = &mut event
        {
            *slot = Some(
                (0..count)
                    .map(|i| ChecksumMismatch {
                        path: format!("v1.0/asset-{i}.zip"),
                        old_checksum: "old".to_string(),
                        new_checksum: "new".to_string(),
                    })
                    .collect(),
            );
        }
        event
    }

    /// Runs the bridge on an in-memory task channel. `push` feeds task
    /// events, `drain` reads the system events they produced.
    struct BridgeHarness {
        sender: Arc<Mutex<Option<tokio::sync::broadcast::Sender<TaskEvent>>>>,
        events: tokio::sync::broadcast::Receiver<SystemEvent>,
        handle: tokio::task::JoinHandle<()>,
    }

    impl BridgeHarness {
        async fn start() -> Self {
            let (mock, sender) = MockTaskManager::new(64);
            let broadcaster = EventBroadcaster::new(64);
            let events = broadcaster.subscribe();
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
            // Give the bridge time to subscribe before anything is sent.
            tokio::time::sleep(tokio::time::Duration::from_millis(30)).await;
            Self {
                sender,
                events,
                handle,
            }
        }

        fn push(&self, events: &[TaskEvent]) {
            let guard = self.sender.lock().unwrap();
            for event in events {
                let _ = guard.as_ref().unwrap().send(event.clone());
            }
        }

        /// Reads system events until the bridge has been quiet for a moment.
        async fn drain(&mut self) -> Vec<SystemEvent> {
            let mut collected = Vec::new();
            loop {
                match tokio::time::timeout(
                    tokio::time::Duration::from_millis(150),
                    self.events.recv(),
                )
                .await
                {
                    Ok(Ok(event)) => collected.push(event),
                    Ok(Err(tokio::sync::broadcast::error::RecvError::Lagged(_))) => continue,
                    _ => return collected,
                }
            }
        }

        fn types(events: &[SystemEvent]) -> Vec<&str> {
            events.iter().map(|e| e.event_type.as_str()).collect()
        }

        async fn stop(self) {
            *self.sender.lock().unwrap() = None;
            tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;
            let _ = self.handle.await;
        }
    }

    #[test]
    fn test_classify_maps_every_task_status_to_an_outcome() {
        assert_eq!(classify("success"), Outcome::Succeeded);
        assert_eq!(classify("failed"), Outcome::Failed);
        assert_eq!(
            classify(TASK_STATUS_AWAITING_CONFIRMATION),
            Outcome::Awaiting
        );
        assert_eq!(classify(TASK_STATUS_PARTIAL), Outcome::Partial);
        assert_eq!(classify(TASK_STATUS_CANCELLED), Outcome::Cancelled);
        assert_eq!(classify(TASK_STATUS_INTERRUPTED), Outcome::Cancelled);
        assert_eq!(classify("something-new"), Outcome::Unknown);
    }

    #[tokio::test]
    async fn test_event_bridge_cancelled_sync_is_not_reported_as_failure() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            completed_event("task-1", "item-1", TASK_STATUS_CANCELLED),
        ]);
        let events = bridge.drain().await;

        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_cancelled"],
            "a user cancel must raise its own event, never a failure"
        );
        let cancelled = &events[1];
        assert_eq!(cancelled.data["dock_id"], DOCK);
        assert_eq!(cancelled.data["item_id"], "item-1");
        assert_eq!(cancelled.data["task_id"], "task-1");
        assert_eq!(cancelled.data["reason"], "cancelled");
        assert_eq!(
            cancelled.data["message"],
            "Sync cancelled for octocat/hello-world (main)"
        );
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_interrupted_sync_is_reported_as_cancelled() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            completed_event("task-1", "item-1", TASK_STATUS_INTERRUPTED),
        ]);
        let events = bridge.drain().await;

        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_cancelled"],
            "an interruption is an aborted sync, not a failure of the item"
        );
        assert_eq!(events[1].data["reason"], "interrupted");
        assert_eq!(
            events[1].data["message"],
            "Sync interrupted for octocat/hello-world (main)"
        );
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_awaiting_confirmation_is_reported_as_sync_awaiting() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            with_mismatches(
                completed_event("task-1", "item-1", TASK_STATUS_AWAITING_CONFIRMATION),
                2,
            ),
        ]);
        let events = bridge.drain().await;

        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_awaiting"],
            "a parked conflict needs a decision; it is neither completed nor failed"
        );
        let awaiting = &events[1];
        assert_eq!(awaiting.data["item_id"], "item-1");
        assert_eq!(awaiting.data["task_id"], "task-1");
        let message = awaiting.data["message"].as_str().unwrap();
        assert!(message.starts_with("Sync needs confirmation for octocat/hello-world (main)"));
        assert!(message.contains("2 file(s)"), "message: {message}");
        bridge.stop().await;
    }

    /// U4b: a sync parked by the mass-deletion guard is a safety stop — it
    /// must be an error-level `sync_failed` notification (so it persists and
    /// raises the unread-failure banner), not a completed or warning event.
    #[tokio::test]
    async fn test_event_bridge_mass_deletion_park_is_reported_as_error() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            with_category(
                with_error(
                    completed_event("task-1", "item-1", TASK_STATUS_AWAITING_CONFIRMATION),
                    "mass deletion warning: 8 of 8 pending changes (100%) are deletions, \
                     sync paused awaiting confirmation",
                ),
                ERROR_CATEGORY_MASS_DELETION,
            ),
        ]);
        let events = bridge.drain().await;

        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_failed"],
            "a mass-deletion park is a safety stop, not a completion or a mere warning"
        );
        let failed = &events[1];
        assert_eq!(failed.data["item_id"], "item-1");
        assert_eq!(failed.data["item_name"], "octocat/hello-world (main)");
        let message = failed.data["message"].as_str().unwrap();
        assert!(message.starts_with("Sync failed for octocat/hello-world (main)"));
        assert!(
            message.contains("mass deletion warning"),
            "message: {message}"
        );
        assert!(message.contains("8 of 8"), "message: {message}");
        bridge.stop().await;
    }

    /// U4b: a preview parked on its exceptions reports the parked reason in
    /// the `sync_awaiting` notification instead of a fake completion.
    #[tokio::test]
    async fn test_event_bridge_parked_preview_reports_the_exception_detail() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            with_error(
                completed_event("task-1", "item-1", TASK_STATUS_AWAITING_CONFIRMATION),
                "license type changed from MIT to GPL (LICENSE)",
            ),
        ]);
        let events = bridge.drain().await;

        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_awaiting"],
            "a preview parked on exceptions must not broadcast sync_completed"
        );
        let awaiting = &events[1];
        let message = awaiting.data["message"].as_str().unwrap();
        assert!(
            message.contains("license type changed from MIT to GPL"),
            "message: {message}"
        );
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_mixed_batch_reports_the_real_counts() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            started_event("task-2", "item-2"),
            started_event("task-3", "item-3"),
            started_event("task-4", "item-4"),
        ]);
        bridge.push(&[
            completed_event("task-1", "item-1", "success"),
            with_error(
                completed_event("task-2", "item-2", "failed"),
                "network unreachable",
            ),
            with_mismatches(
                completed_event("task-3", "item-3", TASK_STATUS_AWAITING_CONFIRMATION),
                1,
            ),
            completed_event("task-4", "item-4", TASK_STATUS_CANCELLED),
        ]);
        let events = bridge.drain().await;

        assert_eq!(
            BridgeHarness::types(&events),
            [
                "sync_started",
                "sync_started",
                "sync_started",
                "sync_started",
                "sync_awaiting",
                "sync_cancelled",
                "sync_partial",
            ],
            "each non-success outcome is reported once, then the batch summary"
        );
        assert_eq!(events[4].data["item_id"], "item-3");
        assert_eq!(events[5].data["item_id"], "item-4");
        let summary = events.last().unwrap();
        assert_eq!(summary.data["dock_id"], DOCK);
        assert_eq!(
            summary.data["succeeded"], 1,
            "the awaiting and the cancelled task are not successes"
        );
        assert_eq!(
            summary.data["failed"], 1,
            "only the real failure counts as failed"
        );
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_batch_with_success_and_cancel_completes_as_success() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            started_event("task-2", "item-2"),
            completed_event("task-1", "item-1", "success"),
            completed_event("task-2", "item-2", TASK_STATUS_CANCELLED),
        ]);
        let events = bridge.drain().await;

        assert_eq!(
            BridgeHarness::types(&events),
            [
                "sync_started",
                "sync_started",
                "sync_cancelled",
                "sync_completed"
            ],
            "a cancellation must not swallow the success of its batch"
        );
        assert_eq!(events[3].data["item_id"], "item-1");
        assert!(!events.iter().any(|e| e.event_type == "sync_partial"));
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_all_cancelled_batch_does_not_block_the_next_batch() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            started_event("task-2", "item-2"),
            completed_event("task-1", "item-1", TASK_STATUS_CANCELLED),
            completed_event("task-2", "item-2", TASK_STATUS_CANCELLED),
        ]);
        let events = bridge.drain().await;
        assert_eq!(
            BridgeHarness::types(&events),
            [
                "sync_started",
                "sync_started",
                "sync_cancelled",
                "sync_cancelled"
            ],
            "a batch without success or failure has no batch-level summary"
        );

        // The dock must not keep a stale batch: the next task forms a new
        // one that completes on its own.
        bridge.push(&[
            started_event("task-3", "item-3"),
            completed_event("task-3", "item-3", "success"),
        ]);
        let events = bridge.drain().await;
        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_completed"],
            "a stale dock entry must not silence later batches"
        );
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_failed_batch_reports_the_last_failure() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            started_event("task-2", "item-2"),
            with_error(
                completed_event("task-1", "item-1", "failed"),
                "first failure",
            ),
            with_error(
                completed_event("task-2", "item-2", "failed"),
                "second failure",
            ),
        ]);
        let events = bridge.drain().await;

        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_started", "sync_failed"]
        );
        let failure = &events[2];
        assert_eq!(failure.data["item_id"], "item-2");
        assert_eq!(failure.data["error"], "second failure");
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_auth_failure_is_reported_at_once() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            started_event("task-2", "item-2"),
            with_category(
                with_error(completed_event("task-1", "item-1", "failed"), "bad token"),
                "auth",
            ),
        ]);
        let events = bridge.drain().await;
        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_started", "auth_failed"]
        );

        bridge.push(&[completed_event("task-2", "item-2", "success")]);
        let events = bridge.drain().await;
        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_partial"],
            "an auth failure still counts as the batch's single failure"
        );
        assert_eq!(events[0].data["succeeded"], 1);
        assert_eq!(events[0].data["failed"], 1);
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_partial_completion_is_reported_per_item() {
        let mut bridge = BridgeHarness::start().await;
        bridge.push(&[
            started_event("task-1", "item-1"),
            with_error(
                completed_event("task-1", "item-1", TASK_STATUS_PARTIAL),
                "kept local version for 2 mismatched file(s)",
            ),
        ]);
        let events = bridge.drain().await;

        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_partial"]
        );
        let partial = &events[1];
        assert_eq!(partial.data["item_id"], "item-1");
        assert_eq!(partial.data["task_id"], "task-1");
        assert!(
            partial.data["message"]
                .as_str()
                .unwrap()
                .contains("kept local files"),
            "message: {}",
            partial.data["message"]
        );
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_completion_without_a_batch_is_reported_on_its_own() {
        let mut bridge = BridgeHarness::start().await;
        // No TaskStarted preceded these: the bridge restarted or lagged
        // since the tasks began.
        bridge.push(&[
            completed_event("task-1", "item-1", "success"),
            with_error(completed_event("task-2", "item-2", "failed"), "boom"),
        ]);
        let events = bridge.drain().await;
        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_completed", "sync_failed"],
            "untracked tasks are reported directly instead of poisoning a batch"
        );
        assert_eq!(events[0].data["item_id"], "item-1");
        assert_eq!(events[1].data["error"], "boom");

        // A batch that starts afterwards on the same dock still completes.
        bridge.push(&[
            started_event("task-3", "item-3"),
            completed_event("task-3", "item-3", "success"),
        ]);
        let events = bridge.drain().await;
        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_completed"]
        );
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_late_partial_of_a_parked_task_leaves_the_batch_untouched() {
        let mut bridge = BridgeHarness::start().await;
        // A checksum conflict parks task-1, which leaves its batch when it
        // settles as awaiting.
        bridge.push(&[
            started_event("task-1", "item-1"),
            with_mismatches(
                completed_event("task-1", "item-1", TASK_STATUS_AWAITING_CONFIRMATION),
                1,
            ),
        ]);
        let events = bridge.drain().await;
        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_started", "sync_awaiting"]
        );

        // The user's keep-existing decision runs as a new task of the dock.
        bridge.push(&[started_event("task-2", "item-1")]);
        let events = bridge.drain().await;
        assert_eq!(BridgeHarness::types(&events), ["sync_started"]);

        // Only then does the parked task report how the decision settled it.
        // No batch waits for it any more, so it is reported on its own.
        bridge.push(&[with_error(
            completed_event("task-1", "item-1", TASK_STATUS_PARTIAL),
            "conflict resolved: kept local version for 1 mismatched file(s)",
        )]);
        let events = bridge.drain().await;
        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_partial"],
            "a parked task that ended as partial is reported once, without a failure"
        );
        let partial = &events[0];
        assert_eq!(partial.data["task_id"], "task-1");
        assert_eq!(partial.data["item_id"], "item-1");
        assert!(
            partial.data.get("succeeded").is_none(),
            "an item-level partial, not a batch summary"
        );

        // The late event must not be counted as a success or a failure of
        // the decision run: that batch still reports its own single success.
        bridge.push(&[completed_event("task-2", "item-1", "success")]);
        let events = bridge.drain().await;
        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_completed"],
            "the late partial must not be counted by the batch of the decision run"
        );
        assert_eq!(events[0].data["item_id"], "item-1");
        bridge.stop().await;
    }

    #[tokio::test]
    async fn test_event_bridge_dismissed_awaiting_task_is_reported_as_cancelled() {
        let mut bridge = BridgeHarness::start().await;
        // Dismissing a parked conflict settles a task no batch waits for:
        // its batch ended when the conflict parked.
        bridge.push(&[completed_event("task-1", "item-1", TASK_STATUS_CANCELLED)]);
        let events = bridge.drain().await;
        assert_eq!(
            BridgeHarness::types(&events),
            ["sync_cancelled"],
            "a dismissed conflict is a cancellation, never a failure"
        );
        assert_eq!(events[0].data["task_id"], "task-1");
        assert_eq!(events[0].data["item_id"], "item-1");
        assert_eq!(events[0].data["reason"], "cancelled");
        bridge.stop().await;
    }
}
