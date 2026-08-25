use axum::{extract::{Query, State}, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::releases;
use repoharbor_core::repository::{SyncItemRepository, GitRepoRepository, DockRepository, SyncTaskRepository};
use repoharbor_core::models::NewSyncTask;
use repoharbor_core::error::SyncError;

fn error_category_for(e: &SyncError) -> Option<String> {
    Some(e.category().to_string())
}

fn resolve_dest_path(dock: &repoharbor_core::models::Dock, repo: &repoharbor_core::models::GitRepository, item: &repoharbor_core::models::SyncItem) -> std::path::PathBuf {
    if let Some(ref override_path) = item.local_path_override {
        return std::path::PathBuf::from(override_path);
    }
    let type_name = match item.item_type.as_str() {
        "repo" => "source",
        "release" => "releases",
        other => other,
    };
    let host = repo.url.strip_prefix("https://")
        .or_else(|| repo.url.strip_prefix("http://"))
        .and_then(|u| u.split('/').next())
        .unwrap_or("github.com");
    let sub_path = dock.naming_strategy
        .replace("{owner}", &repo.owner)
        .replace("{repo}", &repo.repo)
        .replace("{branch}", &item.branch)
        .replace("{type}", type_name)
        .replace("{host}", host);
    let path = std::path::PathBuf::from(&dock.root_path).join(&sub_path);
    if !dock.naming_strategy.contains("{type}") && item.item_type == "release" {
        let last = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !last.is_empty() {
            let with_suffix = format!("{}-releases", last);
            path.with_file_name(with_suffix)
        } else {
            path
        }
    } else {
        path
    }
}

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

    let dest_dir = resolve_dest_path(&dock, &repo, &item);

    let default_proxy = state.settings.read().unwrap().default_proxy.clone();
    let proxy = item.proxy.as_deref().or_else(|| default_proxy.as_deref());

    let filter = item.release_filter.unwrap_or_default();

    let result = match releases::sync_releases(&repo.owner, &repo.repo, &filter, &dest_dir, proxy).await {
        Ok(r) => r,
        Err(e) => {
            let task_db: &dyn SyncTaskRepository = &*state.db;
            let _ = task_db.create(NewSyncTask {
                sync_item_id: req.item_id.clone(),
                dock_id: Some(item.dock_id.clone()),
                status: "failed".to_string(),
                commit: None,
                files_added: 0, files_modified: 0, files_deleted: 0,
                error_message: Some(e.to_string()),
                error_category: error_category_for(&e),
                source: "manual".to_string(),
            }).await;
            let _ = item_db.update_status(&req.item_id, "failed", None).await;
            return Err(ApiError::from(e));
        }
    };

    item_db.update_status(&req.item_id, "success", None).await?;
    let task_db: &dyn SyncTaskRepository = &*state.db;
    let _ = task_db.create(NewSyncTask {
        sync_item_id: req.item_id.clone(),
        dock_id: Some(item.dock_id.clone()),
        status: "success".to_string(),
        commit: None,
        files_added: result.files_added as i64,
        files_modified: result.files_modified as i64,
        files_deleted: result.files_deleted as i64,
        error_message: None,
        error_category: None,
        source: "manual".to_string(),
    }).await;

    Ok(Json(SyncReleasesResponse {
        status: "success".into(),
        result,
    }))
}
