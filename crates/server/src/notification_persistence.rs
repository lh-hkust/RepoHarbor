use crate::event_broadcaster::EventBroadcaster;
use sea_orm::{ConnectionTrait, DatabaseBackend, Statement};

const MAX_NOTIFICATIONS: i64 = 10000;

pub struct NotificationPersistenceService;

impl NotificationPersistenceService {
    pub fn start(event_broadcaster: &EventBroadcaster, db_conn: sea_orm::DatabaseConnection) {
        let mut rx = event_broadcaster.subscribe();
        tokio::spawn(async move {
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
        });
    }
}

async fn persist_event(
    db_conn: &sea_orm::DatabaseConnection,
    event: &crate::event_broadcaster::SystemEvent,
) -> Result<(), Box<dyn std::error::Error>> {
    let id = event.id.clone();
    let severity = event_severity(&event.event_type);
    let title = event_title(&event.event_type);
    let message = serde_json::to_string(&event.data).unwrap_or_default();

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
        "sync_partial" => "warning",
        _ => "info",
    }
}

fn event_title(event_type: &str) -> &'static str {
    match event_type {
        "sync_started" => "Sync Started",
        "sync_completed" => "Sync Completed",
        "sync_failed" => "Sync Failed",
        "sync_partial" => "Sync Partial",
        "disk_warning" => "Disk Warning",
        "dock_created" => "Dock Created",
        "dock_deleted" => "Dock Deleted",
        "auth_failed" => "Authentication Failed",
        "quota_exceeded" => "Quota Exceeded",
        "release_found" => "Release Found",
        "release_updated" => "Release Updated",
        "dock_status_changed" => "Dock Status Changed",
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
        assert_eq!(event_severity("sync_started"), "info");
        assert_eq!(event_severity("sync_completed"), "info");
        assert_eq!(event_severity("unknown_event"), "info");
    }

    #[test]
    fn test_event_title_mapping() {
        assert_eq!(event_title("sync_started"), "Sync Started");
        assert_eq!(event_title("sync_completed"), "Sync Completed");
        assert_eq!(event_title("sync_failed"), "Sync Failed");
        assert_eq!(event_title("unknown_event"), "Notification");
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
