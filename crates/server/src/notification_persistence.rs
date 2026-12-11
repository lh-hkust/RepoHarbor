use crate::event_broadcaster::EventBroadcaster;
use sea_orm::{ConnectionTrait, DatabaseBackend, Statement};

const MAX_NOTIFICATIONS: i64 = 10000;

pub struct NotificationPersistenceService;

impl NotificationPersistenceService {
    pub fn start(event_broadcaster: &EventBroadcaster, db_conn: sea_orm::DatabaseConnection) {
        let event_broadcaster = event_broadcaster.clone();
        crate::supervision::spawn_supervised(
            crate::supervision::NOTIFICATION_PERSISTENCE,
            move || Self::run(event_broadcaster.clone(), db_conn.clone()),
        );
    }

    /// One run of the persistence loop. It returns when the event channel
    /// is closed. A panic is handled by the supervision in [`Self::start`],
    /// which logs it and calls this again with a fresh subscription.
    async fn run(event_broadcaster: EventBroadcaster, db_conn: sea_orm::DatabaseConnection) {
        let mut rx = event_broadcaster.subscribe();
        loop {
            match rx.recv().await {
                Ok(event) => {
                    if let Err(e) = persist_event(&db_conn, &event).await {
                        tracing::warn!("Failed to persist notification: {}", e);
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(n)) => {
                    tracing::warn!("Notification persistence lagged by {} events", n);
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => {
                    tracing::info!("Notification persistence receiver closed");
                    break;
                }
            }
        }
    }
}

/// High-frequency progress events are never rendered by the notification UI
/// (the frontend has no severity mapping for them), so persisting them is
/// pure write amplification. FB-17 audit note: skip them.
fn is_persistable(event_type: &str) -> bool {
    !matches!(event_type, "sync_progress" | "operation_progress")
}

async fn persist_event(
    db_conn: &sea_orm::DatabaseConnection,
    event: &crate::event_broadcaster::SystemEvent,
) -> Result<(), Box<dyn std::error::Error>> {
    if !is_persistable(&event.event_type) {
        return Ok(());
    }
    let id = event.id.clone();
    let severity = event_severity(&event.event_type);
    let title = event_display_title(&event.event_type, &event.data);
    let message = event_display_message(&event.event_type, &event.data);

    let stmt = Statement::from_sql_and_values(
        DatabaseBackend::Sqlite,
        "INSERT OR IGNORE INTO notifications (id, event_type, severity, title, message, timestamp, read) VALUES (?, ?, ?, ?, ?, ?, 0)",
        [
            id.into(),
            event.event_type.clone().into(),
            severity.into(),
            title.into(),
            message.into(),
            event.timestamp.clone().into(),
        ],
    );

    db_conn.execute_raw(stmt).await?;

    enforce_retention(db_conn).await?;

    Ok(())
}

/// FB-17: human-readable title. Mirrors the realtime SSE path, which uses
/// item_name (then dock_name/path/repository) as the notification title —
/// so a reloaded notification looks the same as a live one.
fn event_display_title(event_type: &str, data: &serde_json::Value) -> String {
    let field = |key: &str| -> Option<String> {
        data.get(key).and_then(|v| v.as_str()).map(str::to_string)
    };
    field("item_name")
        .or_else(|| field("dock_name"))
        .or_else(|| field("path"))
        .or_else(|| field("repo"))
        .unwrap_or_else(|| event_title(event_type).to_string())
}

/// FB-17: human-readable message. Previously the raw JSON dump of
/// event.data was stored; now prefer the summary message the broadcaster
/// emits, then the error text, then a small per-type summary.
fn event_display_message(event_type: &str, data: &serde_json::Value) -> String {
    let field = |key: &str| -> Option<String> {
        data.get(key)
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty())
    };
    if let Some(message) = field("message") {
        return message;
    }
    if let Some(error) = field("error") {
        return error;
    }
    match event_type {
        "sync_partial" => {
            let succeeded = data.get("succeeded").and_then(|v| v.as_u64()).unwrap_or(0);
            let failed = data.get("failed").and_then(|v| v.as_u64()).unwrap_or(0);
            format!("Batch sync: {succeeded} succeeded, {failed} failed")
        }
        "disk_warning" => {
            let path = data.get("path").and_then(|v| v.as_str()).unwrap_or("");
            let free = data.get("free_mb").and_then(|v| v.as_u64()).unwrap_or(0);
            let threshold = data
                .get("threshold_mb")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            format!("Low disk space on {path}: {free} MB free (threshold {threshold} MB)")
        }
        "quota_exceeded" => {
            let platform = data
                .get("platform")
                .and_then(|v| v.as_str())
                .unwrap_or("unknown");
            format!("API rate limit exceeded for {platform}")
        }
        "release_found" => {
            let repo = data.get("repo").and_then(|v| v.as_str()).unwrap_or("");
            let tag = data.get("tag").and_then(|v| v.as_str()).unwrap_or("");
            format!("New release {tag} for {repo}")
        }
        "release_updated" => {
            let repo = data.get("repo").and_then(|v| v.as_str()).unwrap_or("");
            let tag = data.get("tag").and_then(|v| v.as_str()).unwrap_or("");
            let field_name = data.get("field").and_then(|v| v.as_str()).unwrap_or("");
            format!("Release {tag} of {repo} updated: {field_name}")
        }
        "dock_created" => {
            let name = data.get("dock_name").and_then(|v| v.as_str()).unwrap_or("");
            format!("Dock {name} created")
        }
        "dock_deleted" => {
            let name = data.get("dock_name").and_then(|v| v.as_str()).unwrap_or("");
            format!("Dock {name} deleted")
        }
        _ => event_title(event_type).to_string(),
    }
}

async fn enforce_retention(
    db_conn: &sea_orm::DatabaseConnection,
) -> Result<(), Box<dyn std::error::Error>> {
    let count_stmt = Statement::from_sql_and_values(
        DatabaseBackend::Sqlite,
        "SELECT COUNT(*) as cnt FROM notifications",
        [],
    );
    let result = db_conn.query_all_raw(count_stmt).await?;
    if let Some(row) = result.into_iter().next() {
        let count: i64 = row.try_get("", "cnt").unwrap_or(0);
        if count > MAX_NOTIFICATIONS {
            let to_delete = count - MAX_NOTIFICATIONS;
            let delete_stmt = Statement::from_sql_and_values(
                DatabaseBackend::Sqlite,
                "DELETE FROM notifications WHERE id IN (SELECT id FROM notifications ORDER BY timestamp ASC LIMIT ?)",
                [to_delete.into()],
            );
            db_conn.execute_raw(delete_stmt).await?;
        }
    }
    Ok(())
}

fn event_severity(event_type: &str) -> &'static str {
    match event_type {
        "sync_failed" | "auth_failed" | "disk_warning" | "quota_exceeded" => "error",
        "sync_partial" | "sync_awaiting" => "warning",
        // A cancellation is the outcome the user asked for.
        "sync_cancelled" => "info",
        _ => "info",
    }
}

fn event_title(event_type: &str) -> &'static str {
    match event_type {
        "sync_started" => "Sync Started",
        "sync_completed" => "Sync Completed",
        "sync_failed" => "Sync Failed",
        "sync_partial" => "Sync Partial",
        "sync_awaiting" => "Sync Awaiting Confirmation",
        "sync_cancelled" => "Sync Cancelled",
        "disk_warning" => "Disk Warning",
        "dock_created" => "Dock Created",
        "dock_deleted" => "Dock Deleted",
        "auth_failed" => "Authentication Failed",
        "quota_exceeded" => "Quota Exceeded",
        "release_found" => "Release Found",
        "release_updated" => "Release Updated",
        "settings_changed" => "Settings Changed",
        _ => "Notification",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_event_severity_mapping() {
        assert_eq!(event_severity("sync_failed"), "error");
        assert_eq!(event_severity("auth_failed"), "error");
        assert_eq!(event_severity("disk_warning"), "error");
        assert_eq!(event_severity("quota_exceeded"), "error");
        assert_eq!(event_severity("sync_partial"), "warning");
        assert_eq!(event_severity("sync_awaiting"), "warning");
        assert_eq!(event_severity("sync_started"), "info");
        assert_eq!(event_severity("sync_completed"), "info");
        assert_eq!(
            event_severity("sync_cancelled"),
            "info",
            "a user cancel must never be persisted as an error (FB-28)"
        );
        assert_eq!(event_severity("unknown_event"), "info");
    }

    #[test]
    fn test_event_title_mapping() {
        assert_eq!(event_title("sync_started"), "Sync Started");
        assert_eq!(event_title("sync_completed"), "Sync Completed");
        assert_eq!(event_title("sync_failed"), "Sync Failed");
        assert_eq!(event_title("sync_awaiting"), "Sync Awaiting Confirmation");
        assert_eq!(event_title("sync_cancelled"), "Sync Cancelled");
        assert_eq!(event_title("unknown_event"), "Notification");
    }

    #[test]
    fn test_persistence_keeps_terminal_sync_events() {
        assert!(is_persistable("sync_completed"));
        assert!(is_persistable("sync_failed"));
        assert!(is_persistable("sync_awaiting"));
        assert!(is_persistable("sync_cancelled"));
    }

    #[test]
    fn test_persistence_skips_high_frequency_events() {
        assert!(!is_persistable("sync_progress"));
        assert!(!is_persistable("operation_progress"));
        assert!(is_persistable("sync_completed"));
        assert!(is_persistable("sync_failed"));
        assert!(is_persistable("dock_created"));
    }

    #[test]
    fn test_display_title_prefers_entity_name() {
        // FB-17: title mirrors the realtime SSE path (item_name first), so a
        // reloaded notification reads like a live one.
        assert_eq!(
            event_display_title(
                "sync_completed",
                &json!({"item_id": "uuid-1", "item_name": "octocat/hello-world (main)"})
            ),
            "octocat/hello-world (main)"
        );
        assert_eq!(
            event_display_title("dock_created", &json!({"dock_name": "Main Dock"})),
            "Main Dock"
        );
        assert_eq!(
            event_display_title("sync_started", &json!({"item_id": "uuid-2"})),
            "Sync Started"
        );
    }

    #[test]
    fn test_display_message_is_human_readable() {
        // FB-17: message is a summary, not the raw JSON dump.
        assert_eq!(
            event_display_message(
                "sync_completed",
                &json!({"item_name": "octocat/hello-world", "message": "Sync completed for octocat/hello-world in 12.3s"})
            ),
            "Sync completed for octocat/hello-world in 12.3s"
        );
        assert_eq!(
            event_display_message("sync_failed", &json!({"error": "network unreachable"})),
            "network unreachable"
        );
        assert_eq!(
            event_display_message("sync_partial", &json!({"succeeded": 3, "failed": 2})),
            "Batch sync: 3 succeeded, 2 failed"
        );
        assert_eq!(
            event_display_message("sync_started", &json!({})),
            "Sync Started"
        );
    }

    #[tokio::test]
    async fn test_persist_readable_notification() {
        let db_conn = sea_orm::Database::connect("sqlite::memory:").await.unwrap();
        db_conn
            .execute_unprepared(
                "CREATE TABLE notifications (id TEXT PRIMARY KEY, event_type TEXT, severity TEXT, title TEXT, message TEXT, timestamp TEXT, read INTEGER DEFAULT 0, action_label TEXT, action_route TEXT)",
            )
            .await
            .unwrap();

        let event = crate::event_broadcaster::SystemEvent {
            id: uuid::Uuid::new_v4().to_string(),
            event_type: "sync_completed".to_string(),
            data: json!({
                "dock_id": "dock-1",
                "item_id": "item-1",
                "item_name": "octocat/hello-world (main)",
                "duration_secs": 12.3,
                "message": "Sync completed for octocat/hello-world (main) in 12.3s",
            }),
            timestamp: chrono::Utc::now().to_rfc3339(),
        };

        persist_event(&db_conn, &event).await.unwrap();

        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT title, message FROM notifications WHERE id = ?",
            [event.id.clone().into()],
        );
        let rows = db_conn.query_all_raw(stmt).await.unwrap();
        let row = rows.first().expect("notification row missing");
        let title: String = row.try_get("", "title").unwrap();
        let message: String = row.try_get("", "message").unwrap();
        assert_eq!(title, "octocat/hello-world (main)");
        assert_eq!(
            message,
            "Sync completed for octocat/hello-world (main) in 12.3s"
        );
    }

    #[tokio::test]
    async fn test_persist_skips_sync_progress() {
        let db_conn = sea_orm::Database::connect("sqlite::memory:").await.unwrap();
        db_conn
            .execute_unprepared(
                "CREATE TABLE notifications (id TEXT PRIMARY KEY, event_type TEXT, severity TEXT, title TEXT, message TEXT, timestamp TEXT, read INTEGER DEFAULT 0, action_label TEXT, action_route TEXT)",
            )
            .await
            .unwrap();

        let event = crate::event_broadcaster::SystemEvent {
            id: uuid::Uuid::new_v4().to_string(),
            event_type: "sync_progress".to_string(),
            data: json!({"phase": "clone", "current": 10, "total": 100}),
            timestamp: chrono::Utc::now().to_rfc3339(),
        };

        persist_event(&db_conn, &event).await.unwrap();

        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT COUNT(*) as cnt FROM notifications",
            [],
        );
        let rows = db_conn.query_all_raw(stmt).await.unwrap();
        let count: i64 = rows
            .into_iter()
            .next()
            .map(|r| r.try_get("", "cnt").unwrap_or(0))
            .unwrap_or(0);
        assert_eq!(count, 0, "progress events must not be persisted");
    }

    #[tokio::test]
    async fn test_persist_and_query() {
        let db_conn = sea_orm::Database::connect("sqlite::memory:").await.unwrap();
        db_conn
            .execute_unprepared(
                "CREATE TABLE notifications (id TEXT PRIMARY KEY, event_type TEXT, severity TEXT, title TEXT, message TEXT, timestamp TEXT, read INTEGER DEFAULT 0, action_label TEXT, action_route TEXT)",
            )
            .await
            .unwrap();

        let event = crate::event_broadcaster::SystemEvent {
            id: uuid::Uuid::new_v4().to_string(),
            event_type: "sync_completed".to_string(),
            data: json!({"item": "test"}),
            timestamp: chrono::Utc::now().to_rfc3339(),
        };

        persist_event(&db_conn, &event).await.unwrap();

        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT COUNT(*) as cnt FROM notifications",
            [],
        );
        let rows = db_conn.query_all_raw(stmt).await.unwrap();
        let count: i64 = rows
            .into_iter()
            .next()
            .map(|r| r.try_get("", "cnt").unwrap_or(0))
            .unwrap_or(0);
        assert_eq!(count, 1);
    }

    #[tokio::test]
    async fn test_retention_count() {
        let db_conn = sea_orm::Database::connect("sqlite::memory:").await.unwrap();
        db_conn
            .execute_unprepared(
                "CREATE TABLE notifications (id TEXT PRIMARY KEY, event_type TEXT, severity TEXT, title TEXT, message TEXT, timestamp TEXT, read INTEGER DEFAULT 0, action_label TEXT, action_route TEXT)",
            )
            .await
            .unwrap();

        for i in 0..5 {
            let stmt = Statement::from_sql_and_values(
                DatabaseBackend::Sqlite,
                "INSERT INTO notifications (id, event_type, severity, title, message, timestamp, read) VALUES (?, 'test', 'info', 'Test', 'msg', ?, 0)",
                [format!("id-{}", i).into(), format!("2026-01-{:02}T00:00:00Z", i + 1).into()],
            );
            db_conn.execute_raw(stmt).await.unwrap();
        }

        let count_stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT COUNT(*) as cnt FROM notifications",
            [],
        );
        let rows = db_conn.query_all_raw(count_stmt).await.unwrap();
        let count: i64 = rows
            .into_iter()
            .next()
            .map(|r| r.try_get("", "cnt").unwrap_or(0))
            .unwrap_or(0);
        assert_eq!(count, 5);
    }
}
