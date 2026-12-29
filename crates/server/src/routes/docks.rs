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
use repoharbor_core::scheduler;
use serde::{Deserialize, Serialize};
use std::path::{Component, PathBuf};
use std::sync::Arc;
use std::sync::LazyLock;
use tokio::sync::Mutex;

static GLOBAL_MIGRATION_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

#[derive(Deserialize)]
pub struct CreateDockRequest {
    pub name: String,
    pub root_path: String,
    pub naming_strategy: Option<String>,
    pub default_proxy: Option<String>,
    pub default_sync_frequency: Option<String>,
    pub scheduler_enabled: Option<bool>,
}

#[derive(Serialize)]
pub struct CreateDockResponse {
    #[serde(flatten)]
    pub dock: Dock,
    #[serde(default)]
    pub warnings: Vec<String>,
}

fn validate_root_path(root_path: &str) -> Result<PathBuf, ApiError> {
    if root_path.contains('\0') {
        return Err(ApiError::BadRequest(
            "Root path must not contain null bytes".into(),
        ));
    }
    if !std::path::Path::new(root_path).is_absolute() {
        return Err(ApiError::BadRequest("Root path must be absolute".into()));
    }
    for component in std::path::Path::new(root_path).components() {
        if matches!(component, Component::ParentDir) {
            return Err(ApiError::BadRequest(
                "Root path must not contain '..' path components".into(),
            ));
        }
    }
    let metadata = std::fs::metadata(root_path).map_err(|_| {
        ApiError::BadRequest("Root path does not exist or is not accessible".into())
    })?;
    if !metadata.is_dir() {
        return Err(ApiError::BadRequest("Root path is not a directory".into()));
    }
    let canonical = std::fs::canonicalize(root_path).map_err(|_| {
        ApiError::BadRequest("Root path does not exist or is not accessible".into())
    })?;
    if canonical.parent().is_none() {
        return Err(ApiError::BadRequest(
            "Root path must not be filesystem root".into(),
        ));
    }
    let symlink_meta = std::fs::symlink_metadata(root_path)
        .map_err(|_| ApiError::BadRequest("Root path does not exist".into()))?;
    if symlink_meta.file_type().is_symlink() {
        return Err(ApiError::BadRequest(
            "Root path must not be a symlink".into(),
        ));
    }
    Ok(paths::strip_verbatim_prefix(&canonical))
}

fn validate_naming_strategy(naming: &str) -> Result<(), ApiError> {
    if naming.contains('\0') {
        return Err(ApiError::BadRequest(
            "Naming strategy must not contain null bytes".into(),
        ));
    }
    let test_path = naming
        .replace("{owner}", "testowner")
        .replace("{repo}", "testrepo")
        .replace("{branch}", "testbranch")
        .replace("{type}", "source")
        .replace("{host}", "testhost");
    if test_path.starts_with('/') || test_path.starts_with('\\') {
        return Err(ApiError::BadRequest(
            "Naming strategy must not produce absolute paths".into(),
        ));
    }
    if test_path.len() >= 2 && test_path.as_bytes()[1] == b':' {
        return Err(ApiError::BadRequest(
            "Naming strategy must not produce Windows drive letter paths".into(),
        ));
    }
    for component in std::path::Path::new(&test_path).components() {
        if matches!(component, Component::ParentDir) {
            return Err(ApiError::BadRequest(
                "Naming strategy must not produce '..' path components".into(),
            ));
        }
    }
    Ok(())
}

pub async fn create_dock(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CreateDockRequest>,
) -> Result<Json<CreateDockResponse>, ApiError> {
    let db = &*state.dock_repo;

    let canonical_path = validate_root_path(&req.root_path)?;
    let canonical_str = canonical_path.to_string_lossy().to_string();

    let naming = req
        .naming_strategy
        .unwrap_or_else(|| "{owner}/{repo}/{type}".to_string());

    // T2/Note-3: fail fast on an unparseable dock default frequency instead
    // of silently making every new item manual (items.rs already rejects the
    // same value when set on an item).
    if let Some(freq) = req.default_sync_frequency.as_deref() {
        if !freq.is_empty() && scheduler::parse_frequency(freq).is_none() {
            return Err(ApiError::BadRequest(format!(
                "Invalid default_sync_frequency value: {freq}"
            )));
        }
    }

    let warnings: Vec<String> = Vec::new();

    let dock = db.create(&req.name, &canonical_str, &naming).await?;
    state
        .event_broadcaster
        .broadcast_dock_created(&dock.id, &dock.name);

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
            migration_state: None,
            sort_order: None,
        };
        let updated = db.update(&dock.id, patch).await?;
        return Ok(Json(CreateDockResponse {
            dock: updated,
            warnings,
        }));
    }
    Ok(Json(CreateDockResponse { dock, warnings }))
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
                sort_order: dock.sort_order,
                // ER-20: expose the migration dead-state so the UI can
                // warn and lock editing instead of failing with a 409 on
                // the next update.
                migration_state: dock.migration_state,
            }
        })
        .collect();

    if q.sort_by.as_deref() != Some("size") {
        items.sort_by(|a, b| {
            let sa = a.sort_order.unwrap_or(0);
            let sb = b.sort_order.unwrap_or(0);
            sa.cmp(&sb)
        });
    }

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
) -> Result<(axum::http::StatusCode, Json<serde_json::Value>), ApiError> {
    let dock_repo = &*state.dock_repo;
    let item_repo = &*state.sync_item_repo;
    let git_repo = &*state.git_repo;
    let task_mgr = &state.task_manager;

    let existing = DockRepository::get(dock_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;

    if let Some(state_str) = existing.migration_state.as_deref() {
        if state_str == "migration_failed" {
            return Err(ApiError::ConflictCode {
                code: "migration_failed",
                message: "Dock is in migration_failed state, manual intervention required".into(),
            });
        }
        if state_str == "migrating" {
            return Err(ApiError::ConflictCode {
                code: "migrating",
                message: "Dock is currently migrating, please wait".into(),
            });
        }
    }

    // Same fail-fast rule as create_dock: an unparseable dock default would
    // otherwise silently leave every new sync item manual. An explicit null
    // (clear the default) and an empty string (treated as no default) pass.
    if let Some(Some(freq)) = &patch.default_sync_frequency {
        if !freq.is_empty() && scheduler::parse_frequency(freq).is_none() {
            return Err(ApiError::BadRequest(format!(
                "Invalid default_sync_frequency value: {freq}"
            )));
        }
    }

    let new_root_path = patch
        .root_path
        .clone()
        .unwrap_or_else(|| existing.root_path.clone());
    let new_naming_strategy = patch
        .naming_strategy
        .clone()
        .unwrap_or_else(|| existing.naming_strategy.clone());

    if new_root_path != existing.root_path {
        let _validated = validate_root_path(&new_root_path)?;
    }
    if new_naming_strategy != existing.naming_strategy {
        validate_naming_strategy(&new_naming_strategy)?;
    }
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
            .await?;
            for item in &items {
                if let Some(task_id) = task_mgr.get_running_task_id_for_item(&item.id).await {
                    if let Err(e) = task_mgr.cancel(&task_id).await {
                        tracing::warn!(task_id = %task_id, dock_id = %id, error = %e, "docks: failed to cancel running task");
                    }
                }
            }
        }
        let updated_dock = DockRepository::update(dock_repo, &id, patch).await?;
        let response = DockUpdateResponse {
            dock: updated_dock,
            migration_summary: None,
        };
        return Ok((
            axum::http::StatusCode::OK,
            Json(serde_json::to_value(response).unwrap_or_default()),
        ));
    }

    let new_dock = Dock {
        root_path: new_root_path.clone(),
        naming_strategy: new_naming_strategy.clone(),
        ..existing.clone()
    };

    #[derive(Clone)]
    struct MigrationTarget {
        item_id: String,
        repo_full_name: String,
        old_path: std::path::PathBuf,
        new_path: std::path::PathBuf,
    }

    {
        let mut locks = state.dock_migration_locks.lock().unwrap_or_else(|e| {
            tracing::warn!("docks: migration locks mutex poisoned, recovering");
            e.into_inner()
        });
        if locks.contains(&id) {
            return Err(ApiError::ConflictCode {
                code: "migration_in_progress",
                message: "Dock is already being migrated by another request".into(),
            });
        }
        locks.insert(id.clone());
    }
    let lock_guard = MigrationLockGuard {
        state: Arc::clone(&state),
        dock_id: id.clone(),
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
    if !running_item_ids.is_empty() {
        drop(lock_guard);
        return Err(ApiError::ConflictCode {
            code: "sync_running",
            message: format!(
                "Cannot edit dock: {} sync task(s) still running: {}",
                running_item_ids.len(),
                running_item_ids.join(", ")
            ),
        });
    }

    let all_repos = GitRepoRepository::list(git_repo).await?;
    let repo_map: std::collections::HashMap<String, GitRepository> =
        all_repos.into_iter().map(|r| (r.id.clone(), r)).collect();

    let mut migration_targets: Vec<MigrationTarget> = Vec::new();
    for item in &items {
        if item.local_path_override.is_some() {
            continue;
        }
        let repo = match repo_map.get(&item.repo_id) {
            Some(r) => r,
            None => continue,
        };
        let old_path = paths::resolve_dest_path(&existing, repo, item);
        let new_path = paths::resolve_dest_path(&new_dock, repo, item);
        if old_path == new_path || !old_path.exists() {
            continue;
        }
        if new_path.exists() {
            drop(lock_guard);
            return Err(ApiError::BadRequest(format!(
                "Target path already exists: '{}'",
                new_path.display()
            )));
        }
        if paths::is_path_descendant(&new_path, &old_path)
            || paths::is_path_descendant(&old_path, &new_path)
        {
            drop(lock_guard);
            return Err(ApiError::BadRequest(format!(
                "Path overlap detected: '{}' and '{}' overlap",
                old_path.display(),
                new_path.display()
            )));
        }
        migration_targets.push(MigrationTarget {
            item_id: item.id.clone(),
            repo_full_name: format!("{}/{}", repo.owner, repo.repo),
            old_path,
            new_path,
        });
    }

    let move_files = patch.move_files.unwrap_or(false);

    if move_files && !migration_targets.is_empty() {
        let mt_clone = migration_targets.clone();
        let (total_migration_size, has_cross_volume, target_avail) =
            tokio::task::spawn_blocking(move || {
                let mut total_migration_size: u64 = 0;
                let mut has_cross_volume = false;
                for target in &mt_clone {
                    let old_avail = repoharbor_core::disk_space::get_disk_usage(&target.old_path);
                    let new_avail = repoharbor_core::disk_space::get_disk_usage(&target.new_path);
                    if old_avail.available_bytes != new_avail.available_bytes {
                        has_cross_volume = true;
                    }
                    if let Ok(meta) = std::fs::metadata(&target.old_path) {
                        if meta.is_dir() {
                            let (_, size, _) = paths::count_files_and_size(&target.old_path);
                            total_migration_size = total_migration_size.saturating_add(size);
                        } else {
                            total_migration_size = total_migration_size.saturating_add(meta.len());
                        }
                    }
                }
                let target_avail = if has_cross_volume {
                    repoharbor_core::disk_space::get_disk_usage(&mt_clone[0].new_path)
                } else {
                    repoharbor_core::disk_space::DiskUsage::default()
                };
                (total_migration_size, has_cross_volume, target_avail)
            })
            .await
            .unwrap_or_default();

        if has_cross_volume && target_avail.available_bytes < total_migration_size.saturating_mul(2)
        {
            drop(lock_guard);
            return Err(ApiError::BadRequest(format!(
                "Insufficient disk space for cross-volume migration: available {} bytes, needed {} bytes",
                target_avail.available_bytes,
                total_migration_size.saturating_mul(2)
            )));
        }
    }

    let migration_item_ids: Vec<String> = migration_targets
        .iter()
        .map(|t| t.item_id.clone())
        .collect();

    let items_skipped = items.len().saturating_sub(migration_targets.len());
    let task_id = uuid::Uuid::new_v4().to_string();
    let dock_id_for_task = id.clone();
    let task_id_for_task = task_id.clone();

    let migration_state = state.clone();
    let patch_for_task = patch.clone();

    let migration_broadcaster = migration_state.event_broadcaster.clone();
    crate::event_broadcaster::spawn_with_panic_recovery(
        task_id_for_task.clone(),
        dock_id_for_task.clone(),
        migration_broadcaster,
        async move {
            let _lock_guard = lock_guard;
            let dock_repo = &*migration_state.dock_repo;
            let item_repo = &*migration_state.sync_item_repo;

            let mut migration_errors: Vec<MigrationError> = Vec::new();
            let mut items_moved: usize = 0;

            if move_files && !migration_targets.is_empty() {
                let _global_lock = GLOBAL_MIGRATION_LOCK.lock().await;

                if let Err(e) = dock_repo
                    .update_migration_state(&dock_id_for_task, "migrating")
                    .await
                {
                    tracing::error!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, error = %e, "docks: failed to set migrating state");
                    migration_state.event_broadcaster.broadcast_operation_completed(
                    &task_id_for_task,
                    &dock_id_for_task,
                    false,
                    Some(serde_json::json!({"error": format!("Failed to set migrating state: {e}")})),
                );
                    return;
                }

                let total = migration_targets.len() as u64;
                migration_state
                    .event_broadcaster
                    .broadcast_operation_progress(
                        &task_id_for_task,
                        &dock_id_for_task,
                        "migrating",
                        0,
                        total,
                        None,
                    );

                let mut completed: Vec<(String, String, PathBuf, PathBuf, MigrationMethod)> =
                    Vec::new();

                for (idx, target) in migration_targets.iter().enumerate() {
                    migration_state
                        .event_broadcaster
                        .broadcast_operation_progress(
                            &task_id_for_task,
                            &dock_id_for_task,
                            "migrating",
                            idx as u64,
                            total,
                            Some(&target.repo_full_name),
                        );

                    if let Some(parent) = target.new_path.parent() {
                        let parent = parent.to_path_buf();
                        let create_result =
                            tokio::task::spawn_blocking(move || std::fs::create_dir_all(&parent))
                                .await;
                        if let Err(e) = &create_result {
                            tracing::warn!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, error = %e, "docks: create_dir task panicked");
                        } else if let Ok(Err(e)) = &create_result {
                            migration_errors.push(MigrationError {
                                item_id: target.item_id.clone(),
                                repo_full_name: target.repo_full_name.clone(),
                                old_path: target.old_path.display().to_string(),
                                new_path: target.new_path.display().to_string(),
                                error: format!("Failed to create parent directory: {}", e),
                            });
                            continue;
                        }
                    }

                    match rename_with_retry(&target.old_path, &target.new_path).await {
                        Ok(()) => {
                            completed.push((
                                target.item_id.clone(),
                                target.repo_full_name.clone(),
                                target.old_path.clone(),
                                target.new_path.clone(),
                                MigrationMethod::Rename,
                            ));
                            items_moved += 1;
                        }
                        Err(e) => {
                            tracing::warn!(error = %e, old_path = %target.old_path.display(), new_path = %target.new_path.display(), "docks: rename failed, trying copy_dir_recursive");
                            let old = target.old_path.clone();
                            let new = target.new_path.clone();
                            let copy_result = tokio::task::spawn_blocking(move || {
                                paths::copy_dir_recursive(&old, &new)
                            })
                            .await;
                            match copy_result {
                                Ok(Ok(())) => {
                                    let old = target.old_path.clone();
                                    if let Err(e2) = tokio::task::spawn_blocking(move || {
                                        std::fs::remove_dir_all(&old)
                                    })
                                    .await
                                    {
                                        tracing::warn!(error = %e2, old_path = %target.old_path.display(), "docks: failed to remove source after copy");
                                    }
                                    completed.push((
                                        target.item_id.clone(),
                                        target.repo_full_name.clone(),
                                        target.old_path.clone(),
                                        target.new_path.clone(),
                                        MigrationMethod::CopyDelete,
                                    ));
                                    items_moved += 1;
                                }
                                _ => {
                                    migration_errors.push(MigrationError {
                                        item_id: target.item_id.clone(),
                                        repo_full_name: target.repo_full_name.clone(),
                                        old_path: target.old_path.display().to_string(),
                                        new_path: target.new_path.display().to_string(),
                                        error: format!("rename and copy fallback failed: {}", e),
                                    });
                                }
                            }
                        }
                    }
                }

                let mut rollback_failed = false;
                if !migration_errors.is_empty() && !completed.is_empty() {
                    tracing::warn!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, completed = completed.len(), errors = migration_errors.len(), "docks: migration had errors, rolling back completed moves");
                    for (item_id, _repo_full_name, old_path, new_path, method) in
                        completed.iter().rev()
                    {
                        let old = old_path.clone();
                        let new = new_path.clone();
                        let method = *method;
                        let rollback_result = tokio::task::spawn_blocking(move || match method {
                            MigrationMethod::Rename => std::fs::rename(&new, &old),
                            MigrationMethod::CopyDelete => {
                                match paths::copy_dir_recursive(&new, &old) {
                                    Ok(()) => std::fs::remove_dir_all(&new),
                                    Err(e) => Err(e),
                                }
                            }
                        })
                        .await;
                        match rollback_result {
                            Ok(Ok(())) => {}
                            Ok(Err(e)) => {
                                tracing::error!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, item_id = %item_id, error = %e, "docks: rollback failed, marking migration_failed");
                                rollback_failed = true;
                                break;
                            }
                            Err(e) => {
                                tracing::error!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, item_id = %item_id, error = %e, "docks: rollback task panicked, marking migration_failed");
                                rollback_failed = true;
                                break;
                            }
                        }
                    }
                }

                if rollback_failed {
                    if let Err(e) = dock_repo
                        .update_migration_state(&dock_id_for_task, "migration_failed")
                        .await
                    {
                        tracing::error!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, error = %e, "docks: failed to set migration_failed state");
                    }
                    migration_state
                    .event_broadcaster
                    .broadcast_operation_completed(
                        &task_id_for_task,
                        &dock_id_for_task,
                        false,
                        Some(serde_json::json!({
                            "items_moved": 0,
                            "items_skipped": items_skipped,
                            "items_failed": migration_errors.len(),
                            "errors": migration_errors,
                            "error": "Migration rollback failed, dock marked as migration_failed"
                        })),
                    );
                    return;
                }

                if !migration_errors.is_empty() {
                    if let Err(e) = dock_repo
                        .update_migration_state(&dock_id_for_task, "migration_failed")
                        .await
                    {
                        tracing::error!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, error = %e, "docks: failed to set migration_failed state");
                    }
                    let mut fail_patch = patch_for_task.clone();
                    fail_patch.migration_state = Some("migration_failed".to_string());
                    fail_patch.root_path = None;
                    fail_patch.naming_strategy = None;
                    if let Err(e) =
                        DockRepository::update(dock_repo, &dock_id_for_task, fail_patch).await
                    {
                        tracing::error!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, error = %e, "docks: failed to update dock after migration failure");
                    }
                    migration_state
                        .event_broadcaster
                        .broadcast_operation_completed(
                            &task_id_for_task,
                            &dock_id_for_task,
                            false,
                            Some(serde_json::json!({
                                "items_moved": 0,
                                "items_skipped": items_skipped,
                                "items_failed": migration_errors.len(),
                                "errors": migration_errors
                            })),
                        );
                    return;
                } else {
                    if let Err(e) = dock_repo
                        .update_migration_state(&dock_id_for_task, "idle")
                        .await
                    {
                        tracing::error!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, error = %e, "docks: failed to set idle state");
                    }
                }
            }

            let mut commit_patch = patch_for_task.clone();
            commit_patch.migration_state = Some("idle".to_string());
            let updated_dock = match DockRepository::update(
                dock_repo,
                &dock_id_for_task,
                commit_patch,
            )
            .await
            {
                Ok(d) => d,
                Err(e) => {
                    tracing::error!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, error = %e, "docks: DB update failed after migration, rolling back file moves");
                    if move_files && !migration_targets.is_empty() {
                        let rollback_targets = migration_targets.clone();
                        let _ = tokio::task::spawn_blocking(move || {
                            for target in rollback_targets.iter().rev() {
                                let new_path = &target.new_path;
                                let old_path = &target.old_path;
                                if new_path.exists() {
                                    let rename_result = std::fs::rename(new_path, old_path);
                                    if rename_result.is_err() {
                                        let _ = paths::copy_dir_recursive(new_path, old_path)
                                            .and_then(|_| std::fs::remove_dir_all(new_path));
                                    }
                                }
                            }
                        })
                        .await;
                    }
                    if let Err(state_err) = dock_repo
                        .update_migration_state(&dock_id_for_task, "migration_failed")
                        .await
                    {
                        tracing::error!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, error = %state_err, "docks: failed to set migration_failed state after DB rollback");
                    }
                    migration_state.event_broadcaster.broadcast_operation_completed(
                    &task_id_for_task,
                    &dock_id_for_task,
                    false,
                    Some(serde_json::json!({
                        "error": format!("DB update failed after file migration, files rolled back: {e}")
                    })),
                );
                    return;
                }
            };

            if !move_files {
                for item_id in &migration_item_ids {
                    if let Err(e) =
                        SyncItemRepository::update_current_state(item_repo, item_id, "idle").await
                    {
                        tracing::warn!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, item_id = %item_id, error = %e, "docks: failed to update item state");
                    }
                }
            }

            let items_failed = migration_errors.len();
            let summary = serde_json::json!({
                "items_moved": items_moved,
                "items_skipped": items_skipped,
                "items_failed": items_failed,
                "errors": migration_errors,
                "dock": updated_dock,
            });

            migration_state
                .event_broadcaster
                .broadcast_operation_progress(
                    &task_id_for_task,
                    &dock_id_for_task,
                    "completed",
                    migration_targets.len() as u64,
                    migration_targets.len() as u64,
                    None,
                );

            migration_state
                .event_broadcaster
                .broadcast_operation_completed(
                    &task_id_for_task,
                    &dock_id_for_task,
                    true,
                    Some(summary),
                );

            tracing::info!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, "docks: migration task completed successfully");
        },
    );

    Ok((
        axum::http::StatusCode::ACCEPTED,
        Json(serde_json::json!({"status": "accepted", "task_id": task_id})),
    ))
}

/// Clear the `migration_failed` dead state so a dock can be edited,
/// scheduled and deleted again (ER-20 recovery path).
///
/// The dock migration lifecycle is `idle` -> `migrating` -> (`idle` |
/// `migration_failed`). `migration_failed` is terminal: `update_dock`,
/// `delete_dock` and `add_repo_to_dock` all reject it with 409, and nothing
/// else in the system clears it. Recovery is deliberately minimal: it
/// resets the marker to `idle` and keeps the stored configuration and the
/// current file layout as-is. It does NOT retry the failed migration —
/// after recovery, re-attempting the path/naming change goes through the
/// normal edit flow (which recomputes move targets from the current
/// layout), and leftover files on diverging paths must be resolved by hand.
pub async fn recover_dock(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<Dock>, ApiError> {
    let dock_repo = &*state.dock_repo;
    let existing = DockRepository::get(dock_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;

    match existing.migration_state.as_deref() {
        Some("migration_failed") => {}
        Some("migrating") => {
            return Err(ApiError::ConflictCode {
                code: "migrating",
                message: "Dock is currently migrating, please wait".into(),
            });
        }
        _ => {
            return Err(ApiError::ConflictCode {
                code: "not_migration_failed",
                message: "Dock is not in migration_failed state, nothing to recover".into(),
            });
        }
    }

    dock_repo.update_migration_state(&id, "idle").await?;
    tracing::info!(dock_id = %id, "docks: recovered from migration_failed state");

    let dock = DockRepository::get(dock_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;
    Ok(Json(dock))
}

#[derive(Clone, Copy)]
enum MigrationMethod {
    Rename,
    CopyDelete,
}

async fn rename_with_retry(
    old_path: &std::path::Path,
    new_path: &std::path::Path,
) -> std::io::Result<()> {
    let mut delay = std::time::Duration::from_millis(100);
    for attempt in 0..3u32 {
        match std::fs::rename(old_path, new_path) {
            Ok(()) => return Ok(()),
            Err(e) if attempt < 2 && matches!(e.kind(), std::io::ErrorKind::PermissionDenied) => {
                tracing::warn!(error = %e, attempt = attempt + 1, "docks: rename failed (file locked), retrying");
                tokio::time::sleep(delay).await;
                delay *= 2;
            }
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::other("rename: exhausted retries"))
}

struct MigrationLockGuard {
    state: Arc<AppState>,
    dock_id: String,
}

impl Drop for MigrationLockGuard {
    fn drop(&mut self) {
        match self.state.dock_migration_locks.lock() {
            Ok(mut locks) => {
                locks.remove(&self.dock_id);
            }
            Err(e) => {
                tracing::warn!(dock_id = %self.dock_id, error = %e, "docks: migration locks mutex poisoned during drop, recovering");
                e.into_inner().remove(&self.dock_id);
            }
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

    let mut cross_dock_conflicts: Vec<String> = Vec::new();
    if root_path_changed || naming_strategy_changed {
        let all_docks = DockRepository::list(dock_repo).await?;
        let modified_docks: Vec<Dock> = all_docks
            .iter()
            .map(|d| {
                if d.id == dock.id {
                    Dock {
                        root_path: new_root_path.clone(),
                        naming_strategy: new_naming_strategy.clone(),
                        ..d.clone()
                    }
                } else {
                    d.clone()
                }
            })
            .collect();

        let all_items = SyncItemRepository::list(
            item_repo,
            ItemFilter {
                ..Default::default()
            },
        )
        .await?;

        let conflicts = paths::detect_path_conflicts(&modified_docks, &all_repos, &all_items);
        for c in &conflicts {
            if c.dock_id.as_deref() != Some(&dock.id) {
                cross_dock_conflicts.push(format!(
                    "{} ({}) – dock {}",
                    c.resolved_path,
                    c.platform,
                    c.dock_id.as_deref().unwrap_or("?")
                ));
            }
        }
    }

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
        cross_dock_conflicts,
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
) -> Result<(axum::http::StatusCode, Json<serde_json::Value>), ApiError> {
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
    let task_mgr = &state.task_manager;

    let dock = DockRepository::get(dock_repo, &id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", id)))?;

    if let Some(state_str) = dock.migration_state.as_deref() {
        if state_str == "migrating" || state_str == "migration_failed" {
            return Err(ApiError::ConflictCode {
                code: "migration_state",
                message: format!("Dock is in {} state, cannot delete", state_str),
            });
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
    let mut running_items: Vec<String> = Vec::new();
    for item in &items {
        if task_mgr.is_item_running(&item.id).await {
            running_items.push(item.id.clone());
        }
    }
    if !running_items.is_empty() {
        return Err(ApiError::ConflictCode {
            code: "sync_running",
            message: format!(
                "Cannot delete dock: {} sync task(s) still running. Cancel them first.",
                running_items.len()
            ),
        });
    }

    let delete_files = q.delete_files.unwrap_or(false);
    let task_id = uuid::Uuid::new_v4().to_string();
    let task_id_for_task = task_id.clone();
    let dock_id_for_task = id.clone();
    let dock_name_for_task = dock.name.clone();
    let deletion_state = state.clone();

    let deletion_broadcaster = deletion_state.event_broadcaster.clone();
    crate::event_broadcaster::spawn_with_panic_recovery(
        task_id_for_task.clone(),
        dock_id_for_task.clone(),
        deletion_broadcaster,
        async move {
            let dock_repo = &*deletion_state.dock_repo;
            let item_repo = &*deletion_state.sync_item_repo;
            let task_repo = &*deletion_state.sync_task_repo;

            let total = items.len() as u64;
            deletion_state
                .event_broadcaster
                .broadcast_operation_progress(
                    &task_id_for_task,
                    &dock_id_for_task,
                    "deleting",
                    0,
                    total,
                    None,
                );

            let mut file_errors: Vec<String> = Vec::new();

            if delete_files {
                let git_repo = &*deletion_state.git_repo;
                let all_repos = GitRepoRepository::list(git_repo).await.unwrap_or_default();
                let repo_map: std::collections::HashMap<String, GitRepository> =
                    all_repos.into_iter().map(|r| (r.id.clone(), r)).collect();

                for (idx, item) in items.iter().enumerate() {
                    deletion_state
                        .event_broadcaster
                        .broadcast_operation_progress(
                            &task_id_for_task,
                            &dock_id_for_task,
                            "deleting",
                            idx as u64,
                            total,
                            Some(&item.id),
                        );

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
                            tracing::warn!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, item_id = %item.id, error = %e, "docks: failed to delete item files");
                            file_errors.push(format!("item {}: {}", item.id, e));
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
                            tracing::warn!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, error = %e, "docks: failed to delete empty root");
                            file_errors.push(format!("root: {}", e));
                        }
                    }
                }
            }

            if !file_errors.is_empty() {
                deletion_state
                .event_broadcaster
                .broadcast_operation_completed(
                    &task_id_for_task,
                    &dock_id_for_task,
                    false,
                    Some(serde_json::json!({
                        "error": format!("Failed to delete some files: {}", file_errors.join("; "))
                    })),
                );
                return;
            }

            let task_count = SyncTaskRepository::delete_by_dock(task_repo, &dock_id_for_task)
                .await
                .unwrap_or(0);
            let item_count = SyncItemRepository::delete_by_dock(item_repo, &dock_id_for_task)
                .await
                .unwrap_or(0);
            let _ = dock_repo.remove_all_repos(&dock_id_for_task).await;
            if let Err(e) = DockRepository::delete(dock_repo, &dock_id_for_task).await {
                tracing::error!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, error = %e, "docks: failed to delete dock record");
                deletion_state
                .event_broadcaster
                .broadcast_operation_completed(
                    &task_id_for_task,
                    &dock_id_for_task,
                    false,
                    Some(
                        serde_json::json!({"error": format!("Failed to delete dock record: {e}")}),
                    ),
                );
                return;
            }
            deletion_state
                .event_broadcaster
                .broadcast_dock_deleted(&dock_id_for_task, &dock_name_for_task);

            deletion_state
                .event_broadcaster
                .broadcast_operation_progress(
                    &task_id_for_task,
                    &dock_id_for_task,
                    "completed",
                    total,
                    total,
                    None,
                );

            deletion_state
                .event_broadcaster
                .broadcast_operation_completed(
                    &task_id_for_task,
                    &dock_id_for_task,
                    true,
                    Some(serde_json::json!({
                        "deleted_items": item_count,
                        "deleted_tasks": task_count,
                    })),
                );

            tracing::info!(dock_id = %dock_id_for_task, task_id = %task_id_for_task, "docks: delete task completed");
        },
    );

    Ok((
        axum::http::StatusCode::ACCEPTED,
        Json(serde_json::json!({"status": "accepted", "task_id": task_id})),
    ))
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
    /// The branch of the default sync item, when one is created. Blank or
    /// absent falls back to the repository's `default_branch`; if neither is
    /// present the request is rejected with a 400.
    pub default_branch: Option<String>,
}

/// Resolve the branch for a default sync item.
///
/// Precedence: an explicit non-empty request value wins; otherwise the
/// repository's DB-cached `default_branch` is used; if neither is present
/// the function returns `None` and the caller must reject the request.
fn requested_default_branch(
    requested: Option<&str>,
    repo: &repoharbor_core::models::GitRepository,
) -> Option<String> {
    match requested.map(str::trim) {
        Some(branch) if !branch.is_empty() => Some(branch.to_string()),
        _ => repo.default_branch.clone().filter(|s| !s.is_empty()),
    }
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

    if let Some(state_str) = dock.migration_state.as_deref() {
        if state_str == "migration_failed" {
            return Err(ApiError::ConflictCode {
                code: "migration_failed",
                message: "Dock is in migration_failed state, manual intervention required".into(),
            });
        }
    }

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
        // The candidate the path check sees must be the item that is
        // created below, branch included.
        let default_branch = requested_default_branch(req.default_branch.as_deref(), &new_repo)
            .ok_or_else(|| {
                ApiError::BadRequest(
                    "branch is required when the repository has no default branch".to_string(),
                )
            })?;
        all_items.push(SyncItem {
            id: "__new__".to_string(),
            repo_id: req.repo_id.clone(),
            dock_id: dock_id.clone(),
            item_type: "source".to_string(),
            branch: default_branch,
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
            sync_timeout_seconds: None,
        });
    }

    let all_docks = DockRepository::list(dock_db).await?;
    let conflicts = paths::detect_path_conflicts(&all_docks, &all_repos, &all_items);
    if !conflicts.is_empty() {
        return Err(ApiError::ConflictCode {
            code: "path_conflict",
            message: format!(
                "Path conflict detected: {}",
                conflicts
                    .iter()
                    .map(|c| format!("{} ({})", c.resolved_path, c.platform))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        });
    }

    repo_db.add_to_dock(&dock_id, &req.repo_id).await?;
    // The "repo" lookup is a fallback for databases that have not yet run
    // the m20261209 item_type migration, so re-adding a repo cannot
    // duplicate a legacy default item.
    if req.create_default_sync_items.unwrap_or(true)
        && item_db
            .find_by_repo_dock_type(&req.repo_id, &dock_id, "source")
            .await?
            .is_none()
        && item_db
            .find_by_repo_dock_type(&req.repo_id, &dock_id, "repo")
            .await?
            .is_none()
    {
        let branch = requested_default_branch(req.default_branch.as_deref(), &new_repo)
            .ok_or_else(|| {
                ApiError::BadRequest(
                    "branch is required when the repository has no default branch".to_string(),
                )
            })?;
        // D-05: the default sync item's frequency falls back to the dock's
        // default_sync_frequency, then the global settings default, then
        // manual — same chain as the create-item endpoint. An invalid dock or
        // global default is ignored (the item stays manual).
        let global_default = state
            .settings
            .read()
            .unwrap_or_else(|e| {
                tracing::warn!("docks: settings RwLock poisoned, recovering");
                e.into_inner()
            })
            .default_sync_frequency
            .clone();
        let sync_frequency = match dock.default_sync_frequency.as_deref() {
            Some(freq) if !freq.is_empty() && scheduler::parse_frequency(freq).is_some() => {
                Some(freq.to_string())
            }
            Some(freq) if !freq.is_empty() => {
                tracing::warn!(
                    dock_id = %dock_id,
                    frequency = %freq,
                    "docks: ignoring invalid dock default_sync_frequency, item stays manual"
                );
                match global_default.as_deref() {
                    Some(gfreq)
                        if !gfreq.is_empty() && scheduler::parse_frequency(gfreq).is_some() =>
                    {
                        Some(gfreq.to_string())
                    }
                    _ => None,
                }
            }
            _ => match global_default.as_deref() {
                Some(gfreq) if !gfreq.is_empty() && scheduler::parse_frequency(gfreq).is_some() => {
                    Some(gfreq.to_string())
                }
                _ => None,
            },
        };
        item_db
            .create(NewSyncItem {
                repo_id: req.repo_id.clone(),
                dock_id: dock_id.clone(),
                item_type: "source".to_string(),
                branch,
                source_path: String::new(),
                mirror: false,
                proxy: None,
                exclude_patterns: vec![],
                release_filter: None,
                local_path_override: None,
                sync_frequency,
                sync_timeout_seconds: None,
                dirty: false,
                dirty_old_path: None,
            })
            .await
            .map_err(|e| {
                tracing::error!(error = %e, "docks: failed to create default sync item");
                ApiError::Internal("failed to create default sync item".into())
            })?;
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
    let dock_db = &*state.dock_repo;
    let repo_db = &*state.git_repo;
    let item_db = &*state.sync_item_repo;
    let task_mgr = &state.task_manager;

    DockRepository::get(dock_db, &dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", dock_id)))?;
    repo_db
        .get(&repo_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", repo_id)))?;

    let items = SyncItemRepository::list(
        item_db,
        ItemFilter {
            dock_id: Some(dock_id.clone()),
            repo_id: Some(repo_id.clone()),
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
        return Err(ApiError::ConflictCode {
            code: "sync_running",
            message: format!(
                "Cannot remove repository: {} sync task(s) still running: {}",
                running_items.len(),
                running_items.join(", ")
            ),
        });
    }

    for item in &items {
        if let Err(e) = SyncItemRepository::delete(item_db, &item.id).await {
            tracing::warn!(item_id = %item.id, error = %e, "docks: failed to delete sync item during repo removal");
        }
    }

    repo_db.remove_from_dock(&dock_id, &repo_id).await?;
    Ok(Json(serde_json::json!({
        "status": "ok",
        "deleted_items": items.len()
    })))
}

#[derive(Deserialize)]
pub struct ReorderDocksRequest {
    pub dock_ids: Vec<String>,
}

pub async fn reorder_docks(
    State(state): State<Arc<AppState>>,
    Json(req): Json<ReorderDocksRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let db = &*state.dock_repo;
    let existing_docks = db.list().await?;
    let existing_ids: std::collections::HashSet<&str> =
        existing_docks.iter().map(|d| d.id.as_str()).collect();
    let mut seen = std::collections::HashSet::new();
    for id in &req.dock_ids {
        if !existing_ids.contains(id.as_str()) {
            return Err(ApiError::NotFound(format!("Dock {} not found", id)));
        }
        if !seen.insert(id.as_str()) {
            return Err(ApiError::BadRequest(format!(
                "Duplicate dock ID in reorder list: {}",
                id
            )));
        }
    }
    if req.dock_ids.len() != existing_ids.len() {
        let missing: Vec<String> = existing_docks
            .iter()
            .filter(|d| !req.dock_ids.contains(&d.id))
            .map(|d| d.id.clone())
            .collect();
        return Err(ApiError::BadRequest(format!(
            "Reorder list must include all dock IDs. Missing: {}",
            missing.join(", ")
        )));
    }
    db.reorder(req.dock_ids).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}
