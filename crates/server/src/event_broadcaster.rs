use serde::Serialize;
use serde_json::json;
use tokio::sync::broadcast;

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

    /// A release sync finished with a checksum conflict that needs the
    /// user's decision (T19, FB-23). The task is parked in
    /// `awaiting_confirmation` until then.
    pub fn broadcast_sync_awaiting(
        &self,
        dock_id: &str,
        task_id: &str,
        item_id: &str,
        item_name: &str,
        mismatch_count: usize,
    ) {
        let detail = if mismatch_count == 0 {
            "a checksum conflict is waiting for a decision".to_string()
        } else {
            format!("{mismatch_count} file(s) differ from the checksum manifest")
        };
        let event = SystemEvent::new(
            "sync_awaiting",
            json!({
                "dock_id": dock_id,
                "task_id": task_id,
                "item_id": item_id,
                "item_name": item_name,
                "mismatch_count": mismatch_count,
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
}
