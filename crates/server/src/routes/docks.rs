use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    Json,
};
use repoharbor_core::models::*;
use repoharbor_core::paths;
use repoharbor_core::repository::{
    DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct CreateDockRequest {
    pub name: String,
    pub root_path: String,
    pub naming_strategy: Option<String>,
    pub default_proxy: Option<String>,
    pub default_sync_frequency: Option<String>,
    pub scheduler_enabled: Option<bool>,
}

pub async fn create_dock(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CreateDockRequest>,
) -> Result<Json<Dock>, ApiError> {
    let db = &*state.dock_repo;
    let naming = req
        .naming_strategy
        .unwrap_or_else(|| "{owner}/{repo}/{type}".to_string());
    let dock = db.create(&req.name, &req.root_path, &naming).await?;

    let needs_patch = req.default_proxy.is_some()
        || req.default_sync_frequency.is_some()
        || req.scheduler_enabled.is_some();
    if needs_patch {
        let patch = DockPatch {
            name: None,
            root_path: None,
            naming_strategy: None,
            default_proxy: req.default_proxy.map(Some),
            default_sync_frequency: req.default_sync_frequency.map(Some),
            scheduler_enabled: req.scheduler_enabled,
            move_files: None,
            group_name: None,
        };
        return Ok(Json(db.update(&dock.id, patch).await?));
    }
    Ok(Json(dock))
}

#[derive(Deserialize)]
pub struct ListDocksQuery {
    pub sort_by: Option<String>,
    pub sort_order: Option<String>,
    pub size_min: Option<i64>,
    pub size_max: Option<i64>,
}

pub async fn list_docks(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListDocksQuery>,
) -> Result<Json<Vec<DockListItem>>, ApiError> {
    let docks = state.dock_repo.list().await?;
    let sizes = state.sync_item_repo.get_dock_sizes().await?;

    let mut items: Vec<DockListItem> = docks
        .into_iter()
        .map(|dock| {
            let total_size = *sizes.get(&dock.id).unwrap_or(&0);
            DockListItem {
                id: dock.id,
                name: dock.name,
                root_path: dock.root_path,
                naming_strategy: dock.naming_strategy,
                default_proxy: dock.default_proxy,
                default_sync_frequency: dock.default_sync_frequency,
                scheduler_enabled: dock.scheduler_enabled,
                created_at: dock.created_at,
                total_size,
                group_name: dock.group_name,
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

pub async fn get_dock(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Dock>, ApiError> {
    let db = &*state.dock_repo;
    Ok(Json(db.get(&id).await?.ok_or_else(|| {
        ApiError::NotFound(format!("Dock {} not found", id))
    })?))
}

pub async fn update_dock(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(patch): Json<DockPatch>,
) -> Result<Json<DockUpdateResponse>, ApiError> {
    let dock_repo = &*state.dock_repo;
    let item_repo = &*state.sync_item_repo;
    let git_repo = &*state.git_repo;
    let task_mgr = &state.task_manager;

    let existing = DockRepository::get(dock_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;

    let new_root_path = patch
        .root_path
        .clone()
        .unwrap_or_else(|| existing.root_path.clone());
    let new_naming_strategy = patch
        .naming_strategy
        .clone()
        .unwrap_or_else(|| existing.naming_strategy.clone());
    let root_path_changed = new_root_path != existing.root_path;
    let naming_strategy_changed = new_naming_strategy != existing.naming_strategy;
    let dangerous_changed = root_path_changed || naming_strategy_changed;

    if !dangerous_changed {
        if patch.scheduler_enabled == Some(false) && existing.scheduler_enabled {
            let items = SyncItemRepository::list(
                item_repo,
                ItemFilter {
                    dock_id: Some(id.clone()),
                    repo_id: None,
                    status: None,
                    ..Default::default()
                },
            )
            .await
            .unwrap_or_default();
            for item in &items {
                if let Some(task_id) = task_mgr.get_running_task_id_for_item(&item.id).await {
                    if let Err(e) = task_mgr.cancel(&task_id).await {
                        tracing::warn!(task_id = %task_id, dock_id = %id, error = %e, "docks: failed to cancel running task");
                    }
                }
            }
        }
        let updated_dock = DockRepository::update(dock_repo, &id, patch).await?;
        return Ok(Json(DockUpdateResponse {
            dock: updated_dock,
            migration_summary: None,
        }));
    }

    if root_path_changed {
        let all_docks = DockRepository::list(dock_repo).await?;
        for d in &all_docks {
            if d.id != id && d.root_path == new_root_path {
                return Err(ApiError::Conflict(format!(
                    "Root path '{}' is already used by dock '{}'",
                    new_root_path, d.name
                )));
            }
        }
    }

    let items = SyncItemRepository::list(
        item_repo,
        ItemFilter {
            dock_id: Some(id.clone()),
            repo_id: None,
            status: None,
            ..Default::default()
        },
    )
    .await?;

    let new_dock = Dock {
        root_path: new_root_path.clone(),
        naming_strategy: new_naming_strategy.clone(),
        ..existing.clone()
    };

    let all_repos = GitRepoRepository::list(git_repo).await?;
    let repo_map: std::collections::HashMap<String, GitRepository> =
        all_repos.into_iter().map(|r| (r.id.clone(), r)).collect();

    for item in &items {
        if item.local_path_override.is_some() {
            continue;
        }
        let repo = repo_map
            .get(&item.repo_id)
            .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", item.repo_id)))?;
        let old_path = paths::resolve_dest_path(&existing, repo, item);
        let new_path = paths::resolve_dest_path(&new_dock, repo, item);

        if old_path == new_path {
            continue;
        }
        if new_path.exists() {
            return Err(ApiError::BadRequest(format!(
                "Target path already exists: '{}'",
                new_path.display()
            )));
        }
        if paths::is_path_descendant(&new_path, &old_path)
            || paths::is_path_descendant(&old_path, &new_path)
        {
            return Err(ApiError::BadRequest(format!(
                "Path overlap detected: '{}' and '{}' overlap",
                old_path.display(),
                new_path.display()
            )));
        }
    }

    {
        let mut locks = state
            .dock_migration_locks
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        locks.insert(id.clone());
    }
    let lock_guard = MigrationLockGuard {
        state: Arc::clone(&state),
        dock_id: id.clone(),
    };

    let mut running_item_ids: Vec<String> = Vec::new();
    for item in &items {
        if task_mgr.is_item_running(&item.id).await {
            running_item_ids.push(item.id.clone());
        }
    }
    if !running_item_ids.is_empty() {
        drop(lock_guard);
        return Err(ApiError::Conflict(format!(
            "Cannot edit dock: {} sync task(s) still running: {}",
            running_item_ids.len(),
            running_item_ids.join(", ")
        )));
    }

    let move_files = patch.move_files.unwrap_or(false);
    let mut migration_errors: Vec<MigrationError> = Vec::new();
    let mut items_moved: usize = 0;
    let mut items_skipped: usize = 0;

    struct MigrationTarget {
        item_id: String,
        repo_full_name: String,
        old_path: std::path::PathBuf,
        new_path: std::path::PathBuf,
    }

    let mut migration_targets: Vec<MigrationTarget> = Vec::new();
    for item in &items {
        if item.local_path_override.is_some() {
            items_skipped += 1;
            continue;
        }
        let repo = match repo_map.get(&item.repo_id) {
            Some(r) => r,
            None => continue,
        };
        let old_path = paths::resolve_dest_path(&existing, repo, item);
        let new_path = paths::resolve_dest_path(&new_dock, repo, item);
        if old_path == new_path || !old_path.exists() {
            items_skipped += 1;
            continue;
        }
        migration_targets.push(MigrationTarget {
            item_id: item.id.clone(),
            repo_full_name: format!("{}/{}", repo.owner, repo.repo),
            old_path,
            new_path,
        });
    }

    let migration_item_ids: Vec<String> = migration_targets
        .iter()
        .map(|t| t.item_id.clone())
        .collect();

    if move_files && !migration_targets.is_empty() {
        let migration_results = tokio::task::spawn_blocking(move || {
            let mut moved = 0;
            let mut errors: Vec<MigrationError> = Vec::new();
            for target in &migration_targets {
                if let Some(parent) = target.new_path.parent() {
                    if let Err(e) = std::fs::create_dir_all(parent) {
                        errors.push(MigrationError {
                            item_id: target.item_id.clone(),
                            repo_full_name: target.repo_full_name.clone(),
                            old_path: target.old_path.display().to_string(),
                            new_path: target.new_path.display().to_string(),
                            error: format!("Failed to create parent directory: {}", e),
                        });
                        continue;
                    }
                }
                match std::fs::rename(&target.old_path, &target.new_path) {
                    Ok(()) => moved += 1,
                    Err(e) => {
                        tracing::warn!(error = %e, old_path = %target.old_path.display(), new_path = %target.new_path.display(), "docks: rename failed, trying copy_dir_recursive");
                        match paths::copy_dir_recursive(&target.old_path, &target.new_path) {
                            Ok(()) => {
                                if let Err(e2) = std::fs::remove_dir_all(&target.old_path) {
                                    tracing::warn!(error = %e2, old_path = %target.old_path.display(), "docks: failed to remove source after copy");
                                }
                                moved += 1;
                            }
                            Err(copy_err) => {
                                errors.push(MigrationError {
                                    item_id: target.item_id.clone(),
                                    repo_full_name: target.repo_full_name.clone(),
                                    old_path: target.old_path.display().to_string(),
                                    new_path: target.new_path.display().to_string(),
                                    error: format!("rename failed: {}; copy fallback failed: {}", e, copy_err),
                                });
                            }
                        }
                    }
                }
            }
            (moved, errors)
        }).await.map_err(|e| ApiError::Internal(format!("migration task panicked: {}", e)))?;
        items_moved = migration_results.0;
        migration_errors = migration_results.1;
    } else {
        items_skipped += migration_targets.len();
    }

    let updated_dock = DockRepository::update(dock_repo, &id, patch).await?;

    if !move_files {
        for item_id in &migration_item_ids {
            SyncItemRepository::update_current_state(item_repo, item_id, "idle").await?;
        }
    }

    drop(lock_guard);

    if root_path_changed {
        let sizes = state.sync_item_repo.get_dock_sizes().await?;
        let total_size = *sizes.get(&id).unwrap_or(&0);
        if let Err(e) = state.dock_repo.update_path_size(&id, total_size, 0).await {
            tracing::warn!(dock_id = %id, error = %e, "docks: failed to update path_size");
        }
    }

    let items_failed = migration_errors.len();
    let summary = MigrationSummary {
        items_moved,
        items_skipped,
        items_failed,
        errors: migration_errors,
    };

    Ok(Json(DockUpdateResponse {
        dock: updated_dock,
        migration_summary: Some(summary),
    }))
}

struct MigrationLockGuard {
    state: Arc<AppState>,
    dock_id: String,
}

impl Drop for MigrationLockGuard {
    fn drop(&mut self) {
        if let Ok(mut locks) = self.state.dock_migration_locks.lock() {
            locks.remove(&self.dock_id);
        }
    }
}

#[derive(Deserialize)]
pub struct EditPreviewRequest {
    pub root_path: Option<String>,
    pub naming_strategy: Option<String>,
}

pub async fn dock_edit_preview(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(req): Json<EditPreviewRequest>,
) -> Result<Json<DockEditPreview>, ApiError> {
    let dock_repo = &*state.dock_repo;
    let item_repo = &*state.sync_item_repo;
    let git_repo = &*state.git_repo;
    let task_mgr = &state.task_manager;

    let dock = DockRepository::get(dock_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;

    let new_root_path = req.root_path.unwrap_or_else(|| dock.root_path.clone());
    let new_naming_strategy = req
        .naming_strategy
        .unwrap_or_else(|| dock.naming_strategy.clone());
    let root_path_changed = new_root_path != dock.root_path;
    let naming_strategy_changed = new_naming_strategy != dock.naming_strategy;

    let new_dock = Dock {
        root_path: new_root_path.clone(),
        naming_strategy: new_naming_strategy.clone(),
        ..dock.clone()
    };

    let items = SyncItemRepository::list(
        item_repo,
        ItemFilter {
            dock_id: Some(id.clone()),
            repo_id: None,
            status: None,
            ..Default::default()
        },
    )
    .await?;

    let mut running_item_ids: Vec<String> = Vec::new();
    for item in &items {
        if task_mgr.is_item_running(&item.id).await {
            running_item_ids.push(item.id.clone());
        }
    }

    let mut affected_items: Vec<DockEditPreviewItem> = Vec::new();
    let mut items_needing_migration: usize = 0;
    let mut total_files_to_move: u64 = 0;
    let mut total_size_to_move: u64 = 0;

    let all_repos = GitRepoRepository::list(git_repo).await?;
    let repo_map: std::collections::HashMap<String, GitRepository> =
        all_repos.into_iter().map(|r| (r.id.clone(), r)).collect();

    for item in &items {
        let repo = repo_map
            .get(&item.repo_id)
            .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", item.repo_id)))?;
        let repo_full_name = format!("{}/{}", repo.owner, repo.repo);
        let is_custom_path = item.local_path_override.is_some();

        let old_path = paths::resolve_dest_path(&dock, repo, item);
        let new_path = paths::resolve_dest_path(&new_dock, repo, item);
        let path_changed = old_path != new_path;

        let has_local_files = if is_custom_path {
            false
        } else {
            old_path.exists()
        };

        let (file_count, total_size, truncated) = if has_local_files && !is_custom_path {
            let p = old_path.clone();
            tokio::task::spawn_blocking(move || paths::count_files_and_size(&p))
                .await
                .unwrap_or((0, 0, false))
        } else {
            (0, 0, false)
        };

        let needs_migration = path_changed && has_local_files && !is_custom_path;
        if needs_migration {
            items_needing_migration += 1;
            total_files_to_move += file_count;
            total_size_to_move += total_size;
        }

        affected_items.push(DockEditPreviewItem {
            item_id: item.id.clone(),
            repo_full_name,
            item_type: item.item_type.clone(),
            old_path: old_path.display().to_string(),
            new_path: new_path.display().to_string(),
            path_changed,
            has_local_files,
            file_count,
            total_size,
            is_custom_path,
            truncated,
        });
    }

    Ok(Json(DockEditPreview {
        dock_id: id,
        dock_name: dock.name,
        old_root_path: dock.root_path,
        new_root_path,
        old_naming_strategy: dock.naming_strategy,
        new_naming_strategy,
        root_path_changed,
        naming_strategy_changed,
        affected_items,
        items_needing_migration,
        total_files_to_move,
        total_size_to_move,
        has_running_tasks: !running_item_ids.is_empty(),
        running_item_ids,
    }))
}

#[derive(Deserialize)]
pub struct DeleteDockQuery {
    pub delete_files: Option<bool>,
}

pub async fn delete_dock(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(q): Query<DeleteDockQuery>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    if q.delete_files.unwrap_or(false) {
        let confirmed = headers
            .get("X-Confirm-Delete")
            .and_then(|v| v.to_str().ok())
            .map(|v| v == "true")
            .unwrap_or(false);
        if !confirmed {
            return Err(ApiError::Forbidden(
                "Confirmation header required for destructive operations".into(),
            ));
        }
    }
    let dock_repo = &*state.dock_repo;
    let item_repo = &*state.sync_item_repo;
    let task_repo = &*state.sync_task_repo;
    let task_mgr = &state.task_manager;

    let dock = DockRepository::get(dock_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;

    let items = SyncItemRepository::list(
        item_repo,
        ItemFilter {
            dock_id: Some(id.clone()),
            repo_id: None,
            status: None,
            ..Default::default()
        },
    )
    .await?;
    let mut running_items: Vec<String> = Vec::new();
    for item in &items {
        if task_mgr.is_item_running(&item.id).await {
            running_items.push(item.id.clone());
        }
    }
    if !running_items.is_empty() {
        return Err(ApiError::Conflict(format!(
            "Cannot delete dock: {} sync task(s) still running. Cancel them first.",
            running_items.len()
        )));
    }

    let task_count = SyncTaskRepository::delete_by_dock(task_repo, &id)
        .await
        .unwrap_or(0);
    let item_count = SyncItemRepository::delete_by_dock(item_repo, &id)
        .await
        .unwrap_or(0);
    dock_repo.remove_all_repos(&id).await?;
    DockRepository::delete(dock_repo, &id).await?;

    if q.delete_files.unwrap_or(false) {
        let git_repo = &*state.git_repo;
        let all_repos = GitRepoRepository::list(git_repo).await?;
        let repo_map: std::collections::HashMap<String, GitRepository> =
            all_repos.into_iter().map(|r| (r.id.clone(), r)).collect();

        for item in &items {
            if item.local_path_override.is_some() {
                continue;
            }
            let repo = match repo_map.get(&item.repo_id) {
                Some(r) => r,
                None => continue,
            };
            let item_path = paths::resolve_dest_path(&dock, repo, item);
            if item_path.exists() {
                if let Err(e) = std::fs::remove_dir_all(&item_path) {
                    tracing::warn!(dock_id = %id, item_id = %item.id, error = %e, "docks: failed to delete item files");
                }
            }
        }

        let root = std::path::Path::new(&dock.root_path);
        if root.exists() {
            let is_empty = std::fs::read_dir(root)
                .map(|mut it| it.next().is_none())
                .unwrap_or(false);
            if is_empty {
                if let Err(e) = std::fs::remove_dir_all(root) {
                    tracing::warn!(dock_id = %id, error = %e, "docks: failed to delete empty root");
                }
            }
        }
    }

    Ok(Json(serde_json::json!({
        "status": "ok",
        "deleted_items": item_count,
        "deleted_tasks": task_count,
    })))
}

#[derive(Serialize)]
pub struct DockDeletionPreview {
    pub dock_id: String,
    pub dock_name: String,
    pub root_path: String,
    pub sync_items_count: i64,
    pub task_records_count: i64,
    pub has_running_tasks: bool,
    pub running_item_ids: Vec<String>,
}

pub async fn dock_deletion_preview(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<DockDeletionPreview>, ApiError> {
    let dock_repo = &*state.dock_repo;
    let item_repo = &*state.sync_item_repo;
    let task_repo = &*state.sync_task_repo;
    let task_mgr = &state.task_manager;

    let dock = DockRepository::get(dock_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;
    let items = SyncItemRepository::list(
        item_repo,
        ItemFilter {
            dock_id: Some(id.clone()),
            repo_id: None,
            status: None,
            ..Default::default()
        },
    )
    .await?;
    let mut running_item_ids: Vec<String> = Vec::new();
    for item in &items {
        if task_mgr.is_item_running(&item.id).await {
            running_item_ids.push(item.id.clone());
        }
    }
    let sync_items_count = items.len() as i64;
    let task_records_count = SyncTaskRepository::count_by_dock(task_repo, &id)
        .await
        .unwrap_or(0);

    Ok(Json(DockDeletionPreview {
        dock_id: id,
        dock_name: dock.name,
        root_path: dock.root_path,
        sync_items_count,
        task_records_count,
        has_running_tasks: !running_item_ids.is_empty(),
        running_item_ids,
    }))
}

#[derive(Deserialize)]
pub struct AddRepoToDockRequest {
    pub repo_id: String,
    pub create_default_sync_items: Option<bool>,
}

pub async fn add_repo_to_dock(
    State(state): State<Arc<AppState>>,
    Path(dock_id): Path<String>,
    Json(req): Json<AddRepoToDockRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let repo_db = &*state.git_repo;
    let item_db = &*state.sync_item_repo;
    let dock_db = &*state.dock_repo;

    let dock = DockRepository::get(dock_db, &dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", dock_id)))?;
    let new_repo = repo_db
        .get(&req.repo_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", req.repo_id)))?;
    let existing_repos = repo_db.list_by_dock(&dock_id).await?;
    let existing_items = SyncItemRepository::list(
        item_db,
        ItemFilter {
            dock_id: Some(dock_id.clone()),
            ..Default::default()
        },
    )
    .await?;

    let mut all_repos = existing_repos.clone();
    all_repos.push(new_repo.clone());
    let mut all_items = existing_items.clone();
    if req.create_default_sync_items.unwrap_or(true) {
        all_items.push(SyncItem {
            id: "__new__".to_string(),
            repo_id: req.repo_id.clone(),
            dock_id: dock_id.clone(),
            item_type: "repo".to_string(),
            branch: "main".to_string(),
            source_path: String::new(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            last_status: None,
            last_synced_at: None,
            last_commit: None,
            created_at: chrono::Utc::now(),
            updated_at: chrono::Utc::now(),
            current_state: "idle".to_string(),
            dirty: false,
            dirty_old_path: None,
            storage_size: 0,
            paused: false,
            priority: 0,
            last_commit_date: None,
            latest_release_date: None,
        });
    }

    let conflicts = paths::detect_path_conflicts(&dock, &all_repos, &all_items);
    if !conflicts.is_empty() {
        return Err(ApiError::Conflict(format!(
            "Path conflict detected: {}",
            conflicts
                .iter()
                .map(|c| format!("{} ({})", c.resolved_path, c.platform))
                .collect::<Vec<_>>()
                .join(", ")
        )));
    }

    repo_db.add_to_dock(&dock_id, &req.repo_id).await?;
    if req.create_default_sync_items.unwrap_or(true)
        && item_db
            .find_by_repo_dock_type(&req.repo_id, &dock_id, "repo")
            .await?
            .is_none()
    {
        let _ = item_db
            .create(NewSyncItem {
                repo_id: req.repo_id.clone(),
                dock_id: dock_id.clone(),
                item_type: "repo".to_string(),
                branch: "main".to_string(),
                source_path: String::new(),
                mirror: false,
                proxy: None,
                exclude_patterns: vec![],
                release_filter: None,
                local_path_override: None,
                sync_frequency: None,
                dirty: false,
                dirty_old_path: None,
            })
            .await;
    }
    Ok(Json(serde_json::json!({"status": "ok"})))
}

#[derive(Serialize)]
pub struct DockOverlap {
    pub dock_id: String,
    pub dock_name: String,
    pub dock_path: String,
    pub relation: String,
}

pub async fn get_dock_overlaps(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Vec<DockOverlap>>, ApiError> {
    let dock_repo = &*state.dock_repo;
    let dock = dock_repo
        .get(&id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;

    let all_docks = dock_repo.list().await?;
    let dock_path = std::path::Path::new(&dock.root_path);

    let mut overlaps = Vec::new();
    for other in &all_docks {
        if other.id == id {
            continue;
        }
        let other_path = std::path::Path::new(&other.root_path);

        if paths::is_path_descendant(dock_path, other_path) {
            overlaps.push(DockOverlap {
                dock_id: other.id.clone(),
                dock_name: other.name.clone(),
                dock_path: other.root_path.clone(),
                relation: "parent".to_string(),
            });
        } else if paths::is_path_descendant(other_path, dock_path) {
            overlaps.push(DockOverlap {
                dock_id: other.id.clone(),
                dock_name: other.name.clone(),
                dock_path: other.root_path.clone(),
                relation: "child".to_string(),
            });
        }
    }

    Ok(Json(overlaps))
}

pub async fn remove_repo_from_dock(
    State(state): State<Arc<AppState>>,
    Path(params): Path<(String, String)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (dock_id, repo_id) = params;
    let repo_db = &*state.git_repo;
    repo_db.remove_from_dock(&dock_id, &repo_id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}
