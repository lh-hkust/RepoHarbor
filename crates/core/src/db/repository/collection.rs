use async_trait::async_trait;
use sea_orm::sea_query::Expr;
use sea_orm::*;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

use crate::db::entity::collection;
use crate::db::entity::git_repository;
use crate::db::entity::repo_collection;
use crate::error::DbError;
use crate::models::RepoSummary;
use crate::repository::CollectionRepository;

/// Hierarchy depth limit, the root counting as depth 0 (INV-RC-4).
pub const MAX_COLLECTION_DEPTH: usize = 10;

/// Upper bound of repo ids accepted by one batch membership operation
/// (design §3.2).
pub const MAX_BATCH_REPOS: usize = 100;

/// One fleet (collection) node as served to callers: the tree row plus
/// its direct and recursive member counts.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Collection {
    pub id: String,
    pub parent_id: Option<String>,
    pub name: String,
    pub position: i32,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
    /// Distinct repositories directly member of this fleet.
    pub repo_count: i64,
    /// Distinct repositories member of this fleet or any descendant.
    pub repo_count_recursive: i64,
}

/// Rename, move to another parent and/or reorder within one update.
///
/// `parent_id` uses double-`Option` semantics like `DockPatch`:
/// `None` keeps the current parent, `Some(None)` moves to the root,
/// `Some(Some(id))` moves under that fleet.
#[derive(Debug, Clone, Default)]
pub struct CollectionPatch {
    pub name: Option<String>,
    pub parent_id: Option<Option<String>>,
    /// Insert slot among the target siblings: existing siblings from that
    /// slot on are shifted back. `None` appends to the end.
    pub position: Option<i32>,
}

/// Per-bucket counts of the recursive member repositories, aggregated by
/// repository status (design §3.3). A repository lands in exactly one
/// bucket: `failed` (any item failed) > `in_progress` (active tasks) >
/// `paused` (all items paused) > `success` (all items succeeded) >
/// `other` (not synced, partial, or no items).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatusBreakdown {
    pub success: i64,
    pub failed: i64,
    pub paused: i64,
    pub in_progress: i64,
    pub other: i64,
}

/// Fleet metrics over the recursive subtree (design §3.3). Built from
/// the existing repository summaries plus the membership rows; the
/// aggregation itself is read-only.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollectionStats {
    pub id: String,
    pub repo_count: i64,
    pub repo_count_recursive: i64,
    pub total_size: i64,
    pub item_count: i64,
    pub status_breakdown: StatusBreakdown,
    pub last_sync_at: Option<chrono::DateTime<chrono::Utc>>,
}

/// Outcome of a batch membership insert: how many rows were written and
/// how many repo ids were already members (idempotent skip).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AddReposOutcome {
    pub added: usize,
    pub skipped: usize,
}

/// `MAX(last_synced_at)` over the sync items of the recursive members.
#[derive(FromQueryResult)]
struct LatestSyncResult {
    latest: Option<String>,
}

pub struct CollectionRepo {
    db: DatabaseConnection,
}

impl CollectionRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

fn now_text() -> String {
    chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn parse_ts(s: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    chrono::DateTime::parse_from_rfc3339(s)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .or_else(|_| {
            chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S").map(|ndt| ndt.and_utc())
        })
        .ok()
}

/// Splits a name into its trimmed form or rejects it: 1..64 characters
/// after trimming (INV-RC-4).
fn validated_name(raw: &str) -> Result<String, DbError> {
    let trimmed = raw.trim();
    let len = trimmed.chars().count();
    if len == 0 || len > 64 {
        return Err(DbError::Validation(format!(
            "collection name must be 1..64 characters after trimming, got {len}"
        )));
    }
    Ok(trimmed.to_string())
}

/// Children of `parent` (None = root), ordered by position then id.
fn children_of<'a>(
    rows: &'a [collection::Model],
    parent: Option<&str>,
) -> Vec<&'a collection::Model> {
    let mut children: Vec<&collection::Model> = rows
        .iter()
        .filter(|r| r.parent_id.as_deref() == parent)
        .collect();
    children.sort_by(|a, b| a.position.cmp(&b.position).then(a.id.cmp(&b.id)));
    children
}

/// Depth of `id`: number of ancestors, the root being 0. Unknown ids
/// return 0.
fn depth_of(rows: &[collection::Model], id: &str) -> usize {
    let by_id: HashMap<&str, &collection::Model> =
        rows.iter().map(|r| (r.id.as_str(), r)).collect();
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

/// Height of the subtree rooted at `id`: the longest downward chain,
/// the node itself counting as 0. Unknown ids return 0.
fn height_of(rows: &[collection::Model], id: &str) -> usize {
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

/// Whether `node` lies strictly below `ancestor`.
fn is_descendant(rows: &[collection::Model], ancestor: &str, node: &str) -> bool {
    let by_id: HashMap<&str, &collection::Model> =
        rows.iter().map(|r| (r.id.as_str(), r)).collect();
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

/// `id` plus every descendant, breadth-first.
fn subtree_ids(rows: &[collection::Model], id: &str) -> Vec<String> {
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

/// The status bucket one repository lands in (see `StatusBreakdown`).
/// Repositories without a summary (no sync items) count as `other`.
fn bucket_of(summary: &RepoSummary) -> &'static str {
    let has_failed = summary
        .item_statuses
        .iter()
        .any(|s| s.as_deref() == Some("failed"));
    if has_failed {
        "failed"
    } else if summary.has_active_tasks {
        "in_progress"
    } else if summary.all_paused {
        "paused"
    } else if !summary.item_statuses.is_empty()
        && summary
            .item_statuses
            .iter()
            .all(|s| s.as_deref() == Some("success"))
    {
        "success"
    } else {
        "other"
    }
}

impl CollectionRepo {
    fn to_collection(
        &self,
        row: &collection::Model,
        repo_count: i64,
        repo_count_recursive: i64,
    ) -> Collection {
        Collection {
            id: row.id.clone(),
            parent_id: row.parent_id.clone(),
            name: row.name.clone(),
            position: row.position,
            created_at: parse_ts(&row.created_at).unwrap_or_else(chrono::Utc::now),
            updated_at: parse_ts(&row.updated_at).unwrap_or_else(chrono::Utc::now),
            repo_count,
            repo_count_recursive,
        }
    }

    /// Distinct repo ids member of each collection, from all membership
    /// rows.
    fn memberships_by_collection(
        &self,
        rows: Vec<repo_collection::Model>,
    ) -> HashMap<String, HashSet<String>> {
        let mut map: HashMap<String, HashSet<String>> = HashMap::new();
        for row in rows {
            map.entry(row.collection_id)
                .or_default()
                .insert(row.repo_id);
        }
        map
    }
}

#[async_trait]
impl CollectionRepository for CollectionRepo {
    async fn create(&self, name: &str, parent_id: Option<&str>) -> Result<Collection, DbError> {
        let name = validated_name(name)?;

        let all = collection::Entity::find().all(&self.db).await?;
        if let Some(pid) = parent_id {
            if !all.iter().any(|r| r.id == pid) {
                return Err(DbError::NotFound(format!(
                    "collection parent not found: {pid}"
                )));
            }
            let parent_depth = depth_of(&all, pid);
            if parent_depth + 1 > MAX_COLLECTION_DEPTH {
                return Err(DbError::Validation(format!(
                    "collection depth would exceed {MAX_COLLECTION_DEPTH}"
                )));
            }
        }

        let siblings = children_of(&all, parent_id);
        if siblings
            .iter()
            .any(|s| s.name.to_lowercase() == name.to_lowercase())
        {
            return Err(DbError::Conflict(format!(
                "collection name already exists among siblings: {name}"
            )));
        }

        let id = uuid::Uuid::new_v4().to_string();
        let now = now_text();
        let active = collection::ActiveModel {
            id: Set(id.clone()),
            parent_id: Set(parent_id.map(str::to_string)),
            name: Set(name),
            position: Set(siblings.len() as i32),
            created_at: Set(now.clone()),
            updated_at: Set(now),
        };
        collection::Entity::insert(active).exec(&self.db).await?;

        self.get(&id).await?.ok_or_else(|| DbError::NotFound(id))
    }

    async fn list(&self) -> Result<Vec<Collection>, DbError> {
        let rows = collection::Entity::find()
            .order_by_asc(collection::Column::ParentId)
            .order_by_asc(collection::Column::Position)
            .order_by_asc(collection::Column::Id)
            .all(&self.db)
            .await?;
        let memberships = repo_collection::Entity::find().all(&self.db).await?;
        let by_collection = self.memberships_by_collection(memberships);

        let mut result = Vec::with_capacity(rows.len());
        for row in &rows {
            let direct = by_collection
                .get(&row.id)
                .map(std::collections::HashSet::len)
                .unwrap_or(0);
            let subtree = subtree_ids(&rows, &row.id);
            let recursive: HashSet<&String> = subtree
                .iter()
                .filter_map(|cid| by_collection.get(cid))
                .flat_map(|set| set.iter())
                .collect();
            result.push(self.to_collection(row, direct as i64, recursive.len() as i64));
        }
        Ok(result)
    }

    async fn get(&self, id: &str) -> Result<Option<Collection>, DbError> {
        let row = collection::Entity::find()
            .filter(collection::Column::Id.eq(id))
            .one(&self.db)
            .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let memberships = repo_collection::Entity::find().all(&self.db).await?;
        let by_collection = self.memberships_by_collection(memberships);
        let direct = by_collection
            .get(id)
            .map(std::collections::HashSet::len)
            .unwrap_or(0);
        let all = collection::Entity::find().all(&self.db).await?;
        let subtree = subtree_ids(&all, id);
        let recursive: HashSet<&String> = subtree
            .iter()
            .filter_map(|cid| by_collection.get(cid))
            .flat_map(|set| set.iter())
            .collect();
        Ok(Some(self.to_collection(
            &row,
            direct as i64,
            recursive.len() as i64,
        )))
    }

    async fn update(&self, id: &str, patch: CollectionPatch) -> Result<Collection, DbError> {
        let all = collection::Entity::find().all(&self.db).await?;
        let current = all
            .iter()
            .find(|r| r.id == id)
            .ok_or_else(|| DbError::NotFound(format!("collection not found: {id}")))?
            .clone();

        let new_name = match patch.name.as_deref() {
            Some(raw) => validated_name(raw)?,
            None => current.name.clone(),
        };

        let target_parent: Option<String> = match patch.parent_id {
            Some(Some(ref pid)) => {
                if pid == id {
                    return Err(DbError::Validation(
                        "collection parent cannot be itself".to_string(),
                    ));
                }
                if !all.iter().any(|r| r.id == *pid) {
                    return Err(DbError::NotFound(format!(
                        "collection parent not found: {pid}"
                    )));
                }
                if is_descendant(&all, id, pid) {
                    return Err(DbError::Validation(
                        "collection parent cannot be a descendant".to_string(),
                    ));
                }
                Some(pid.clone())
            }
            Some(None) => None,
            None => current.parent_id.clone(),
        };

        let parent_changed = target_parent != current.parent_id;
        if parent_changed {
            let parent_depth = match target_parent.as_deref() {
                Some(pid) => depth_of(&all, pid),
                None => 0,
            };
            let subtree_height = height_of(&all, id);
            if parent_depth + 1 + subtree_height > MAX_COLLECTION_DEPTH {
                return Err(DbError::Validation(format!(
                    "collection depth would exceed {MAX_COLLECTION_DEPTH}"
                )));
            }
        }

        // Sibling-name uniqueness under the target parent, the node
        // itself excluded.
        let siblings: Vec<collection::Model> = all
            .iter()
            .filter(|r| r.parent_id == target_parent && r.id != id)
            .cloned()
            .collect();
        if siblings
            .iter()
            .any(|s| s.name.to_lowercase() == new_name.to_lowercase())
        {
            return Err(DbError::Conflict(format!(
                "collection name already exists among siblings: {new_name}"
            )));
        }

        // Where the node lands among the target siblings: an explicit
        // slot when given (clamped), the end on a parent move, and its
        // current slot otherwise.
        let mut ordered: Vec<collection::Model> = siblings;
        ordered.sort_by(|a, b| a.position.cmp(&b.position).then(a.id.cmp(&b.id)));
        let slot = match patch.position {
            Some(pos) => (std::cmp::max(pos, 0) as usize).min(ordered.len()),
            None if parent_changed => ordered.len(),
            None => (std::cmp::max(current.position, 0) as usize).min(ordered.len()),
        };

        let txn = self.db.begin().await?;
        let now = now_text();
        // A parent move leaves a gap among the old siblings: close it so
        // positions stay dense.
        if parent_changed {
            let mut old_siblings: Vec<collection::Model> = all
                .iter()
                .filter(|r| r.parent_id == current.parent_id && r.id != id)
                .cloned()
                .collect();
            old_siblings.sort_by(|a, b| a.position.cmp(&b.position).then(a.id.cmp(&b.id)));
            for (index, sibling) in old_siblings.iter().enumerate() {
                if sibling.position != index as i32 {
                    collection::Entity::update_many()
                        .col_expr(collection::Column::Position, Expr::value(index as i32))
                        .filter(collection::Column::Id.eq(&sibling.id))
                        .exec(&txn)
                        .await?;
                }
            }
        }
        for (index, sibling) in ordered.iter().enumerate() {
            let position = if index < slot {
                index as i32
            } else {
                (index + 1) as i32
            };
            if sibling.position != position || parent_changed {
                collection::Entity::update_many()
                    .col_expr(collection::Column::Position, Expr::value(position))
                    .filter(collection::Column::Id.eq(&sibling.id))
                    .exec(&txn)
                    .await?;
            }
        }
        let final_position = slot as i32;
        let mut active: collection::ActiveModel = current.into();
        active.name = Set(new_name);
        active.parent_id = Set(target_parent);
        active.position = Set(final_position);
        active.updated_at = Set(now);
        active.update(&txn).await?;
        txn.commit().await?;

        self.get(id)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))
    }

    async fn delete(&self, id: &str) -> Result<(), DbError> {
        let all = collection::Entity::find().all(&self.db).await?;
        let current = all
            .iter()
            .find(|r| r.id == id)
            .ok_or_else(|| DbError::NotFound(format!("collection not found: {id}")))?;

        // INV-RC-2: children move up one level, appended after the
        // parent's remaining children; memberships of this fleet are
        // released. Repositories, sync items and files are not touched.
        // The children keep their sibling order: sort by (position, id)
        // like every other sibling listing — the raw row order is the
        // insertion order, not the user's order.
        let mut children: Vec<collection::Model> = all
            .iter()
            .filter(|r| r.parent_id.as_deref() == Some(id))
            .cloned()
            .collect();
        children.sort_by(|a, b| a.position.cmp(&b.position).then(a.id.cmp(&b.id)));
        let remaining_siblings: Vec<collection::Model> = all
            .iter()
            .filter(|r| r.parent_id == current.parent_id && r.id != id)
            .cloned()
            .collect();

        let txn = self.db.begin().await?;
        let mut ordered_siblings = remaining_siblings;
        ordered_siblings.sort_by(|a, b| a.position.cmp(&b.position).then(a.id.cmp(&b.id)));
        for (index, sibling) in ordered_siblings.iter().enumerate() {
            collection::Entity::update_many()
                .col_expr(collection::Column::Position, Expr::value(index as i32))
                .filter(collection::Column::Id.eq(&sibling.id))
                .exec(&txn)
                .await?;
        }
        for (index, child) in children.iter().enumerate() {
            collection::Entity::update_many()
                .col_expr(
                    collection::Column::ParentId,
                    Expr::value(current.parent_id.clone()),
                )
                .col_expr(
                    collection::Column::Position,
                    Expr::value((ordered_siblings.len() + index) as i32),
                )
                .filter(collection::Column::Id.eq(&child.id))
                .exec(&txn)
                .await?;
        }

        repo_collection::Entity::delete_many()
            .filter(repo_collection::Column::CollectionId.eq(id))
            .exec(&txn)
            .await?;
        collection::Entity::delete_by_id(id.to_string())
            .exec(&txn)
            .await?;
        txn.commit().await?;
        Ok(())
    }

    async fn add_repos(
        &self,
        collection_id: &str,
        repo_ids: &[String],
    ) -> Result<AddReposOutcome, DbError> {
        if repo_ids.len() > MAX_BATCH_REPOS {
            return Err(DbError::Validation(format!(
                "batch repo_ids exceeds {MAX_BATCH_REPOS}"
            )));
        }
        let exists = collection::Entity::find()
            .filter(collection::Column::Id.eq(collection_id))
            .one(&self.db)
            .await?;
        if exists.is_none() {
            return Err(DbError::NotFound(format!(
                "collection not found: {collection_id}"
            )));
        }

        // Dedupe while preserving order: the outcome counts unique ids.
        let mut unique: Vec<String> = Vec::new();
        let mut seen: HashSet<&String> = HashSet::new();
        for repo_id in repo_ids {
            if seen.insert(repo_id) {
                unique.push(repo_id.clone());
            }
        }
        if unique.is_empty() {
            return Ok(AddReposOutcome::default());
        }

        // The whole batch is validated before anything is written, so a
        // missing repository leaves no partial residue (API contract).
        let found = git_repository::Entity::find()
            .filter(git_repository::Column::Id.is_in(unique.clone()))
            .all(&self.db)
            .await?;
        let found_ids: HashSet<&String> = found.iter().map(|r| &r.id).collect();
        if found_ids.len() != unique.len() {
            let missing: Vec<&String> = unique
                .iter()
                .filter(|rid| !found_ids.contains(rid))
                .collect();
            return Err(DbError::NotFound(format!(
                "repository not found: {missing:?}"
            )));
        }

        let existing = repo_collection::Entity::find()
            .filter(repo_collection::Column::CollectionId.eq(collection_id))
            .filter(repo_collection::Column::RepoId.is_in(unique.clone()))
            .all(&self.db)
            .await?;
        let existing_ids: HashSet<String> = existing.iter().map(|m| m.repo_id.clone()).collect();
        let to_add: Vec<String> = unique
            .iter()
            .filter(|rid| !existing_ids.contains(*rid))
            .cloned()
            .collect();

        let skipped = existing_ids.len();
        if to_add.is_empty() {
            return Ok(AddReposOutcome { added: 0, skipped });
        }

        let txn = self.db.begin().await?;
        let now = now_text();
        for repo_id in &to_add {
            let active = repo_collection::ActiveModel {
                repo_id: Set(repo_id.clone()),
                collection_id: Set(collection_id.to_string()),
                added_at: Set(now.clone()),
            };
            repo_collection::Entity::insert(active).exec(&txn).await?;
        }
        txn.commit().await?;

        Ok(AddReposOutcome {
            added: to_add.len(),
            skipped,
        })
    }

    async fn remove_repos(&self, collection_id: &str, repo_ids: &[String]) -> Result<u64, DbError> {
        if repo_ids.len() > MAX_BATCH_REPOS {
            return Err(DbError::Validation(format!(
                "batch repo_ids exceeds {MAX_BATCH_REPOS}"
            )));
        }
        let exists = collection::Entity::find()
            .filter(collection::Column::Id.eq(collection_id))
            .one(&self.db)
            .await?;
        if exists.is_none() {
            return Err(DbError::NotFound(format!(
                "collection not found: {collection_id}"
            )));
        }

        if repo_ids.is_empty() {
            return Ok(0);
        }

        // INV-RC-5: removing memberships never cascades into
        // repositories, sync items or files — this is the only write.
        let result = repo_collection::Entity::delete_many()
            .filter(repo_collection::Column::CollectionId.eq(collection_id))
            .filter(repo_collection::Column::RepoId.is_in(repo_ids.to_vec()))
            .exec(&self.db)
            .await?;
        Ok(result.rows_affected)
    }

    async fn stats(
        &self,
        id: &str,
        repo_summaries: &HashMap<String, RepoSummary>,
    ) -> Result<CollectionStats, DbError> {
        let all = collection::Entity::find().all(&self.db).await?;
        if !all.iter().any(|r| r.id == id) {
            return Err(DbError::NotFound(format!("collection not found: {id}")));
        }

        let subtree = subtree_ids(&all, id);
        let memberships = repo_collection::Entity::find()
            .filter(repo_collection::Column::CollectionId.is_in(subtree.clone()))
            .all(&self.db)
            .await?;

        let direct: HashSet<&str> = memberships
            .iter()
            .filter(|m| m.collection_id == id)
            .map(|m| m.repo_id.as_str())
            .collect();
        let recursive: HashSet<&str> = memberships.iter().map(|m| m.repo_id.as_str()).collect();

        let mut total_size = 0i64;
        let mut item_count = 0i64;
        let mut status_breakdown = StatusBreakdown::default();
        for repo_id in &recursive {
            match repo_summaries.get(*repo_id) {
                Some(summary) => {
                    total_size += summary.total_size;
                    item_count += summary.sync_item_count;
                    match bucket_of(summary) {
                        "success" => status_breakdown.success += 1,
                        "failed" => status_breakdown.failed += 1,
                        "paused" => status_breakdown.paused += 1,
                        "in_progress" => status_breakdown.in_progress += 1,
                        _ => status_breakdown.other += 1,
                    }
                }
                // A member without sync items contributes nothing but
                // still counts in `other`.
                None => status_breakdown.other += 1,
            }
        }

        // `RepoSummary` carries no sync timestamp, so the latest
        // completion time is read straight from the sync items of the
        // recursive members (read-only query). The timestamps share the
        // repo-wide `%Y-%m-%d %H:%M:%S` text format, so the string MAX
        // is the chronological MAX.
        let last_sync_at = if recursive.is_empty() {
            None
        } else {
            let repo_ids: Vec<String> = recursive.iter().map(|s| String::from(*s)).collect();
            let placeholders = vec!["?"; repo_ids.len()].join(",");
            let sql = format!(
                "SELECT MAX(last_synced_at) AS latest FROM sync_items \
                 WHERE last_synced_at IS NOT NULL AND repo_id IN ({placeholders})"
            );
            let values: Vec<Value> = repo_ids
                .iter()
                .map(|id| Value::String(Some(id.clone())))
                .collect();
            let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, sql, values);
            let row = LatestSyncResult::find_by_statement(stmt)
                .one(&self.db)
                .await?;
            row.and_then(|r| r.latest).and_then(|ts| parse_ts(&ts))
        };

        Ok(CollectionStats {
            id: id.to_string(),
            repo_count: direct.len() as i64,
            repo_count_recursive: recursive.len() as i64,
            total_size,
            item_count,
            status_breakdown,
            last_sync_at,
        })
    }
}
