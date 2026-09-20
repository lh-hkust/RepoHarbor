use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{extract::State, Json};
use repoharbor_core::models::StatusCounts;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Serialize)]
pub struct RecentTask {
    pub task_id: String,
    pub status: String,
    pub repo_name: String,
    pub dock_id: Option<String>,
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
    pub sync_success_rate: f64,
    pub avg_sync_duration_secs: Option<f64>,
    pub sync_frequency: Option<f64>,
}

pub async fn get_dashboard_summary(
    State(state): State<Arc<AppState>>,
) -> Result<Json<DashboardSummary>, ApiError> {
    let status_counts = state.sync_item_repo.count_by_status().await?;
    let total_size = state.sync_item_repo.sum_storage_size().await?;

    let recent_tasks_raw = state.sync_task_repo.list_recent(10).await?;
    let item_ids: Vec<String> = recent_tasks_raw
        .iter()
        .map(|t| t.sync_item_id.clone())
        .collect();
    let item_id_to_repo_id = state
        .sync_item_repo
        .get_repo_id_map_for_items(&item_ids)
        .await
        .unwrap_or_default();

    let git_repos = state.git_repo.list().await?;
    let repo_id_to_name: HashMap<String, String> = git_repos
        .iter()
        .map(|r| (r.id.clone(), format!("{}/{}", r.owner, r.repo)))
        .collect();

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
                dock_id: t.dock_id.clone(),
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

    let sync_success_rate = if status_counts.total > 0 {
        (status_counts.success as f64 / status_counts.total as f64) * 100.0
    } else {
        0.0
    };

    let avg_sync_duration_secs = state
        .sync_task_repo
        .avg_duration_since(7)
        .await
        .unwrap_or(None);
    let task_count = state.sync_task_repo.count_tasks_since(7).await.unwrap_or(0);
    let sync_frequency = if task_count > 0 {
        let days = state
            .sync_task_repo
            .days_since_first_task()
            .await
            .unwrap_or(None)
            .unwrap_or(7);
        let denominator = days.clamp(1, 7) as f64;
        Some(task_count as f64 / denominator)
    } else {
        None
    };
    Ok(Json(DashboardSummary {
        status_counts,
        recent_tasks,
        storage_summary: StorageSummary {
            total_size,
            per_platform,
        },
        sync_success_rate,
        avg_sync_duration_secs,
        sync_frequency,
    }))
}
