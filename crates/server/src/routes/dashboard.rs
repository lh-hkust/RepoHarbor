use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::State,
    Json,
};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Serialize)]
pub struct StatusCounts {
    pub total: usize,
    pub success: usize,
    pub failed: usize,
    pub in_progress: usize,
}

#[derive(Serialize)]
pub struct RecentTask {
    pub task_id: String,
    pub status: String,
    pub repo_name: String,
    pub executed_at: String,
}

#[derive(Serialize)]
pub struct PlatformStorage {
    pub platform: String,
    pub size: i64,
    pub percentage: f64,
}

#[derive(Serialize)]
pub struct StorageSummary {
    pub total_size: i64,
    pub per_platform: Vec<PlatformStorage>,
}

#[derive(Serialize)]
pub struct DashboardSummary {
    pub status_counts: StatusCounts,
    pub recent_tasks: Vec<RecentTask>,
    pub storage_summary: StorageSummary,
}

pub async fn get_dashboard_summary(
    State(state): State<Arc<AppState>>,
) -> Result<Json<DashboardSummary>, ApiError> {
    let items = state.sync_item_repo.list_all().await?;

    let total = items.len();
    let success = items
        .iter()
        .filter(|i| i.last_status.as_deref() == Some("success"))
        .count();
    let failed = items
        .iter()
        .filter(|i| i.last_status.as_deref() == Some("failed"))
        .count();
    let in_progress = items
        .iter()
        .filter(|i| i.current_state == "syncing" || i.current_state == "queued")
        .count();

    let total_size: i64 = items.iter().map(|i| i.storage_size).sum();

    let item_id_to_repo_id: HashMap<String, String> = items
        .iter()
        .filter(|i| !i.repo_id.is_empty())
        .map(|i| (i.id.clone(), i.repo_id.clone()))
        .collect();

    let git_repos = state.git_repo.list().await?;
    let repo_id_to_name: HashMap<String, String> = git_repos
        .iter()
        .map(|r| (r.id.clone(), format!("{}/{}", r.owner, r.repo)))
        .collect();

    let recent_tasks_raw = state.sync_task_repo.list_recent(10).await?;

    let recent_tasks: Vec<RecentTask> = recent_tasks_raw
        .iter()
        .map(|t| {
            let repo_name = item_id_to_repo_id
                .get(&t.sync_item_id)
                .and_then(|rid| repo_id_to_name.get(rid))
                .cloned()
                .unwrap_or_default();
            RecentTask {
                task_id: t.id.clone(),
                status: t.status.clone(),
                repo_name,
                executed_at: t.started_at.to_rfc3339(),
            }
        })
        .collect();

    let platform_breakdown = state.sync_item_repo.get_storage_by_platform(None).await?;

    let per_platform: Vec<PlatformStorage> = platform_breakdown
        .iter()
        .map(|p| {
            let pct = if total_size > 0 {
                (p.total_size as f64 / total_size as f64) * 100.0
            } else {
                0.0
            };
            PlatformStorage {
                platform: p.platform.clone(),
                size: p.total_size,
                percentage: pct,
            }
        })
        .collect();

    Ok(Json(DashboardSummary {
        status_counts: StatusCounts {
            total,
            success,
            failed,
            in_progress,
        },
        recent_tasks,
        storage_summary: StorageSummary {
            total_size,
            per_platform,
        },
    }))
}
