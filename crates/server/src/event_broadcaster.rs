use serde::Serialize;
use serde_json::json;
use tokio::sync::broadcast;

#[derive(Debug, Clone, Serialize)]
pub struct SystemEvent {
    #[serde(rename = "type")]
    pub event_type: String,
    pub data: serde_json::Value,
    pub timestamp: String,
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
        let event = SystemEvent {
            event_type: "sync_started".to_string(),
            data: json!({
                "dock_id": dock_id,
                "item_id": item_id,
                "item_name": item_name,
            }),
            timestamp: chrono::Utc::now().to_rfc3339(),
        };
        let _ = self.sender.send(event);
    }

    pub fn broadcast_sync_completed(
        &self,
        dock_id: &str,
        item_id: &str,
        item_name: &str,
        duration_secs: f64,
    ) {
        let event = SystemEvent {
            event_type: "sync_completed".to_string(),
            data: json!({
                "dock_id": dock_id,
                "item_id": item_id,
                "item_name": item_name,
                "duration_secs": duration_secs,
            }),
            timestamp: chrono::Utc::now().to_rfc3339(),
        };
        let _ = self.sender.send(event);
    }

    pub fn broadcast_sync_failed(
        &self,
        dock_id: &str,
        item_id: &str,
        item_name: &str,
        error: &str,
    ) {
        let event = SystemEvent {
            event_type: "sync_failed".to_string(),
            data: json!({
                "dock_id": dock_id,
                "item_id": item_id,
                "item_name": item_name,
                "error": error,
            }),
            timestamp: chrono::Utc::now().to_rfc3339(),
        };
        let _ = self.sender.send(event);
    }

    pub fn broadcast_disk_warning(&self, path: &str, free_mb: u64, threshold_mb: u64) {
        let event = SystemEvent {
            event_type: "disk_warning".to_string(),
            data: json!({
                "path": path,
                "free_mb": free_mb,
                "threshold_mb": threshold_mb,
            }),
            timestamp: chrono::Utc::now().to_rfc3339(),
        };
        let _ = self.sender.send(event);
    }

    pub fn broadcast_dock_created(&self, dock_id: &str, dock_name: &str) {
        let event = SystemEvent {
            event_type: "dock_created".to_string(),
            data: json!({
                "dock_id": dock_id,
                "dock_name": dock_name,
            }),
            timestamp: chrono::Utc::now().to_rfc3339(),
        };
        let _ = self.sender.send(event);
    }

    pub fn broadcast_dock_deleted(&self, dock_id: &str, dock_name: &str) {
        let event = SystemEvent {
            event_type: "dock_deleted".to_string(),
            data: json!({
                "dock_id": dock_id,
                "dock_name": dock_name,
            }),
            timestamp: chrono::Utc::now().to_rfc3339(),
        };
        let _ = self.sender.send(event);
    }

    pub fn broadcast_service_pausing(&self) {
        let event = SystemEvent {
            event_type: "service_pausing".to_string(),
            data: json!({"message": "Service is pausing for maintenance"}),
            timestamp: chrono::Utc::now().to_rfc3339(),
        };
        let _ = self.sender.send(event);
    }
}
