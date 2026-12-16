use serde::Serialize;
use serde_json::json;
use tokio::sync::broadcast;

use crate::scan_progress::ScanProgress;

#[derive(Debug, Clone, Serialize)]
pub struct SystemEvent {
    pub id: String,
    #[serde(rename = "type")]
    pub event_type: String,
    pub data: serde_json::Value,
    pub timestamp: String,
}

impl SystemEvent {
    pub fn new(event_type: &str, data: serde_json::Value) -> Self {
        let id = uuid::Uuid::new_v4().to_string();
        let data = if let serde_json::Value::Object(mut map) = data {
            map.insert("id".to_string(), serde_json::Value::String(id.clone()));
            serde_json::Value::Object(map)
        } else {
            data
        };
        Self {
            id,
            event_type: event_type.to_string(),
            data,
            timestamp: chrono::Utc::now().to_rfc3339(),
        }
    }
}

#[derive(Clone)]
pub struct EventBroadcaster {
    sender: broadcast::Sender<SystemEvent>,
}

impl EventBroadcaster {
    pub fn new(capacity: usize) -> Self {
        let (sender, _) = broadcast::channel(capacity);
        Self { sender }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<SystemEvent> {
        self.sender.subscribe()
    }

    pub fn broadcast(&self, event: SystemEvent) {
        let _ = self.sender.send(event);
    }

    pub fn broadcast_sync_started(&self, dock_id: &str, item_id: &str, item_name: &str) {
        let event = SystemEvent::new(
            "sync_started",
            json!({
                "dock_id": dock_id,
                "item_id": item_id,
                "item_name": item_name,
                // FB-17: human-readable summary so notification consumers can
                // show a meaningful body without falling back to the event
                // type name. Additive field — existing consumers are unaffected.
                "message": format!("Sync started for {item_name}"),
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_sync_completed(
        &self,
        dock_id: &str,
        item_id: &str,
        item_name: &str,
        duration_secs: f64,
    ) {
        let event = SystemEvent::new(
            "sync_completed",
            json!({
                "dock_id": dock_id,
                "item_id": item_id,
                "item_name": item_name,
                "duration_secs": duration_secs,
                "message": format!("Sync completed for {item_name} in {duration_secs:.1}s"),
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_sync_failed(
        &self,
        dock_id: &str,
        item_id: &str,
        item_name: &str,
        error: &str,
    ) {
        let detail = if error.is_empty() {
            format!("Sync failed for {item_name}")
        } else {
            format!("Sync failed for {item_name}: {error}")
        };
        let event = SystemEvent::new(
            "sync_failed",
            json!({
                "dock_id": dock_id,
                "item_id": item_id,
                "item_name": item_name,
                "error": error,
                "message": detail,
            }),
        );
        let _ = self.sender.send(event);
    }

    /// A sync stopped without a result because the user cancelled it, or
    /// because the service interrupted it (T19, FB-28). Its own event name
    /// instead of `sync_failed`: a cancellation is not an error, so it must
    /// not raise the failure count or the error badge.
    pub fn broadcast_sync_cancelled(
        &self,
        dock_id: &str,
        task_id: &str,
        item_id: &str,
        item_name: &str,
        interrupted: bool,
    ) {
        let (reason, message) = if interrupted {
            ("interrupted", format!("Sync interrupted for {item_name}"))
        } else {
            ("cancelled", format!("Sync cancelled for {item_name}"))
        };
        let event = SystemEvent::new(
            "sync_cancelled",
            json!({
                "dock_id": dock_id,
                "task_id": task_id,
                "item_id": item_id,
                "item_name": item_name,
                "reason": reason,
                "message": message,
            }),
        );
        let _ = self.sender.send(event);
    }

    /// A sync parked on a user decision (T19, FB-23): a checksum conflict,
    /// or — U4b — a preview that detected exceptions. The task stays in
    /// `awaiting_confirmation` until the user decides; `detail` is the
    /// parked reason the notification shows.
    pub fn broadcast_sync_awaiting(
        &self,
        dock_id: &str,
        task_id: &str,
        item_id: &str,
        item_name: &str,
        detail: &str,
    ) {
        let event = SystemEvent::new(
            "sync_awaiting",
            json!({
                "dock_id": dock_id,
                "task_id": task_id,
                "item_id": item_id,
                "item_name": item_name,
                "message": format!("Sync needs confirmation for {item_name}: {detail}"),
            }),
        );
        let _ = self.sender.send(event);
    }

    /// Item-level `sync_partial`: one sync finished with intentionally kept
    /// local files. It is the late terminal event of the task that parked a
    /// checksum conflict, sent once the user's keep-existing (or
    /// skip-mismatched) decision settled it. It shares the event name with
    /// the dock-level batch summary but carries `item_id`/`task_id` and a
    /// message instead of counts.
    pub fn broadcast_sync_partial_item(
        &self,
        dock_id: &str,
        task_id: &str,
        item_id: &str,
        item_name: &str,
        detail: &str,
    ) {
        let event = SystemEvent::new(
            "sync_partial",
            json!({
                "dock_id": dock_id,
                "task_id": task_id,
                "item_id": item_id,
                "item_name": item_name,
                "message": format!("Sync completed with kept local files for {item_name}: {detail}"),
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_disk_warning(&self, path: &str, free_mb: u64, threshold_mb: u64) {
        let event = SystemEvent::new(
            "disk_warning",
            json!({
                "path": path,
                "free_mb": free_mb,
                "threshold_mb": threshold_mb,
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_dock_created(&self, dock_id: &str, dock_name: &str) {
        let event = SystemEvent::new(
            "dock_created",
            json!({
                "dock_id": dock_id,
                "dock_name": dock_name,
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_dock_deleted(&self, dock_id: &str, dock_name: &str) {
        let event = SystemEvent::new(
            "dock_deleted",
            json!({
                "dock_id": dock_id,
                "dock_name": dock_name,
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_auth_failed(&self, source: &str, error: &str) {
        let event = SystemEvent::new(
            "auth_failed",
            json!({
                "source": source,
                "error": error,
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_quota_exceeded(&self, platform: &str, remaining: u32) {
        let event = SystemEvent::new(
            "quota_exceeded",
            json!({
                "platform": platform,
                "remaining": remaining,
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_sync_partial(&self, dock_id: &str, succeeded: usize, failed: usize) {
        let event = SystemEvent::new(
            "sync_partial",
            json!({
                "dock_id": dock_id,
                "succeeded": succeeded,
                "failed": failed,
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_release_found(&self, repo: &str, tag: &str) {
        let event = SystemEvent::new(
            "release_found",
            json!({
                "repo": repo,
                "tag": tag,
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_release_updated(&self, repo: &str, tag: &str, field: &str) {
        let event = SystemEvent::new(
            "release_updated",
            json!({
                "repo": repo,
                "tag": tag,
                "field": field,
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_sync_progress(
        &self,
        dock_id: &str,
        item_id: &str,
        phase: &str,
        current: u64,
        total: u64,
    ) {
        let event = SystemEvent::new(
            "sync_progress",
            json!({
                "dock_id": dock_id,
                "item_id": item_id,
                "phase": phase,
                "current": current,
                "total": total,
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_service_pausing(&self) {
        let event = SystemEvent::new(
            "service_pausing",
            json!({"message": "Service is pausing for maintenance"}),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_operation_progress(
        &self,
        task_id: &str,
        dock_id: &str,
        phase: &str,
        current: u64,
        total: u64,
        message: Option<&str>,
    ) {
        let event = SystemEvent::new(
            "operation_progress",
            json!({
                "task_id": task_id,
                "dock_id": dock_id,
                "phase": phase,
                "current": current,
                "total": total,
                "message": message,
            }),
        );
        let _ = self.sender.send(event);
    }

    pub fn broadcast_operation_completed(
        &self,
        task_id: &str,
        dock_id: &str,
        success: bool,
        summary: Option<serde_json::Value>,
    ) {
        let event = SystemEvent::new(
            "operation_completed",
            json!({
                "task_id": task_id,
                "dock_id": dock_id,
                "success": success,
                "summary": summary,
            }),
        );
        let _ = self.sender.send(event);
    }

    /// Progress of a disk scan (the storage snapshot collection). It is the
    /// same `operation_progress` event with the same outer fields as
    /// [`Self::broadcast_operation_progress`]; `phase` is `waiting`, `scanning`
    /// or `finalizing`, and `scan` adds the file-level numbers of the scan.
    /// Paths in it are relative to the dock folder and cut to 120 characters,
    /// so no path of the machine is published.
    pub fn broadcast_scan_progress(&self, progress: &ScanProgress, dock_index: Option<u64>) {
        let scan = ScanEvent {
            dock_name: progress.current_dock_name.clone(),
            dock_index,
            files_scanned: progress.files_scanned,
            bytes_scanned: progress.bytes_scanned,
            total_bytes_expected: progress.total_bytes_expected,
            current_path: progress.current_path.clone(),
            errors: progress.errors,
            last_error: progress.last_error.clone(),
            elapsed_secs: progress.elapsed_secs,
        };
        let event = SystemEvent::new(
            "operation_progress",
            json!({
                "task_id": progress.task_id,
                "dock_id": progress.current_dock_id.as_deref().unwrap_or_default(),
                "phase": progress.phase.as_str(),
                "current": progress.docks_done,
                "total": progress.docks_total,
                "message": null,
                "scan": scan,
            }),
        );
        let _ = self.sender.send(event);
    }
}

/// The `scan` object of a disk scan's `operation_progress` event: the numbers
/// of the scan that the outer fields do not carry.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScanEvent {
    /// Name of the dock being measured.
    pub dock_name: Option<String>,
    /// Position of that dock in the scan, counted from one.
    pub dock_index: Option<u64>,
    /// Files counted so far in this scan.
    pub files_scanned: u64,
    /// Bytes counted so far in this scan.
    pub bytes_scanned: u64,
    /// Size the scan expects to measure, from the previous snapshots; `None`
    /// when a dock has no snapshot yet.
    pub total_bytes_expected: Option<u64>,
    /// Last entry the walk reached, relative to the dock folder.
    pub current_path: Option<String>,
    /// Entries that could not be read so far in this scan.
    pub errors: u64,
    /// The entry that failed last, as `<relative path>: <error>`.
    pub last_error: Option<String>,
    /// Time spent measuring, without the waiting phase.
    pub elapsed_secs: f64,
}

pub fn spawn_with_panic_recovery<F>(
    task_id: String,
    dock_id: String,
    broadcaster: EventBroadcaster,
    future: F,
) where
    F: std::future::Future<Output = ()> + Send + 'static,
{
    tokio::spawn(async move {
        let result =
            futures_util::FutureExt::catch_unwind(std::panic::AssertUnwindSafe(future)).await;
        if let Err(panic) = result {
            let panic_msg = panic
                .downcast_ref::<String>()
                .map(|s| s.as_str())
                .or_else(|| panic.downcast_ref::<&str>().copied())
                .unwrap_or("unknown panic");
            tracing::error!(task_id = %task_id, dock_id = %dock_id, panic = %panic_msg, "spawned task panicked, sending failure event");
            broadcaster.broadcast_operation_completed(
                &task_id,
                &dock_id,
                false,
                Some(json!({"error": format!("internal task panic: {panic_msg}")})),
            );
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use repoharbor_core::paths;
    use std::path::{Path, PathBuf};

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn test_spawn_with_panic_recovery_catches_panic() {
        let prev_hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(|_| {}));

        let broadcaster = EventBroadcaster::new(16);
        let mut rx = broadcaster.subscribe();

        spawn_with_panic_recovery(
            "test-task-id".to_string(),
            "test-dock-id".to_string(),
            broadcaster.clone(),
            async {
                panic!("test panic message");
            },
        );

        tokio::time::sleep(tokio::time::Duration::from_millis(300)).await;

        std::panic::set_hook(prev_hook);

        let event = rx
            .try_recv()
            .expect("should have received operation_completed event");
        assert_eq!(event.event_type, "operation_completed");
        assert_eq!(event.data["task_id"], "test-task-id");
        assert_eq!(event.data["dock_id"], "test-dock-id");
        assert_eq!(event.data["success"], false);
        assert!(event.data["summary"]["error"]
            .as_str()
            .unwrap()
            .contains("test panic"));
    }

    #[tokio::test]
    async fn test_spawn_with_panic_recovery_no_panic_no_event() {
        let broadcaster = EventBroadcaster::new(16);
        let mut rx = broadcaster.subscribe();

        spawn_with_panic_recovery(
            "test-task-id".to_string(),
            "test-dock-id".to_string(),
            broadcaster.clone(),
            async {},
        );

        tokio::time::sleep(tokio::time::Duration::from_millis(200)).await;

        assert!(
            rx.try_recv().is_err(),
            "should not have received any event when no panic"
        );
    }

    #[tokio::test]
    async fn test_event_broadcaster_broadcast_and_subscribe() {
        let broadcaster = EventBroadcaster::new(16);
        let mut rx = broadcaster.subscribe();

        broadcaster.broadcast_sync_started("dock-1", "item-1", "my-repo");

        let event = rx
            .try_recv()
            .expect("should have received sync_started event");
        assert_eq!(event.event_type, "sync_started");
        assert_eq!(event.data["dock_id"], "dock-1");
        assert_eq!(event.data["item_id"], "item-1");
        assert_eq!(event.data["item_name"], "my-repo");
    }

    /// Walks the dock folder `root` the way a scan does and returns the
    /// position the walk ended at, prepared for the event the way a scan
    /// prepares it.
    fn position_reported_by_a_walk(root: &Path) -> String {
        let mut last_position = PathBuf::from(".");
        paths::count_files_and_size_with_progress(root, &mut |sample| {
            last_position = sample.dir.to_path_buf();
            true
        });
        crate::scan_progress::reported_path(&last_position)
    }

    /// B-T5: a disk scan's progress is an `operation_progress` event whose
    /// outer fields are unchanged and whose `scan` object carries the walk.
    /// The position and the error come from a real walk of a temporary dock
    /// folder, so the check that the event publishes no path of the machine
    /// is a real one.
    #[test]
    fn test_broadcast_scan_progress_keeps_the_operation_progress_fields() {
        let root = tempfile::tempdir().expect("the dock folder must be created");
        let objects = root
            .path()
            .join("github.com/octocat/hello-world/.git/objects");
        std::fs::create_dir_all(&objects).unwrap();
        std::fs::write(objects.join("ab"), "x").unwrap();
        let root_text = root.path().to_string_lossy().to_string();
        let root_name = root
            .path()
            .file_name()
            .unwrap()
            .to_string_lossy()
            .to_string();

        let broadcaster = EventBroadcaster::new(16);
        let mut rx = broadcaster.subscribe();
        let mut progress = ScanProgress::waiting("scan-task-1");
        progress.phase = crate::scan_progress::ScanPhase::Scanning;
        progress.docks_total = 2;
        progress.current_dock_id = Some("dock-1".to_string());
        progress.current_dock_name = Some("RepoHarbor".to_string());
        progress.files_scanned = 20480;
        progress.bytes_scanned = 3_145_728_000;
        progress.total_bytes_expected = Some(9_857_300_143);
        let position = position_reported_by_a_walk(root.path());
        assert_ne!(
            position, ".",
            "the walk must have reached the file below the dock folder"
        );
        progress.current_path = Some(position.clone());
        progress.last_error = Some(format!("{position}: permission denied"));
        progress.elapsed_secs = 12.5;

        broadcaster.broadcast_scan_progress(&progress, Some(1));

        let event = rx.try_recv().expect("the progress event must be sent");
        assert_eq!(event.event_type, "operation_progress");
        assert_eq!(event.data["id"], event.id.as_str());
        assert_eq!(event.data["task_id"], "scan-task-1");
        assert_eq!(event.data["dock_id"], "dock-1");
        assert_eq!(event.data["phase"], "scanning");
        assert_eq!(event.data["current"], 0);
        assert_eq!(event.data["total"], 2);
        assert!(event.data["message"].is_null());
        let expected_position = "github.com/octocat/hello-world/.git/objects/ab";
        assert_eq!(
            event.data["scan"],
            json!({
                "dock_name": "RepoHarbor",
                "dock_index": 1,
                "files_scanned": 20480,
                "bytes_scanned": 3_145_728_000u64,
                "total_bytes_expected": 9_857_300_143u64,
                "current_path": expected_position,
                "errors": 0,
                "last_error": format!("{expected_position}: permission denied"),
                "elapsed_secs": 12.5,
            })
        );
        let published = event.data.to_string();
        assert!(
            !published.contains(root_text.as_str()),
            "the event publishes the dock folder: {published}"
        );
        assert!(
            !published.contains(root_name.as_str()),
            "the event names the dock folder: {published}"
        );
        assert!(rx.try_recv().is_err(), "no second event must follow");
    }

    /// B-T5: a position longer than 120 characters is cut to its end before
    /// it is published, so a deep path cannot carry a path of the machine
    /// either.
    #[test]
    fn test_broadcast_scan_progress_cuts_a_long_position() {
        let root = tempfile::tempdir().expect("the dock folder must be created");
        let objects = root.path().join("owner/repo/.git/objects");
        std::fs::create_dir_all(&objects).unwrap();
        let long_name = "x".repeat(100);
        std::fs::write(objects.join(&long_name), "x").unwrap();
        let root_text = root.path().to_string_lossy().to_string();

        let broadcaster = EventBroadcaster::new(16);
        let mut rx = broadcaster.subscribe();
        let mut progress = ScanProgress::waiting("scan-task-3");
        progress.current_path = Some(position_reported_by_a_walk(root.path()));

        broadcaster.broadcast_scan_progress(&progress, None);

        let event = rx.try_recv().expect("the progress event must be sent");
        let current_path = event.data["scan"]["current_path"]
            .as_str()
            .expect("the position is a string");
        assert_eq!(current_path.chars().count(), 120);
        assert!(current_path.starts_with('…'), "{current_path}");
        assert!(current_path.ends_with(&long_name), "{current_path}");
        assert!(!current_path.contains(root_text.as_str()));
    }

    /// B-T5: the waiting phase has no dock yet, so `dock_id` is empty and the
    /// dock fields of the `scan` object are `null`.
    #[test]
    fn test_broadcast_scan_progress_reports_the_waiting_phase_without_a_dock() {
        let broadcaster = EventBroadcaster::new(16);
        let mut rx = broadcaster.subscribe();

        broadcaster.broadcast_scan_progress(&ScanProgress::waiting("scan-task-2"), None);

        let event = rx.try_recv().expect("the progress event must be sent");
        assert_eq!(event.event_type, "operation_progress");
        assert_eq!(event.data["dock_id"], "");
        assert_eq!(event.data["phase"], "waiting");
        assert_eq!(event.data["total"], 0);
        assert!(event.data["scan"]["dock_name"].is_null());
        assert!(event.data["scan"]["dock_index"].is_null());
        assert!(event.data["scan"]["total_bytes_expected"].is_null());
    }
}
