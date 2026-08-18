use axum::{extract::{Query, State}, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::releases;
use repoharbor_core::repository::{SyncItemRepository, DestinationRepository, RootDirectoryRepository};
use repoharbor_core::sync::apply_multi_destination;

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

    let (owner, repo) = releases::extract_owner_repo(&item.source_url)
        .ok_or_else(|| ApiError::BadRequest("Cannot extract owner/repo from source URL".into()))?;

    let dest_db: &dyn DestinationRepository = &*state.db;
    let dests = dest_db.list_by_item(&req.item_id).await?;
    let direct_dest = dests.iter().find(|d| d.mode == "direct")
        .ok_or_else(|| ApiError::NotFound("No direct destination".into()))?;

    let root_db: &dyn RootDirectoryRepository = &*state.db;
    let root = root_db.get(&direct_dest.root_id).await?
        .ok_or_else(|| ApiError::NotFound("Root not found".into()))?;

    let dest_dir = std::path::PathBuf::from(&root.path)
        .join(&direct_dest.folder_group)
        .join(&direct_dest.destination_name);

    let default_proxy = state.settings.read().unwrap().default_proxy.clone();
    let proxy = item.proxy.as_deref().or_else(|| default_proxy.as_deref());

    let filter = item.release_filter.unwrap_or_default();

    let result = releases::sync_releases(&owner, &repo, &filter, &dest_dir, proxy)
        .await
        .map_err(ApiError::from)?;

    let mut secondary_dests: Vec<(std::path::PathBuf, String)> = Vec::new();
    for d in &dests {
        if d.mode == "direct" { continue; }
        if let Some(root) = root_db.get(&d.root_id).await? {
            let path = std::path::PathBuf::from(&root.path)
                .join(&d.folder_group)
                .join(&d.destination_name);
            secondary_dests.push((path, d.mode.clone()));
        }
    }

    if !secondary_dests.is_empty() {
        apply_multi_destination(&dest_dir, &secondary_dests);
    }

    item_db.update_status(&req.item_id, "success", None).await?;

    Ok(Json(SyncReleasesResponse {
        status: "success".into(),
        result,
    }))
}
