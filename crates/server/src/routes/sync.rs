use axum::{extract::State, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::*;
use repoharbor_core::repository::{SyncItemRepository, GitRepoRepository, DockRepository, SyncTaskRepository};
use repoharbor_core::sync::{prepare_source, compare_trees, apply_sync, detect_exceptions};
use repoharbor_core::error::SyncError;
use uuid::Uuid;
use chrono::Utc;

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

fn error_category_for(e: &SyncError) -> Option<String> {
    Some(e.category().to_string())
}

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

    let repo_db: &dyn GitRepoRepository = &*state.db;
    let repo = repo_db.get(&item.repo_id).await?
        .ok_or_else(|| ApiError::NotFound("Repository not found".into()))?;

    let default_proxy = state.settings.read().unwrap().default_proxy.clone();
    let proxy = item.proxy.as_deref().or_else(|| default_proxy.as_deref());
    let (source_dir, commit) = match prepare_source(&item, &repo.url, &state.cache_dir, proxy) {
        Ok(v) => v,
        Err(e) => {
            let task_db: &dyn SyncTaskRepository = &*state.db;
            let _ = task_db.create(NewSyncTask {
                sync_item_id: item_id.to_string(),
                dock_id: Some(item.dock_id.clone()),
                status: "failed".to_string(),
                commit: None,
                files_added: 0, files_modified: 0, files_deleted: 0,
                error_message: Some(e.to_string()),
                error_category: error_category_for(&e),
                source: "manual".to_string(),
            }).await;
            let _ = item_db.update_status(item_id, "failed", None).await;
            return Err(ApiError::from(e));
        }
    };

    let dock_db: &dyn DockRepository = &*state.db;
    let dock = dock_db.get(&item.dock_id).await?
        .ok_or_else(|| ApiError::NotFound("Dock not found".into()))?;
    let dest_dir = resolve_dest_path(&dock, &repo, &item);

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
    let result = execute_sync_for_item(&state, &cached.item_id, true).await?;
    state.preview_cache.lock().await.remove(&req.preview_id);
    Ok(Json(ExecuteResponse { result, status: "success".into() }))
}

#[derive(Deserialize)]
pub struct CancelRequest { pub preview_id: Uuid }

pub async fn cancel(State(state): State<Arc<AppState>>, Json(req): Json<CancelRequest>) -> Result<Json<serde_json::Value>, ApiError> {
    state.preview_cache.lock().await.remove(&req.preview_id);
    Ok(Json(serde_json::json!({"status": "cancelled"})))
}

pub async fn execute_sync_for_item(state: &AppState, item_id: &str, force: bool) -> Result<SyncResult, ApiError> {
    let item_db: &dyn SyncItemRepository = &*state.db;
    let item = item_db.get(item_id).await?.ok_or_else(|| ApiError::NotFound(format!("Item {} not found", item_id)))?;

    let repo_db: &dyn GitRepoRepository = &*state.db;
    let repo = repo_db.get(&item.repo_id).await?
        .ok_or_else(|| ApiError::NotFound("Repository not found".into()))?;

    let default_proxy = state.settings.read().unwrap().default_proxy.clone();
    let proxy = item.proxy.as_deref().or_else(|| default_proxy.as_deref());
    let (source_dir, commit) = match prepare_source(&item, &repo.url, &state.cache_dir, proxy) {
        Ok(v) => v,
        Err(e) => {
            let task_db: &dyn SyncTaskRepository = &*state.db;
            let _ = task_db.create(NewSyncTask {
                sync_item_id: item_id.to_string(),
                dock_id: Some(item.dock_id.clone()),
                status: "failed".to_string(),
                commit: None,
                files_added: 0, files_modified: 0, files_deleted: 0,
                error_message: Some(e.to_string()),
                error_category: error_category_for(&e),
                source: "manual".to_string(),
            }).await;
            let _ = item_db.update_status(item_id, "failed", None).await;
            return Err(ApiError::from(e));
        }
    };

    let dock_db: &dyn DockRepository = &*state.db;
    let dock = dock_db.get(&item.dock_id).await?
        .ok_or_else(|| ApiError::NotFound("Dock not found".into()))?;
    let dest_dir = resolve_dest_path(&dock, &repo, &item);

    let changes = compare_trees(&source_dir, &dest_dir, &item.exclude_patterns);
    let exceptions = detect_exceptions(&changes, &source_dir, &dest_dir);

    if !force && !exceptions.is_empty() {
        return Ok(SyncResult { files_added: 0, files_modified: 0, files_deleted: 0 });
    }

    let result = match apply_sync(&source_dir, &dest_dir, item.mirror, &item.exclude_patterns) {
        Ok(r) => r,
        Err(e) => {
            let _ = item_db.update_status(item_id, "failed", None).await;
            let task_db: &dyn SyncTaskRepository = &*state.db;
            let _ = task_db.create(NewSyncTask {
                sync_item_id: item_id.to_string(),
                dock_id: Some(item.dock_id.clone()),
                status: "failed".to_string(),
                commit: None,
                files_added: 0, files_modified: 0, files_deleted: 0,
                error_message: Some(e.to_string()),
                error_category: error_category_for(&e),
                source: "manual".to_string(),
            }).await;
            return Err(ApiError::from(e));
        }
    };

    item_db.update_status(item_id, "success", Some(&commit)).await?;
    let task_db: &dyn SyncTaskRepository = &*state.db;
    let _ = task_db.create(NewSyncTask {
        sync_item_id: item_id.to_string(),
        dock_id: Some(item.dock_id.clone()),
        status: "success".to_string(),
        commit: Some(commit),
        files_added: result.files_added as i64,
        files_modified: result.files_modified as i64,
        files_deleted: result.files_deleted as i64,
        error_message: None,
        error_category: None,
        source: "manual".to_string(),
    }).await;
    Ok(result)
}