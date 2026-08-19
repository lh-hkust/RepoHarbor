use axum::{extract::{Path, Query, State}, Json};
use std::sync::Arc;
use serde::Deserialize;
use tracing;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repoharbor_core::models::*;
use repoharbor_core::repository::{SyncItemRepository, DestinationRepository, RootDirectoryRepository};

#[derive(Deserialize)]
pub struct CreateItemsRequest { pub urls: Vec<String>, pub root_id: String, pub folder_group: String, pub item_type: Option<String> }

struct ParsedUrl { source_url: String, repo_url: String, branch: String, source_path: String, item_type: String, repo_name: String }

fn parse_github_url(url: &str) -> Result<ParsedUrl, ApiError> {
    if !url.starts_with("https://github.com/") {
        return Err(ApiError::BadRequest(format!("Invalid URL: {}", url)));
    }
    let parts: Vec<&str> = url.strip_prefix("https://github.com/").unwrap().splitn(4, '/').collect();
    if parts.len() < 2 { return Err(ApiError::BadRequest("Invalid GitHub URL".into())); }
    let (owner, repo) = (parts[0], parts[1].trim_end_matches(".git"));
    let repo_url = format!("https://github.com/{}/{}", owner, repo);
    let repo_name = format!("{}/{}", owner, repo);
    let mut branch = String::new();
    let mut source_path = String::new();
    let mut item_type = "repo".to_string();
    if parts.len() >= 4 && parts[2] == "tree" {
        branch = parts[3].to_string();
        item_type = "directory".to_string();
        if let Some(idx) = branch.find('/') {
            source_path = branch[idx + 1..].to_string();
            branch = branch[..idx].to_string();
        }
    }
    Ok(ParsedUrl { source_url: url.to_string(), repo_url, branch, source_path, item_type, repo_name })
}

pub async fn create_items(State(state): State<Arc<AppState>>, Json(req): Json<CreateItemsRequest>) -> Result<Json<Vec<SyncItem>>, ApiError> {
    let mut items = Vec::new();
    for url in &req.urls {
        let parsed = parse_github_url(url)?;
        let item_type = req.item_type.as_deref().unwrap_or(&parsed.item_type).to_string();
        let item_db: &dyn SyncItemRepository = &*state.db;
        if let Some(existing) = item_db.find_by_repo_url_and_type(&parsed.repo_url, &item_type).await? {
            let dest_db: &dyn DestinationRepository = &*state.db;
            let existing_dests = dest_db.list_by_item(&existing.id).await?;
            let already_has_dest = existing_dests.iter().any(|d|
                d.root_id == req.root_id && d.folder_group == req.folder_group
            );
            if !already_has_dest {
                dest_db.create(&existing.id, NewDestination {
                    root_id: req.root_id.clone(), folder_group: req.folder_group.clone(),
                    destination_name: parsed.repo_name, mode: "direct".into(),
                }).await?;
            }
            items.push(existing);
            continue;
        }
        let source_url = if item_type == "release" { url.to_string() } else { parsed.source_url.clone() };
        let item = item_db.create(NewSyncItem {
            source_url, repo_url: parsed.repo_url,
            branch: parsed.branch, source_path: parsed.source_path,
            item_type, mirror: false, proxy: None, exclude_patterns: vec![],
            release_filter: None,
        }).await?;
        let dest_db: &dyn DestinationRepository = &*state.db;
        if let Err(e) = dest_db.create(&item.id, NewDestination {
            root_id: req.root_id.clone(), folder_group: req.folder_group.clone(),
            destination_name: parsed.repo_name, mode: "direct".into(),
        }).await {
            let _ = item_db.delete(&item.id).await;
            return Err(e.into());
        }
        items.push(item);
    }
    Ok(Json(items))
}

#[derive(Deserialize)]
pub struct ListQuery { pub root_id: Option<String>, pub folder_group: Option<String>, pub status: Option<String> }

pub async fn list_items(State(state): State<Arc<AppState>>, Query(q): Query<ListQuery>) -> Result<Json<Vec<SyncItem>>, ApiError> {
    let db: &dyn SyncItemRepository = &*state.db;
    Ok(Json(db.list(ItemFilter { root_id: q.root_id, folder_group: q.folder_group, status: q.status }).await?))
}

pub async fn get_item(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<SyncItem>, ApiError> {
    let db: &dyn SyncItemRepository = &*state.db;
    Ok(Json(db.get(&id).await?.ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?))
}

pub async fn update_item(State(state): State<Arc<AppState>>, Path(id): Path<String>, Json(patch): Json<ItemPatch>) -> Result<Json<SyncItem>, ApiError> {
    let db: &dyn SyncItemRepository = &*state.db;
    Ok(Json(db.update(&id, patch).await?))
}

pub async fn delete_item(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<serde_json::Value>, ApiError> {
    let db: &dyn SyncItemRepository = &*state.db;
    db.delete(&id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

#[derive(Deserialize)]
pub struct MoveBody { pub root_id: String, pub folder_group: String, pub move_files: bool }

pub async fn move_item(State(state): State<Arc<AppState>>, Path(id): Path<String>, Json(body): Json<MoveBody>) -> Result<Json<serde_json::Value>, ApiError> {
    let dest_db: &dyn DestinationRepository = &*state.db;
    let old_dest = dest_db.list_by_item(&id).await?
        .into_iter().find(|d| d.mode == "direct")
        .ok_or_else(|| ApiError::NotFound("No direct destination found".into()))?;
    let root_db: &dyn RootDirectoryRepository = &*state.db;
    let old_root = root_db.get(&old_dest.root_id).await?
        .ok_or_else(|| ApiError::NotFound("Old root not found".into()))?;
    let new_root = root_db.get(&body.root_id).await?
        .ok_or_else(|| ApiError::NotFound("New root not found".into()))?;
    let db: &dyn SyncItemRepository = &*state.db;
    db.move_item(&id, &body.root_id, &body.folder_group, body.move_files).await?;
    if body.move_files {
        let old_dir = std::path::PathBuf::from(&old_root.path)
            .join(&old_dest.folder_group)
            .join(&old_dest.destination_name);
        let new_dir = std::path::PathBuf::from(&new_root.path)
            .join(&body.folder_group)
            .join(&old_dest.destination_name);
        if old_dir.exists() {
            tokio::task::spawn_blocking(move || {
                if let Some(parent) = new_dir.parent() {
                    if let Err(e) = std::fs::create_dir_all(parent) {
                        tracing::error!("Move: failed to create target directory: {}", e);
                        return;
                    }
                }
                if let Err(e) = move_dir(&old_dir, &new_dir) {
                    tracing::error!("Move: background file move failed: {}", e);
                }
            });
        }
    }
    Ok(Json(serde_json::json!({"status": "ok"})))
}

fn move_dir(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    match std::fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(_) => {
            copy_dir_recursive(src, dst)?;
            remove_dir_all_force(src)?;
            Ok(())
        }
    }
}

fn copy_dir_recursive(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            std::fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

fn remove_dir_all_force(path: &std::path::Path) -> std::io::Result<()> {
    if path.is_dir() {
        for entry in std::fs::read_dir(path)? {
            let entry = entry?;
            let p = entry.path();
            if p.is_dir() {
                remove_dir_all_force(&p)?;
            } else {
                clear_readonly(&p)?;
                let _ = std::fs::remove_file(&p);
            }
        }
        std::fs::remove_dir(path)?;
    } else {
        clear_readonly(path)?;
        let _ = std::fs::remove_file(path);
    }
    Ok(())
}

#[cfg(windows)]
fn clear_readonly(path: &std::path::Path) -> std::io::Result<()> {
    use std::os::windows::fs::MetadataExt;
    let metadata = std::fs::metadata(path)?;
    const READONLY: u32 = 0x1;
    if metadata.file_attributes() & READONLY != 0 {
        let mut perms = metadata.permissions();
        perms.set_readonly(false);
        std::fs::set_permissions(path, perms)?;
    }
    Ok(())
}

#[cfg(not(windows))]
fn clear_readonly(_path: &std::path::Path) -> std::io::Result<()> {
    Ok(())
}
