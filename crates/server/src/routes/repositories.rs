use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    Json,
};
use repoharbor_core::models::*;
use serde::Deserialize;
use std::sync::Arc;

#[derive(Deserialize)]
pub struct CreateRepoRequest {
    pub url: String,
}

#[derive(Deserialize)]
pub struct ListRepoQuery {
    pub dock_id: Option<String>,
    pub sort_by: Option<String>,
    pub sort_order: Option<String>,
    pub size_min: Option<i64>,
    pub size_max: Option<i64>,
}

pub async fn create_repository(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CreateRepoRequest>,
) -> Result<Json<GitRepository>, ApiError> {
    let db = &*state.git_repo;
    if let Some(existing) = db.find_by_url(&req.url).await? {
        return Ok(Json(existing));
    }
    Ok(Json(db.create(&req.url, &state.gitlab_instances).await?))
}

pub async fn list_repositories(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListRepoQuery>,
) -> Result<Json<Vec<RepositoryListItem>>, ApiError> {
    let db = &*state.git_repo;
    let repos = if let Some(dock_id) = q.dock_id {
        db.list_by_dock(&dock_id).await?
    } else {
        db.list().await?
    };
    let sizes = state.sync_item_repo.get_repo_sizes().await?;

    let mut items: Vec<RepositoryListItem> = repos
        .into_iter()
        .map(|repo| {
            let total_size = *sizes.get(&repo.id).unwrap_or(&0);
            RepositoryListItem {
                id: repo.id,
                url: repo.url,
                protocol: repo.protocol,
                platform: repo.platform,
                owner: repo.owner,
                repo: repo.repo,
                repo_created_at: repo.repo_created_at,
                repo_updated_at: repo.repo_updated_at,
                created_at: repo.created_at,
                total_size,
            }
        })
        .collect();

    if let Some(min) = q.size_min {
        items.retain(|i| i.total_size >= min);
    }
    if let Some(max) = q.size_max {
        items.retain(|i| i.total_size <= max);
    }

    if q.sort_by.as_deref() == Some("size") {
        let desc = q.sort_order.as_deref() != Some("asc");
        items.sort_by(|a, b| {
            if desc {
                b.total_size.cmp(&a.total_size)
            } else {
                a.total_size.cmp(&b.total_size)
            }
        });
    }

    Ok(Json(items))
}

pub async fn get_repository(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<GitRepository>, ApiError> {
    let db = &*state.git_repo;
    Ok(Json(db.get(&id).await?.ok_or_else(|| {
        ApiError::NotFound(format!("Repository {} not found", id))
    })?))
}

pub async fn delete_repository(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let db = &*state.git_repo;
    db.delete(&id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}
