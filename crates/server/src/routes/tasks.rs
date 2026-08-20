use axum::{extract::{Query, State}, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::*;
use repoharbor_core::repository::SyncTaskRepository;

#[derive(Deserialize)]
pub struct ListTasksQuery {
    pub item_id: Option<String>,
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub status: Option<String>,
    pub error_category: Option<String>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub sort_by: Option<String>,
    pub sort_dir: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

pub async fn list_tasks(State(state): State<Arc<AppState>>, Query(q): Query<ListTasksQuery>) -> Result<Json<TaskListResponse>, ApiError> {
    let db: &dyn SyncTaskRepository = &*state.db;
    let limit = q.limit.unwrap_or(20);
    let offset = q.offset.unwrap_or(0);
    let filter = TaskFilter {
        item_id: q.item_id,
        dock_id: q.dock_id,
        repo_id: q.repo_id,
        status: q.status,
        error_category: q.error_category,
        date_from: q.date_from.and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok().map(|dt| dt.with_timezone(&chrono::Utc))),
        date_to: q.date_to.and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok().map(|dt| dt.with_timezone(&chrono::Utc))),
    };
    let sort = TaskSort {
        field: q.sort_by.unwrap_or_else(|| "started_at".into()),
        direction: q.sort_dir.unwrap_or_else(|| "desc".into()),
    };
    Ok(Json(db.list_filtered(filter, sort, limit, offset).await?))
}

pub async fn cleanup_logs(State(state): State<Arc<AppState>>, _body: Option<Json<()>>) -> Json<serde_json::Value> {
    let (retention_days, retention_count) = {
        let settings = state.settings.read().unwrap();
        (settings.log_retention_days, settings.log_retention_count)
    };
    let db: &dyn SyncTaskRepository = &*state.db;
    let deleted = db.cleanup_old_tasks(retention_days, retention_count).await.unwrap_or(0);
    Json(serde_json::json!({ "deleted": deleted }))
}

#[derive(Serialize)]
pub struct LogsStatsResponse {
    pub total: i64,
    pub by_status: LogsStatusCounts,
}

#[derive(Serialize)]
pub struct LogsStatusCounts {
    pub success: i64,
    pub failed: i64,
    pub running: i64,
}

pub async fn logs_stats(State(state): State<Arc<AppState>>) -> Json<LogsStatsResponse> {
    let db: &dyn SyncTaskRepository = &*state.db;
    let total = db.count_filtered(TaskFilter::default()).await.unwrap_or(0);
    let success_count = db.count_filtered(TaskFilter { status: Some("success".into()), ..Default::default() }).await.unwrap_or(0);
    let failed_count = db.count_filtered(TaskFilter { status: Some("failed".into()), ..Default::default() }).await.unwrap_or(0);
    let running_count = db.count_filtered(TaskFilter { status: Some("running".into()), ..Default::default() }).await.unwrap_or(0);
    Json(LogsStatsResponse {
        total,
        by_status: LogsStatusCounts {
            success: success_count,
            failed: failed_count,
            running: running_count,
        },
    })
}