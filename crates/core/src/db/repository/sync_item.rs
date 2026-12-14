use async_trait::async_trait;
use sea_orm::prelude::Expr;
use sea_orm::*;

use crate::db::entity::dock;
use crate::db::entity::sync_item;
use crate::db::entity::sync_task;
use crate::error::DbError;
use crate::models::{
    DockRepoStorageBreakdown, DockStorageBreakdown, ItemFilter, ItemPatch, NewSyncItem,
    PlatformStorageBreakdown, ReleaseFilter, RepoStorageBreakdown, RepoSummary, StatusCounts,
    StorageBreakdown, SyncItem, TopRepoStorageBreakdown,
};
use crate::repository::SyncItemRepository;
use std::collections::HashMap;

#[derive(FromQueryResult)]
struct DockSizeResult {
    dock_id: String,
    total: i64,
}

#[derive(FromQueryResult)]
struct RepoSizeResult {
    repo_id: String,
    total: i64,
}

#[derive(FromQueryResult)]
struct RepoSummaryResult {
    repo_id: String,
    total_size: i64,
    sync_item_count: i64,
    dock_names: String,
    has_dirty_items: i64,
}

#[derive(FromQueryResult)]
struct BreakdownResult {
    total_size: i64,
    source_size: i64,
    release_size: i64,
    source_count: i64,
    release_count: i64,
}

#[derive(FromQueryResult)]
struct DockBreakdownResult {
    dock_id: String,
    dock_name: String,
    total_size: i64,
    source_size: i64,
    release_size: i64,
    source_count: i64,
    release_count: i64,
}

#[derive(FromQueryResult)]
struct RepoBreakdownResult {
    repo_id: String,
    repo_owner: String,
    repo_name: String,
    total_size: i64,
    source_size: i64,
    release_size: i64,
    source_count: i64,
    release_count: i64,
}

#[derive(FromQueryResult)]
struct DockRepoBreakdownResult {
    dock_id: String,
    dock_name: String,
    repo_id: String,
    repo_owner: String,
    repo_name: String,
    total_size: i64,
    source_size: i64,
    release_size: i64,
}

#[derive(FromQueryResult)]
struct PlatformBreakdownResult {
    platform: String,
    total_size: i64,
    source_size: i64,
    release_size: i64,
    source_count: i64,
    release_count: i64,
    repo_count: i64,
}

#[derive(FromQueryResult)]
struct TopRepoResult {
    repo_id: String,
    repo_name: String,
    repo_owner: String,
    dock_id: String,
    dock_name: String,
    platform: String,
    storage_size: i64,
    sync_items_count: i64,
    source_count: i64,
    release_count: i64,
}

pub struct SyncItemRepo {
    db: DatabaseConnection,
}

impl SyncItemRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

fn parse_created_at(s: &str) -> chrono::DateTime<chrono::Utc> {
    chrono::DateTime::parse_from_rfc3339(s)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .or_else(|_| {
            chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S").map(|ndt| ndt.and_utc())
        })
        .unwrap_or_else(|_| chrono::Utc::now())
}

fn entity_to_sync_item(m: sync_item::Model) -> SyncItem {
    let exclude_patterns: Vec<String> =
        serde_json::from_str(&m.exclude_patterns).unwrap_or_else(|e| {
            tracing::warn!(
                error = %e,
                item_id = %m.id,
                raw_value = %m.exclude_patterns,
                "db: failed to deserialize exclude_patterns"
            );
            Vec::new()
        });
    let release_filter: Option<ReleaseFilter> = m
        .release_filter
        .filter(|s| !s.is_empty())
        .and_then(|s| match serde_json::from_str(&s) {
            Ok(val) => Some(val),
            Err(e) => {
                tracing::warn!(
                    error = %e,
                    item_id = %m.id,
                    raw_value = %s,
                    "db: failed to deserialize release_filter"
                );
                None
            }
        });
    let last_synced_at = m
        .last_synced_at
        .and_then(
            |s| match chrono::NaiveDateTime::parse_from_str(&s, "%Y-%m-%d %H:%M:%S") {
                Ok(val) => Some(val),
                Err(e) => {
                    tracing::warn!(
                        error = %e,
                        item_id = %m.id,
                        raw_value = %s,
                        "db: failed to parse last_synced_at"
                    );
                    None
                }
            },
        )
        .map(|ndt| ndt.and_utc());
    let updated_at = m
        .updated_at
        .as_ref()
        .and_then(
            |s| match chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S") {
                Ok(val) => Some(val),
                Err(e) => {
                    tracing::warn!(
                        error = %e,
                        item_id = %m.id,
                        raw_value = %s,
                        "db: failed to parse updated_at"
                    );
                    None
                }
            },
        )
        .map(|ndt| ndt.and_utc())
        .unwrap_or_else(chrono::Utc::now);
    let current_state = if m.current_state.is_empty() {
        "idle".to_string()
    } else {
        m.current_state
    };

    let last_commit_date = m
        .last_commit_date
        .as_deref()
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        .map(|dt| dt.with_timezone(&chrono::Utc));
    let latest_release_date = m
        .latest_release_date
        .as_deref()
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        .map(|dt| dt.with_timezone(&chrono::Utc));

    SyncItem {
        id: m.id,
        repo_id: m.repo_id.unwrap_or_default(),
        dock_id: m.dock_id.unwrap_or_default(),
        item_type: m.item_type,
        branch: m.branch,
        source_path: m.source_path,
        mirror: m.mirror,
        proxy: m.proxy,
        exclude_patterns,
        release_filter,
        local_path_override: m.local_path_override,
        sync_frequency: m.sync_frequency,
        last_status: m.last_status,
        last_synced_at,
        last_commit: m.last_commit,
        created_at: parse_created_at(&m.created_at),
        updated_at,
        current_state,
        dirty: m.dirty,
        dirty_old_path: m.dirty_old_path,
        storage_size: m.storage_size,
        paused: m.paused,
        priority: m.priority,
        last_commit_date,
        latest_release_date,
        sync_timeout_seconds: m.sync_timeout_seconds,
    }
}

#[async_trait]
impl SyncItemRepository for SyncItemRepo {
    async fn create(&self, item: NewSyncItem) -> Result<SyncItem, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let excludes = serde_json::to_string(&item.exclude_patterns).unwrap_or_default();
        let release_filter = item
            .release_filter
            .as_ref()
            .map(|f| serde_json::to_string(f).unwrap_or_default());

        let active = sync_item::ActiveModel {
            id: Set(id.clone()),
            source_url: Set(String::new()),
            repo_url: Set(String::new()),
            branch: Set(item.branch),
            source_path: Set(item.source_path),
            item_type: Set(item.item_type),
            mirror: Set(item.mirror),
            proxy: Set(item.proxy),
            exclude_patterns: Set(excludes),
            release_filter: Set(release_filter),
            last_status: Set(None),
            last_synced_at: Set(None),
            last_commit: Set(None),
            dock_id: Set(Some(item.dock_id)),
            repo_id: Set(Some(item.repo_id)),
            local_path_override: Set(item.local_path_override),
            sync_frequency: Set(item.sync_frequency),
            updated_at: Set(None),
            current_state: Set("idle".to_string()),
            created_at: Set(now),
            dirty: Set(item.dirty),
            dirty_old_path: Set(None),
            storage_size: Set(0),
            paused: Set(false),
            priority: Set(0),
            last_commit_date: Set(None),
            latest_release_date: Set(None),
            sync_timeout_seconds: Set(item.sync_timeout_seconds),
        };
        sync_item::Entity::insert(active).exec(&self.db).await?;

        self.get(&id).await?.ok_or_else(|| DbError::NotFound(id))
    }

    async fn get(&self, id: &str) -> Result<Option<SyncItem>, DbError> {
        let row = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(id))
            .one(&self.db)
            .await?;
        Ok(row.map(entity_to_sync_item))
    }

    async fn find_by_repo_dock_type(
        &self,
        repo_id: &str,
        dock_id: &str,
        item_type: &str,
    ) -> Result<Option<SyncItem>, DbError> {
        let row = sync_item::Entity::find()
            .filter(sync_item::Column::RepoId.eq(repo_id))
            .filter(sync_item::Column::DockId.eq(dock_id))
            .filter(sync_item::Column::ItemType.eq(item_type))
            .one(&self.db)
            .await?;
        Ok(row.map(entity_to_sync_item))
    }

    async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError> {
        let mut query = sync_item::Entity::find();
        if let Some(ref dock_id) = filter.dock_id {
            query = query.filter(sync_item::Column::DockId.eq(dock_id));
        }
        if let Some(ref repo_id) = filter.repo_id {
            query = query.filter(sync_item::Column::RepoId.eq(repo_id));
        }
        if let Some(ref status) = filter.status {
            query = query.filter(sync_item::Column::LastStatus.eq(status));
        }
        if let Some(size_min) = filter.size_min {
            query = query.filter(sync_item::Column::StorageSize.gte(size_min));
        }
        if let Some(size_max) = filter.size_max {
            query = query.filter(sync_item::Column::StorageSize.lte(size_max));
        }
        match filter.sort_by.as_deref() {
            Some("size") => {
                let order = match filter.sort_order.as_deref() {
                    Some("asc") => Order::Asc,
                    _ => Order::Desc,
                };
                query = query.order_by(sync_item::Column::StorageSize, order);
            }
            _ => {
                query = query.order_by_desc(sync_item::Column::CreatedAt);
            }
        }
        let rows = query.all(&self.db).await?;
        let items: Vec<SyncItem> = rows.into_iter().map(entity_to_sync_item).collect();
        Ok(items)
    }

    async fn update(&self, id: &str, patch: ItemPatch) -> Result<SyncItem, DbError> {
        let existing = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;

        let item = entity_to_sync_item(existing.clone());

        let mirror = patch.mirror.unwrap_or(item.mirror);
        let proxy = patch.proxy.or(item.proxy);
        let branch = patch.branch.unwrap_or(item.branch);
        let excludes = patch
            .exclude_patterns
            .map(|p| serde_json::to_string(&p).unwrap_or_default())
            .unwrap_or_else(|| serde_json::to_string(&item.exclude_patterns).unwrap_or_default());
        let release_filter = match &patch.release_filter {
            Some(Some(f)) => Some(serde_json::to_string(f).unwrap_or_default()),
            Some(None) => None,
            None => item
                .release_filter
                .as_ref()
                .map(|f| serde_json::to_string(f).unwrap_or_default()),
        };
        let local_path_override = patch
            .local_path_override
            .unwrap_or(item.local_path_override);
        // Patch semantics: an absent field (`None`) keeps the stored value;
        // an explicit value (including `null` or an empty string) replaces
        // it, with null/empty normalized to `None` = manual (unscheduled).
        let sync_frequency = match patch.sync_frequency {
            Some(new_frequency) => new_frequency.filter(|f| !f.is_empty()),
            None => item.sync_frequency.clone(),
        };
        let paused = patch.paused.unwrap_or(item.paused);
        let sync_timeout_seconds = patch
            .sync_timeout_seconds
            .unwrap_or(item.sync_timeout_seconds);
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

        let mut active: sync_item::ActiveModel = existing.into();
        active.mirror = Set(mirror);
        active.proxy = Set(proxy);
        active.branch = Set(branch);
        active.exclude_patterns = Set(excludes);
        active.release_filter = Set(release_filter);
        active.local_path_override = Set(local_path_override);
        active.sync_frequency = Set(sync_frequency);
        active.paused = Set(paused);
        active.sync_timeout_seconds = Set(sync_timeout_seconds);
        if let Some(p) = patch.priority {
            active.priority = Set(p);
        }
        active.updated_at = Set(Some(now));

        let updated = active.update(&self.db).await?;
        Ok(entity_to_sync_item(updated))
    }

    async fn delete(&self, id: &str) -> Result<(), DbError> {
        sync_item::Entity::delete_many()
            .filter(sync_item::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn delete_by_dock(&self, dock_id: &str) -> Result<u64, DbError> {
        let result = sync_item::Entity::delete_many()
            .filter(sync_item::Column::DockId.eq(dock_id))
            .exec(&self.db)
            .await?;
        Ok(result.rows_affected)
    }

    async fn delete_by_repo(&self, repo_id: &str) -> Result<u64, DbError> {
        let result = sync_item::Entity::delete_many()
            .filter(sync_item::Column::RepoId.eq(repo_id))
            .exec(&self.db)
            .await?;
        Ok(result.rows_affected)
    }

    /// Links still-unlinked sync items to one repository by exact
    /// `repo_url` match: `UPDATE sync_items SET repo_id = ? WHERE
    /// repo_id IS NULL AND repo_url = ?`.
    ///
    /// FB-27 leftover scenario: a full import wipes `git_repositories`
    /// while its items honestly keep `repo_id` NULL, and nothing relinked
    /// them until the next import or migration ran. When a repository is
    /// (re-)created for that same url, this claims the orphaned rows at
    /// once so the drawer's repository-filtered task queries see them
    /// immediately. Exact match only — same key as the import-side linker
    /// and the m20261214 migration, so url forms that differ by a
    /// trailing slash or a ".git" suffix stay unlinked. Idempotent: rows
    /// already linked, or matched by nothing, are never touched. Returns
    /// the number of rows linked.
    async fn link_items_to_repo(&self, repo_url: &str, repo_id: &str) -> Result<u64, DbError> {
        let result = sync_item::Entity::update_many()
            .col_expr(
                sync_item::Column::RepoId,
                Expr::value(Option::<String>::Some(repo_id.to_string())),
            )
            .filter(sync_item::Column::RepoId.is_null())
            .filter(sync_item::Column::RepoUrl.eq(repo_url))
            .exec(&self.db)
            .await?;
        Ok(result.rows_affected)
    }

    async fn count_by_dock(&self, dock_id: &str) -> Result<i64, DbError> {
        let count = sync_item::Entity::find()
            .filter(sync_item::Column::DockId.eq(dock_id))
            .count(&self.db)
            .await?;
        Ok(count as i64)
    }

    async fn move_item(
        &self,
        id: &str,
        target_dock_id: &str,
        _move_files: bool,
    ) -> Result<(), DbError> {
        let existing = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let mut active: sync_item::ActiveModel = existing.into();
        active.dock_id = Set(Some(target_dock_id.to_string()));
        active.updated_at = Set(Some(now));
        active.update(&self.db).await?;
        Ok(())
    }

    async fn update_status(
        &self,
        id: &str,
        status: &str,
        commit: Option<&str>,
        storage_size: Option<i64>,
    ) -> Result<(), DbError> {
        let existing = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let mut active: sync_item::ActiveModel = existing.into();
        active.last_status = Set(Some(status.to_string()));
        active.updated_at = Set(Some(now.clone()));

        if status == "success" {
            active.last_synced_at = Set(Some(now));
            active.last_commit = Set(commit.map(|c| c.to_string()));
        } else if status == "failed" {
            active.last_commit = Set(None);
        } else if status == "awaiting_confirmation" {
            // U4b (mass-deletion guard): the run reached a decision point
            // instead of finishing. Record the attempt time so the scheduler
            // backs off one interval (the release flow gets the same throttle
            // from its success mark) while `last_status` stays honest:
            // nothing synced.
            active.last_synced_at = Set(Some(now));
        }

        if let Some(size) = storage_size {
            active.storage_size = Set(size);
        }

        active.update(&self.db).await?;
        Ok(())
    }

    async fn update_storage_size(&self, id: &str, size: i64) -> Result<(), DbError> {
        sync_item::Entity::update_many()
            .filter(sync_item::Column::Id.eq(id))
            .col_expr(sync_item::Column::StorageSize, Expr::value(size))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn list_all(&self) -> Result<Vec<SyncItem>, DbError> {
        let rows = sync_item::Entity::find().all(&self.db).await?;
        Ok(rows.into_iter().map(entity_to_sync_item).collect())
    }

    async fn count_by_status(&self) -> Result<StatusCounts, DbError> {
        #[derive(FromQueryResult)]
        struct StatusCountsRow {
            total: i64,
            success: i64,
            failed: i64,
            in_progress: i64,
        }
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            r#"SELECT
                COUNT(*) as total,
                COUNT(CASE WHEN last_status = 'success' THEN 1 END) as success,
                COUNT(CASE WHEN last_status = 'failed' THEN 1 END) as failed,
                COUNT(CASE WHEN current_state IN ('syncing', 'queued') THEN 1 END) as in_progress
            FROM sync_items"#,
            [],
        );
        let row = StatusCountsRow::find_by_statement(stmt)
            .one(&self.db)
            .await?
            .unwrap_or(StatusCountsRow {
                total: 0,
                success: 0,
                failed: 0,
                in_progress: 0,
            });
        Ok(StatusCounts {
            total: row.total,
            success: row.success,
            failed: row.failed,
            in_progress: row.in_progress,
        })
    }

    async fn sum_storage_size(&self) -> Result<i64, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT COALESCE(SUM(storage_size), 0) as total FROM sync_items",
            [],
        );
        #[derive(FromQueryResult)]
        struct SumRow {
            total: i64,
        }
        let row = SumRow::find_by_statement(stmt)
            .one(&self.db)
            .await?
            .unwrap_or(SumRow { total: 0 });
        Ok(row.total)
    }

    async fn get_repo_id_map_for_items(
        &self,
        ids: &[String],
    ) -> Result<HashMap<String, String>, DbError> {
        if ids.is_empty() {
            return Ok(HashMap::new());
        }
        let placeholders = vec!["?"; ids.len()].join(", ");
        let sql = format!(
            "SELECT id, repo_id FROM sync_items WHERE id IN ({}) AND repo_id IS NOT NULL AND repo_id != ''",
            placeholders
        );
        let values: Vec<Value> = ids
            .iter()
            .map(|id| Value::String(Some(id.clone())))
            .collect();
        let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, &sql, values);
        #[derive(FromQueryResult)]
        struct IdRepoRow {
            id: String,
            repo_id: String,
        }
        let rows = IdRepoRow::find_by_statement(stmt).all(&self.db).await?;
        Ok(rows.into_iter().map(|r| (r.id, r.repo_id)).collect())
    }

    async fn list_with_frequency(&self) -> Result<Vec<SyncItem>, DbError> {
        let enabled_docks: Vec<String> = dock::Entity::find()
            .filter(dock::Column::SchedulerEnabled.eq(true))
            .all(&self.db)
            .await?
            .into_iter()
            .map(|d| d.id)
            .collect();

        let mut query = sync_item::Entity::find()
            .filter(sync_item::Column::SyncFrequency.is_not_null())
            .filter(sync_item::Column::SyncFrequency.ne(""))
            .filter(sync_item::Column::Paused.eq(false));

        if !enabled_docks.is_empty() {
            query = query.filter(
                Condition::any()
                    .add(sync_item::Column::DockId.is_null())
                    .add(sync_item::Column::DockId.is_in(enabled_docks)),
            );
        } else {
            query = query.filter(sync_item::Column::DockId.is_null());
        }

        let rows = query
            .order_by_desc(sync_item::Column::CreatedAt)
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_sync_item).collect())
    }

    async fn find_paused_before(
        &self,
        hours: u32,
        now: chrono::DateTime<chrono::Utc>,
    ) -> Result<Vec<SyncItem>, DbError> {
        if hours == 0 {
            return Ok(Vec::new());
        }
        let cutoff = now - chrono::Duration::hours(hours as i64);
        let cutoff_str = cutoff.format("%Y-%m-%d %H:%M:%S").to_string();
        let rows = sync_item::Entity::find()
            .filter(sync_item::Column::Paused.eq(true))
            .filter(sync_item::Column::UpdatedAt.lt(cutoff_str))
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_sync_item).collect())
    }

    async fn update_current_state(&self, id: &str, state: &str) -> Result<(), DbError> {
        let existing = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let mut active: sync_item::ActiveModel = existing.into();
        active.current_state = Set(state.to_string());
        active.updated_at = Set(Some(now));
        active.update(&self.db).await?;
        Ok(())
    }

    async fn mark_dirty(&self, id: &str, old_path: Option<String>) -> Result<(), DbError> {
        sync_item::Entity::update_many()
            .filter(sync_item::Column::Id.eq(id))
            .col_expr(sync_item::Column::Dirty, Expr::value(true))
            .col_expr(sync_item::Column::DirtyOldPath, Expr::value(old_path))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn clear_dirty(&self, id: &str) -> Result<(), DbError> {
        sync_item::Entity::update_many()
            .filter(sync_item::Column::Id.eq(id))
            .col_expr(sync_item::Column::Dirty, Expr::value(false))
            .col_expr(
                sync_item::Column::DirtyOldPath,
                Expr::value(Option::<String>::None),
            )
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn update_commit_date(&self, id: &str, date: &str) -> Result<(), DbError> {
        sync_item::Entity::update_many()
            .col_expr(sync_item::Column::LastCommitDate, Expr::value(date))
            .filter(sync_item::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn update_release_date(&self, id: &str, date: &str) -> Result<(), DbError> {
        sync_item::Entity::update_many()
            .col_expr(sync_item::Column::LatestReleaseDate, Expr::value(date))
            .filter(sync_item::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn get_dock_sizes(&self) -> Result<HashMap<String, i64>, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            r#"SELECT dock_id, SUM(storage_size) as total FROM sync_items WHERE dock_id IS NOT NULL GROUP BY dock_id"#,
            [],
        );
        let rows = DockSizeResult::find_by_statement(stmt)
            .all(&self.db)
            .await?;
        let mut map = HashMap::new();
        for row in rows {
            map.insert(row.dock_id, row.total);
        }
        Ok(map)
    }

    async fn get_repo_sizes(&self) -> Result<HashMap<String, i64>, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            r#"SELECT repo_id, SUM(storage_size) as total FROM sync_items WHERE repo_id IS NOT NULL GROUP BY repo_id"#,
            [],
        );
        let rows = RepoSizeResult::find_by_statement(stmt)
            .all(&self.db)
            .await?;
        let mut map = HashMap::new();
        for row in rows {
            map.insert(row.repo_id, row.total);
        }
        Ok(map)
    }

    async fn get_repo_summaries(&self) -> Result<HashMap<String, RepoSummary>, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            r#"SELECT si.repo_id,
                      COALESCE(SUM(si.storage_size), 0) as total_size,
                      COUNT(*) as sync_item_count,
                      COALESCE(GROUP_CONCAT(DISTINCT d.name), '') as dock_names,
                      MAX(si.dirty) as has_dirty_items
               FROM sync_items si
               LEFT JOIN docks d ON si.dock_id = d.id
               WHERE si.repo_id IS NOT NULL
               GROUP BY si.repo_id"#,
            [],
        );
        let rows = RepoSummaryResult::find_by_statement(stmt)
            .all(&self.db)
            .await?;

        let status_rows = sync_item::Entity::find()
            .filter(sync_item::Column::RepoId.is_not_null())
            .all(&self.db)
            .await?;

        let mut status_map: HashMap<String, Vec<Option<String>>> = HashMap::new();
        let mut paused_map: HashMap<String, Vec<bool>> = HashMap::new();
        let mut repo_item_ids: HashMap<String, Vec<String>> = HashMap::new();
        for row in &status_rows {
            if let Some(ref repo_id) = row.repo_id {
                status_map
                    .entry(repo_id.clone())
                    .or_default()
                    .push(row.last_status.clone());
                paused_map
                    .entry(repo_id.clone())
                    .or_default()
                    .push(row.paused);
                repo_item_ids
                    .entry(repo_id.clone())
                    .or_default()
                    .push(row.id.clone());
            }
        }

        let active_task_rows = sync_task::Entity::find()
            .filter(sync_task::Column::Status.is_in(["running", "pending"]))
            .all(&self.db)
            .await?;
        let active_item_ids: std::collections::HashSet<String> = active_task_rows
            .iter()
            .map(|t| t.sync_item_id.clone())
            .collect();

        let mut summaries = HashMap::new();
        for row in rows {
            let dock_names: Vec<String> = if row.dock_names.is_empty() {
                Vec::new()
            } else {
                row.dock_names.split(',').map(|s| s.to_string()).collect()
            };
            let statuses = status_map.remove(&row.repo_id).unwrap_or_default();
            let paused_vals = paused_map.remove(&row.repo_id).unwrap_or_default();
            let all_paused = !paused_vals.is_empty() && paused_vals.iter().all(|&p| p);
            let item_ids = repo_item_ids.remove(&row.repo_id).unwrap_or_default();
            let has_active_tasks = item_ids.iter().any(|id| active_item_ids.contains(id));
            summaries.insert(
                row.repo_id.clone(),
                RepoSummary {
                    total_size: row.total_size,
                    sync_item_count: row.sync_item_count,
                    dock_names,
                    has_dirty_items: row.has_dirty_items != 0,
                    item_statuses: statuses,
                    all_paused,
                    has_active_tasks,
                },
            );
        }
        Ok(summaries)
    }

    async fn get_storage_breakdown(
        &self,
        dock_id: Option<&str>,
    ) -> Result<StorageBreakdown, DbError> {
        let (sql, params): (&str, Vec<Value>) = if let Some(did) = dock_id {
            (
                r#"SELECT
                    COALESCE(SUM(storage_size), 0) as total_size,
                    COALESCE(SUM(CASE WHEN item_type = 'source' THEN storage_size ELSE 0 END), 0) as source_size,
                    COALESCE(SUM(CASE WHEN item_type = 'release' THEN storage_size ELSE 0 END), 0) as release_size,
                    COUNT(CASE WHEN item_type = 'source' THEN 1 END) as source_count,
                    COUNT(CASE WHEN item_type = 'release' THEN 1 END) as release_count
                FROM sync_items WHERE dock_id = ?"#,
                vec![Value::String(Some(did.to_string()))],
            )
        } else {
            (
                r#"SELECT
                    COALESCE(SUM(storage_size), 0) as total_size,
                    COALESCE(SUM(CASE WHEN item_type = 'source' THEN storage_size ELSE 0 END), 0) as source_size,
                    COALESCE(SUM(CASE WHEN item_type = 'release' THEN storage_size ELSE 0 END), 0) as release_size,
                    COUNT(CASE WHEN item_type = 'source' THEN 1 END) as source_count,
                    COUNT(CASE WHEN item_type = 'release' THEN 1 END) as release_count
                FROM sync_items"#,
                vec![],
            )
        };
        let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, sql, params);
        let row = BreakdownResult::find_by_statement(stmt)
            .one(&self.db)
            .await?
            .ok_or_else(|| {
                DbError::NotFound("storage breakdown query returned no rows".to_string())
            })?;
        Ok(StorageBreakdown {
            total_size: row.total_size,
            source_size: row.source_size,
            release_size: row.release_size,
            source_count: row.source_count,
            release_count: row.release_count,
        })
    }

    async fn get_storage_breakdown_by_dock(
        &self,
        dock_id: Option<&str>,
    ) -> Result<Vec<DockStorageBreakdown>, DbError> {
        let (sql, params): (&str, Vec<Value>) = if let Some(did) = dock_id {
            (
                r#"SELECT d.id as dock_id, d.name as dock_name,
                       COALESCE(SUM(si.storage_size), 0) as total_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'source' THEN si.storage_size ELSE 0 END), 0) as source_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'release' THEN si.storage_size ELSE 0 END), 0) as release_size,
                       COUNT(CASE WHEN si.item_type = 'source' THEN 1 END) as source_count,
                       COUNT(CASE WHEN si.item_type = 'release' THEN 1 END) as release_count
                FROM docks d
                LEFT JOIN sync_items si ON si.dock_id = d.id
                WHERE d.id = ?
                GROUP BY d.id, d.name"#,
                vec![Value::String(Some(did.to_string()))],
            )
        } else {
            (
                r#"SELECT d.id as dock_id, d.name as dock_name,
                       COALESCE(SUM(si.storage_size), 0) as total_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'source' THEN si.storage_size ELSE 0 END), 0) as source_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'release' THEN si.storage_size ELSE 0 END), 0) as release_size,
                       COUNT(CASE WHEN si.item_type = 'source' THEN 1 END) as source_count,
                       COUNT(CASE WHEN si.item_type = 'release' THEN 1 END) as release_count
                FROM docks d
                LEFT JOIN sync_items si ON si.dock_id = d.id
                GROUP BY d.id, d.name"#,
                vec![],
            )
        };
        let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, sql, params);
        let rows = DockBreakdownResult::find_by_statement(stmt)
            .all(&self.db)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| DockStorageBreakdown {
                dock_id: r.dock_id,
                dock_name: r.dock_name,
                total_size: r.total_size,
                source_size: r.source_size,
                release_size: r.release_size,
                source_count: r.source_count,
                release_count: r.release_count,
            })
            .collect())
    }

    async fn get_storage_breakdown_by_repo(
        &self,
        dock_id: Option<&str>,
    ) -> Result<Vec<RepoStorageBreakdown>, DbError> {
        let (sql, params): (&str, Vec<Value>) = if let Some(did) = dock_id {
            (
                r#"SELECT r.id as repo_id, r.owner as repo_owner, r.repo as repo_name,
                       COALESCE(SUM(si.storage_size), 0) as total_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'source' THEN si.storage_size ELSE 0 END), 0) as source_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'release' THEN si.storage_size ELSE 0 END), 0) as release_size,
                       COUNT(CASE WHEN si.item_type = 'source' THEN 1 END) as source_count,
                       COUNT(CASE WHEN si.item_type = 'release' THEN 1 END) as release_count
                FROM git_repositories r
                LEFT JOIN sync_items si ON si.repo_id = r.id AND si.dock_id = ?
                GROUP BY r.id, r.owner, r.repo"#,
                vec![Value::String(Some(did.to_string()))],
            )
        } else {
            (
                r#"SELECT r.id as repo_id, r.owner as repo_owner, r.repo as repo_name,
                       COALESCE(SUM(si.storage_size), 0) as total_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'source' THEN si.storage_size ELSE 0 END), 0) as source_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'release' THEN si.storage_size ELSE 0 END), 0) as release_size,
                       COUNT(CASE WHEN si.item_type = 'source' THEN 1 END) as source_count,
                       COUNT(CASE WHEN si.item_type = 'release' THEN 1 END) as release_count
                FROM git_repositories r
                LEFT JOIN sync_items si ON si.repo_id = r.id
                GROUP BY r.id, r.owner, r.repo"#,
                vec![],
            )
        };
        let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, sql, params);
        let rows = RepoBreakdownResult::find_by_statement(stmt)
            .all(&self.db)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| RepoStorageBreakdown {
                repo_id: r.repo_id,
                repo_owner: r.repo_owner,
                repo_name: r.repo_name,
                total_size: r.total_size,
                source_size: r.source_size,
                release_size: r.release_size,
                source_count: r.source_count,
                release_count: r.release_count,
            })
            .collect())
    }

    async fn get_storage_breakdown_by_dock_repo(
        &self,
        dock_id: Option<&str>,
    ) -> Result<Vec<DockRepoStorageBreakdown>, DbError> {
        let (sql, params): (&str, Vec<Value>) = if let Some(did) = dock_id {
            (
                r#"SELECT d.id as dock_id, d.name as dock_name,
                       r.id as repo_id, r.owner as repo_owner, r.repo as repo_name,
                       COALESCE(SUM(si.storage_size), 0) as total_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'source' THEN si.storage_size ELSE 0 END), 0) as source_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'release' THEN si.storage_size ELSE 0 END), 0) as release_size
                FROM sync_items si
                JOIN docks d ON si.dock_id = d.id
                JOIN git_repositories r ON si.repo_id = r.id
                WHERE si.dock_id = ?
                GROUP BY d.id, d.name, r.id, r.owner, r.repo"#,
                vec![Value::String(Some(did.to_string()))],
            )
        } else {
            (
                r#"SELECT d.id as dock_id, d.name as dock_name,
                       r.id as repo_id, r.owner as repo_owner, r.repo as repo_name,
                       COALESCE(SUM(si.storage_size), 0) as total_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'source' THEN si.storage_size ELSE 0 END), 0) as source_size,
                       COALESCE(SUM(CASE WHEN si.item_type = 'release' THEN si.storage_size ELSE 0 END), 0) as release_size
                FROM sync_items si
                JOIN docks d ON si.dock_id = d.id
                JOIN git_repositories r ON si.repo_id = r.id
                GROUP BY d.id, d.name, r.id, r.owner, r.repo"#,
                vec![],
            )
        };
        let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, sql, params);
        let rows = DockRepoBreakdownResult::find_by_statement(stmt)
            .all(&self.db)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| DockRepoStorageBreakdown {
                dock_id: r.dock_id,
                dock_name: r.dock_name,
                repo_id: r.repo_id,
                repo_owner: r.repo_owner,
                repo_name: r.repo_name,
                total_size: r.total_size,
                source_size: r.source_size,
                release_size: r.release_size,
            })
            .collect())
    }

    async fn get_storage_by_platform(
        &self,
        dock_id: Option<&str>,
    ) -> Result<Vec<PlatformStorageBreakdown>, DbError> {
        let (sql, params): (&str, Vec<Value>) = if let Some(did) = dock_id {
            (
                r#"SELECT
                    COALESCE(NULLIF(r.platform, ''), 'unknown') as platform,
                    COALESCE(SUM(si.storage_size), 0) as total_size,
                    COALESCE(SUM(CASE WHEN si.item_type = 'source' THEN si.storage_size ELSE 0 END), 0) as source_size,
                    COALESCE(SUM(CASE WHEN si.item_type = 'release' THEN si.storage_size ELSE 0 END), 0) as release_size,
                    COUNT(CASE WHEN si.item_type = 'source' THEN 1 END) as source_count,
                    COUNT(CASE WHEN si.item_type = 'release' THEN 1 END) as release_count,
                    COUNT(DISTINCT si.repo_id) as repo_count
                FROM sync_items si
                JOIN git_repositories r ON si.repo_id = r.id
                WHERE si.dock_id = ?
                GROUP BY COALESCE(NULLIF(r.platform, ''), 'unknown')"#,
                vec![Value::String(Some(did.to_string()))],
            )
        } else {
            (
                r#"SELECT
                    COALESCE(NULLIF(r.platform, ''), 'unknown') as platform,
                    COALESCE(SUM(si.storage_size), 0) as total_size,
                    COALESCE(SUM(CASE WHEN si.item_type = 'source' THEN si.storage_size ELSE 0 END), 0) as source_size,
                    COALESCE(SUM(CASE WHEN si.item_type = 'release' THEN si.storage_size ELSE 0 END), 0) as release_size,
                    COUNT(CASE WHEN si.item_type = 'source' THEN 1 END) as source_count,
                    COUNT(CASE WHEN si.item_type = 'release' THEN 1 END) as release_count,
                    COUNT(DISTINCT si.repo_id) as repo_count
                FROM sync_items si
                JOIN git_repositories r ON si.repo_id = r.id
                GROUP BY COALESCE(NULLIF(r.platform, ''), 'unknown')"#,
                vec![],
            )
        };
        let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, sql, params);
        let rows = PlatformBreakdownResult::find_by_statement(stmt)
            .all(&self.db)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| PlatformStorageBreakdown {
                platform: r.platform,
                total_size: r.total_size,
                source_size: r.source_size,
                release_size: r.release_size,
                source_count: r.source_count,
                release_count: r.release_count,
                repo_count: r.repo_count,
            })
            .collect())
    }

    async fn get_storage_top_repos(
        &self,
        dock_id: Option<&str>,
        limit: u32,
    ) -> Result<Vec<TopRepoStorageBreakdown>, DbError> {
        let (sql, params): (&str, Vec<Value>) = if let Some(did) = dock_id {
            (
                r#"SELECT
                    r.id as repo_id,
                    r.repo as repo_name,
                    r.owner as repo_owner,
                    d.id as dock_id,
                    d.name as dock_name,
                    COALESCE(NULLIF(r.platform, ''), 'unknown') as platform,
                    COALESCE(SUM(si.storage_size), 0) as storage_size,
                    COUNT(si.id) as sync_items_count,
                    COUNT(CASE WHEN si.item_type = 'source' THEN 1 END) as source_count,
                    COUNT(CASE WHEN si.item_type = 'release' THEN 1 END) as release_count
                FROM sync_items si
                JOIN git_repositories r ON si.repo_id = r.id
                JOIN docks d ON si.dock_id = d.id
                WHERE si.dock_id = ?
                GROUP BY r.id, r.repo, r.owner, d.id, d.name, r.platform
                ORDER BY storage_size DESC
                LIMIT ?"#,
                vec![
                    Value::String(Some(did.to_string())),
                    Value::Int(Some(limit as i32)),
                ],
            )
        } else {
            (
                r#"SELECT
                    r.id as repo_id,
                    r.repo as repo_name,
                    r.owner as repo_owner,
                    d.id as dock_id,
                    d.name as dock_name,
                    COALESCE(NULLIF(r.platform, ''), 'unknown') as platform,
                    COALESCE(SUM(si.storage_size), 0) as storage_size,
                    COUNT(si.id) as sync_items_count,
                    COUNT(CASE WHEN si.item_type = 'source' THEN 1 END) as source_count,
                    COUNT(CASE WHEN si.item_type = 'release' THEN 1 END) as release_count
                FROM sync_items si
                JOIN git_repositories r ON si.repo_id = r.id
                JOIN docks d ON si.dock_id = d.id
                GROUP BY r.id, r.repo, r.owner, d.id, d.name, r.platform
                ORDER BY storage_size DESC
                LIMIT ?"#,
                vec![Value::Int(Some(limit as i32))],
            )
        };
        let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, sql, params);
        let rows = TopRepoResult::find_by_statement(stmt).all(&self.db).await?;
        Ok(rows
            .into_iter()
            .map(|r| TopRepoStorageBreakdown {
                repo_id: r.repo_id,
                repo_name: r.repo_name,
                repo_owner: r.repo_owner,
                dock_id: r.dock_id,
                dock_name: r.dock_name,
                platform: r.platform,
                storage_size: r.storage_size,
                sync_items_count: r.sync_items_count,
                source_count: r.source_count,
                release_count: r.release_count,
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migration::Migrator;
    use crate::models::compute_aggregated_status;
    use sea_orm_migration::MigratorTrait;

    async fn setup_test_db() -> DatabaseConnection {
        let db = Database::connect("sqlite::memory:").await.unwrap();
        Migrator::up(&db, None).await.unwrap();
        db
    }

    fn make_new_item() -> NewSyncItem {
        NewSyncItem {
            repo_id: "repo-1".to_string(),
            dock_id: "dock-1".to_string(),
            item_type: "source".to_string(),
            branch: "main".to_string(),
            source_path: "path".to_string(),
            mirror: true,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            sync_timeout_seconds: None,
            dirty: false,
            dirty_old_path: None,
        }
    }

    #[tokio::test]
    async fn test_storage_size_field_default() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);
        let item = repo.create(make_new_item()).await.unwrap();
        assert_eq!(item.storage_size, 0);
    }

    #[tokio::test]
    async fn test_update_status_with_storage_size() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);
        let item = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&item.id, "success", Some("abc123"), Some(1024))
            .await
            .unwrap();
        let updated = repo.get(&item.id).await.unwrap().unwrap();
        assert_eq!(updated.storage_size, 1024);
    }

    #[tokio::test]
    async fn test_update_status_without_storage_size() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);
        let item = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&item.id, "success", Some("abc123"), None)
            .await
            .unwrap();
        let updated = repo.get(&item.id).await.unwrap().unwrap();
        assert_eq!(updated.storage_size, 0);
    }

    #[tokio::test]
    async fn test_get_dock_sizes() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);

        let mut item1 = make_new_item();
        item1.repo_id = "repo-1".to_string();
        let created1 = repo.create(item1).await.unwrap();
        repo.update_status(&created1.id, "success", None, Some(100))
            .await
            .unwrap();

        let mut item2 = make_new_item();
        item2.repo_id = "repo-2".to_string();
        let created2 = repo.create(item2).await.unwrap();
        repo.update_status(&created2.id, "success", None, Some(200))
            .await
            .unwrap();

        let sizes = repo.get_dock_sizes().await.unwrap();
        assert_eq!(sizes.get("dock-1"), Some(&300));
    }

    #[tokio::test]
    async fn test_get_repo_sizes() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);

        let created = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&created.id, "success", None, Some(500))
            .await
            .unwrap();

        let sizes = repo.get_repo_sizes().await.unwrap();
        assert_eq!(sizes.get("repo-1"), Some(&500));
    }

    #[tokio::test]
    async fn test_get_storage_breakdown() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);

        let created = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&created.id, "success", None, Some(1000))
            .await
            .unwrap();

        let breakdown = repo.get_storage_breakdown(Some("dock-1")).await.unwrap();
        assert_eq!(breakdown.total_size, 1000);
        assert_eq!(breakdown.source_size, 1000);
        assert_eq!(breakdown.release_size, 0);
        assert_eq!(breakdown.source_count, 1);
        assert_eq!(breakdown.release_count, 0);
    }

    #[tokio::test]
    async fn test_get_storage_breakdown_all() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);

        let created = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&created.id, "success", None, Some(1000))
            .await
            .unwrap();

        let breakdown = repo.get_storage_breakdown(None).await.unwrap();
        assert_eq!(breakdown.total_size, 1000);
        assert_eq!(breakdown.source_count, 1);
    }

    #[tokio::test]
    async fn test_item_filter_size_fields() {
        let filter = ItemFilter {
            dock_id: None,
            repo_id: None,
            status: None,
            sort_by: Some("size".to_string()),
            sort_order: Some("desc".to_string()),
            size_min: Some(100),
            size_max: Some(1000),
        };
        assert_eq!(filter.sort_by.as_deref(), Some("size"));
        assert_eq!(filter.size_min, Some(100));
    }

    #[test]
    fn test_storage_breakdown_derives() {
        let b = StorageBreakdown {
            total_size: 0,
            source_size: 0,
            release_size: 0,
            source_count: 0,
            release_count: 0,
        };
        let _ = serde_json::to_string(&b).unwrap();
    }

    use crate::db::entity::git_repository;

    async fn insert_test_dock(db: &DatabaseConnection, id: &str, name: &str) {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = dock::ActiveModel {
            id: Set(id.to_string()),
            name: Set(name.to_string()),
            root_path: Set(format!("/tmp/{}", id)),
            naming_strategy: Set("{owner}/{repo}".to_string()),
            default_proxy: Set(None),
            default_sync_frequency: Set(None),
            scheduler_enabled: Set(true),
            path_size: Set(None),
            path_files_count: Set(None),
            group_name: Set(None),
            migration_state: Set("idle".to_string()),
            sort_order: Set(None),
            created_at: Set(now),
        };
        dock::Entity::insert(active).exec(db).await.unwrap();
    }

    async fn insert_test_repo(db: &DatabaseConnection, id: &str, owner: &str, repo: &str) {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let repo_url = format!("https://github.com/{}/{}", owner, repo);
        let active = git_repository::ActiveModel {
            id: Set(id.to_string()),
            url: Set(repo_url.clone()),
            protocol: Set("https".to_string()),
            platform: Set(crate::platform::detection::detect_platform(&repo_url, &[])
                .unwrap_or_else(|_| "unknown".to_string())),
            owner: Set(owner.to_string()),
            repo: Set(repo.to_string()),
            repo_created_at: Set(None),
            repo_updated_at: Set(None),
            created_at: Set(now),
            license: Set(None),
            description: Set(None),
            default_branch: Set(None),
        };
        git_repository::Entity::insert(active)
            .exec(db)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn test_get_storage_breakdown_by_dock() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db.clone());

        insert_test_dock(&db, "dock-1", "Dock One").await;

        let created1 = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&created1.id, "success", None, Some(1000))
            .await
            .unwrap();

        let mut item2 = make_new_item();
        item2.item_type = "release".to_string();
        let created2 = repo.create(item2).await.unwrap();
        repo.update_status(&created2.id, "success", None, Some(2000))
            .await
            .unwrap();

        let breakdowns = repo.get_storage_breakdown_by_dock(None).await.unwrap();
        assert_eq!(breakdowns.len(), 1);
        assert_eq!(breakdowns[0].dock_id, "dock-1");
        assert_eq!(breakdowns[0].dock_name, "Dock One");
        assert_eq!(breakdowns[0].total_size, 3000);
        assert_eq!(breakdowns[0].source_size, 1000);
        assert_eq!(breakdowns[0].release_size, 2000);
        assert_eq!(breakdowns[0].source_count, 1);
        assert_eq!(breakdowns[0].release_count, 1);
    }

    #[tokio::test]
    async fn test_get_storage_breakdown_by_dock_with_filter() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db.clone());

        insert_test_dock(&db, "dock-1", "Dock One").await;
        insert_test_dock(&db, "dock-2", "Dock Two").await;

        let created1 = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&created1.id, "success", None, Some(1000))
            .await
            .unwrap();

        let mut item2 = make_new_item();
        item2.dock_id = "dock-2".to_string();
        let created2 = repo.create(item2).await.unwrap();
        repo.update_status(&created2.id, "success", None, Some(2000))
            .await
            .unwrap();

        let breakdowns = repo
            .get_storage_breakdown_by_dock(Some("dock-1"))
            .await
            .unwrap();
        assert_eq!(breakdowns.len(), 1);
        assert_eq!(breakdowns[0].dock_id, "dock-1");
        assert_eq!(breakdowns[0].total_size, 1000);
    }

    #[tokio::test]
    async fn test_get_storage_breakdown_by_repo() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db.clone());

        insert_test_repo(&db, "repo-1", "owner1", "repo1").await;

        let created1 = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&created1.id, "success", None, Some(500))
            .await
            .unwrap();

        let mut item2 = make_new_item();
        item2.item_type = "release".to_string();
        let created2 = repo.create(item2).await.unwrap();
        repo.update_status(&created2.id, "success", None, Some(1500))
            .await
            .unwrap();

        let breakdowns = repo.get_storage_breakdown_by_repo(None).await.unwrap();
        assert_eq!(breakdowns.len(), 1);
        assert_eq!(breakdowns[0].repo_id, "repo-1");
        assert_eq!(breakdowns[0].repo_owner, "owner1");
        assert_eq!(breakdowns[0].repo_name, "repo1");
        assert_eq!(breakdowns[0].total_size, 2000);
        assert_eq!(breakdowns[0].source_size, 500);
        assert_eq!(breakdowns[0].release_size, 1500);
        assert_eq!(breakdowns[0].source_count, 1);
        assert_eq!(breakdowns[0].release_count, 1);
    }

    #[tokio::test]
    async fn test_get_storage_breakdown_by_dock_repo() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db.clone());

        insert_test_dock(&db, "dock-1", "Dock One").await;
        insert_test_repo(&db, "repo-1", "owner1", "repo1").await;

        let created1 = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&created1.id, "success", None, Some(800))
            .await
            .unwrap();

        let mut item2 = make_new_item();
        item2.item_type = "release".to_string();
        let created2 = repo.create(item2).await.unwrap();
        repo.update_status(&created2.id, "success", None, Some(1200))
            .await
            .unwrap();

        let breakdowns = repo.get_storage_breakdown_by_dock_repo(None).await.unwrap();
        assert_eq!(breakdowns.len(), 1);
        assert_eq!(breakdowns[0].dock_id, "dock-1");
        assert_eq!(breakdowns[0].dock_name, "Dock One");
        assert_eq!(breakdowns[0].repo_id, "repo-1");
        assert_eq!(breakdowns[0].repo_owner, "owner1");
        assert_eq!(breakdowns[0].repo_name, "repo1");
        assert_eq!(breakdowns[0].total_size, 2000);
        assert_eq!(breakdowns[0].source_size, 800);
        assert_eq!(breakdowns[0].release_size, 1200);
    }

    #[tokio::test]
    async fn test_get_storage_breakdown_by_dock_repo_with_filter() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db.clone());

        insert_test_dock(&db, "dock-1", "Dock One").await;
        insert_test_dock(&db, "dock-2", "Dock Two").await;
        insert_test_repo(&db, "repo-1", "owner1", "repo1").await;

        let created1 = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&created1.id, "success", None, Some(800))
            .await
            .unwrap();

        let mut item2 = make_new_item();
        item2.dock_id = "dock-2".to_string();
        let created2 = repo.create(item2).await.unwrap();
        repo.update_status(&created2.id, "success", None, Some(300))
            .await
            .unwrap();

        let breakdowns = repo
            .get_storage_breakdown_by_dock_repo(Some("dock-1"))
            .await
            .unwrap();
        assert_eq!(breakdowns.len(), 1);
        assert_eq!(breakdowns[0].dock_id, "dock-1");
        assert_eq!(breakdowns[0].total_size, 800);
    }

    #[tokio::test]
    async fn test_paused_default_false() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);
        let item = repo.create(make_new_item()).await.unwrap();
        assert!(!item.paused);
    }

    #[tokio::test]
    async fn test_paused_update_to_true() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);
        let item = repo.create(make_new_item()).await.unwrap();
        let patch = ItemPatch {
            mirror: None,
            proxy: None,
            exclude_patterns: None,
            branch: None,
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            sync_timeout_seconds: None,
            paused: Some(true),
            priority: None,
        };
        let updated = repo.update(&item.id, patch).await.unwrap();
        assert!(updated.paused);
    }

    #[tokio::test]
    async fn test_list_with_frequency_excludes_paused() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db.clone());

        insert_test_dock(&db, "dock-1", "Dock One").await;

        let mut item1 = make_new_item();
        item1.sync_frequency = Some("0 * * * *".to_string());
        let created1 = repo.create(item1).await.unwrap();

        let mut item2 = make_new_item();
        item2.sync_frequency = Some("0 * * * *".to_string());
        let created2 = repo.create(item2).await.unwrap();

        let patch = ItemPatch {
            mirror: None,
            proxy: None,
            exclude_patterns: None,
            branch: None,
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            sync_timeout_seconds: None,
            paused: Some(true),
            priority: None,
        };
        repo.update(&created2.id, patch).await.unwrap();

        let items = repo.list_with_frequency().await.unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, created1.id);
        assert!(!items[0].paused);
    }

    #[tokio::test]
    async fn test_list_with_frequency_excludes_manual_items() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db.clone());

        insert_test_dock(&db, "dock-1", "Dock One").await;

        // Manual (null) frequency: never handed to the scheduler.
        let created_manual = repo.create(make_new_item()).await.unwrap();

        // Empty-string frequency: stored legacy form, still manual.
        let mut item_empty = make_new_item();
        item_empty.sync_frequency = Some(String::new());
        let created_empty = repo.create(item_empty).await.unwrap();

        let mut item_scheduled = make_new_item();
        item_scheduled.sync_frequency = Some("1d".to_string());
        let created_scheduled = repo.create(item_scheduled).await.unwrap();

        let items = repo.list_with_frequency().await.unwrap();
        assert_eq!(
            items.len(),
            1,
            "only the non-empty frequency item is scheduled"
        );
        assert_eq!(items[0].id, created_scheduled.id);
        assert_ne!(items[0].id, created_manual.id);
        assert_ne!(items[0].id, created_empty.id);
    }

    #[test]
    fn test_compute_aggregated_status_empty() {
        let statuses: Vec<Option<String>> = vec![];
        assert_eq!(compute_aggregated_status(&statuses), "not_synced");
    }

    #[test]
    fn test_compute_aggregated_status_all_success() {
        let statuses = vec![Some("success".to_string()), Some("success".to_string())];
        assert_eq!(compute_aggregated_status(&statuses), "synced");
    }

    #[test]
    fn test_compute_aggregated_status_any_failed() {
        let statuses = vec![Some("success".to_string()), Some("failed".to_string())];
        assert_eq!(compute_aggregated_status(&statuses), "failed");
    }

    #[test]
    fn test_compute_aggregated_status_mixed() {
        let statuses = vec![Some("success".to_string()), Some("running".to_string())];
        assert_eq!(compute_aggregated_status(&statuses), "partial");
    }

    #[tokio::test]
    async fn test_get_repo_summaries() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db.clone());

        insert_test_dock(&db, "dock-1", "Dock One").await;

        let created1 = repo.create(make_new_item()).await.unwrap();
        repo.update_status(&created1.id, "success", None, Some(500))
            .await
            .unwrap();

        let mut item2 = make_new_item();
        item2.item_type = "release".to_string();
        let created2 = repo.create(item2).await.unwrap();
        repo.update_status(&created2.id, "failed", None, Some(300))
            .await
            .unwrap();

        let summaries = repo.get_repo_summaries().await.unwrap();
        let s = summaries.get("repo-1").expect("repo-1 should exist");
        assert_eq!(s.sync_item_count, 2);
        assert_eq!(s.total_size, 800);
        assert!(s.dock_names.contains(&"Dock One".to_string()));
        assert!(!s.has_dirty_items);
        assert_eq!(s.item_statuses.len(), 2);
        assert_eq!(compute_aggregated_status(&s.item_statuses), "failed");
    }

    #[tokio::test]
    async fn test_get_repo_summaries_dirty() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db.clone());

        insert_test_dock(&db, "dock-1", "Dock One").await;

        let created = repo.create(make_new_item()).await.unwrap();
        repo.mark_dirty(&created.id, Some("/old/path".to_string()))
            .await
            .unwrap();

        let summaries = repo.get_repo_summaries().await.unwrap();
        let s = summaries.get("repo-1").expect("repo-1 should exist");
        assert!(s.has_dirty_items);
    }

    #[tokio::test]
    async fn test_get_repo_summaries_empty() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);

        let summaries = repo.get_repo_summaries().await.unwrap();
        assert!(summaries.is_empty());
    }

    #[tokio::test]
    async fn test_delete_by_repo() {
        let db = setup_test_db().await;
        let repo = SyncItemRepo::new(db);

        let mut item1 = make_new_item();
        item1.repo_id = "repo-a".to_string();
        repo.create(item1).await.unwrap();

        let mut item2 = make_new_item();
        item2.repo_id = "repo-a".to_string();
        repo.create(item2).await.unwrap();

        let mut item3 = make_new_item();
        item3.repo_id = "repo-b".to_string();
        repo.create(item3).await.unwrap();

        let deleted = repo.delete_by_repo("repo-a").await.unwrap();
        assert_eq!(deleted, 2);

        let remaining_repo_a = repo
            .list(ItemFilter {
                repo_id: Some("repo-a".to_string()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert!(remaining_repo_a.is_empty());

        let remaining_repo_b = repo
            .list(ItemFilter {
                repo_id: Some("repo-b".to_string()),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(remaining_repo_b.len(), 1);
    }
}
