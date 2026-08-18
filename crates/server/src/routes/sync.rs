use axum::{extract::State, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::*;
use repoharbor_core::repository::{SyncItemRepository, DestinationRepository, RootDirectoryRepository};
use repoharbor_core::sync::{prepare_source, compare_trees, apply_sync, detect_exceptions, apply_multi_destination};
use uuid::Uuid;
use chrono::Utc;

#[derive(Deserialize)]
pub struct PreviewRequest { pub item_ids: Vec<String> }

#[derive(Serialize)]
pub struct PreviewResponse {
    pub preview_id: Uuid, pub commit: String,
    pub changes: Vec<PreviewChange>,
    pub exceptions: Vec<repoharbor_core::error::SyncException>,
}

pub async fn preview(State(state): State<Arc<AppState>>, Json(req): Json<PreviewRequest>) -> Result<Json<Vec<PreviewResponse>>, ApiError> {
    let mut results = Vec::new();
    let mut inserted_ids: Vec<Uuid> = Vec::new();
    for item_id in &req.item_ids {
        let result = process_preview_item(&state, item_id).await;
        match result {
            Ok(resp) => {
                inserted_ids.push(resp.preview_id);
                results.push(resp);
            }
            Err(e) => {
                for pid in &inserted_ids {
                    state.preview_cache.lock().await.remove(pid);
                }
                return Err(e);
            }
        }
    }
    Ok(Json(results))
}

async fn process_preview_item(state: &AppState, item_id: &str) -> Result<PreviewResponse, ApiError> {
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(item_id).await?.ok_or_else(|| ApiError::NotFound(format!("Item {} not found", item_id)))?;
    let default_proxy = state.settings.read().unwrap().default_proxy.clone();
    let proxy = item.proxy.as_deref().or_else(|| default_proxy.as_deref());
    let (source_dir, commit) = prepare_source(&item, &state.cache_dir, proxy).map_err(ApiError::from)?;
    let dest_db: &dyn DestinationRepository = &*state.db;
    let dest = dest_db.list_by_item(item_id).await?.into_iter().find(|d| d.mode == "direct")
        .ok_or_else(|| ApiError::NotFound("No direct destination".into()))?;
    let root_db: &dyn RootDirectoryRepository = &*state.db;
    let root = root_db.get(&dest.root_id).await?.ok_or_else(|| ApiError::NotFound("Root not found".into()))?;
    let dest_dir = std::path::PathBuf::from(&root.path).join(&dest.folder_group).join(&dest.destination_name);
    let changes = compare_trees(&source_dir, &dest_dir, &item.exclude_patterns);
    let exceptions = detect_exceptions(&changes, &source_dir, &dest_dir);
    let preview_id = Uuid::new_v4();
    let now = Utc::now();
    let expires_at = now + chrono::Duration::minutes(5);
    let cached = CachedPreview {
        preview_id, item_id: item_id.to_string(), commit: commit.clone(),
        cache_dir: source_dir.clone(), changes: changes.clone(),
        exceptions: exceptions.clone(), created_at: now, expires_at,
    };
    state.preview_cache.lock().await.insert(preview_id, cached);
    Ok(PreviewResponse { preview_id, commit, changes, exceptions })
}

#[derive(Deserialize)]
pub struct ExecuteRequest { pub preview_id: Uuid, pub force: Option<bool> }

#[derive(Serialize)]
pub struct ExecuteResponse { pub result: SyncResult, pub status: String }

pub async fn execute(State(state): State<Arc<AppState>>, Json(req): Json<ExecuteRequest>) -> Result<Json<ExecuteResponse>, ApiError> {
    let cached = state.preview_cache.lock().await.get(&req.preview_id).cloned();
    let cached = match cached {
        Some(c) if c.expires_at > Utc::now() => c,
        Some(_) => return Err(ApiError::BadRequest("Preview expired".into())),
        None => return Err(ApiError::NotFound("Preview not found or expired".into())),
    };
    if !req.force.unwrap_or(false) && !cached.exceptions.is_empty() {
        return Ok(Json(ExecuteResponse {
            result: SyncResult { files_added: 0, files_modified: 0, files_deleted: 0 },
            status: "paused".into(),
        }));
    }
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(&cached.item_id).await?.ok_or_else(|| ApiError::NotFound("Item not found".into()))?;
    let dest_db: &dyn DestinationRepository = &*state.db;
    let dest = dest_db.list_by_item(&cached.item_id).await?.into_iter().find(|d| d.mode == "direct")
        .ok_or_else(|| ApiError::NotFound("No direct destination".into()))?;
    let root_db: &dyn RootDirectoryRepository = &*state.db;
    let root = root_db.get(&dest.root_id).await?.ok_or_else(|| ApiError::NotFound("Root not found".into()))?;
    let dest_dir = std::path::PathBuf::from(&root.path).join(&dest.folder_group).join(&dest.destination_name);
    let result = match apply_sync(&cached.cache_dir, &dest_dir, item.mirror, &item.exclude_patterns) {
        Ok(r) => r,
        Err(e) => {
            let _ = item_db.update_status(&cached.item_id, "failed", None).await;
            return Err(ApiError::from(e));
        }
    };

    let all_dests = dest_db.list_by_item(&cached.item_id).await?;
    let mut secondary_dests: Vec<(std::path::PathBuf, String)> = Vec::new();
    for d in &all_dests {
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

    item_db.update_status(&cached.item_id, "success", Some(&cached.commit)).await?;
    state.preview_cache.lock().await.remove(&req.preview_id);
    Ok(Json(ExecuteResponse { result, status: "success".into() }))
}

#[derive(Deserialize)]
pub struct CancelRequest { pub preview_id: Uuid }

pub async fn cancel(State(state): State<Arc<AppState>>, Json(req): Json<CancelRequest>) -> Result<Json<serde_json::Value>, ApiError> {
    state.preview_cache.lock().await.remove(&req.preview_id);
    Ok(Json(serde_json::json!({"status": "cancelled"})))
}
