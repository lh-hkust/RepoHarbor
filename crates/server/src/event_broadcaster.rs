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
        let event = SystemEvent::new(
            "sync_failed",
            json!({
                "dock_id": dock_id,
                "item_id": item_id,
                "item_name": item_name,
                "error": error,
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

    pub fn broadcast_dock_status_changed(&self, dock_id: &str, dock_name: &str, status: &str) {
        let event = SystemEvent::new(
            "dock_status_changed",
            json!({
                "dock_id": dock_id,
                "dock_name": dock_name,
                "status": status,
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

    pub fn broadcast_sync_progress(&self, item_id: &str, percent: u8, current: u64, total: u64) {
        let event = SystemEvent::new(
            "sync_progress",
            json!({
                "item_id": item_id,
                "percent": percent,
                "current": current,
                "total": total,
            }),
        );
        let _ = self.sender.send(event);
    }
}
