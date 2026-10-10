use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::extract::{Path, Query, State};
use axum::Json;
use sea_orm::{ConnectionTrait, DatabaseBackend, Statement};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct NotificationQuery {
    pub limit: Option<u32>,
    pub offset: Option<u32>,
    pub unread: Option<bool>,
}

#[derive(Serialize)]
pub struct NotificationResponse {
    pub id: String,
    pub event_type: String,
    pub severity: String,
    pub title: String,
    pub message: String,
    pub timestamp: String,
    pub read: bool,
    pub action_label: Option<String>,
    pub action_route: Option<String>,
}

pub async fn list_notifications(
    State(state): State<Arc<AppState>>,
    Query(query): Query<NotificationQuery>,
) -> Result<Json<Vec<NotificationResponse>>, ApiError> {
    let limit = query.limit.unwrap_or(50).min(200) as i64;
    let offset = query.offset.unwrap_or(0) as i64;

    let stmt = if query.unread == Some(true) {
        Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT id, event_type, severity, title, message, timestamp, read, action_label, action_route FROM notifications WHERE read = 0 ORDER BY timestamp DESC LIMIT ? OFFSET ?",
            [limit.into(), offset.into()],
        )
    } else {
        Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT id, event_type, severity, title, message, timestamp, read, action_label, action_route FROM notifications ORDER BY timestamp DESC LIMIT ? OFFSET ?",
            [limit.into(), offset.into()],
        )
    };
    let rows = state
        .db
        .query_all_raw(stmt)
        .await
        .map_err(|e| ApiError::Internal(format!("Failed to query notifications: {}", e)))?;

    let notifications: Vec<NotificationResponse> = rows
        .into_iter()
        .map(|row| {
            let read_val: i32 = row.try_get("", "read").unwrap_or(0);
            NotificationResponse {
                id: row.try_get("", "id").unwrap_or_default(),
                event_type: row.try_get("", "event_type").unwrap_or_default(),
                severity: row.try_get("", "severity").unwrap_or_default(),
                title: row.try_get("", "title").unwrap_or_default(),
                message: row.try_get("", "message").unwrap_or_default(),
                timestamp: row.try_get("", "timestamp").unwrap_or_default(),
                read: read_val != 0,
                action_label: row.try_get("", "action_label").ok(),
                action_route: row.try_get("", "action_route").ok(),
            }
        })
        .collect();

    Ok(Json(notifications))
}

pub async fn mark_as_read(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let stmt = Statement::from_sql_and_values(
        DatabaseBackend::Sqlite,
        "UPDATE notifications SET read = 1 WHERE id = ?",
        [id.into()],
    );
    let result = state
        .db
        .execute_raw(stmt)
        .await
        .map_err(|e| ApiError::Internal(format!("Failed to mark notification: {}", e)))?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Notification not found".to_string()));
    }

    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn mark_all_as_read(
    State(state): State<Arc<AppState>>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let stmt = Statement::from_sql_and_values(
        DatabaseBackend::Sqlite,
        "UPDATE notifications SET read = 1 WHERE read = 0",
        [],
    );
    state
        .db
        .execute_raw(stmt)
        .await
        .map_err(|e| ApiError::Internal(format!("Failed to mark all: {}", e)))?;

    Ok(Json(serde_json::json!({"status": "ok"})))
}

#[derive(Deserialize)]
pub struct DeleteAllQuery {
    pub confirm: Option<bool>,
    pub read_only: Option<bool>,
}

pub async fn delete_all_notifications(
    State(state): State<Arc<AppState>>,
    Query(q): Query<DeleteAllQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if q.confirm != Some(true) {
        return Err(ApiError::BadRequest(
            "Confirmation required: pass confirm=true to delete all notifications".into(),
        ));
    }
    let stmt = if q.read_only == Some(true) {
        Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "DELETE FROM notifications WHERE read = 1",
            [],
        )
    } else {
        Statement::from_sql_and_values(DatabaseBackend::Sqlite, "DELETE FROM notifications", [])
    };
    state
        .db
        .execute_raw(stmt)
        .await
        .map_err(|e| ApiError::Internal(format!("Failed to clear notifications: {}", e)))?;

    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn delete_notification(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let stmt = Statement::from_sql_and_values(
        DatabaseBackend::Sqlite,
        "DELETE FROM notifications WHERE id = ?",
        [id.into()],
    );
    let result = state
        .db
        .execute_raw(stmt)
        .await
        .map_err(|e| ApiError::Internal(format!("Failed to delete notification: {}", e)))?;

    if result.rows_affected() == 0 {
        return Err(ApiError::NotFound("Notification not found".to_string()));
    }

    Ok(Json(serde_json::json!({"status": "ok"})))
}
