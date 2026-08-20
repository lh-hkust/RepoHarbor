use axum::{extract::{Query, State}, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::releases;
use repoharbor_core::repository::{SyncItemRepository, GitRepoRepository, DockRepository};

#[derive(Deserialize)]
pub struct ListReleasesQuery {
    pub owner: String,
    pub repo: String,
}

pub async fn list_releases(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListReleasesQuery>,
) -> Result<Json<Vec<releases::GitHubRelease>>, ApiError> {
    let default_proxy = state.settings.read().unwrap().default_proxy.clone();
    let proxy = default_proxy.as_deref();
    let releases = releases::fetch_releases(&q.owner, &q.repo, proxy)
        .await
        .map_err(ApiError::from)?;
    Ok(Json(releases))
}

#[derive(Deserialize)]
pub struct SyncReleasesRequest {
    pub item_id: String,
}

#[derive(Serialize)]
pub struct SyncReleasesResponse {
    pub status: String,
    pub result: repoharbor_core::models::SyncResult,
}

pub async fn sync_releases(
    State(state): State<Arc<AppState>>,
    Json(req): Json<SyncReleasesRequest>,
) -> Result<Json<SyncReleasesResponse>, ApiError> {
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(&req.item_id).await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", req.item_id)))?;

    let repo_db: &dyn GitRepoRepository = &*state.db;
    let repo = repo_db.get(&item.repo_id).await?
        .ok_or_else(|| ApiError::NotFound("Repository not found".into()))?;

    let dock_db: &dyn DockRepository = &*state.db;
    let dock = dock_db.get(&item.dock_id).await?
        .ok_or_else(|| ApiError::NotFound("Dock not found".into()))?;

    let dest_dir = if let Some(ref override_path) = item.local_path_override {
        std::path::PathBuf::from(override_path)
    } else {
        let sub_path = dock.naming_strategy
            .replace("{owner}", &repo.owner)
            .replace("{repo}", &repo.repo)
            .replace("{branch}", &item.branch)
            .replace("{type}", &item.item_type);
        std::path::PathBuf::from(&dock.root_path).join(&sub_path)
    };

    let default_proxy = state.settings.read().unwrap().default_proxy.clone();
    let proxy = item.proxy.as_deref().or_else(|| default_proxy.as_deref());

    let filter = item.release_filter.unwrap_or_default();

    let result = releases::sync_releases(&repo.owner, &repo.repo, &filter, &dest_dir, proxy)
        .await
        .map_err(ApiError::from)?;

    item_db.update_status(&req.item_id, "success", None).await?;

    Ok(Json(SyncReleasesResponse {
        status: "success".into(),
        result,
    }))
}
