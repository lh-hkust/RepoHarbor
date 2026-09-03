use crate::config::Config;
use crate::error::DbError;
use crate::models::*;
use crate::repository::*;
use async_trait::async_trait;
use sqlx::{
    sqlite::{SqlitePool, SqlitePoolOptions},
    Row,
};
use std::collections::HashMap;

#[derive(Clone)]
pub struct SqliteRepository {
    pool: SqlitePool,
}

impl SqliteRepository {
    pub async fn new(db_path: &str) -> Result<Self, DbError> {
        let url = format!("sqlite://{}?mode=rwc", db_path);
        let pool = SqlitePoolOptions::new()
            .max_connections(4)
            .connect(&url)
            .await?;
        sqlx::query("PRAGMA journal_mode=WAL")
            .execute(&pool)
            .await?;
        crate::migrate::run_migrations(&pool).await?;
        Ok(Self { pool })
    }
    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }
}

#[async_trait]
impl ConfigRepository for SqliteRepository {
    async fn export_config(&self) -> Result<Config, DbError> {
        let roots = ConfigRepository::list_root_directories(self).await?;
        let all_settings = SettingsRepository::get_all(self).await?;
        let cache_ttl: u32 = all_settings
            .get("cache_ttl_days")
            .and_then(|v| v.parse().ok())
            .unwrap_or(7);
        let pause_timeout: u32 = all_settings
            .get("pause_timeout_hours")
            .and_then(|v| v.parse().ok())
            .unwrap_or(24);
        let root_dirs: Vec<_> = roots
            .iter()
            .map(|r| crate::config::ConfigRootDirectory {
                id: r.id.clone(),
                path: r.path.clone(),
            })
            .collect();
        let mut folder_groups = Vec::new();
        for root in &roots {
            for fg in ConfigRepository::list_folder_groups_by_root(self, &root.id).await? {
                folder_groups.push(crate::config::ConfigFolderGroup {
                    root_id: fg.root_id,
                    path: fg.path,
                });
            }
        }
        let db_items = SyncItemRepository::list(self, ItemFilter::default()).await?;
        let mut config_items = Vec::new();
        for item in db_items {
            let dests = DestinationRepository::list_by_item(self, &item.id).await?;
            let config_dests: Vec<_> = dests
                .iter()
                .map(|d| crate::config::ConfigDestination {
                    root_id: d.root_id.clone(),
                    folder_group: d.folder_group.clone(),
                    destination_name: d.destination_name.clone(),
                    mode: d.mode.clone(),
                })
                .collect();
            let repo_url = GitRepoRepository::get(self, &item.repo_id)
                .await?
                .map(|r| r.url)
                .unwrap_or_default();
            if repo_url.is_empty() {
                continue;
            }
            config_items.push(crate::config::ConfigItem {
                source_url: repo_url.clone(),
                repo_url,
                branch: if item.item_type == "release" {
                    String::new()
                } else {
                    item.branch.clone()
                },
                source_path: if item.item_type == "release" {
                    String::new()
                } else {
                    item.source_path.clone()
                },
                item_type: item.item_type,
                mirror: item.mirror,
                proxy: item.proxy,
                exclude_patterns: item.exclude_patterns,
                release_filter: item.release_filter,
                destinations: config_dests,
                schedule: None,
            });
        }
        Ok(Config {
            schema_version: 4,
            settings: crate::config::ConfigSettings {
                default_proxy: all_settings.get("default_proxy").cloned(),
                cache_ttl_days: cache_ttl,
                db_path: all_settings.get("db_path").cloned(),
                pause_timeout_hours: pause_timeout,
                git_path: all_settings.get("git_path").cloned(),
                theme: all_settings.get("theme").cloned(),
                language: all_settings.get("language").cloned(),
                font_size: all_settings.get("font_size").cloned(),
                log_retention_days: all_settings
                    .get("log_retention_days")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(30),
                log_retention_count: all_settings
                    .get("log_retention_count")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(1000),
                log_auto_cleanup_interval: all_settings
                    .get("log_auto_cleanup_interval")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(300),
                wizard_completed: all_settings.get("wizard_completed").cloned(),
                listen_port: all_settings.get("listen_port").and_then(|v| v.parse().ok()),
                auto_start: all_settings.get("auto_start").map(|v| v == "true"),
            },
            root_directories: root_dirs,
            folder_groups,
            items: config_items,
            llm: crate::config::ConfigLlm {
                api_key: all_settings.get("llm_api_key").cloned(),
                model: all_settings.get("llm_model").cloned(),
                endpoint: all_settings.get("llm_endpoint").cloned(),
                api_format: all_settings.get("llm_api_format").cloned(),
            },
        })
    }
    async fn import_config(&self, config: &Config) -> Result<(), DbError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM sync_items")
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM folder_groups")
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM root_directories")
            .execute(&mut *tx)
            .await?;
        for root in &config.root_directories {
            sqlx::query("INSERT INTO root_directories (id, path) VALUES (?, ?)")
                .bind(&root.id)
                .bind(&root.path)
                .execute(&mut *tx)
                .await?;
        }
        for fg in &config.folder_groups {
            let id = uuid::Uuid::new_v4().to_string();
            sqlx::query("INSERT INTO folder_groups (id, root_id, path) VALUES (?, ?, ?)")
                .bind(&id)
                .bind(&fg.root_id)
                .bind(&fg.path)
                .execute(&mut *tx)
                .await?;
        }
        for item in &config.items {
            let id = uuid::Uuid::new_v4().to_string();
            let excludes = serde_json::to_string(&item.exclude_patterns).unwrap_or_default();
            let release_filter = item
                .release_filter
                .as_ref()
                .map(|f| serde_json::to_string(f).unwrap_or_default());
            sqlx::query(r#"INSERT INTO sync_items (id, source_url, repo_url, branch, source_path, item_type, mirror, proxy, exclude_patterns, release_filter)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"#)
                .bind(&id).bind(&item.source_url).bind(&item.repo_url).bind(&item.branch)
                .bind(&item.source_path).bind(&item.item_type).bind(item.mirror)
                .bind(&item.proxy).bind(&excludes).bind(&release_filter).execute(&mut *tx).await?;
            for dest in &item.destinations {
                let dest_id = uuid::Uuid::new_v4().to_string();
                sqlx::query("INSERT INTO destinations (id, item_id, root_id, folder_group, destination_name, mode) VALUES (?, ?, ?, ?, ?, ?)")
                    .bind(&dest_id).bind(&id).bind(&dest.root_id).bind(&dest.folder_group)
                    .bind(&dest.destination_name).bind(&dest.mode).execute(&mut *tx).await?;
            }
        }
        sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
            .bind("cache_ttl_days").bind(&config.settings.cache_ttl_days.to_string()).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
            .bind("pause_timeout_hours").bind(&config.settings.pause_timeout_hours.to_string()).execute(&mut *tx).await?;
        if let Some(ref theme) = config.settings.theme {
            sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
                .bind("theme").bind(theme).execute(&mut *tx).await?;
        }
        if let Some(ref proxy) = config.settings.default_proxy {
            sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
                .bind("default_proxy").bind(proxy).execute(&mut *tx).await?;
        }
        if let Some(ref key) = config.llm.api_key {
            sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
                .bind("llm_api_key").bind(key).execute(&mut *tx).await?;
        }
        if let Some(ref model) = config.llm.model {
            sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
                .bind("llm_model").bind(model).execute(&mut *tx).await?;
        }
        if let Some(ref endpoint) = config.llm.endpoint {
            sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
                .bind("llm_endpoint").bind(endpoint).execute(&mut *tx).await?;
        }
        if let Some(ref fmt) = config.llm.api_format {
            sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
                .bind("llm_api_format").bind(fmt).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(())
    }
    async fn create_root_directory(&self, path: &str) -> Result<RootDirectory, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO root_directories (id, path) VALUES (?, ?)")
            .bind(&id)
            .bind(path)
            .execute(&self.pool)
            .await?;
        Ok(RootDirectory {
            id,
            path: path.to_string(),
        })
    }
    async fn delete_root_directory(&self, id: &str) -> Result<(), DbError> {
        sqlx::query("DELETE FROM root_directories WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn list_root_directories(&self) -> Result<Vec<RootDirectory>, DbError> {
        let rows = sqlx::query("SELECT id, path FROM root_directories ORDER BY path")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| RootDirectory {
                id: r.get("id"),
                path: r.get("path"),
            })
            .collect())
    }
    async fn get_root_directory(&self, id: &str) -> Result<Option<RootDirectory>, DbError> {
        let row = sqlx::query("SELECT id, path FROM root_directories WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| RootDirectory {
            id: r.get("id"),
            path: r.get("path"),
        }))
    }
    async fn create_folder_group(&self, root_id: &str, path: &str) -> Result<(), DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO folder_groups (id, root_id, path) VALUES (?, ?, ?)")
            .bind(&id)
            .bind(root_id)
            .bind(path)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn delete_folder_group(&self, root_id: &str, path: &str) -> Result<(), DbError> {
        sqlx::query("DELETE FROM folder_groups WHERE root_id = ? AND path = ?")
            .bind(root_id)
            .bind(path)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn list_folder_groups_by_root(&self, root_id: &str) -> Result<Vec<FolderGroup>, DbError> {
        let rows =
            sqlx::query("SELECT root_id, path FROM folder_groups WHERE root_id = ? ORDER BY path")
                .bind(root_id)
                .fetch_all(&self.pool)
                .await?;
        Ok(rows
            .into_iter()
            .map(|r| FolderGroup {
                root_id: r.get("root_id"),
                path: r.get("path"),
            })
            .collect())
    }
}

#[async_trait]
impl SyncItemRepository for SqliteRepository {
    async fn create(&self, item: NewSyncItem) -> Result<SyncItem, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let excludes = serde_json::to_string(&item.exclude_patterns).unwrap_or_default();
        let release_filter = item
            .release_filter
            .as_ref()
            .map(|f| serde_json::to_string(f).unwrap_or_default());
        sqlx::query(r#"INSERT INTO sync_items
               (id, source_url, repo_url, repo_id, dock_id, item_type, branch, source_path, mirror, proxy, exclude_patterns, release_filter, local_path_override, sync_frequency)
               VALUES (?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"#)
            .bind(&id).bind(&item.repo_id).bind(&item.dock_id).bind(&item.item_type)
            .bind(&item.branch).bind(&item.source_path).bind(item.mirror)
            .bind(&item.proxy).bind(&excludes).bind(&release_filter)
            .bind(&item.local_path_override).bind(&item.sync_frequency)
            .execute(&self.pool).await?;
        SyncItemRepository::get(self, &id)
            .await?
            .ok_or_else(|| DbError::NotFound(id))
    }
    async fn get(&self, id: &str) -> Result<Option<SyncItem>, DbError> {
        let row = sqlx::query("SELECT * FROM sync_items WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| row_to_sync_item(&r)))
    }
    async fn find_by_repo_dock_type(
        &self,
        repo_id: &str,
        dock_id: &str,
        item_type: &str,
    ) -> Result<Option<SyncItem>, DbError> {
        let row = sqlx::query(
            "SELECT * FROM sync_items WHERE repo_id = ? AND dock_id = ? AND item_type = ?",
        )
        .bind(repo_id)
        .bind(dock_id)
        .bind(item_type)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|r| row_to_sync_item(&r)))
    }
    async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError> {
        let mut query = "SELECT * FROM sync_items WHERE 1=1".to_string();
        if filter.dock_id.is_some() {
            query.push_str(" AND dock_id = ?");
        }
        if filter.repo_id.is_some() {
            query.push_str(" AND repo_id = ?");
        }
        query.push_str(" ORDER BY created_at DESC");
        let mut q = sqlx::query(sqlx::AssertSqlSafe(&query[..]));
        if let Some(ref dock_id) = filter.dock_id {
            q = q.bind(dock_id);
        }
        if let Some(ref repo_id) = filter.repo_id {
            q = q.bind(repo_id);
        }
        let rows = q.fetch_all(&self.pool).await?;
        let mut items: Vec<SyncItem> = rows.into_iter().map(|r| row_to_sync_item(&r)).collect();
        if let Some(status) = filter.status {
            items.retain(|i| i.last_status.as_deref() == Some(status.as_str()));
        }
        Ok(items)
    }
    async fn update(&self, id: &str, patch: ItemPatch) -> Result<SyncItem, DbError> {
        let item = SyncItemRepository::get(self, id)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;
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
        let sync_frequency = patch.sync_frequency.or(item.sync_frequency);
        sqlx::query("UPDATE sync_items SET mirror = ?, proxy = ?, branch = ?, exclude_patterns = ?, release_filter = ?, local_path_override = ?, sync_frequency = ?, updated_at = datetime('now') WHERE id = ?")
            .bind(mirror).bind(&proxy).bind(&branch).bind(&excludes).bind(&release_filter)
            .bind(&local_path_override).bind(&sync_frequency).bind(id)
            .execute(&self.pool).await?;
        SyncItemRepository::get(self, id)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))
    }
    async fn delete(&self, id: &str) -> Result<(), DbError> {
        sqlx::query("DELETE FROM sync_items WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn delete_by_dock(&self, dock_id: &str) -> Result<u64, DbError> {
        let result = sqlx::query("DELETE FROM sync_items WHERE dock_id = ?")
            .bind(dock_id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected())
    }
    async fn count_by_dock(&self, dock_id: &str) -> Result<i64, DbError> {
        let row = sqlx::query("SELECT COUNT(*) as cnt FROM sync_items WHERE dock_id = ?")
            .bind(dock_id)
            .fetch_one(&self.pool)
            .await?;
        Ok(row.get("cnt"))
    }
    async fn move_item(
        &self,
        id: &str,
        target_dock_id: &str,
        _move_files: bool,
    ) -> Result<(), DbError> {
        sqlx::query("UPDATE sync_items SET dock_id = ?, updated_at = datetime('now') WHERE id = ?")
            .bind(target_dock_id)
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn update_status(
        &self,
        id: &str,
        status: &str,
        commit: Option<&str>,
    ) -> Result<(), DbError> {
        if status == "success" {
            sqlx::query("UPDATE sync_items SET last_status = ?, last_synced_at = datetime('now'), last_commit = ?, updated_at = datetime('now') WHERE id = ?")
                .bind(status).bind(commit).bind(id).execute(&self.pool).await?;
        } else {
            sqlx::query("UPDATE sync_items SET last_status = ?, last_commit = NULL, updated_at = datetime('now') WHERE id = ?")
                .bind(status).bind(id).execute(&self.pool).await?;
        }
        Ok(())
    }
    async fn list_with_frequency(&self) -> Result<Vec<SyncItem>, DbError> {
        let rows = sqlx::query(
            "SELECT si.* FROM sync_items si \
             LEFT JOIN docks d ON si.dock_id = d.id \
             WHERE si.sync_frequency IS NOT NULL \
               AND si.sync_frequency != '' \
               AND (d.scheduler_enabled = 1 OR d.id IS NULL) \
             ORDER BY si.created_at DESC",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(|r| row_to_sync_item(&r)).collect())
    }
    async fn update_current_state(&self, id: &str, state: &str) -> Result<(), DbError> {
        sqlx::query(
            "UPDATE sync_items SET current_state = ?, updated_at = datetime('now') WHERE id = ?",
        )
        .bind(state)
        .bind(id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }
}

#[async_trait]
impl SyncTaskRepository for SqliteRepository {
    async fn create(&self, task: NewSyncTask) -> Result<SyncTask, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let dock_snapshot = if let Some(ref dock_id) = task.dock_id {
            DockRepository::get(self, dock_id)
                .await
                .ok()
                .flatten()
                .map(|dock| {
                    serde_json::to_string(&DockSnapshot {
                        root_path: dock.root_path,
                        naming_strategy: dock.naming_strategy,
                    })
                    .unwrap_or_default()
                })
        } else {
            None
        };
        sqlx::query(r#"INSERT INTO sync_tasks
               (id, sync_item_id, dock_id, status, "commit", files_added, files_modified, files_deleted, error_message, error_category, started_at, source, dock_snapshot)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"#)
            .bind(&id).bind(&task.sync_item_id).bind(&task.dock_id)
            .bind(&task.status).bind(&task.commit)
            .bind(task.files_added).bind(task.files_modified).bind(task.files_deleted)
            .bind(&task.error_message).bind(&task.error_category)
            .bind(chrono::Utc::now().to_rfc3339())
            .bind(&task.source)
            .bind(&dock_snapshot)
            .execute(&self.pool).await?;
        let row = sqlx::query("SELECT * FROM sync_tasks WHERE id = ?")
            .bind(&id)
            .fetch_one(&self.pool)
            .await?;
        Ok(row_to_sync_task(&row))
    }
    async fn list_by_item(&self, item_id: &str, limit: i64) -> Result<Vec<SyncTask>, DbError> {
        let rows = sqlx::query(
            "SELECT * FROM sync_tasks WHERE sync_item_id = ? ORDER BY started_at DESC LIMIT ?",
        )
        .bind(item_id)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(|r| row_to_sync_task(&r)).collect())
    }
    async fn list_filtered(
        &self,
        filter: TaskFilter,
        sort: TaskSort,
        limit: i64,
        offset: i64,
    ) -> Result<TaskListResponse, DbError> {
        let (where_sql, bind_vals) = build_task_filter_where(&filter);
        let need_repo_join = sort.field == "repo_name";
        let need_item_join = filter.dock_id.is_some() || filter.repo_id.is_some() || need_repo_join;
        let from_clause = if need_repo_join {
            "sync_tasks t JOIN sync_items si ON t.sync_item_id = si.id LEFT JOIN git_repositories gr ON si.repo_id = gr.id"
        } else if need_item_join {
            "sync_tasks t JOIN sync_items si ON t.sync_item_id = si.id"
        } else {
            "sync_tasks t"
        };
        let select_prefix = if need_item_join || need_repo_join {
            "t."
        } else {
            ""
        };
        let order_field = match sort.field.as_str() {
            "started_at" => "started_at",
            "status" => "status",
            "files_added" => "files_added",
            "files_modified" => "files_modified",
            "files_deleted" => "files_deleted",
            "repo_name" => "gr.owner || '/' || gr.repo",
            _ => "started_at",
        };
        let order_dir = if sort.direction == "asc" {
            "ASC"
        } else {
            "DESC"
        };
        let count_sql = format!(
            "SELECT COUNT(*) as cnt FROM {} WHERE 1=1 {}",
            from_clause, where_sql
        );
        let mut count_q = sqlx::query(sqlx::AssertSqlSafe(&count_sql[..]));
        for val in &bind_vals {
            count_q = count_q.bind(val);
        }
        let total: i64 = count_q.fetch_one(&self.pool).await?.get("cnt");
        let data_sql = format!(
            "SELECT t.* FROM {} WHERE 1=1 {} ORDER BY {}{} {} LIMIT ? OFFSET ?",
            from_clause, where_sql, select_prefix, order_field, order_dir
        );
        let mut data_q = sqlx::query(sqlx::AssertSqlSafe(&data_sql[..]));
        for val in &bind_vals {
            data_q = data_q.bind(val);
        }
        data_q = data_q.bind(limit).bind(offset);
        let rows = data_q.fetch_all(&self.pool).await?;
        let tasks: Vec<SyncTask> = rows.into_iter().map(|r| row_to_sync_task(&r)).collect();
        Ok(TaskListResponse {
            tasks,
            total,
            limit,
            offset,
        })
    }
    async fn count_filtered(&self, filter: TaskFilter) -> Result<i64, DbError> {
        let (where_sql, bind_vals) = build_task_filter_where(&filter);
        let need_join = filter.dock_id.is_some() || filter.repo_id.is_some();
        let from_clause = if need_join {
            "sync_tasks t JOIN sync_items si ON t.sync_item_id = si.id"
        } else {
            "sync_tasks t"
        };
        let count_sql = format!(
            "SELECT COUNT(*) as cnt FROM {} WHERE 1=1 {}",
            from_clause, where_sql
        );
        let mut count_q = sqlx::query(sqlx::AssertSqlSafe(&count_sql[..]));
        for val in &bind_vals {
            count_q = count_q.bind(val);
        }
        let total: i64 = count_q.fetch_one(&self.pool).await?.get("cnt");
        Ok(total)
    }
    async fn cleanup_old_tasks(
        &self,
        retention_days: u32,
        retention_count: u32,
    ) -> Result<u64, DbError> {
        let cutoff = chrono::Utc::now() - chrono::Duration::days(retention_days as i64);
        let cutoff_str = cutoff.to_rfc3339();
        let result = sqlx::query("DELETE FROM sync_tasks WHERE started_at < ?")
            .bind(&cutoff_str)
            .execute(&self.pool)
            .await?;
        let mut deleted = result.rows_affected();
        let count_row = sqlx::query("SELECT COUNT(*) as cnt FROM sync_tasks")
            .fetch_one(&self.pool)
            .await?;
        let remaining: i64 = count_row.get("cnt");
        if remaining > retention_count as i64 {
            let excess = remaining - retention_count as i64;
            sqlx::query("DELETE FROM sync_tasks WHERE id IN (SELECT id FROM sync_tasks ORDER BY started_at ASC LIMIT ?)")
                .bind(excess)
                .execute(&self.pool).await?;
            deleted += excess as u64;
        }
        Ok(deleted)
    }
    async fn cleanup_tasks_with_filter(
        &self,
        filter: &crate::models::TaskCleanupFilter,
    ) -> Result<u64, DbError> {
        let (where_clause, binds) = build_cleanup_filter_where(filter);
        let sql = format!("DELETE FROM sync_tasks WHERE 1=1{}", where_clause);
        let mut query = sqlx::query(sqlx::AssertSqlSafe(&sql[..]));
        for val in &binds {
            query = query.bind(val);
        }
        let result = query.execute(&self.pool).await?;
        Ok(result.rows_affected())
    }
    async fn cleanup_tasks_preview(
        &self,
        filter: &crate::models::TaskCleanupFilter,
    ) -> Result<i64, DbError> {
        let (where_clause, binds) = build_cleanup_filter_where(filter);
        let sql = format!(
            "SELECT COUNT(*) as cnt FROM sync_tasks WHERE 1=1{}",
            where_clause
        );
        let mut query = sqlx::query(sqlx::AssertSqlSafe(&sql[..]));
        for val in &binds {
            query = query.bind(val);
        }
        let row = query.fetch_one(&self.pool).await?;
        let count: i64 = row.get("cnt");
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
        sqlx::query(r#"UPDATE sync_tasks SET status = ?, finished_at = ?, files_added = COALESCE(?, files_added), files_modified = COALESCE(?, files_modified), files_deleted = COALESCE(?, files_deleted), error_message = ?, error_category = ?, "commit" = COALESCE(?, "commit") WHERE id = ?"#)
            .bind(status).bind(finished_at)
            .bind(files_added).bind(files_modified).bind(files_deleted)
            .bind(error_message).bind(error_category).bind(commit)
            .bind(id)
            .execute(&self.pool).await?;
        Ok(())
    }
    async fn set_cancel_requested(&self, id: &str) -> Result<(), DbError> {
        sqlx::query("UPDATE sync_tasks SET cancel_requested = 1 WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn find_orphaned(&self) -> Result<Vec<SyncTask>, DbError> {
        let rows = sqlx::query("SELECT * FROM sync_tasks WHERE status IN ('pending', 'running')")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().map(|r| row_to_sync_task(&r)).collect())
    }
    async fn mark_interrupted(&self, ids: &[String]) -> Result<(), DbError> {
        let now = chrono::Utc::now().to_rfc3339();
        for id in ids {
            sqlx::query(
                "UPDATE sync_tasks SET status = 'interrupted', finished_at = ? WHERE id = ?",
            )
            .bind(&now)
            .bind(id)
            .execute(&self.pool)
            .await?;
        }
        Ok(())
    }
    async fn delete_by_item(&self, item_id: &str) -> Result<u64, DbError> {
        let result = sqlx::query("DELETE FROM sync_tasks WHERE sync_item_id = ?")
            .bind(item_id)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected())
    }
    async fn delete_by_dock(&self, dock_id: &str) -> Result<u64, DbError> {
        let result = sqlx::query("DELETE FROM sync_tasks WHERE sync_item_id IN (SELECT id FROM sync_items WHERE dock_id = ?)")
            .bind(dock_id).execute(&self.pool).await?;
        Ok(result.rows_affected())
    }
    async fn count_by_item(&self, item_id: &str) -> Result<i64, DbError> {
        let row = sqlx::query("SELECT COUNT(*) as cnt FROM sync_tasks WHERE sync_item_id = ?")
            .bind(item_id)
            .fetch_one(&self.pool)
            .await?;
        Ok(row.get("cnt"))
    }
    async fn count_by_dock(&self, dock_id: &str) -> Result<i64, DbError> {
        let row = sqlx::query("SELECT COUNT(*) as cnt FROM sync_tasks WHERE sync_item_id IN (SELECT id FROM sync_items WHERE dock_id = ?)")
            .bind(dock_id).fetch_one(&self.pool).await?;
        Ok(row.get("cnt"))
    }
}

#[async_trait]
impl DestinationRepository for SqliteRepository {
    async fn create(&self, item_id: &str, dest: NewDestination) -> Result<Destination, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO destinations (id, item_id, root_id, folder_group, destination_name, mode) VALUES (?, ?, ?, ?, ?, ?)")
            .bind(&id).bind(item_id).bind(&dest.root_id).bind(&dest.folder_group)
            .bind(&dest.destination_name).bind(&dest.mode).execute(&self.pool).await?;
        Ok(Destination {
            id,
            item_id: item_id.to_string(),
            root_id: dest.root_id,
            folder_group: dest.folder_group,
            destination_name: dest.destination_name,
            mode: dest.mode,
        })
    }
    async fn get(&self, dest_id: &str) -> Result<Option<Destination>, DbError> {
        let row = sqlx::query("SELECT * FROM destinations WHERE id = ?")
            .bind(dest_id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| Destination {
            id: r.get("id"),
            item_id: r.get("item_id"),
            root_id: r.get("root_id"),
            folder_group: r.get("folder_group"),
            destination_name: r.get("destination_name"),
            mode: r.get("mode"),
        }))
    }
    async fn update(&self, dest_id: &str, patch: DestinationPatch) -> Result<Destination, DbError> {
        let row = sqlx::query("SELECT * FROM destinations WHERE id = ?")
            .bind(dest_id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or_else(|| DbError::NotFound(dest_id.to_string()))?;
        let name = patch
            .destination_name
            .unwrap_or_else(|| row.get("destination_name"));
        let mode = patch.mode.unwrap_or_else(|| row.get("mode"));
        sqlx::query("UPDATE destinations SET destination_name = ?, mode = ? WHERE id = ?")
            .bind(&name)
            .bind(&mode)
            .bind(dest_id)
            .execute(&self.pool)
            .await?;
        Ok(Destination {
            id: row.get("id"),
            item_id: row.get("item_id"),
            root_id: row.get("root_id"),
            folder_group: row.get("folder_group"),
            destination_name: name,
            mode,
        })
    }
    async fn delete(&self, dest_id: &str) -> Result<(), DbError> {
        sqlx::query("DELETE FROM destinations WHERE id = ?")
            .bind(dest_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn list_by_item(&self, item_id: &str) -> Result<Vec<Destination>, DbError> {
        let rows = sqlx::query("SELECT * FROM destinations WHERE item_id = ?")
            .bind(item_id)
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| Destination {
                id: r.get("id"),
                item_id: r.get("item_id"),
                root_id: r.get("root_id"),
                folder_group: r.get("folder_group"),
                destination_name: r.get("destination_name"),
                mode: r.get("mode"),
            })
            .collect())
    }
    async fn count_direct(&self, item_id: &str) -> Result<i64, DbError> {
        let row = sqlx::query(
            "SELECT COUNT(*) as cnt FROM destinations WHERE item_id = ? AND mode = 'direct'",
        )
        .bind(item_id)
        .fetch_one(&self.pool)
        .await?;
        Ok(row.get("cnt"))
    }
}

#[async_trait]
impl SettingsRepository for SqliteRepository {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError> {
        let row = sqlx::query("SELECT value FROM settings WHERE key = ?")
            .bind(key)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| r.get("value")))
    }
    async fn set(&self, key: &str, value: &str) -> Result<(), DbError> {
        sqlx::query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
            .bind(key).bind(value).execute(&self.pool).await?;
        Ok(())
    }
    async fn get_all(&self) -> Result<HashMap<String, String>, DbError> {
        let rows = sqlx::query("SELECT key, value FROM settings")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows
            .into_iter()
            .map(|r| (r.get("key"), r.get("value")))
            .collect())
    }
}

#[async_trait]
impl DockRepository for SqliteRepository {
    async fn create(
        &self,
        name: &str,
        root_path: &str,
        naming_strategy: &str,
    ) -> Result<Dock, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO docks (id, name, root_path, naming_strategy) VALUES (?, ?, ?, ?)")
            .bind(&id)
            .bind(name)
            .bind(root_path)
            .bind(naming_strategy)
            .execute(&self.pool)
            .await?;
        DockRepository::get(self, &id)
            .await?
            .ok_or_else(|| DbError::NotFound(id))
    }
    async fn delete(&self, id: &str) -> Result<(), DbError> {
        sqlx::query("DELETE FROM docks WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn remove_all_repos(&self, dock_id: &str) -> Result<(), DbError> {
        sqlx::query("DELETE FROM dock_repositories WHERE dock_id = ?")
            .bind(dock_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn list(&self) -> Result<Vec<Dock>, DbError> {
        let rows = sqlx::query("SELECT * FROM docks ORDER BY name")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().map(|r| row_to_dock(&r)).collect())
    }
    async fn get(&self, id: &str) -> Result<Option<Dock>, DbError> {
        let row = sqlx::query("SELECT * FROM docks WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| row_to_dock(&r)))
    }
    async fn update(&self, id: &str, patch: DockPatch) -> Result<Dock, DbError> {
        let existing = DockRepository::get(self, id)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;
        let name = patch.name.unwrap_or(existing.name);
        let root_path = patch.root_path.unwrap_or(existing.root_path);
        let naming_strategy = patch.naming_strategy.unwrap_or(existing.naming_strategy);
        let default_proxy = patch.default_proxy.unwrap_or(existing.default_proxy);
        let default_sync_frequency = patch
            .default_sync_frequency
            .unwrap_or(existing.default_sync_frequency);
        let scheduler_enabled = patch
            .scheduler_enabled
            .unwrap_or(existing.scheduler_enabled);
        sqlx::query("UPDATE docks SET name = ?, root_path = ?, naming_strategy = ?, default_proxy = ?, default_sync_frequency = ?, scheduler_enabled = ? WHERE id = ?")
            .bind(&name).bind(&root_path).bind(&naming_strategy)
            .bind(&default_proxy).bind(&default_sync_frequency).bind(scheduler_enabled).bind(id)
            .execute(&self.pool).await?;
        DockRepository::get(self, id)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))
    }
}

#[async_trait]
impl GitRepoRepository for SqliteRepository {
    async fn create(&self, url: &str) -> Result<GitRepository, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let (owner, repo) = parse_github_url_parts(url);
        sqlx::query("INSERT INTO git_repositories (id, url, protocol, platform, owner, repo) VALUES (?, ?, 'https', 'github', ?, ?)")
            .bind(&id).bind(url).bind(&owner).bind(&repo)
            .execute(&self.pool).await?;
        GitRepoRepository::get(self, &id)
            .await?
            .ok_or_else(|| DbError::NotFound(id))
    }
    async fn delete(&self, id: &str) -> Result<(), DbError> {
        sqlx::query("DELETE FROM git_repositories WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn list(&self) -> Result<Vec<GitRepository>, DbError> {
        let rows = sqlx::query("SELECT * FROM git_repositories ORDER BY owner, repo")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().map(|r| row_to_git_repo(&r)).collect())
    }
    async fn get(&self, id: &str) -> Result<Option<GitRepository>, DbError> {
        let row = sqlx::query("SELECT * FROM git_repositories WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| row_to_git_repo(&r)))
    }
    async fn find_by_url(&self, url: &str) -> Result<Option<GitRepository>, DbError> {
        let row = sqlx::query("SELECT * FROM git_repositories WHERE url = ?")
            .bind(url)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| row_to_git_repo(&r)))
    }
    async fn list_by_dock(&self, dock_id: &str) -> Result<Vec<GitRepository>, DbError> {
        let rows = sqlx::query(
            "SELECT gr.* FROM git_repositories gr
             JOIN dock_repositories dr ON dr.repo_id = gr.id
             WHERE dr.dock_id = ? ORDER BY gr.owner, gr.repo",
        )
        .bind(dock_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(|r| row_to_git_repo(&r)).collect())
    }
    async fn add_to_dock(&self, dock_id: &str, repo_id: &str) -> Result<(), DbError> {
        sqlx::query("INSERT OR IGNORE INTO dock_repositories (dock_id, repo_id) VALUES (?, ?)")
            .bind(dock_id)
            .bind(repo_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
    async fn remove_from_dock(&self, dock_id: &str, repo_id: &str) -> Result<(), DbError> {
        sqlx::query("DELETE FROM dock_repositories WHERE dock_id = ? AND repo_id = ?")
            .bind(dock_id)
            .bind(repo_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}

fn row_to_sync_item(r: &sqlx::sqlite::SqliteRow) -> SyncItem {
    let excludes_str: String = r.get("exclude_patterns");
    let exclude_patterns: Vec<String> = serde_json::from_str(&excludes_str).unwrap_or_default();
    let release_filter_str: Option<String> = r.try_get("release_filter").ok().flatten();
    let release_filter: Option<ReleaseFilter> = release_filter_str
        .filter(|s| !s.is_empty())
        .and_then(|s| serde_json::from_str(&s).ok());
    let last_synced: Option<String> = r.get("last_synced_at");
    let created_at_str: String = r.get("created_at");
    let created_at = chrono::NaiveDateTime::parse_from_str(&created_at_str, "%Y-%m-%d %H:%M:%S")
        .map(|ndt| ndt.and_utc())
        .unwrap_or_else(|_| chrono::Utc::now());
    let updated_at_str: Option<String> = r.try_get("updated_at").ok().flatten();
    let updated_at = updated_at_str
        .and_then(|s| chrono::NaiveDateTime::parse_from_str(&s, "%Y-%m-%d %H:%M:%S").ok())
        .map(|ndt| ndt.and_utc())
        .unwrap_or_else(|| chrono::Utc::now());
    SyncItem {
        id: r.get("id"),
        repo_id: r.try_get("repo_id").ok().flatten().unwrap_or_default(),
        dock_id: r.try_get("dock_id").ok().flatten().unwrap_or_default(),
        item_type: r.get("item_type"),
        branch: r.get("branch"),
        source_path: r.get("source_path"),
        mirror: r.get("mirror"),
        proxy: r.get("proxy"),
        exclude_patterns,
        release_filter,
        local_path_override: r.try_get("local_path_override").ok().flatten(),
        sync_frequency: r.try_get("sync_frequency").ok().flatten(),
        last_status: r.get("last_status"),
        last_synced_at: last_synced.and_then(|s| {
            chrono::NaiveDateTime::parse_from_str(&s, "%Y-%m-%d %H:%M:%S")
                .ok()
                .map(|ndt| ndt.and_utc())
        }),
        last_commit: r.get("last_commit"),
        created_at,
        updated_at,
        current_state: r
            .try_get("current_state")
            .ok()
            .flatten()
            .unwrap_or_else(|| "idle".to_string()),
    }
}

fn row_to_sync_task(r: &sqlx::sqlite::SqliteRow) -> SyncTask {
    let started_at_str: String = r.get("started_at");
    let started_at = chrono::DateTime::parse_from_rfc3339(&started_at_str)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .unwrap_or_else(|_| chrono::Utc::now());
    let finished_at_str: Option<String> = r.try_get("finished_at").ok().flatten();
    let finished_at = finished_at_str
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok())
        .map(|dt| dt.with_timezone(&chrono::Utc));
    let created_at_str: String = r.get("created_at");
    let created_at = chrono::NaiveDateTime::parse_from_str(&created_at_str, "%Y-%m-%d %H:%M:%S")
        .map(|ndt| ndt.and_utc())
        .unwrap_or_else(|_| chrono::Utc::now());
    SyncTask {
        id: r.get("id"),
        sync_item_id: r.get("sync_item_id"),
        dock_id: r.try_get("dock_id").ok().flatten(),
        status: r.get("status"),
        commit: r.try_get("commit").ok().flatten(),
        files_added: r.get("files_added"),
        files_modified: r.get("files_modified"),
        files_deleted: r.get("files_deleted"),
        error_message: r.try_get("error_message").ok().flatten(),
        error_category: r.try_get("error_category").ok().flatten(),
        started_at,
        finished_at,
        created_at,
        source: r
            .try_get("source")
            .ok()
            .flatten()
            .unwrap_or_else(|| "manual".to_string()),
        cancel_requested: r.try_get::<i64, _>("cancel_requested").ok().unwrap_or(0) != 0,
        progress_phase: r.try_get("progress_phase").ok().flatten(),
        progress_current: r.try_get("progress_current").ok().unwrap_or(0),
        progress_total: r.try_get("progress_total").ok().unwrap_or(0),
        dock_snapshot: r.try_get("dock_snapshot").ok().flatten(),
    }
}

fn build_task_filter_where(filter: &TaskFilter) -> (String, Vec<String>) {
    let mut clauses = String::new();
    let mut vals = Vec::new();
    if let Some(ref item_id) = filter.item_id {
        clauses.push_str(" AND t.sync_item_id = ?");
        vals.push(item_id.clone());
    }
    if let Some(ref dock_id) = filter.dock_id {
        clauses.push_str(" AND si.dock_id = ?");
        vals.push(dock_id.clone());
    }
    if let Some(ref repo_id) = filter.repo_id {
        clauses.push_str(" AND si.repo_id = ?");
        vals.push(repo_id.clone());
    }
    if let Some(ref status) = filter.status {
        clauses.push_str(" AND t.status = ?");
        vals.push(status.clone());
    }
    if let Some(ref error_category) = filter.error_category {
        clauses.push_str(" AND t.error_category = ?");
        vals.push(error_category.clone());
    }
    if let Some(ref date_from) = filter.date_from {
        clauses.push_str(" AND t.started_at >= ?");
        vals.push(date_from.to_rfc3339());
    }
    if let Some(ref date_to) = filter.date_to {
        clauses.push_str(" AND t.started_at <= ?");
        vals.push(date_to.to_rfc3339());
    }
    (clauses, vals)
}

fn build_cleanup_filter_where(filter: &crate::models::TaskCleanupFilter) -> (String, Vec<String>) {
    let mut clauses = String::new();
    let mut vals = Vec::new();
    let status = filter
        .status
        .as_ref()
        .and_then(|s| if s.is_empty() { None } else { Some(s) });
    if let Some(ref dock_id) = filter.dock_id {
        clauses.push_str(" AND dock_id = ?");
        vals.push(dock_id.clone());
    }
    if let Some(ref start_date) = filter.start_date {
        clauses.push_str(" AND started_at >= ?");
        vals.push(start_date.clone());
    }
    if let Some(ref end_date) = filter.end_date {
        clauses.push_str(" AND started_at <= ?");
        let end_with_time = if end_date.len() == 10 {
            format!("{}T23:59:59.999Z", end_date)
        } else {
            end_date.clone()
        };
        vals.push(end_with_time);
    }
    if let Some(statuses) = status {
        let placeholders = vec!["?"; statuses.len()].join(", ");
        clauses.push_str(&format!(" AND status IN ({})", placeholders));
        for s in statuses {
            vals.push(s.clone());
        }
    }
    if let Some(ref source) = filter.source {
        clauses.push_str(" AND source = ?");
        vals.push(source.clone());
    }
    (clauses, vals)
}

fn parse_github_url_parts(url: &str) -> (String, String) {
    let url = url.trim_end_matches(".git");
    if let Some(rest) = url.strip_prefix("https://github.com/") {
        let parts: Vec<&str> = rest.splitn(3, '/').collect();
        if parts.len() >= 2 {
            return (parts[0].to_string(), parts[1].to_string());
        }
    }
    ("unknown".to_string(), "unknown".to_string())
}

fn row_to_dock(r: &sqlx::sqlite::SqliteRow) -> Dock {
    let created_at_str: String = r.get("created_at");
    let created_at = chrono::NaiveDateTime::parse_from_str(&created_at_str, "%Y-%m-%d %H:%M:%S")
        .map(|ndt| ndt.and_utc())
        .unwrap_or_else(|_| chrono::Utc::now());
    Dock {
        id: r.get("id"),
        name: r.get("name"),
        root_path: r.get("root_path"),
        naming_strategy: r.get("naming_strategy"),
        default_proxy: r.try_get("default_proxy").ok().flatten(),
        default_sync_frequency: r.try_get("default_sync_frequency").ok().flatten(),
        scheduler_enabled: r.try_get::<i64, _>("scheduler_enabled").ok().unwrap_or(1) != 0,
        created_at,
    }
}

fn row_to_git_repo(r: &sqlx::sqlite::SqliteRow) -> GitRepository {
    let created_at_str: String = r.get("created_at");
    let created_at = chrono::NaiveDateTime::parse_from_str(&created_at_str, "%Y-%m-%d %H:%M:%S")
        .map(|ndt| ndt.and_utc())
        .unwrap_or_else(|_| chrono::Utc::now());
    GitRepository {
        id: r.get("id"),
        url: r.get("url"),
        protocol: r.get("protocol"),
        platform: r.get("platform"),
        owner: r.get("owner"),
        repo: r.get("repo"),
        repo_created_at: None,
        repo_updated_at: None,
        created_at,
    }
}
