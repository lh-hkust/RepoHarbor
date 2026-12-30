use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    Json,
};
use repoharbor_core::error::SyncError;
use repoharbor_core::models::{self, *};
use repoharbor_core::paths;
use repoharbor_core::repository::{
    DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository,
};
use repoharbor_core::utils::redact_credentials;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct CreateRepoRequest {
    pub url: String,
}

#[derive(Deserialize)]
pub struct PreviewRepoIdentityRequest {
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RepoIdentityResponse {
    pub owner: String,
    pub repo: String,
    pub short_name: String,
    pub platform: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RepositoryDetail {
    #[serde(flatten)]
    pub repository: GitRepository,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub license: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_branch: Option<String>,
    /// The direct fleets (collections) of the repository, design §4.2:
    /// `[{ "id": "...", "name": "..." }]`, always present.
    pub collections: Vec<crate::routes::collections::CollectionRef>,
}
#[derive(Deserialize)]
pub struct ListRepoQuery {
    pub dock_id: Option<String>,
    pub sort_by: Option<String>,
    pub sort_order: Option<String>,
    pub size_min: Option<i64>,
    pub size_max: Option<i64>,
    /// Fleet filter (design §4.3): only member repositories of this
    /// collection, its whole subtree by default. Absent keeps the legacy
    /// response untouched.
    pub collection_id: Option<String>,
    /// `false` narrows the fleet filter to the direct members only; any
    /// other value (or absence) includes the descendants.
    pub include_descendants: Option<bool>,
}

pub async fn create_repository(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CreateRepoRequest>,
) -> Result<Json<GitRepository>, ApiError> {
    let url = req.url.trim();
    if url.is_empty() {
        return Err(ApiError::BadRequest(
            "Invalid repository URL format".to_string(),
        ));
    }
    if url.len() > 2048 {
        return Err(ApiError::BadRequest(
            "Repository URL exceeds maximum length of 2048 characters".to_string(),
        ));
    }
    let url_lower = url.to_lowercase();
    if !url_lower.starts_with("https://") && !url_lower.starts_with("http://") {
        if url_lower.starts_with("git@") {
            return Err(ApiError::BadRequest(
                "SSH URLs are not yet supported. Please use HTTPS URLs.".to_string(),
            ));
        }
        return Err(ApiError::BadRequest(
            "Invalid repository URL format".to_string(),
        ));
    }

    let db = &*state.git_repo;
    if let Some(existing) = db.find_by_url(url).await? {
        return Ok(Json(existing));
    }
    let repo = db.create(url, &state.gitlab_instances).await?;

    // FB-27 leftover scenario: a full import wipes git_repositories while
    // its items honestly keep repo_id NULL, so re-creating a repository
    // should claim those orphaned items right away instead of waiting for
    // the next import or migration. Best-effort only — linking is an
    // enhancement and never a reason to fail the creation itself.
    match state.sync_item_repo.link_items_to_repo(url, &repo.id).await {
        Ok(linked_items) if linked_items > 0 => tracing::info!(
            repo_id = %repo.id,
            repo_url = %redact_credentials(url),
            linked_items,
            "repositories: linked orphaned sync items to the created repository"
        ),
        Ok(_) => {}
        Err(e) => tracing::warn!(
            error = %e,
            repo_id = %repo.id,
            repo_url = %redact_credentials(url),
            "repositories: failed to link orphaned sync items to the created repository"
        ),
    }

    Ok(Json(repo))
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
    let summaries = state.sync_item_repo.get_repo_summaries().await?;

    // Fleet filter (design §4.3), AND-composed with dock_id, size_* and
    // sort_*: computed only when collection_id is present, so a request
    // without it walks the exact legacy code path below.
    let member_ids = match q.collection_id.as_deref() {
        Some(collection_id) => Some(
            crate::routes::collections::collection_member_repo_ids(
                &state,
                collection_id,
                q.include_descendants != Some(false),
            )
            .await?,
        ),
        None => None,
    };

    let mut items: Vec<RepositoryListItem> = repos
        .into_iter()
        .map(|repo| {
            let s = summaries.get(&repo.id).cloned().unwrap_or_default();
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
                total_size: s.total_size,
                sync_item_count: s.sync_item_count,
                dock_names: s.dock_names,
                aggregated_status: models::compute_aggregated_status(&s.item_statuses),
                has_dirty_items: s.has_dirty_items,
                has_active_tasks: s.has_active_tasks,
                all_paused: s.all_paused,
            }
        })
        .collect();

    if let Some(members) = &member_ids {
        items.retain(|item| members.contains(&item.id));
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

pub async fn get_repository(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<RepositoryDetail>, ApiError> {
    let db = &*state.git_repo;
    let repo = db
        .get(&id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", id)))?;
    // The direct fleets of the repository (design §4.2) — a read-only
    // membership lookup; INV-RC-1 keeps this side of the API free of any
    // sync or file activity.
    let collections = crate::routes::collections::repo_direct_collections(&state, &id).await?;
    Ok(Json(RepositoryDetail {
        license: repo.license.clone(),
        description: repo.description.clone(),
        default_branch: repo.default_branch.clone(),
        collections,
        repository: repo,
    }))
}

pub async fn delete_repository(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(q): Query<DeleteRepoQuery>,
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
    let sync_item_repo = &*state.sync_item_repo;
    let repo_db = &*state.git_repo;
    let task_mgr = &state.task_manager;

    repo_db
        .get(&id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", id)))?;

    let items = SyncItemRepository::list(
        sync_item_repo,
        ItemFilter {
            repo_id: Some(id.clone()),
            ..Default::default()
        },
    )
    .await?;

    for item in &items {
        if task_mgr.is_item_running(&item.id).await {
            return Err(ApiError::ConflictCode {
                code: "sync_running",
                message: "Cannot delete: sync tasks are still running".into(),
            });
        }
    }

    let delete_files = q.delete_files.unwrap_or(false);
    let task_id = uuid::Uuid::new_v4().to_string();
    let task_id_for_task = task_id.clone();
    let repo_id_for_task = id.clone();
    let deletion_state = state.clone();

    let deletion_broadcaster = deletion_state.event_broadcaster.clone();
    crate::event_broadcaster::spawn_with_panic_recovery(
        task_id_for_task.clone(),
        "all".to_string(),
        deletion_broadcaster,
        async move {
            let sync_item_repo = &*deletion_state.sync_item_repo;
            let task_repo = &*deletion_state.sync_task_repo;
            let repo_db = &*deletion_state.git_repo;
            let dock_db = &*deletion_state.dock_repo;

            let total = items.len() as u64;
            deletion_state
                .event_broadcaster
                .broadcast_operation_progress(
                    &task_id_for_task,
                    "all",
                    "deleting",
                    0,
                    total,
                    Some(&repo_id_for_task),
                );

            let mut deleted_files = 0u64;
            if delete_files {
                for (idx, item) in items.iter().enumerate() {
                    deletion_state
                        .event_broadcaster
                        .broadcast_operation_progress(
                            &task_id_for_task,
                            "all",
                            "deleting",
                            idx as u64,
                            total,
                            Some(&item.id),
                        );

                    let dock = DockRepository::get(dock_db, &item.dock_id)
                        .await
                        .ok()
                        .flatten();
                    let repo = GitRepoRepository::get(repo_db, &item.repo_id)
                        .await
                        .ok()
                        .flatten();
                    if let (Some(dock), Some(repo)) = (dock, repo) {
                        let path = paths::resolve_dest_path(&dock, &repo, item);
                        if path.exists() && std::fs::remove_dir_all(&path).is_ok() {
                            deleted_files += 1;
                        }
                    }
                }
            }

            let mut deleted_tasks = 0u64;
            for item in &items {
                deleted_tasks += SyncTaskRepository::delete_by_item(task_repo, &item.id)
                    .await
                    .unwrap_or(0);
            }

            let deleted_items =
                SyncItemRepository::delete_by_repo(sync_item_repo, &repo_id_for_task)
                    .await
                    .unwrap_or(0);

            let _ =
                GitRepoRepository::remove_all_dock_associations(repo_db, &repo_id_for_task).await;

            if let Err(e) = repo_db.delete(&repo_id_for_task).await {
                tracing::error!(repo_id = %repo_id_for_task, task_id = %task_id_for_task, error = %e, "repositories: failed to delete repository record");
                deletion_state
                .event_broadcaster
                .broadcast_operation_completed(
                    &task_id_for_task,
                    "all",
                    false,
                    Some(serde_json::json!({"error": format!("Failed to delete repository: {e}")})),
                );
                return;
            }

            deletion_state
                .event_broadcaster
                .broadcast_operation_progress(
                    &task_id_for_task,
                    "all",
                    "completed",
                    total,
                    total,
                    None,
                );

            deletion_state
                .event_broadcaster
                .broadcast_operation_completed(
                    &task_id_for_task,
                    "all",
                    true,
                    Some(serde_json::json!({
                        "deleted_items": deleted_items,
                        "deleted_tasks": deleted_tasks,
                        "deleted_files": deleted_files,
                    })),
                );

            tracing::info!(repo_id = %repo_id_for_task, task_id = %task_id_for_task, "repositories: delete task completed");
        },
    );

    Ok((
        axum::http::StatusCode::ACCEPTED,
        Json(serde_json::json!({"status": "accepted", "task_id": task_id})),
    ))
}

#[derive(Deserialize)]
pub struct DeleteRepoQuery {
    pub delete_files: Option<bool>,
}

#[derive(Deserialize)]
pub struct ListBranchesQuery {
    pub page: Option<u32>,
    pub search: Option<String>,
}

pub async fn list_branches(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Query(q): Query<ListBranchesQuery>,
) -> Json<serde_json::Value> {
    let repo_db = &*state.git_repo;

    let repo = match repo_db.get(&id).await {
        Ok(Some(r)) => r,
        _ => {
            return Json(serde_json::json!({
                "branches": [],
                "default_branch": null,
                "truncated": false,
                "page": q.page.unwrap_or(1),
                "has_more": false,
                "error": true,
                "error_category": "not_found",
                "error_message": "Repository not found"
            }));
        }
    };

    // The DB record carries the platform-reported default branch; surface it
    // so the picker can pin it regardless of which page was fetched.
    let db_default_branch = repo.default_branch.clone();

    let platform = match state.platform_registry.get(&repo.platform) {
        Some(p) => p,
        None => {
            return Json(serde_json::json!({
                "branches": [],
                "default_branch": db_default_branch,
                "truncated": false,
                "page": q.page.unwrap_or(1),
                "has_more": false,
                "error": true,
                "error_category": "unknown",
                "error_message": format!("Platform {} not registered", repo.platform)
            }));
        }
    };

    let token = state
        .platform_token_repo
        .get_token(&repo.platform)
        .await
        .ok()
        .flatten();

    let page = q.page.unwrap_or(1);
    let search = q.search.as_deref().filter(|s| !s.is_empty());

    match platform
        .fetch_branches(
            &repo.owner,
            &repo.repo,
            None,
            token.as_deref(),
            &state.quota_tracker,
            Some(page),
            search,
        )
        .await
    {
        Ok(info) => Json(serde_json::json!({
            "branches": info.branches,
            "default_branch": db_default_branch,
            "truncated": info.truncated,
            "page": info.page,
            "has_more": info.has_more,
            "error": false
        })),
        Err(e) => {
            tracing::warn!(repo_id = %id, error = %e, "repositories: failed to fetch branches");
            let (category, message) = match &e {
                SyncError::Auth(m) => ("auth", m.clone()),
                SyncError::NotFound(m) => ("not_found", m.clone()),
                SyncError::Network(m) => ("network", m.clone()),
                SyncError::ApiRateLimit { .. } => ("rate_limit", e.to_string()),
                _ => ("unknown", e.to_string()),
            };
            Json(serde_json::json!({
                "branches": [],
                "default_branch": db_default_branch,
                "truncated": false,
                "page": page,
                "has_more": false,
                "error": true,
                "error_category": category,
                "error_message": message
            }))
        }
    }
}

pub async fn delete_preview(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let sync_item_repo = &*state.sync_item_repo;
    let task_repo = &*state.sync_task_repo;
    let repo_db = &*state.git_repo;

    repo_db
        .get(&id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Repository {} not found", id)))?;

    let items = SyncItemRepository::list(
        sync_item_repo,
        ItemFilter {
            repo_id: Some(id.clone()),
            ..Default::default()
        },
    )
    .await?;

    let sync_item_count = items.len() as i64;
    let total_size: i64 = items.iter().map(|i| i.storage_size).sum();

    let mut task_count = 0i64;
    for item in &items {
        task_count += SyncTaskRepository::count_by_item(task_repo, &item.id)
            .await
            .unwrap_or(0);
    }

    // The fleets the repository belongs to (R7, C4-A8): deleting it also
    // removes these memberships (INV-RC-3). The read is the same one the
    // detail endpoint's `collections` field uses — only the count is
    // carried, so the delete dialog can say how many fleets lose the
    // repository. Always present, 0 included.
    let collection_count = crate::routes::collections::repo_direct_collections(&state, &id)
        .await?
        .len() as i64;

    Ok(Json(serde_json::json!({
        "sync_item_count": sync_item_count,
        "task_count": task_count,
        "total_size": total_size,
        "collection_count": collection_count,
    })))
}

pub async fn preview_repo_identity(
    State(state): State<Arc<AppState>>,
    Json(req): Json<PreviewRepoIdentityRequest>,
) -> Result<Json<RepoIdentityResponse>, ApiError> {
    let url = req.url.trim();
    if url.is_empty() {
        return Err(ApiError::BadRequest(
            "Invalid repository URL format".to_string(),
        ));
    }

    let identity =
        repoharbor_core::repo_identity::parse_repo_identity(url, &state.gitlab_instances)
            .ok_or_else(|| {
                ApiError::BadRequest("Could not parse repository identity from URL".to_string())
            })?;

    let platform =
        repoharbor_core::platform::detection::detect_platform(url, &state.gitlab_instances)
            .unwrap_or_else(|_| "unknown".to_string());

    Ok(Json(RepoIdentityResponse {
        owner: identity.owner,
        repo: identity.repo,
        short_name: identity.short_name,
        platform,
    }))
}
