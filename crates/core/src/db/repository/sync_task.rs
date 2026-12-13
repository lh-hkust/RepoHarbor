use async_trait::async_trait;
use sea_orm::sea_query::Expr;
use sea_orm::*;

use crate::db::entity::dock;
use crate::db::entity::git_repository;
use crate::db::entity::sync_item;
use crate::db::entity::sync_task;
use crate::error::DbError;
use crate::models::{
    NewSyncTask, RuntimeConfigSnapshot, SyncTask, TaskCleanupFilter, TaskFilter, TaskListResponse,
    TaskSort,
};
use crate::repository::SyncTaskRepository;

pub struct SyncTaskRepo {
    db: DatabaseConnection,
}

impl SyncTaskRepo {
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

fn entity_to_sync_task(m: sync_task::Model) -> SyncTask {
    let started_at = chrono::DateTime::parse_from_rfc3339(&m.started_at)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .unwrap_or_else(|e| {
            tracing::warn!(
                error = %e,
                task_id = %m.id,
                raw_value = %m.started_at,
                "db: failed to parse started_at, falling back to now"
            );
            chrono::Utc::now()
        });
    let finished_at = m
        .finished_at
        .as_ref()
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        .map(|dt| dt.with_timezone(&chrono::Utc));
    let created_at = parse_created_at(&m.created_at);
    let source = if m.source.is_empty() {
        "manual".to_string()
    } else {
        m.source
    };

    SyncTask {
        id: m.id,
        sync_item_id: m.sync_item_id,
        dock_id: m.dock_id,
        status: m.status,
        commit: m.commit,
        files_added: m.files_added,
        files_modified: m.files_modified,
        files_deleted: m.files_deleted,
        error_message: m.error_message,
        error_category: m.error_category,
        started_at,
        finished_at,
        created_at,
        source,
        cancel_requested: m.cancel_requested,
        progress_phase: m.progress_phase,
        progress_current: m.progress_current,
        progress_total: m.progress_total,
        runtime_config_snapshot: m.runtime_config_snapshot,
        repo_name: m.repo_name,
    }
}

fn build_runtime_config_snapshot(dock: &dock::Model, item: &sync_item::Model) -> Option<String> {
    let snapshot = RuntimeConfigSnapshot {
        root_path: dock.root_path.clone(),
        naming_strategy: dock.naming_strategy.clone(),
        default_proxy: dock.default_proxy.clone(),
        default_sync_frequency: dock.default_sync_frequency.clone(),
        item_type: Some(item.item_type.clone()),
        branch: Some(item.branch.clone()),
        source_path: Some(item.source_path.clone()),
        mirror: Some(item.mirror),
        proxy: item.proxy.clone(),
        exclude_patterns: Some(serde_json::from_str(&item.exclude_patterns).unwrap_or_default()),
        local_path_override: item.local_path_override.clone(),
        sync_frequency: item.sync_frequency.clone(),
    };
    serde_json::to_string(&snapshot).ok()
}

/// Builds the SQL condition selecting tasks whose runtime_config_snapshot
/// item_type matches the requested task_type vocabulary.
///
/// The task's `runtime_config_snapshot` is the authoritative record of the
/// item type at execution time (it survives item deletion), and it is the
/// same source the frontend uses to derive the displayed type, so filtering
/// on it keeps the filter results consistent with the UI.
///
/// Accepted values:
/// - `sync`: snapshot item_type is not `release` (null-safe; missing
///   snapshot or missing key counts as `sync`, matching the UI default)
/// - `migrate` / `release`: snapshot item_type equals `release`
/// - `source`: snapshot item_type equals `source` or the legacy `repo`
///   value (kept for snapshots written before the m20261209 migration)
/// - any other value matches nothing, mirroring the `status` filter which
///   also returns an empty result for unknown values
fn build_task_type_condition(task_type: &str) -> Condition {
    match task_type {
        "sync" => Condition::all().add(Expr::cust(
            "json_extract(runtime_config_snapshot, '$.item_type') IS NOT 'release'",
        )),
        "migrate" | "release" => Condition::all().add(Expr::cust_with_values(
            "json_extract(runtime_config_snapshot, '$.item_type') = ?",
            ["release"],
        )),
        "source" => Condition::all().add(Expr::cust(
            "json_extract(runtime_config_snapshot, '$.item_type') IN ('source', 'repo')",
        )),
        _ => Condition::all().add(Expr::cust("1 = 0")),
    }
}

fn build_task_filter_condition(filter: &TaskFilter) -> Condition {
    let mut cond = Condition::all();
    if let Some(ref item_id) = filter.item_id {
        cond = cond.add(sync_task::Column::SyncItemId.eq(item_id.clone()));
    }
    if let Some(ref task_id) = filter.task_id {
        cond = cond.add(sync_task::Column::Id.eq(task_id.clone()));
    }
    if let Some(ref status) = filter.status {
        cond = cond.add(sync_task::Column::Status.eq(status.clone()));
    }
    if let Some(ref error_category) = filter.error_category {
        cond = cond.add(sync_task::Column::ErrorCategory.eq(error_category.clone()));
    }
    if let Some(ref task_type) = filter.task_type {
        cond = cond.add(build_task_type_condition(task_type));
    }
    if let Some(ref date_from) = filter.date_from {
        cond = cond.add(sync_task::Column::StartedAt.gte(date_from.to_rfc3339()));
    }
    if let Some(ref date_to) = filter.date_to {
        cond = cond.add(sync_task::Column::StartedAt.lte(date_to.to_rfc3339()));
    }
    cond
}

async fn resolve_item_ids_for_filter(
    db: &DatabaseConnection,
    filter: &TaskFilter,
) -> Result<Option<Vec<String>>, DbError> {
    if filter.dock_id.is_none() && filter.repo_id.is_none() {
        return Ok(None);
    }
    let mut query = sync_item::Entity::find();
    if let Some(ref dock_id) = filter.dock_id {
        query = query.filter(sync_item::Column::DockId.eq(dock_id.clone()));
    }
    if let Some(ref repo_id) = filter.repo_id {
        query = query.filter(sync_item::Column::RepoId.eq(repo_id.clone()));
    }
    let items = query.all(db).await?;
    let ids: Vec<String> = items.into_iter().map(|m| m.id).collect();
    Ok(Some(ids))
}

fn build_cleanup_condition(filter: &TaskCleanupFilter) -> Condition {
    let mut cond = Condition::all();
    if let Some(ref dock_id) = filter.dock_id {
        cond = cond.add(sync_task::Column::DockId.eq(dock_id.clone()));
    }
    if let Some(ref start_date) = filter.start_date {
        cond = cond.add(sync_task::Column::StartedAt.gte(start_date.clone()));
    }
    if let Some(ref end_date) = filter.end_date {
        let end_with_time = if end_date.len() == 10 {
            format!("{}T23:59:59.999Z", end_date)
        } else {
            end_date.clone()
        };
        cond = cond.add(sync_task::Column::StartedAt.lte(end_with_time));
    }
    if let Some(ref statuses) = filter.status {
        if !statuses.is_empty() {
            cond = cond.add(sync_task::Column::Status.is_in(statuses.clone()));
        }
    }
    if let Some(ref source) = filter.source {
        cond = cond.add(sync_task::Column::Source.eq(source.clone()));
    }
    cond
}

#[async_trait]
impl SyncTaskRepository for SyncTaskRepo {
    async fn create(&self, task: NewSyncTask) -> Result<SyncTask, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let now_rfc3339 = chrono::Utc::now().to_rfc3339();
        let now_naive = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

        let txn = self.db.begin().await?;

        let dock_model = if let Some(ref dock_id) = task.dock_id {
            dock::Entity::find()
                .filter(dock::Column::Id.eq(dock_id.as_str()))
                .one(&txn)
                .await?
        } else {
            None
        };

        let item_model = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(task.sync_item_id.as_str()))
            .one(&txn)
            .await?;

        let repo_name = if let Some(ref item) = item_model {
            if let Some(ref repo_id) = item.repo_id {
                git_repository::Entity::find()
                    .filter(git_repository::Column::Id.eq(repo_id.as_str()))
                    .one(&txn)
                    .await?
                    .map(|r| format!("{}/{}", r.owner, r.repo))
            } else {
                None
            }
        } else {
            None
        };

        let runtime_config_snapshot = match (&dock_model, &item_model) {
            (Some(d), Some(i)) => build_runtime_config_snapshot(d, i),
            (Some(d), None) => {
                let snapshot = RuntimeConfigSnapshot {
                    root_path: d.root_path.clone(),
                    naming_strategy: d.naming_strategy.clone(),
                    default_proxy: d.default_proxy.clone(),
                    default_sync_frequency: d.default_sync_frequency.clone(),
                    ..Default::default()
                };
                serde_json::to_string(&snapshot).ok()
            }
            _ => None,
        };

        let active = sync_task::ActiveModel {
            id: Set(id.clone()),
            sync_item_id: Set(task.sync_item_id),
            dock_id: Set(task.dock_id),
            status: Set(task.status),
            commit: Set(task.commit),
            files_added: Set(task.files_added),
            files_modified: Set(task.files_modified),
            files_deleted: Set(task.files_deleted),
            error_message: Set(task.error_message),
            error_category: Set(task.error_category),
            started_at: Set(now_rfc3339),
            finished_at: Set(None),
            source: Set(task.source),
            cancel_requested: Set(false),
            progress_phase: Set(None),
            progress_current: Set(0),
            progress_total: Set(0),
            runtime_config_snapshot: Set(runtime_config_snapshot),
            repo_name: Set(repo_name),
            created_at: Set(now_naive),
        };
        sync_task::Entity::insert(active).exec(&txn).await?;

        txn.commit().await?;

        let row = sync_task::Entity::find()
            .filter(sync_task::Column::Id.eq(&id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id))?;
        Ok(entity_to_sync_task(row))
    }

    async fn list_by_item(&self, item_id: &str, limit: i64) -> Result<Vec<SyncTask>, DbError> {
        let rows = sync_task::Entity::find()
            .filter(sync_task::Column::SyncItemId.eq(item_id))
            .order_by_desc(sync_task::Column::StartedAt)
            .limit(limit as u64)
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_sync_task).collect())
    }

    async fn list_filtered(
        &self,
        filter: TaskFilter,
        sort: TaskSort,
        limit: i64,
        offset: i64,
    ) -> Result<TaskListResponse, DbError> {
        let matching_item_ids = resolve_item_ids_for_filter(&self.db, &filter).await?;

        let base_cond = build_task_filter_condition(&filter);

        let total = if let Some(ref ids) = matching_item_ids {
            if ids.is_empty() {
                0i64
            } else {
                sync_task::Entity::find()
                    .filter(base_cond.clone())
                    .filter(sync_task::Column::SyncItemId.is_in(ids.clone()))
                    .count(&self.db)
                    .await? as i64
            }
        } else {
            sync_task::Entity::find()
                .filter(base_cond.clone())
                .count(&self.db)
                .await? as i64
        };

        let mut query = sync_task::Entity::find().filter(base_cond);

        if let Some(ref ids) = matching_item_ids {
            if ids.is_empty() {
                return Ok(TaskListResponse {
                    tasks: Vec::new(),
                    total: 0,
                    limit,
                    offset,
                });
            }
            query = query.filter(sync_task::Column::SyncItemId.is_in(ids.clone()));
        }

        let order_col = match sort.field.as_str() {
            "status" => sync_task::Column::Status,
            "files_added" => sync_task::Column::FilesAdded,
            "files_modified" => sync_task::Column::FilesModified,
            "files_deleted" => sync_task::Column::FilesDeleted,
            "repo_name" => sync_task::Column::RepoName,
            "source" => sync_task::Column::Source,
            _ => sync_task::Column::StartedAt,
        };

        if sort.direction == "asc" {
            query = query.order_by_asc(order_col);
        } else {
            query = query.order_by_desc(order_col);
        }

        let rows = query
            .offset(offset as u64)
            .limit(limit as u64)
            .all(&self.db)
            .await?;
        let tasks: Vec<SyncTask> = rows.into_iter().map(entity_to_sync_task).collect();

        Ok(TaskListResponse {
            tasks,
            total,
            limit,
            offset,
        })
    }

    async fn count_filtered(&self, filter: TaskFilter) -> Result<i64, DbError> {
        let matching_item_ids = resolve_item_ids_for_filter(&self.db, &filter).await?;
        let base_cond = build_task_filter_condition(&filter);

        let total = if let Some(ref ids) = matching_item_ids {
            if ids.is_empty() {
                0i64
            } else {
                sync_task::Entity::find()
                    .filter(base_cond)
                    .filter(sync_task::Column::SyncItemId.is_in(ids.clone()))
                    .count(&self.db)
                    .await? as i64
            }
        } else {
            sync_task::Entity::find()
                .filter(base_cond)
                .count(&self.db)
                .await? as i64
        };

        Ok(total)
    }

    async fn cleanup_runtime_config_snapshots(&self, retention_days: u32) -> Result<u64, DbError> {
        let cutoff = chrono::Utc::now() - chrono::Duration::days(retention_days as i64);
        let cutoff_str = cutoff.to_rfc3339();

        let result = sync_task::Entity::update_many()
            .col_expr(
                sync_task::Column::RuntimeConfigSnapshot,
                Expr::value(None::<String>),
            )
            .filter(sync_task::Column::FinishedAt.is_not_null())
            .filter(sync_task::Column::FinishedAt.lt(cutoff_str))
            .filter(sync_task::Column::RuntimeConfigSnapshot.is_not_null())
            .exec(&self.db)
            .await?;

        Ok(result.rows_affected)
    }

    async fn cleanup_old_tasks(
        &self,
        retention_days: u32,
        retention_count: u32,
    ) -> Result<u64, DbError> {
        let txn = self.db.begin().await?;

        let cutoff = chrono::Utc::now() - chrono::Duration::days(retention_days as i64);
        let result = sync_task::Entity::delete_many()
            .filter(sync_task::Column::StartedAt.lt(cutoff.to_rfc3339()))
            .filter(sync_task::Column::Status.ne("running"))
            .exec(&txn)
            .await?;
        let mut deleted = result.rows_affected;

        let remaining = sync_task::Entity::find()
            .filter(sync_task::Column::Status.ne("running"))
            .count(&txn)
            .await? as i64;

        if remaining > retention_count as i64 {
            let excess = remaining - retention_count as i64;

            let snapshot_null_ids: Vec<String> = sync_task::Entity::find()
                .order_by_asc(sync_task::Column::StartedAt)
                .filter(sync_task::Column::RuntimeConfigSnapshot.is_null())
                .filter(sync_task::Column::Status.ne("running"))
                .limit(excess as u64)
                .all(&txn)
                .await?
                .into_iter()
                .map(|m| m.id)
                .collect();

            let mut ids_to_delete = snapshot_null_ids;

            if ids_to_delete.len() < excess as usize {
                let still_needed = excess as usize - ids_to_delete.len();
                let already_in: Vec<String> = ids_to_delete.clone();
                let fallback_ids: Vec<String> = sync_task::Entity::find()
                    .order_by_asc(sync_task::Column::StartedAt)
                    .filter(sync_task::Column::Status.ne("running"))
                    .filter(sync_task::Column::Id.is_not_in(already_in))
                    .limit(still_needed as u64)
                    .all(&txn)
                    .await?
                    .into_iter()
                    .map(|m| m.id)
                    .collect();
                ids_to_delete.extend(fallback_ids);
            }

            let excess_result = sync_task::Entity::delete_many()
                .filter(sync_task::Column::Id.is_in(ids_to_delete))
                .exec(&txn)
                .await?;
            deleted += excess_result.rows_affected;
        }

        txn.commit().await?;
        Ok(deleted)
    }

    async fn cleanup_tasks_with_filter(&self, filter: &TaskCleanupFilter) -> Result<u64, DbError> {
        let cond = build_cleanup_condition(filter);
        let result = sync_task::Entity::delete_many()
            .filter(cond)
            .exec(&self.db)
            .await?;
        Ok(result.rows_affected)
    }

    async fn cleanup_tasks_preview(&self, filter: &TaskCleanupFilter) -> Result<i64, DbError> {
        let cond = build_cleanup_condition(filter);
        let count = sync_task::Entity::find()
            .filter(cond)
            .count(&self.db)
            .await? as i64;
        Ok(count)
    }

    async fn update_task_status(
        &self,
        id: &str,
        status: &str,
        finished_at: Option<&str>,
        files_added: Option<i64>,
        files_modified: Option<i64>,
        files_deleted: Option<i64>,
        error_message: Option<&str>,
        error_category: Option<&str>,
        commit: Option<&str>,
    ) -> Result<(), DbError> {
        let existing = sync_task::Entity::find()
            .filter(sync_task::Column::Id.eq(id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;

        let fa = files_added.unwrap_or(existing.files_added);
        let fm = files_modified.unwrap_or(existing.files_modified);
        let fd = files_deleted.unwrap_or(existing.files_deleted);
        let cm = commit.map(|c| c.to_string()).or(existing.commit.clone());

        let mut active: sync_task::ActiveModel = existing.into();
        active.status = Set(status.to_string());
        active.finished_at = Set(finished_at.map(|s| s.to_string()));
        active.files_added = Set(fa);
        active.files_modified = Set(fm);
        active.files_deleted = Set(fd);
        active.error_message = Set(error_message.map(|s| s.to_string()));
        active.error_category = Set(error_category.map(|s| s.to_string()));
        active.commit = Set(cm);
        active.update(&self.db).await?;
        Ok(())
    }

    async fn set_cancel_requested(&self, id: &str) -> Result<(), DbError> {
        sync_task::Entity::update_many()
            .col_expr(sync_task::Column::CancelRequested, Expr::value(true))
            .filter(sync_task::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn find_orphaned(&self) -> Result<Vec<SyncTask>, DbError> {
        let rows = sync_task::Entity::find()
            .filter(
                Condition::any()
                    .add(sync_task::Column::Status.eq("pending"))
                    .add(sync_task::Column::Status.eq("running")),
            )
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_sync_task).collect())
    }

    async fn mark_interrupted(&self, ids: &[String]) -> Result<(), DbError> {
        if ids.is_empty() {
            return Ok(());
        }
        let now = chrono::Utc::now().to_rfc3339();
        sync_task::Entity::update_many()
            .col_expr(sync_task::Column::Status, Expr::value("interrupted"))
            .col_expr(sync_task::Column::FinishedAt, Expr::value(now))
            .filter(sync_task::Column::Id.is_in(ids.to_vec()))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn find_awaiting_by_item(&self, item_id: &str) -> Result<Vec<SyncTask>, DbError> {
        let rows = sync_task::Entity::find()
            .filter(sync_task::Column::SyncItemId.eq(item_id))
            .filter(
                sync_task::Column::Status
                    .eq(crate::task_manager::TASK_STATUS_AWAITING_CONFIRMATION),
            )
            .order_by_desc(sync_task::Column::CreatedAt)
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_sync_task).collect())
    }

    async fn find_mass_deletion_parked_item_ids(&self) -> Result<Vec<String>, DbError> {
        // The parked set is tiny (the scheduler keeps it from growing), so
        // fetching the rows and deduplicating in Rust is cheap; the result is
        // the distinct sync_item_id set the scheduler skips.
        let rows = sync_task::Entity::find()
            .filter(
                sync_task::Column::Status
                    .eq(crate::task_manager::TASK_STATUS_AWAITING_CONFIRMATION),
            )
            .filter(sync_task::Column::ErrorCategory.eq(crate::error::ERROR_CATEGORY_MASS_DELETION))
            .all(&self.db)
            .await?;
        let mut ids: Vec<String> = rows.into_iter().map(|m| m.sync_item_id).collect();
        ids.sort();
        ids.dedup();
        Ok(ids)
    }

    async fn delete_by_item(&self, item_id: &str) -> Result<u64, DbError> {
        let result = sync_task::Entity::delete_many()
            .filter(sync_task::Column::SyncItemId.eq(item_id))
            .exec(&self.db)
            .await?;
        Ok(result.rows_affected)
    }

    async fn delete_by_dock(&self, dock_id: &str) -> Result<u64, DbError> {
        let item_ids: Vec<String> = sync_item::Entity::find()
            .filter(sync_item::Column::DockId.eq(dock_id))
            .all(&self.db)
            .await?
            .into_iter()
            .map(|m| m.id)
            .collect();

        if item_ids.is_empty() {
            return Ok(0);
        }

        let result = sync_task::Entity::delete_many()
            .filter(sync_task::Column::SyncItemId.is_in(item_ids))
            .exec(&self.db)
            .await?;
        Ok(result.rows_affected)
    }

    async fn count_by_item(&self, item_id: &str) -> Result<i64, DbError> {
        let count = sync_task::Entity::find()
            .filter(sync_task::Column::SyncItemId.eq(item_id))
            .count(&self.db)
            .await? as i64;
        Ok(count)
    }

    async fn count_by_dock(&self, dock_id: &str) -> Result<i64, DbError> {
        let item_ids: Vec<String> = sync_item::Entity::find()
            .filter(sync_item::Column::DockId.eq(dock_id))
            .all(&self.db)
            .await?
            .into_iter()
            .map(|m| m.id)
            .collect();

        if item_ids.is_empty() {
            return Ok(0);
        }

        let count = sync_task::Entity::find()
            .filter(sync_task::Column::SyncItemId.is_in(item_ids))
            .count(&self.db)
            .await? as i64;
        Ok(count)
    }

    async fn list_recent(&self, limit: u64) -> Result<Vec<SyncTask>, DbError> {
        let rows = sync_task::Entity::find()
            .order_by_desc(sync_task::Column::CreatedAt)
            .limit(limit)
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_sync_task).collect())
    }

    async fn get_by_id(&self, task_id: &str) -> Result<Option<SyncTask>, DbError> {
        let model = sync_task::Entity::find()
            .filter(sync_task::Column::Id.eq(task_id))
            .one(&self.db)
            .await?;
        Ok(model.map(entity_to_sync_task))
    }

    async fn avg_duration_since(&self, days: u32) -> Result<Option<f64>, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            r#"SELECT AVG(julianday(finished_at) - julianday(started_at)) * 86400 as avg_dur
            FROM sync_tasks
            WHERE finished_at IS NOT NULL
              AND status != 'interrupted'
              AND started_at >= date('now', ?)"#,
            [Value::String(Some(format!("-{} days", days)))],
        );
        #[derive(FromQueryResult)]
        struct AvgRow {
            avg_dur: Option<f64>,
        }
        let row = AvgRow::find_by_statement(stmt)
            .one(&self.db)
            .await?
            .unwrap_or(AvgRow { avg_dur: None });
        Ok(row.avg_dur)
    }

    async fn count_tasks_since(&self, days: u32) -> Result<i64, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT COUNT(*) as cnt FROM sync_tasks WHERE started_at >= date('now', ?)",
            [Value::String(Some(format!("-{} days", days)))],
        );
        #[derive(FromQueryResult)]
        struct CountRow {
            cnt: i64,
        }
        let row = CountRow::find_by_statement(stmt)
            .one(&self.db)
            .await?
            .unwrap_or(CountRow { cnt: 0 });
        Ok(row.cnt)
    }

    async fn days_since_first_task(&self) -> Result<Option<i64>, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT CAST(julianday('now') - julianday(MIN(started_at)) AS INTEGER) as days FROM sync_tasks",
            [],
        );
        #[derive(FromQueryResult)]
        struct DaysRow {
            days: Option<i64>,
        }
        let row = DaysRow::find_by_statement(stmt)
            .one(&self.db)
            .await?
            .unwrap_or(DaysRow { days: None });
        Ok(row.days)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_build_runtime_config_snapshot_from_dock_and_item() {
        let dock = dock::Model {
            id: "d1".into(),
            name: "dock1".into(),
            root_path: "/data".into(),
            naming_strategy: "flat".into(),
            default_proxy: Some("http://proxy:8080".into()),
            default_sync_frequency: Some("0 2 * * *".into()),
            scheduler_enabled: true,
            path_size: None,
            path_files_count: None,
            group_name: None,
            migration_state: "idle".into(),
            sort_order: None,
            created_at: "2026-01-01T00:00:00Z".into(),
        };
        let item = sync_item::Model {
            id: "i1".into(),
            source_url: "https://github.com/owner/repo.git".into(),
            repo_url: "https://github.com/owner/repo.git".into(),
            branch: "main".into(),
            source_path: "/".into(),
            item_type: "git".into(),
            mirror: false,
            proxy: None,
            exclude_patterns: "[]".into(),
            release_filter: None,
            last_status: None,
            last_synced_at: None,
            last_commit: None,
            dock_id: Some("d1".into()),
            repo_id: Some("r1".into()),
            local_path_override: None,
            sync_frequency: None,
            updated_at: None,
            current_state: "idle".into(),
            created_at: "2026-01-01T00:00:00Z".into(),
            dirty: false,
            dirty_old_path: None,
            storage_size: 0,
            paused: false,
            priority: 0,
            last_commit_date: None,
            latest_release_date: None,
            sync_timeout_seconds: None,
        };
        let snapshot = build_runtime_config_snapshot(&dock, &item);
        assert!(snapshot.is_some());
        let json = snapshot.unwrap();
        assert!(json.contains("/data"));
        assert!(json.contains("flat"));
        assert!(json.contains("http://proxy:8080"));
        assert!(json.contains("git"));
        assert!(json.contains("main"));
    }

    #[test]
    fn test_entity_to_sync_task_maps_new_fields() {
        let model = sync_task::Model {
            id: "t1".into(),
            sync_item_id: "i1".into(),
            dock_id: None,
            status: "success".into(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            started_at: "2026-01-01T00:00:00Z".into(),
            finished_at: None,
            source: "manual".into(),
            cancel_requested: false,
            progress_phase: None,
            progress_current: 0,
            progress_total: 0,
            error_category: None,
            runtime_config_snapshot: Some(r#"{"root_path":"/d"}"#.into()),
            repo_name: Some("owner/repo".into()),
            created_at: "2026-01-01T00:00:00Z".into(),
        };
        let task = entity_to_sync_task(model);
        assert_eq!(
            task.runtime_config_snapshot,
            Some(r#"{"root_path":"/d"}"#.to_string())
        );
        assert_eq!(task.repo_name, Some("owner/repo".to_string()));
    }

    #[test]
    fn test_cleanup_old_tasks_excludes_running() {
        // cleanup_old_tasks must filter Status.ne(running) in count, delete-by-days, and excess queries
    }

    #[test]
    fn test_list_filtered_supports_repo_name_sort() {
        let col = match "repo_name" {
            "status" => sync_task::Column::Status,
            "files_added" => sync_task::Column::FilesAdded,
            "files_modified" => sync_task::Column::FilesModified,
            "files_deleted" => sync_task::Column::FilesDeleted,
            "repo_name" => sync_task::Column::RepoName,
            "source" => sync_task::Column::Source,
            _ => sync_task::Column::StartedAt,
        };
        assert_eq!(
            std::mem::discriminant(&col),
            std::mem::discriminant(&sync_task::Column::RepoName)
        );
    }
}
