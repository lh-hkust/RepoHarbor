use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    Json,
};
use repoharbor_core::models::*;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

fn parse_date_input(s: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
        return Some(dt.with_timezone(&chrono::Utc));
    }
    if let Ok(d) = chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        return Some(d.and_hms_opt(0, 0, 0)?.and_utc());
    }
    None
}

#[derive(Deserialize)]
pub struct ListTasksQuery {
    pub item_id: Option<String>,
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub status: Option<String>,
    pub error_category: Option<String>,
    pub task_type: Option<String>,
    pub task_id: Option<String>,
    pub date_from: Option<String>,
    pub date_to: Option<String>,
    pub sort_by: Option<String>,
    pub sort_dir: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

pub async fn list_tasks(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListTasksQuery>,
) -> Result<Json<TaskListResponse>, ApiError> {
    let db = &*state.sync_task_repo;
    let limit = q.limit.unwrap_or(20);
    let offset = q.offset.unwrap_or(0);
    let filter = TaskFilter {
        item_id: q.item_id,
        dock_id: q.dock_id,
        repo_id: q.repo_id,
        status: q.status,
        error_category: q.error_category,
        task_type: q.task_type,
        task_id: q.task_id,
        date_from: q.date_from.and_then(|s| parse_date_input(&s)),
        date_to: q.date_to.and_then(|s| parse_date_input(&s)),
    };
    let sort = TaskSort {
        field: q.sort_by.unwrap_or_else(|| "started_at".into()),
        direction: q.sort_dir.unwrap_or_else(|| "desc".into()),
    };
    Ok(Json(db.list_filtered(filter, sort, limit, offset).await?))
}

#[derive(Debug, Default, serde::Deserialize)]
pub struct LogCleanupRequest {
    pub dock_id: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub status: Option<Vec<String>>,
    pub source: Option<String>,
    pub dry_run: Option<bool>,
}

pub async fn cleanup_logs(
    State(state): State<Arc<AppState>>,
    body: Option<Json<LogCleanupRequest>>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let req = body.map(|b| b.0).unwrap_or_default();
    let mut filter = repoharbor_core::models::TaskCleanupFilter {
        dock_id: req.dock_id,
        start_date: req.start_date,
        end_date: req.end_date,
        status: req.status,
        source: req.source,
    };
    if filter.status.as_ref().is_some_and(|s| s.is_empty()) {
        filter.status = None;
    }
    let has_filter = filter.dock_id.is_some()
        || filter.start_date.is_some()
        || filter.end_date.is_some()
        || filter.status.is_some()
        || filter.source.is_some();
    let db = &*state.sync_task_repo;

    if req.dry_run.unwrap_or(false) {
        if !has_filter {
            return Ok(Json(
                serde_json::json!({ "would_delete": 0, "message": "filter required for preview" }),
            ));
        }
        let count = db
            .cleanup_tasks_preview(&filter)
            .await
            .map_err(ApiError::from)?;
        Ok(Json(serde_json::json!({ "would_delete": count })))
    } else if has_filter {
        let deleted = db
            .cleanup_tasks_with_filter(&filter)
            .await
            .map_err(ApiError::from)?;
        Ok(Json(serde_json::json!({ "deleted": deleted })))
    } else {
        let (retention_days, retention_count) = {
            let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
            (settings.log_retention_days, settings.log_retention_count)
        };
        let deleted = db
            .cleanup_old_tasks(retention_days, retention_count)
            .await
            .map_err(ApiError::from)?;
        Ok(Json(serde_json::json!({ "deleted": deleted })))
    }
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
    let db = &*state.sync_task_repo;
    let total = db.count_filtered(TaskFilter::default()).await.unwrap_or(0);
    let success_count = db
        .count_filtered(TaskFilter {
            status: Some("success".into()),
            ..Default::default()
        })
        .await
        .unwrap_or(0);
    let failed_count = db
        .count_filtered(TaskFilter {
            status: Some("failed".into()),
            ..Default::default()
        })
        .await
        .unwrap_or(0);
    let running_count = db
        .count_filtered(TaskFilter {
            status: Some("running".into()),
            ..Default::default()
        })
        .await
        .unwrap_or(0);
    Json(LogsStatsResponse {
        total,
        by_status: LogsStatusCounts {
            success: success_count,
            failed: failed_count,
            running: running_count,
        },
    })
}
