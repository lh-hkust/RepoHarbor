//! Fleet (collection) routes: the pure-metadata grouping of repositories
//! (design 02 §4). None of these handlers moves files, touches sync items
//! or triggers a sync (INV-RC-1); they only read and write the
//! `collections` / `repo_collections` tables through the core repository.
//!
//! Error codes follow the handler pre-validation pattern (taskbook R3/⑥):
//! existence, sibling-name clash, tree-shape and batch-size checks run
//! against the flat collection list before the mutating call, so the seven
//! codes of design §4.4 come back through the `Coded`/`ConflictCode`
//! envelopes instead of parsing repository error text.

use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use repoharbor_core::db::entity::{collection, repo_collection};
use repoharbor_core::db::repository::collection::{MAX_BATCH_REPOS, MAX_COLLECTION_DEPTH};
use repoharbor_core::models::double_option;
use repoharbor_core::repository::{AddReposOutcome, Collection, CollectionPatch, CollectionStats};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct CreateCollectionRequest {
    pub name: String,
    pub parent_id: Option<String>,
    /// Insert slot among the new siblings; `None` (the default) appends to
    /// the end. Honored by reordering the freshly created node through the
    /// regular update patch, because the core create API always appends.
    pub position: Option<i32>,
}

/// PATCH body (design §4.2). `parent_id` uses the double-`Option` mapping
/// of `DockPatch`'s patch fields: absent leaves the parent unchanged, an
/// explicit `null` moves the fleet to the root, a string moves it under
/// that fleet.
#[derive(Deserialize)]
pub struct UpdateCollectionRequest {
    pub name: Option<String>,
    #[serde(default, with = "double_option")]
    pub parent_id: Option<Option<String>>,
    pub position: Option<i32>,
}

#[derive(Deserialize)]
pub struct BatchReposRequest {
    pub repo_ids: Vec<String>,
}

#[derive(Serialize)]
pub struct RemoveReposResponse {
    pub removed: u64,
}

/// One fleet reference of the `collections` field of
/// `GET /api/repositories/:id` (design §4.2): `{ id, name }`.
#[derive(Debug, Clone, Serialize)]
pub struct CollectionRef {
    pub id: String,
    pub name: String,
}

/// Name rule of INV-RC-4: 1..64 characters after trimming. The message
/// rides the plain `BadRequestField` envelope (no error code — the coded
/// set of §4.4 covers the other name failures).
fn validated_name(raw: &str) -> Result<String, ApiError> {
    let trimmed = raw.trim();
    let len = trimmed.chars().count();
    if len == 0 || len > 64 {
        return Err(ApiError::BadRequestField {
            field: "name".to_string(),
            reason: format!("must be 1..64 characters after trimming, got {len}"),
        });
    }
    Ok(trimmed.to_string())
}

/// Number of ancestors of `id` in the flat list, the root counting as 0.
fn depth_of(rows: &[Collection], id: &str) -> usize {
    let by_id: HashMap<&str, &Collection> = rows.iter().map(|c| (c.id.as_str(), c)).collect();
    let mut depth = 0usize;
    let mut cursor = id;
    let mut seen: HashSet<&str> = HashSet::new();
    while let Some(row) = by_id.get(cursor) {
        if !seen.insert(cursor) {
            break;
        }
        match row.parent_id.as_deref() {
            Some(parent) => {
                depth += 1;
                cursor = parent;
            }
            None => break,
        }
    }
    depth
}

/// Height of the subtree rooted at `id`: the longest downward chain, the
/// node itself counting as 0.
fn height_of(rows: &[Collection], id: &str) -> usize {
    let mut max_depth = 0usize;
    let mut seen: HashSet<String> = HashSet::from([id.to_string()]);
    let mut queue = std::collections::VecDeque::from([(id.to_string(), 0usize)]);
    while let Some((cursor, depth)) = queue.pop_front() {
        for row in rows {
            if row.parent_id.as_deref() == Some(cursor.as_str()) && seen.insert(row.id.clone()) {
                max_depth = max_depth.max(depth + 1);
                queue.push_back((row.id.clone(), depth + 1));
            }
        }
    }
    max_depth
}

/// Whether `node` lies strictly below `ancestor` in the flat list.
fn is_descendant(rows: &[Collection], ancestor: &str, node: &str) -> bool {
    let by_id: HashMap<&str, &Collection> = rows.iter().map(|c| (c.id.as_str(), c)).collect();
    let mut cursor = node;
    let mut seen: HashSet<&str> = HashSet::new();
    while let Some(row) = by_id.get(cursor) {
        if cursor == ancestor {
            return false;
        }
        if !seen.insert(cursor) {
            return false;
        }
        match row.parent_id.as_deref() {
            Some(parent) => {
                if parent == ancestor {
                    return true;
                }
                cursor = parent;
            }
            None => return false,
        }
    }
    false
}

/// `id` plus every descendant, breadth-first — the same subtree the core
/// repository computes; an unknown `id` yields just itself.
fn subtree_ids(rows: &[Collection], id: &str) -> Vec<String> {
    let mut result = vec![id.to_string()];
    let mut queue = std::collections::VecDeque::from([id.to_string()]);
    let mut seen: HashSet<String> = HashSet::from([id.to_string()]);
    while let Some(cursor) = queue.pop_front() {
        for row in rows {
            if row.parent_id.as_deref() == Some(cursor.as_str()) && seen.insert(row.id.clone()) {
                result.push(row.id.clone());
                queue.push_back(row.id.clone());
            }
        }
    }
    result
}

/// The member repository ids behind the `collection_id` filter of
/// `GET /api/repositories` (design §4.3): the whole subtree unless
/// `include_descendants` is `false`, which keeps the direct members only.
/// An unknown collection id matches nothing.
pub(crate) async fn collection_member_repo_ids(
    state: &AppState,
    collection_id: &str,
    include_descendants: bool,
) -> Result<HashSet<String>, ApiError> {
    let collections = state.collection_repo.list().await?;
    let ids: Vec<String> = if include_descendants {
        subtree_ids(&collections, collection_id)
    } else {
        vec![collection_id.to_string()]
    };
    let rows = repo_collection::Entity::find()
        .filter(repo_collection::Column::CollectionId.is_in(ids))
        .all(&state.db)
        .await
        .map_err(|e| {
            tracing::warn!(
                error = %e,
                collection_id = %collection_id,
                "collections: failed to read collection memberships"
            );
            ApiError::Internal("Failed to read collection memberships".to_string())
        })?;
    Ok(rows.into_iter().map(|row| row.repo_id).collect())
}

/// The direct fleets of one repository — the `collections` field of
/// `GET /api/repositories/:id` (design §4.2) — in `(added_at, id)` order.
pub(crate) async fn repo_direct_collections(
    state: &AppState,
    repo_id: &str,
) -> Result<Vec<CollectionRef>, ApiError> {
    let memberships = repo_collection::Entity::find()
        .filter(repo_collection::Column::RepoId.eq(repo_id.to_string()))
        .all(&state.db)
        .await
        .map_err(|e| {
            tracing::warn!(
                error = %e,
                repo_id = %repo_id,
                "collections: failed to read repository collections"
            );
            ApiError::Internal("Failed to read repository collections".to_string())
        })?;
    if memberships.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<String> = memberships
        .iter()
        .map(|m| m.collection_id.clone())
        .collect();
    let rows = collection::Entity::find()
        .filter(collection::Column::Id.is_in(ids))
        .all(&state.db)
        .await
        .map_err(|e| {
            tracing::warn!(
                error = %e,
                repo_id = %repo_id,
                "collections: failed to read repository collections"
            );
            ApiError::Internal("Failed to read repository collections".to_string())
        })?;
    let names: HashMap<String, String> = rows.into_iter().map(|r| (r.id, r.name)).collect();
    let mut memberships = memberships;
    memberships.sort_by(|a, b| {
        a.added_at
            .cmp(&b.added_at)
            .then_with(|| a.collection_id.cmp(&b.collection_id))
    });
    let refs: Vec<CollectionRef> = memberships
        .iter()
        .filter_map(|m| {
            names.get(&m.collection_id).map(|name| CollectionRef {
                id: m.collection_id.clone(),
                name: name.clone(),
            })
        })
        .collect();
    Ok(refs)
}

pub async fn list_collections(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<Collection>>, ApiError> {
    let collections = state.collection_repo.list().await?;
    Ok(Json(collections))
}

pub async fn list_stats(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<CollectionStats>>, ApiError> {
    // One summaries map feeds every fleet (taskbook R3/⑦): the stats
    // aggregation only reads it, and its own last-sync lookup happens
    // inside the repository method.
    let collections = state.collection_repo.list().await?;
    let summaries = state.sync_item_repo.get_repo_summaries().await?;
    let mut stats = Vec::with_capacity(collections.len());
    for fleet in &collections {
        stats.push(state.collection_repo.stats(&fleet.id, &summaries).await?);
    }
    Ok(Json(stats))
}

pub async fn create_collection(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CreateCollectionRequest>,
) -> Result<(StatusCode, Json<Collection>), ApiError> {
    let name = validated_name(&req.name)?;
    let all = state.collection_repo.list().await?;

    // Pre-validation (taskbook R3/⑥): the coded errors come from the
    // handler, before the mutating repository call.
    let parent_id = req.parent_id.as_deref();
    if let Some(pid) = parent_id {
        if !all.iter().any(|c| c.id == pid) {
            return Err(ApiError::collection_parent_not_found(pid));
        }
        if depth_of(&all, pid) + 1 > MAX_COLLECTION_DEPTH {
            return Err(ApiError::collection_depth_exceeded());
        }
    }
    if all.iter().any(|c| {
        c.parent_id.as_deref() == parent_id && c.name.to_lowercase() == name.to_lowercase()
    }) {
        return Err(ApiError::collection_name_conflict(&name));
    }

    let mut created = state
        .collection_repo
        .create(&name, parent_id)
        .await
        .map_err(|e| {
            tracing::warn!(
                error = %e,
                parent_id = ?parent_id,
                "collections: failed to create collection"
            );
            ApiError::from(e)
        })?;

    // The core create appends to the end; an explicit slot is applied by
    // the regular reorder patch on the fresh node.
    if let Some(position) = req.position {
        created = state
            .collection_repo
            .update(
                &created.id,
                CollectionPatch {
                    position: Some(position),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| {
                tracing::warn!(
                    error = %e,
                    collection_id = %created.id,
                    "collections: failed to apply initial position"
                );
                ApiError::from(e)
            })?;
    }

    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn update_collection(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(req): Json<UpdateCollectionRequest>,
) -> Result<Json<Collection>, ApiError> {
    let all = state.collection_repo.list().await?;
    let current = all
        .iter()
        .find(|c| c.id == id)
        .ok_or_else(|| ApiError::collection_not_found(&id))?
        .clone();

    let name_patch: Option<String> = match req.name.as_deref() {
        Some(raw) => Some(validated_name(raw)?),
        None => None,
    };
    let new_name = name_patch.clone().unwrap_or_else(|| current.name.clone());

    let target_parent: Option<String> = match req.parent_id {
        Some(Some(ref pid)) => {
            if pid.as_str() == id {
                return Err(ApiError::collection_cycle());
            }
            if !all.iter().any(|c| c.id == *pid) {
                return Err(ApiError::collection_parent_not_found(pid));
            }
            if is_descendant(&all, &id, pid) {
                return Err(ApiError::collection_cycle());
            }
            Some(pid.clone())
        }
        Some(None) => None,
        None => current.parent_id.clone(),
    };

    if target_parent != current.parent_id {
        let parent_depth = match target_parent.as_deref() {
            Some(pid) => depth_of(&all, pid),
            None => 0,
        };
        if parent_depth + 1 + height_of(&all, &id) > MAX_COLLECTION_DEPTH {
            return Err(ApiError::collection_depth_exceeded());
        }
    }

    // Sibling-name uniqueness under the target parent, the node itself
    // excluded (INV-RC-4).
    if all.iter().any(|c| {
        c.id != id
            && c.parent_id == target_parent
            && c.name.to_lowercase() == new_name.to_lowercase()
    }) {
        return Err(ApiError::collection_name_conflict(&new_name));
    }

    let patch = CollectionPatch {
        name: name_patch,
        parent_id: req.parent_id,
        position: req.position,
    };
    let updated = state
        .collection_repo
        .update(&id, patch)
        .await
        .map_err(|e| {
            tracing::warn!(
                error = %e,
                collection_id = %id,
                "collections: failed to update collection"
            );
            ApiError::from(e)
        })?;
    Ok(Json(updated))
}

pub async fn delete_collection(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    if state.collection_repo.get(&id).await?.is_none() {
        return Err(ApiError::collection_not_found(&id));
    }
    // INV-RC-2 inside the core: children move up one level and the
    // memberships are released; repositories, sync items and files stay
    // untouched. 204 answers with no body (design §4.1).
    state.collection_repo.delete(&id).await.map_err(|e| {
        tracing::warn!(
            error = %e,
            collection_id = %id,
            "collections: failed to delete collection"
        );
        ApiError::from(e)
    })?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn add_repos(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(req): Json<BatchReposRequest>,
) -> Result<Json<AddReposOutcome>, ApiError> {
    if state.collection_repo.get(&id).await?.is_none() {
        return Err(ApiError::collection_not_found(&id));
    }
    if req.repo_ids.len() > MAX_BATCH_REPOS {
        return Err(ApiError::collection_batch_limit());
    }

    // Dedupe while preserving order, then validate the whole batch before
    // anything is written, so a missing repository leaves no partial
    // residue (API contract; the repository layer repeats the check).
    let mut unique: Vec<&str> = Vec::new();
    let mut seen: HashSet<&str> = HashSet::new();
    for repo_id in &req.repo_ids {
        if seen.insert(repo_id.as_str()) {
            unique.push(repo_id.as_str());
        }
    }
    let known: HashSet<String> = state
        .git_repo
        .list()
        .await?
        .into_iter()
        .map(|repo| repo.id)
        .collect();
    for repo_id in &unique {
        if !known.contains(*repo_id) {
            return Err(ApiError::repo_not_found(repo_id));
        }
    }

    let repo_ids: Vec<String> = unique.into_iter().map(str::to_string).collect();
    let outcome = state
        .collection_repo
        .add_repos(&id, &repo_ids)
        .await
        .map_err(|e| {
            tracing::warn!(
                error = %e,
                collection_id = %id,
                "collections: failed to add member repositories"
            );
            ApiError::from(e)
        })?;
    Ok(Json(outcome))
}

pub async fn remove_repos(
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
    Json(req): Json<BatchReposRequest>,
) -> Result<Json<RemoveReposResponse>, ApiError> {
    if state.collection_repo.get(&id).await?.is_none() {
        return Err(ApiError::collection_not_found(&id));
    }
    if req.repo_ids.len() > MAX_BATCH_REPOS {
        return Err(ApiError::collection_batch_limit());
    }

    // INV-RC-5 inside the core: removing memberships never cascades into
    // repositories, sync items or files. Removing ids that are not members
    // (or no longer exist) is harmlessly counted as 0.
    let removed = state
        .collection_repo
        .remove_repos(&id, &req.repo_ids)
        .await
        .map_err(|e| {
            tracing::warn!(
                error = %e,
                collection_id = %id,
                "collections: failed to remove member repositories"
            );
            ApiError::from(e)
        })?;
    Ok(Json(RemoveReposResponse { removed }))
}
