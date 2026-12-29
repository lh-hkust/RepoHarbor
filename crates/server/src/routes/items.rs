use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    Json,
};
use repoharbor_core::models::*;
use repoharbor_core::paths;
use repoharbor_core::repository::{
    DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository,
};
use repoharbor_core::scheduler;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct CreateItemRequest {
    pub repo_id: String,
    pub dock_id: String,
    pub item_type: String,
    pub branch: Option<String>,
    pub source_path: Option<String>,
    /// Creation semantics: a missing field falls back to the dock's
    /// `default_sync_frequency`; an explicit `null` selects manual directly
    /// (no fallback); an explicit value sets it.
    #[serde(default, with = "repoharbor_core::models::double_option")]
    pub sync_frequency: Option<Option<String>>,
    #[serde(default)]
    pub sync_timeout_seconds: Option<i64>,
}

/// Resolve the initial `sync_frequency` for a new sync item.
///
/// Precedence: an explicit non-empty request value wins; an explicit `null`
/// selects manual (`None`, not scheduled) directly without a fallback; a
/// missing field (or an empty-string value, treated as not provided) falls
/// back to the dock's `default_sync_frequency`; if the dock has no default
/// either, the global `settings.default_sync_frequency` is tried; if that is
/// also absent/invalid, the item stays manual. An invalid dock or global
/// default is ignored (the item stays manual) because the scheduler would
/// silently skip an unparseable frequency anyway.
fn resolve_initial_sync_frequency(
    requested: Option<&Option<String>>,
    dock_default: Option<&str>,
    global_default: Option<&str>,
    dock_id: &str,
) -> Option<String> {
    match requested {
        // Explicit null: manual, without consulting any default.
        Some(None) => None,
        // Explicit non-empty value: used as-is.
        Some(Some(freq)) if !freq.is_empty() => Some(freq.clone()),
        // Absent (or empty string, treated as not provided): dock default,
        // then global default, then manual.
        _ => match dock_default.filter(|f| !f.is_empty()) {
            Some(freq) if scheduler::parse_frequency(freq).is_some() => Some(freq.to_string()),
            Some(freq) => {
                tracing::warn!(
                    dock_id = %dock_id,
                    frequency = %freq,
                    "items: ignoring invalid dock default_sync_frequency, item stays manual"
                );
                match global_default.filter(|f| !f.is_empty()) {
                    Some(gfreq) if scheduler::parse_frequency(gfreq).is_some() => {
                        Some(gfreq.to_string())
                    }
                    Some(gfreq) => {
                        tracing::warn!(
                            dock_id = %dock_id,
                            frequency = %gfreq,
                            "items: ignoring invalid global default_sync_frequency, item stays manual"
                        );
                        None
                    }
                    None => None,
                }
            }
            None => match global_default.filter(|f| !f.is_empty()) {
                Some(gfreq) if scheduler::parse_frequency(gfreq).is_some() => {
                    Some(gfreq.to_string())
                }
                Some(gfreq) => {
                    tracing::warn!(
                        dock_id = %dock_id,
                        frequency = %gfreq,
                        "items: ignoring invalid global default_sync_frequency, item stays manual"
                    );
                    None
                }
                None => None,
            },
        },
    }
}

pub async fn create_item(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CreateItemRequest>,
) -> Result<Json<SyncItem>, ApiError> {
    let db = &*state.sync_item_repo;

    let dock = DockRepository::get(&*state.dock_repo, &req.dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", req.dock_id)))?;
    if dock.migration_state.as_deref() == Some("migration_failed") {
        return Err(ApiError::ConflictCode {
            code: "migration_failed",
            message: "Dock is in migration_failed state, manual intervention required".into(),
        });
    }

    let valid_item_types = ["source", "release"];
    if !valid_item_types.contains(&req.item_type.as_str()) {
        return Err(ApiError::BadRequest(format!(
            "Invalid item_type: {}. Must be one of: {}",
            req.item_type,
            valid_item_types.join(", ")
        )));
    }

    if let Some(ref sp) = req.source_path {
        if !sp.is_empty() {
            let normalized = std::path::Path::new(sp);
            for component in normalized.components() {
                if matches!(
                    component,
                    std::path::Component::ParentDir | std::path::Component::RootDir
                ) {
                    return Err(ApiError::BadRequest(
                        "source_path must not contain absolute paths or parent directory references".into(),
                    ));
                }
            }
        }
    }

    let repo = GitRepoRepository::get(&*state.git_repo, &req.repo_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", req.repo_id)))?;

    let item_type = req.item_type.clone();
    let branch = match &req.branch {
        Some(b) if !b.is_empty() => b.clone(),
        _ => {
            // Prefer the DB-cached default branch first; fall back to a live
            // platform lookup only when the DB record has none. A repository
            // with no default branch at all is a 400: callers must name one.
            let db_default = repo.default_branch.clone().filter(|s| !s.is_empty());
            if let Some(b) = db_default {
                b
            } else {
                let token = state
                    .platform_token_repo
                    .get_token(&repo.platform)
                    .await
                    .ok()
                    .flatten();
                match state.platform_registry.get(&repo.platform) {
                    Some(platform) => match platform
                        .fetch_repo_info(
                            &repo.owner,
                            &repo.repo,
                            None,
                            token.as_deref(),
                            &state.quota_tracker,
                            None,
                        )
                        .await
                    {
                        Ok(info) => match info.default_branch.filter(|s| !s.is_empty()) {
                            Some(b) => b,
                            None => {
                                return Err(ApiError::BadRequest(
                                    "branch is required when the repository has no default branch"
                                        .to_string(),
                                ));
                            }
                        },
                        Err(e) => {
                            tracing::warn!(
                                repo_id = %req.repo_id,
                                error = %e,
                                "items: failed to fetch repo info for default branch"
                            );
                            return Err(ApiError::BadRequest(
                                "branch is required when the repository has no default branch"
                                    .to_string(),
                            ));
                        }
                    },
                    None => {
                        return Err(ApiError::BadRequest(
                            "branch is required when the repository has no default branch"
                                .to_string(),
                        ));
                    }
                }
            }
        }
    };
    let source_path = req.source_path.unwrap_or_default();
    if let Some(Some(freq)) = &req.sync_frequency {
        if !freq.is_empty() && scheduler::parse_frequency(freq).is_none() {
            return Err(ApiError::BadRequest(format!(
                "Invalid sync_frequency value: {freq}"
            )));
        }
    }
    // A missing/empty request frequency falls back to the dock's
    // default_sync_frequency at creation time; an explicit null selects
    // manual directly. When the dock has no default either, the global
    // settings.default_sync_frequency is tried before the item stays manual.
    // The resolved value is copied once; later changes to the dock or
    // global default do not affect existing items.
    let global_default = state
        .settings
        .read()
        .unwrap_or_else(|e| {
            tracing::warn!("items: settings RwLock poisoned, recovering");
            e.into_inner()
        })
        .default_sync_frequency
        .clone();
    let sync_frequency = resolve_initial_sync_frequency(
        req.sync_frequency.as_ref(),
        dock.default_sync_frequency.as_deref(),
        global_default.as_deref(),
        &dock.id,
    );
    let item = db
        .create(NewSyncItem {
            repo_id: req.repo_id,
            dock_id: req.dock_id,
            item_type,
            branch,
            source_path,
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency,
            sync_timeout_seconds: req.sync_timeout_seconds,
            dirty: false,
            dirty_old_path: None,
        })
        .await?;

    let all_docks = DockRepository::list(&*state.dock_repo).await?;
    let all_items = SyncItemRepository::list(
        db,
        ItemFilter {
            ..Default::default()
        },
    )
    .await?;
    let all_repos = GitRepoRepository::list(&*state.git_repo).await?;
    let conflicts = paths::detect_path_conflicts(&all_docks, &all_repos, &all_items);
    if let Some(c) = conflicts.iter().find(|c| c.item_id == item.id) {
        let _ = SyncItemRepository::delete(db, &item.id).await;
        return Err(ApiError::ConflictCode {
            code: "cross_dock",
            message: format!(
                "Cross-dock path conflict: {} ({}) conflicts with dock {}",
                c.resolved_path,
                c.platform,
                c.dock_id.as_deref().unwrap_or("?")
            ),
        });
    }

    Ok(Json(item))
}

#[derive(Deserialize)]
pub struct ListItemsQuery {
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub status: Option<String>,
    pub sort_by: Option<String>,
    pub sort_order: Option<String>,
    pub size_min: Option<i64>,
    pub size_max: Option<i64>,
}

pub async fn list_items(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListItemsQuery>,
) -> Result<Json<Vec<SyncItem>>, ApiError> {
    let db = &*state.sync_item_repo;
    Ok(Json(
        db.list(ItemFilter {
            dock_id: q.dock_id,
            repo_id: q.repo_id,
            status: q.status,
            sort_by: q.sort_by,
            sort_order: q.sort_order,
            size_min: q.size_min,
            size_max: q.size_max,
        })
        .await?,
    ))
}

pub async fn get_item(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<SyncItem>, ApiError> {
    let db = &*state.sync_item_repo;
    Ok(Json(db.get(&id).await?.ok_or_else(|| {
        ApiError::NotFound(format!("Item {} not found", id))
    })?))
}

pub async fn update_item(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(patch): Json<ItemPatch>,
) -> Result<Json<SyncItem>, ApiError> {
    let db = &*state.sync_item_repo;

    let existing_for_check = SyncItemRepository::get(db, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?;
    let dock = DockRepository::get(&*state.dock_repo, &existing_for_check.dock_id)
        .await?
        .ok_or_else(|| {
            ApiError::NotFound(format!("Dock {} not found", existing_for_check.dock_id))
        })?;
    if dock.migration_state.as_deref() == Some("migration_failed") {
        return Err(ApiError::ConflictCode {
            code: "migration_failed",
            message: "Dock is in migration_failed state, manual intervention required".into(),
        });
    }

    let has_dangerous = patch.has_dangerous_fields();

    let old_path = if has_dangerous {
        compute_local_path(&*state.dock_repo, &*state.git_repo, &existing_for_check)
            .await
            .ok()
    } else {
        None
    };

    if let Some(Some(freq)) = &patch.sync_frequency {
        if !freq.is_empty() && scheduler::parse_frequency(freq).is_none() {
            return Err(ApiError::BadRequest(format!(
                "Invalid sync_frequency value: {freq}"
            )));
        }
    }

    let mut updated = db.update(&id, patch).await?;
    if has_dangerous {
        if let Err(e) = db.mark_dirty(&id, old_path).await {
            tracing::error!(item_id = %id, error = %e, "items: failed to mark dirty after update");
            return Err(ApiError::Internal(format!(
                "Item updated but failed to mark dirty: {}. Manual intervention required.",
                e
            )));
        }
        updated.dirty = true;
    }
    Ok(Json(updated))
}

#[derive(Deserialize)]
pub struct DeleteItemQuery {
    pub delete_files: Option<bool>,
}

pub async fn delete_item(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(q): Query<DeleteItemQuery>,
) -> Result<(axum::http::StatusCode, Json<serde_json::Value>), ApiError> {
    let item_repo = &*state.sync_item_repo;
    let dock_repo = &*state.dock_repo;
    let git_repo = &*state.git_repo;
    let task_mgr = &state.task_manager;

    let item = SyncItemRepository::get(item_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?;

    if task_mgr.is_item_running(&id).await {
        return Err(ApiError::ConflictCode {
            code: "sync_running",
            message: "Cannot delete sync item: a sync task is still running. Cancel it first."
                .to_string(),
        });
    }

    let local_path = compute_local_path(dock_repo, git_repo, &item).await.ok();
    let delete_files = q.delete_files.unwrap_or(false);

    if delete_files {
        if let Some(ref path_str) = local_path {
            let p = std::path::Path::new(path_str);
            if p.exists() {
                let dock = DockRepository::get(dock_repo, &item.dock_id)
                    .await?
                    .ok_or_else(|| ApiError::NotFound("Dock not found".into()))?;
                let dock_root = std::path::Path::new(&dock.root_path);
                let canonical_p = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
                let canonical_root =
                    std::fs::canonicalize(dock_root).unwrap_or_else(|_| dock_root.to_path_buf());
                if !paths::is_path_descendant(&canonical_p, &canonical_root) {
                    tracing::warn!(item_id = %id, path = %canonical_p.display(), dock_root = %canonical_root.display(), "items: refusing to delete path outside dock root");
                    return Err(ApiError::Forbidden(
                        "Cannot delete files outside dock root path".into(),
                    ));
                }
            }
        }
    }

    let task_id = uuid::Uuid::new_v4().to_string();
    let task_id_for_task = task_id.clone();
    let item_id_for_task = id.clone();
    let dock_id_for_task = item.dock_id.clone();
    let deletion_state = state.clone();

    let deletion_broadcaster = deletion_state.event_broadcaster.clone();
    crate::event_broadcaster::spawn_with_panic_recovery(
        task_id_for_task.clone(),
        dock_id_for_task.clone(),
        deletion_broadcaster,
        async move {
            let item_repo = &*deletion_state.sync_item_repo;
            let task_repo = &*deletion_state.sync_task_repo;

            deletion_state
                .event_broadcaster
                .broadcast_operation_progress(
                    &task_id_for_task,
                    &dock_id_for_task,
                    "deleting",
                    0,
                    1,
                    Some(&item_id_for_task),
                );

            if delete_files {
                if let Some(ref path_str) = local_path {
                    let p = std::path::Path::new(path_str);
                    if p.exists() {
                        if let Err(e) = std::fs::remove_dir_all(p) {
                            tracing::warn!(item_id = %item_id_for_task, task_id = %task_id_for_task, error = %e, "items: failed to delete files");
                        }
                    }
                }
            }

            let _task_count = SyncTaskRepository::delete_by_item(task_repo, &item_id_for_task)
            .await
            .unwrap_or_else(|e| {
                tracing::warn!(item_id = %item_id_for_task, task_id = %task_id_for_task, error = %e, "items: failed to delete task records");
                0
            });
            if let Err(e) = SyncItemRepository::delete(item_repo, &item_id_for_task).await {
                tracing::error!(item_id = %item_id_for_task, task_id = %task_id_for_task, error = %e, "items: failed to delete sync item");
                deletion_state
                    .event_broadcaster
                    .broadcast_operation_completed(
                        &task_id_for_task,
                        &dock_id_for_task,
                        false,
                        Some(serde_json::json!({"error": format!("Failed to delete item: {e}")})),
                    );
                return;
            }

            deletion_state
                .event_broadcaster
                .broadcast_operation_progress(
                    &task_id_for_task,
                    &dock_id_for_task,
                    "completed",
                    1,
                    1,
                    None,
                );

            deletion_state
                .event_broadcaster
                .broadcast_operation_completed(&task_id_for_task, &dock_id_for_task, true, None);

            tracing::info!(item_id = %item_id_for_task, task_id = %task_id_for_task, "items: delete task completed");
        },
    );

    Ok((
        axum::http::StatusCode::ACCEPTED,
        Json(serde_json::json!({"status": "accepted", "task_id": task_id})),
    ))
}

async fn compute_local_path(
    dock_repo: &dyn DockRepository,
    git_repo: &dyn GitRepoRepository,
    item: &SyncItem,
) -> Result<String, ApiError> {
    let dock = DockRepository::get(dock_repo, &item.dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", item.dock_id)))?;
    let repo = GitRepoRepository::get(git_repo, &item.repo_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", item.repo_id)))?;
    Ok(paths::resolve_dest_path(&dock, &repo, item)
        .to_string_lossy()
        .to_string())
}

#[derive(Serialize)]
pub struct ItemDeletionPreview {
    pub item_id: String,
    pub item_type: String,
    pub branch: String,
    pub task_records_count: i64,
    pub has_running_task: bool,
    pub local_path: Option<String>,
    pub local_path_exists: bool,
}

pub async fn item_deletion_preview(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<ItemDeletionPreview>, ApiError> {
    let item_repo = &*state.sync_item_repo;
    let task_repo = &*state.sync_task_repo;
    let dock_repo = &*state.dock_repo;
    let git_repo = &*state.git_repo;
    let task_mgr = &state.task_manager;

    let item = SyncItemRepository::get(item_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?;
    let has_running_task = task_mgr.is_item_running(&id).await;
    let task_records_count = SyncTaskRepository::count_by_item(task_repo, &id)
        .await
        .unwrap_or(0);
    let local_path = compute_local_path(dock_repo, git_repo, &item).await.ok();
    let local_path_exists = local_path
        .as_ref()
        .map(|p| std::path::Path::new(p).exists())
        .unwrap_or(false);

    Ok(Json(ItemDeletionPreview {
        item_id: id,
        item_type: item.item_type,
        branch: item.branch,
        task_records_count,
        has_running_task,
        local_path,
        local_path_exists,
    }))
}

#[derive(Deserialize)]
pub struct MoveBody {
    pub target_dock_id: String,
    pub move_files: bool,
    #[serde(default)]
    pub overwrite: Option<bool>,
}

pub async fn move_item(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(body): Json<MoveBody>,
) -> Result<(axum::http::StatusCode, Json<serde_json::Value>), ApiError> {
    let item_repo = &*state.sync_item_repo;
    let dock_repo = &*state.dock_repo;
    let git_repo = &*state.git_repo;
    let task_mgr = &state.task_manager;
    let item = SyncItemRepository::get(item_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?;
    let old_dock = DockRepository::get(dock_repo, &item.dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound("Source dock not found".into()))?;
    if old_dock.migration_state.as_deref() == Some("migration_failed") {
        return Err(ApiError::ConflictCode {
            code: "migration_failed",
            message: "Dock is in migration_failed state, manual intervention required".into(),
        });
    }
    let new_dock = DockRepository::get(dock_repo, &body.target_dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound("Target dock not found".into()))?;
    if new_dock.migration_state.as_deref() == Some("migration_failed") {
        return Err(ApiError::ConflictCode {
            code: "migration_failed",
            message: "Dock is in migration_failed state, manual intervention required".into(),
        });
    }
    let repo = GitRepoRepository::get(git_repo, &item.repo_id)
        .await?
        .ok_or_else(|| ApiError::NotFound("Repository not found".into()))?;

    if task_mgr.is_item_running(&id).await {
        return Err(ApiError::ConflictCode {
            code: "sync_running",
            message: "Cannot move item while sync is running".to_string(),
        });
    }

    let old_path = paths::resolve_dest_path(&old_dock, &repo, &item);
    let new_item = SyncItem {
        dock_id: body.target_dock_id.clone(),
        ..item.clone()
    };
    let new_path = paths::resolve_dest_path(&new_dock, &repo, &new_item);

    // Config-only moves (move_files=false) never place files on disk, so an
    // occupied target path is a legitimate re-point to pre-staged files and
    // must not triage as path_exists. Only file-placing moves require
    // explicit overwrite consent for an occupied target.
    if new_path.exists() && body.move_files && !body.overwrite.unwrap_or(false) {
        return Err(ApiError::ConflictCode {
            code: "path_exists",
            message: format!("Target path already exists: {}", new_path.display()),
        });
    }

    let all_docks = DockRepository::list(dock_repo).await?;
    let all_items = SyncItemRepository::list(
        item_repo,
        ItemFilter {
            ..Default::default()
        },
    )
    .await?;
    let all_repos = GitRepoRepository::list(git_repo).await?;
    let simulated_items: Vec<SyncItem> = all_items
        .iter()
        .map(|i| {
            if i.id == item.id {
                SyncItem {
                    dock_id: body.target_dock_id.clone(),
                    ..i.clone()
                }
            } else {
                i.clone()
            }
        })
        .collect();
    let conflicts = paths::detect_path_conflicts(&all_docks, &all_repos, &simulated_items);
    if let Some(c) = conflicts.iter().find(|c| c.item_id == item.id) {
        return Err(ApiError::ConflictCode {
            code: "cross_dock",
            message: format!(
                "Cross-dock path conflict: {} ({}) conflicts with dock {}",
                c.resolved_path,
                c.platform,
                c.dock_id.as_deref().unwrap_or("?")
            ),
        });
    }

    let task_id = uuid::Uuid::new_v4().to_string();
    let task_id_for_task = task_id.clone();
    let item_id_for_task = id.clone();
    let target_dock_id_for_task = body.target_dock_id.clone();
    let move_files_for_task = body.move_files;
    let old_path_for_task = old_path.clone();
    let new_path_for_task = new_path.clone();
    let dock_id_for_task = item.dock_id.clone();
    let move_state = state.clone();

    let move_broadcaster = move_state.event_broadcaster.clone();
    crate::event_broadcaster::spawn_with_panic_recovery(
        task_id_for_task.clone(),
        dock_id_for_task.clone(),
        move_broadcaster,
        async move {
            let item_repo = &*move_state.sync_item_repo;

            move_state.event_broadcaster.broadcast_operation_progress(
                &task_id_for_task,
                &dock_id_for_task,
                "moving",
                0,
                1,
                Some(&item_id_for_task),
            );

            if move_files_for_task
                && old_path_for_task != new_path_for_task
                && old_path_for_task.exists()
            {
                if let Some(parent) = new_path_for_task.parent() {
                    if let Err(e) = std::fs::create_dir_all(parent) {
                        tracing::warn!(item_id = %item_id_for_task, task_id = %task_id_for_task, error = %e, "items: failed to create target directory");
                    }
                }
                if let Err(e) = std::fs::rename(&old_path_for_task, &new_path_for_task) {
                    tracing::warn!(error = %e, old_path = %old_path_for_task.display(), new_path = %new_path_for_task.display(), "items: rename failed, falling back to copy+delete");
                    if paths::copy_dir_recursive(&old_path_for_task, &new_path_for_task).is_ok() {
                        let _ = std::fs::remove_dir_all(&old_path_for_task);
                    } else {
                        move_state.event_broadcaster.broadcast_operation_completed(
                            &task_id_for_task,
                            &dock_id_for_task,
                            false,
                            Some(
                                serde_json::json!({"error": format!("Failed to move files: {e}")}),
                            ),
                        );
                        return;
                    }
                }
            }

            if let Err(e) = item_repo
                .move_item(
                    &item_id_for_task,
                    &target_dock_id_for_task,
                    move_files_for_task,
                )
                .await
            {
                tracing::error!(item_id = %item_id_for_task, task_id = %task_id_for_task, error = %e, "items: failed to move item in DB");
                move_state.event_broadcaster.broadcast_operation_completed(
                    &task_id_for_task,
                    &dock_id_for_task,
                    false,
                    Some(serde_json::json!({"error": format!("Failed to move item: {e}")})),
                );
                return;
            }

            if move_files_for_task {
                if let Err(e) = item_repo
                    .mark_dirty(
                        &item_id_for_task,
                        Some(old_path_for_task.to_string_lossy().to_string()),
                    )
                    .await
                {
                    tracing::error!(item_id = %item_id_for_task, task_id = %task_id_for_task, error = %e, "items: failed to mark dirty after move");
                }
            }

            move_state.event_broadcaster.broadcast_operation_progress(
                &task_id_for_task,
                &dock_id_for_task,
                "completed",
                1,
                1,
                None,
            );

            move_state.event_broadcaster.broadcast_operation_completed(
                &task_id_for_task,
                &dock_id_for_task,
                true,
                None,
            );

            tracing::info!(item_id = %item_id_for_task, task_id = %task_id_for_task, "items: move task completed");
        },
    );

    Ok((
        axum::http::StatusCode::ACCEPTED,
        Json(serde_json::json!({"status": "accepted", "task_id": task_id})),
    ))
}

fn apply_patch(item: &SyncItem, patch: &ItemPatch) -> SyncItem {
    let mut patched = item.clone();
    if let Some(ref branch) = patch.branch {
        patched.branch = branch.clone();
    }
    if let Some(mirror) = patch.mirror {
        patched.mirror = mirror;
    }
    if let Some(ref exclude) = patch.exclude_patterns {
        patched.exclude_patterns = exclude.clone();
    }
    if let Some(ref override_opt) = patch.local_path_override {
        patched.local_path_override = override_opt.clone();
    }
    if let Some(ref filter_opt) = patch.release_filter {
        patched.release_filter = filter_opt.clone();
    }
    if let Some(ref freq_opt) = patch.sync_frequency {
        // Mirror the repository semantics: explicit null or empty string
        // previews as manual (None), a value previews as the new frequency.
        patched.sync_frequency = freq_opt.clone().filter(|f| !f.is_empty());
    }
    if let Some(ref proxy) = patch.proxy {
        patched.proxy = Some(proxy.clone());
    }
    patched.priority = patch.priority.unwrap_or(item.priority);
    patched
}

fn collect_dangerous_fields(patch: &ItemPatch) -> Vec<String> {
    let mut fields = Vec::new();
    if patch.branch.is_some() {
        fields.push("branch".to_string());
    }
    if patch.local_path_override.is_some() {
        fields.push("local_path_override".to_string());
    }
    if patch.mirror.is_some() {
        fields.push("mirror".to_string());
    }
    if patch.exclude_patterns.is_some() {
        fields.push("exclude_patterns".to_string());
    }
    if patch.release_filter.is_some() {
        fields.push("release_filter".to_string());
    }
    fields
}

pub async fn compute_config_preview(
    dock: &Dock,
    repo: &GitRepository,
    item: &SyncItem,
    patch: &ItemPatch,
) -> ConfigPreviewResult {
    let old_path = paths::resolve_dest_path(dock, repo, item);
    let patched_item = apply_patch(item, patch);
    let new_path = paths::resolve_dest_path(dock, repo, &patched_item);

    let dangerous_fields_changed = collect_dangerous_fields(patch);
    let path_changed = old_path != new_path;

    let change_type = if path_changed {
        "path_change".to_string()
    } else if !dangerous_fields_changed.is_empty() {
        "structure_change".to_string()
    } else {
        "no_impact".to_string()
    };

    let has_impact = !dangerous_fields_changed.is_empty();

    let old_path_str = old_path.to_string_lossy().to_string();
    let new_path_str = new_path.to_string_lossy().to_string();

    let orphan_path = if path_changed {
        Some(old_path_str.clone())
    } else {
        None
    };
    let orphan_path_exists = match &orphan_path {
        Some(p) => tokio::fs::try_exists(p).await.unwrap_or(false),
        None => false,
    };
    let new_path_exists = tokio::fs::try_exists(&new_path_str).await.unwrap_or(false);

    ConfigPreviewResult {
        has_impact,
        old_path: Some(old_path_str),
        new_path: Some(new_path_str),
        path_changed,
        orphan_path,
        orphan_path_exists,
        new_path_exists,
        dangerous_fields_changed,
        change_type,
    }
}

pub async fn config_preview(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(patch): Json<ItemPatch>,
) -> Result<Json<ConfigPreviewResult>, ApiError> {
    let item_repo = &*state.sync_item_repo;
    let dock_repo = &*state.dock_repo;
    let git_repo = &*state.git_repo;

    let item = SyncItemRepository::get(item_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", id)))?;
    let dock = DockRepository::get(dock_repo, &item.dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", item.dock_id)))?;
    let repo = GitRepoRepository::get(git_repo, &item.repo_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", item.repo_id)))?;

    Ok(Json(
        compute_config_preview(&dock, &repo, &item, &patch).await,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;

    fn make_dock() -> Dock {
        Dock {
            id: "dock-1".to_string(),
            name: "test-dock".to_string(),
            root_path: "/data/dock".to_string(),
            naming_strategy: "{owner}/{repo}/{branch}".to_string(),
            default_proxy: None,
            default_sync_frequency: None,
            scheduler_enabled: false,
            created_at: Utc::now(),
            path_size: None,
            path_files_count: None,
            group_name: None,
            migration_state: None,
            sort_order: None,
        }
    }

    fn make_repo() -> GitRepository {
        GitRepository {
            id: "repo-1".to_string(),
            url: "https://github.com/owner/repo".to_string(),
            protocol: "https".to_string(),
            platform: repoharbor_core::platform::detection::detect_platform(
                "https://github.com/owner/repo",
                &[],
            )
            .unwrap_or_else(|_| "github".to_string()),
            owner: "owner".to_string(),
            repo: "repo".to_string(),
            repo_created_at: None,
            repo_updated_at: None,
            created_at: Utc::now(),
            license: None,
            description: None,
            default_branch: None,
        }
    }

    fn make_item() -> SyncItem {
        SyncItem {
            id: "item-1".to_string(),
            repo_id: "repo-1".to_string(),
            dock_id: "dock-1".to_string(),
            item_type: "repo".to_string(),
            branch: "main".to_string(),
            source_path: "/".to_string(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            sync_timeout_seconds: None,
            last_status: None,
            last_synced_at: None,
            last_commit: None,
            created_at: Utc::now(),
            updated_at: Utc::now(),
            current_state: "idle".to_string(),
            dirty: false,
            dirty_old_path: None,
            storage_size: 0,
            paused: false,
            priority: 0,
            last_commit_date: None,
            latest_release_date: None,
        }
    }

    #[tokio::test]
    async fn test_path_change_branch() {
        let dock = make_dock();
        let repo = make_repo();
        let item = make_item();
        let patch = ItemPatch {
            branch: Some("develop".to_string()),
            ..Default::default()
        };
        let result = compute_config_preview(&dock, &repo, &item, &patch).await;
        assert!(result.path_changed);
        assert_eq!(result.change_type, "path_change");
        assert!(result.has_impact);
        assert!(result
            .dangerous_fields_changed
            .contains(&"branch".to_string()));
        assert!(result.orphan_path.is_some());
        assert!(!result.orphan_path_exists);
        assert!(!result.new_path_exists);
    }

    #[tokio::test]
    async fn test_structure_change_mirror() {
        let dock = make_dock();
        let repo = make_repo();
        let item = make_item();
        let patch = ItemPatch {
            mirror: Some(true),
            ..Default::default()
        };
        let result = compute_config_preview(&dock, &repo, &item, &patch).await;
        assert!(!result.path_changed);
        assert_eq!(result.change_type, "structure_change");
        assert!(result.has_impact);
        assert!(result
            .dangerous_fields_changed
            .contains(&"mirror".to_string()));
        assert!(result.orphan_path.is_none());
    }

    #[tokio::test]
    async fn test_structure_change_exclude_patterns() {
        let dock = make_dock();
        let repo = make_repo();
        let item = make_item();
        let patch = ItemPatch {
            exclude_patterns: Some(vec!["*.tmp".to_string()]),
            ..Default::default()
        };
        let result = compute_config_preview(&dock, &repo, &item, &patch).await;
        assert!(!result.path_changed);
        assert_eq!(result.change_type, "structure_change");
        assert!(result.has_impact);
        assert!(result
            .dangerous_fields_changed
            .contains(&"exclude_patterns".to_string()));
    }

    #[tokio::test]
    async fn test_structure_change_release_filter() {
        let dock = make_dock();
        let repo = make_repo();
        let item = make_item();
        let patch = ItemPatch {
            release_filter: Some(Some(ReleaseFilter::default())),
            ..Default::default()
        };
        let result = compute_config_preview(&dock, &repo, &item, &patch).await;
        assert!(!result.path_changed);
        assert_eq!(result.change_type, "structure_change");
        assert!(result.has_impact);
        assert!(result
            .dangerous_fields_changed
            .contains(&"release_filter".to_string()));
    }

    #[tokio::test]
    async fn test_no_impact_safe_fields_only() {
        let dock = make_dock();
        let repo = make_repo();
        let item = make_item();
        let patch = ItemPatch {
            sync_frequency: Some(Some("hourly".to_string())),
            proxy: Some("http://proxy:8080".to_string()),
            ..Default::default()
        };
        let result = compute_config_preview(&dock, &repo, &item, &patch).await;
        assert!(!result.path_changed);
        assert_eq!(result.change_type, "no_impact");
        assert!(!result.has_impact);
        assert!(result.dangerous_fields_changed.is_empty());
        assert!(result.orphan_path.is_none());
    }

    #[tokio::test]
    async fn test_no_impact_empty_patch() {
        let dock = make_dock();
        let repo = make_repo();
        let item = make_item();
        let patch = ItemPatch::default();
        let result = compute_config_preview(&dock, &repo, &item, &patch).await;
        assert!(!result.path_changed);
        assert_eq!(result.change_type, "no_impact");
        assert!(!result.has_impact);
        assert!(result.dangerous_fields_changed.is_empty());
    }

    #[tokio::test]
    async fn test_path_change_local_path_override() {
        let dock = make_dock();
        let repo = make_repo();
        let item = make_item();
        let patch = ItemPatch {
            local_path_override: Some(Some("/custom/path".to_string())),
            ..Default::default()
        };
        let result = compute_config_preview(&dock, &repo, &item, &patch).await;
        assert!(result.path_changed);
        assert_eq!(result.change_type, "path_change");
        assert!(result.has_impact);
        assert!(result
            .dangerous_fields_changed
            .contains(&"local_path_override".to_string()));
        assert!(result.orphan_path.is_some());
    }

    #[tokio::test]
    async fn test_path_change_clear_local_path_override() {
        let dock = make_dock();
        let repo = make_repo();
        let mut item = make_item();
        item.local_path_override = Some("/custom/old".to_string());
        let patch = ItemPatch {
            local_path_override: Some(None),
            ..Default::default()
        };
        let result = compute_config_preview(&dock, &repo, &item, &patch).await;
        assert!(result.path_changed);
        assert_eq!(result.change_type, "path_change");
        assert!(result
            .dangerous_fields_changed
            .contains(&"local_path_override".to_string()));
    }

    #[tokio::test]
    async fn test_old_and_new_path_strings() {
        let dock = make_dock();
        let repo = make_repo();
        let item = make_item();
        let patch = ItemPatch::default();
        let result = compute_config_preview(&dock, &repo, &item, &patch).await;
        assert!(result.old_path.is_some());
        assert!(result.new_path.is_some());
        assert_eq!(result.old_path, result.new_path);
    }

    #[tokio::test]
    async fn test_multiple_dangerous_fields() {
        let dock = make_dock();
        let repo = make_repo();
        let item = make_item();
        let patch = ItemPatch {
            branch: Some("develop".to_string()),
            mirror: Some(true),
            exclude_patterns: Some(vec!["*.log".to_string()]),
            ..Default::default()
        };
        let result = compute_config_preview(&dock, &repo, &item, &patch).await;
        assert_eq!(result.dangerous_fields_changed.len(), 3);
        assert!(result.has_impact);
        assert_eq!(result.change_type, "path_change");
    }

    #[test]
    fn test_has_dangerous_fields_branch() {
        let patch = ItemPatch {
            branch: Some("develop".to_string()),
            ..Default::default()
        };
        assert!(patch.has_dangerous_fields());
    }

    #[test]
    fn test_has_dangerous_fields_mirror() {
        let patch = ItemPatch {
            mirror: Some(true),
            ..Default::default()
        };
        assert!(patch.has_dangerous_fields());
    }

    #[test]
    fn test_has_dangerous_fields_local_path_override() {
        let patch = ItemPatch {
            local_path_override: Some(Some("/custom".to_string())),
            ..Default::default()
        };
        assert!(patch.has_dangerous_fields());
    }

    #[test]
    fn test_has_dangerous_fields_exclude_patterns() {
        let patch = ItemPatch {
            exclude_patterns: Some(vec!["*.tmp".to_string()]),
            ..Default::default()
        };
        assert!(patch.has_dangerous_fields());
    }

    #[test]
    fn test_has_dangerous_fields_release_filter() {
        let patch = ItemPatch {
            release_filter: Some(Some(ReleaseFilter::default())),
            ..Default::default()
        };
        assert!(patch.has_dangerous_fields());
    }

    #[test]
    fn test_has_dangerous_fields_sync_frequency_false() {
        let patch = ItemPatch {
            sync_frequency: Some(Some("hourly".to_string())),
            ..Default::default()
        };
        assert!(!patch.has_dangerous_fields());
    }

    #[test]
    fn test_has_dangerous_fields_proxy_false() {
        let patch = ItemPatch {
            proxy: Some("http://proxy:8080".to_string()),
            ..Default::default()
        };
        assert!(!patch.has_dangerous_fields());
    }

    #[test]
    fn test_has_dangerous_fields_empty_false() {
        let patch = ItemPatch::default();
        assert!(!patch.has_dangerous_fields());
    }

    #[test]
    fn test_has_dangerous_fields_multiple_true() {
        let patch = ItemPatch {
            branch: Some("develop".to_string()),
            mirror: Some(true),
            exclude_patterns: Some(vec!["*.log".to_string()]),
            ..Default::default()
        };
        assert!(patch.has_dangerous_fields());
    }
}
