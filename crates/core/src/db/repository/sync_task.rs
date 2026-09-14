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
        .unwrap_or_else(|_| chrono::Utc::now());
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

fn build_task_filter_condition(filter: &TaskFilter) -> Condition {
    let mut cond = Condition::all();
    if let Some(ref item_id) = filter.item_id {
        cond = cond.add(sync_task::Column::SyncItemId.eq(item_id.clone()));
    }
    if let Some(ref status) = filter.status {
        cond = cond.add(sync_task::Column::Status.eq(status.clone()));
    }
    if let Some(ref error_category) = filter.error_category {
        cond = cond.add(sync_task::Column::ErrorCategory.eq(error_category.clone()));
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

        let dock_snapshot = if let Some(ref dock_id) = task.dock_id {
            dock::Entity::find()
                .filter(dock::Column::Id.eq(dock_id.as_str()))
                .one(&self.db)
                .await
                .ok()
                .flatten()
                .map(|d| {
                    serde_json::to_string(&RuntimeConfigSnapshot {
                        root_path: d.root_path,
                        naming_strategy: d.naming_strategy,
                        ..Default::default()
                    })
                    .unwrap_or_default()
                })
        } else {
            None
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
            runtime_config_snapshot: Set(dock_snapshot),
            repo_name: Set(None),
            created_at: Set(now_naive),
        };
        sync_task::Entity::insert(active).exec(&self.db).await?;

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

        let need_app_layer_sort = sort.field == "repo_name";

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

        if need_app_layer_sort {
            let all_rows = if let Some(ref ids) = matching_item_ids {
                if ids.is_empty() {
                    Vec::new()
                } else {
                    sync_task::Entity::find()
                        .filter(base_cond.clone())
                        .filter(sync_task::Column::SyncItemId.is_in(ids.clone()))
                        .all(&self.db)
                        .await?
                }
            } else {
                sync_task::Entity::find()
                    .filter(base_cond.clone())
                    .all(&self.db)
                    .await?
            };

            let mut tasks: Vec<SyncTask> = all_rows.into_iter().map(entity_to_sync_task).collect();

            let repo_ids: Vec<String> = tasks
                .iter()
                .filter_map(|t| {
                    if t.sync_item_id.is_empty() {
                        None
                    } else {
                        Some(t.sync_item_id.clone())
                    }
                })
                .collect();
            let mut repo_name_map: std::collections::HashMap<String, String> =
                std::collections::HashMap::new();
            if !repo_ids.is_empty() {
                let items = sync_item::Entity::find()
                    .filter(sync_item::Column::Id.is_in(repo_ids))
                    .all(&self.db)
                    .await?;
                for item in items {
                    let repo_id = item.repo_id.unwrap_or_default();
                    if !repo_id.is_empty() {
                        repo_name_map.insert(item.id, repo_id);
                    }
                }
            }

            let unique_repo_ids: Vec<String> = repo_name_map
                .values()
                .cloned()
                .filter(|s| !s.is_empty())
                .collect();
            let mut repo_url_map: std::collections::HashMap<String, String> =
                std::collections::HashMap::new();
            if !unique_repo_ids.is_empty() {
                let repos = git_repository::Entity::find()
                    .filter(git_repository::Column::Id.is_in(unique_repo_ids))
                    .all(&self.db)
                    .await?;
                for repo in repos {
                    repo_url_map.insert(repo.id, repo.url);
                }
            }

            let repo_name_map: std::collections::HashMap<String, String> = repo_name_map
                .into_iter()
                .map(|(k, v)| {
                    let url = repo_url_map.get(&v).cloned().unwrap_or(v);
                    (k, url)
                })
                .collect();

            tasks.sort_by(|a, b| {
                let name_a = repo_name_map
                    .get(&a.sync_item_id)
                    .cloned()
                    .unwrap_or_default();
                let name_b = repo_name_map
                    .get(&b.sync_item_id)
                    .cloned()
                    .unwrap_or_default();
                if sort.direction == "asc" {
                    name_a.cmp(&name_b)
                } else {
                    name_b.cmp(&name_a)
                }
            });

            let start = (offset as usize).min(tasks.len());
            let end = ((offset + limit) as usize).min(tasks.len());
            let paged: Vec<SyncTask> = tasks[start..end].to_vec();

            return Ok(TaskListResponse {
                tasks: paged,
                total,
                limit,
                offset,
            });
        }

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

    async fn cleanup_old_tasks(
        &self,
        retention_days: u32,
        retention_count: u32,
    ) -> Result<u64, DbError> {
        let cutoff = chrono::Utc::now() - chrono::Duration::days(retention_days as i64);
        let cutoff_str = cutoff.to_rfc3339();

        let result = sync_task::Entity::delete_many()
            .filter(sync_task::Column::StartedAt.lt(cutoff_str))
            .exec(&self.db)
            .await?;
        let mut deleted = result.rows_affected;

        let remaining = sync_task::Entity::find().count(&self.db).await? as i64;

        if remaining > retention_count as i64 {
            let excess = remaining - retention_count as i64;
            let old_task_ids: Vec<String> = sync_task::Entity::find()
                .order_by_asc(sync_task::Column::StartedAt)
                .limit(excess as u64)
                .all(&self.db)
                .await?
                .into_iter()
                .map(|m| m.id)
                .collect();

            let excess_result = sync_task::Entity::delete_many()
                .filter(sync_task::Column::Id.is_in(old_task_ids))
                .exec(&self.db)
                .await?;
            deleted += excess_result.rows_affected;
        }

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
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
