use async_trait::async_trait;
use sea_orm::*;
use std::collections::HashMap;
use tokio::sync::Mutex;

use crate::config::{
    Config, ConfigDestination, ConfigFolderGroup, ConfigItem, ConfigLlm, ConfigRootDirectory,
    ConfigSettings,
};
use crate::db::entity::{
    destination, dock_repository, folder_group, git_repository, root_directory, run_log, schedule,
    setting, sync_item,
};
use crate::error::DbError;
use crate::models::{FolderGroup, RootDirectory};
use crate::repository::ConfigRepository;
use crate::utils::redact_credentials;

pub struct ConfigRepo {
    db: DatabaseConnection,
    _import_lock: Mutex<()>,
}

impl ConfigRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self {
            db,
            _import_lock: Mutex::new(()),
        }
    }

    fn mask_api_key(key: &str) -> String {
        if key.len() <= 4 {
            "***".to_string()
        } else {
            format!("{}***", &key[..4])
        }
    }

    async fn do_import<C: ConnectionTrait>(conn: &C, config: &Config) -> Result<(), DbError> {
        destination::Entity::delete_many().exec(conn).await?;
        schedule::Entity::delete_many().exec(conn).await?;
        run_log::Entity::delete_many().exec(conn).await?;
        dock_repository::Entity::delete_many().exec(conn).await?;
        sync_item::Entity::delete_many().exec(conn).await?;
        folder_group::Entity::delete_many().exec(conn).await?;
        root_directory::Entity::delete_many().exec(conn).await?;
        git_repository::Entity::delete_many().exec(conn).await?;

        for root in &config.root_directories {
            let active = root_directory::ActiveModel {
                id: Set(root.id.clone()),
                path: Set(root.path.clone()),
                created_at: Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()),
            };
            root_directory::Entity::insert(active).exec(conn).await?;
        }

        for fg in &config.folder_groups {
            let id = uuid::Uuid::new_v4().to_string();
            let active = folder_group::ActiveModel {
                id: Set(id),
                root_id: Set(fg.root_id.clone()),
                path: Set(fg.path.clone()),
                created_at: Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()),
            };
            folder_group::Entity::insert(active).exec(conn).await?;
        }

        for item in &config.items {
            let id = uuid::Uuid::new_v4().to_string();
            let excludes = serde_json::to_string(&item.exclude_patterns).unwrap_or_default();
            let release_filter = item
                .release_filter
                .as_ref()
                .map(|f| serde_json::to_string(f).unwrap_or_default());
            let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

            let active = sync_item::ActiveModel {
                id: Set(id.clone()),
                source_url: Set(item.source_url.clone()),
                repo_url: Set(item.repo_url.clone()),
                branch: Set(item.branch.clone()),
                source_path: Set(item.source_path.clone()),
                item_type: Set(item.item_type.clone()),
                mirror: Set(item.mirror),
                proxy: Set(item.proxy.clone()),
                exclude_patterns: Set(excludes),
                release_filter: Set(release_filter),
                last_status: Set(None),
                last_synced_at: Set(None),
                last_commit: Set(None),
                dock_id: Set(None),
                repo_id: Set(None),
                local_path_override: Set(None),
                sync_frequency: Set(None),
                updated_at: Set(None),
                current_state: Set("idle".to_string()),
                created_at: Set(now),
                dirty: Set(false),
                dirty_old_path: Set(None),
                storage_size: Set(0),
                paused: Set(false),
                priority: Set(0),
                last_commit_date: Set(None),
                latest_release_date: Set(None),
            };
            sync_item::Entity::insert(active).exec(conn).await?;

            for dest in &item.destinations {
                let dest_id = uuid::Uuid::new_v4().to_string();
                let dest_active = destination::ActiveModel {
                    id: Set(dest_id),
                    item_id: Set(id.clone()),
                    root_id: Set(dest.root_id.clone()),
                    folder_group: Set(dest.folder_group.clone()),
                    destination_name: Set(dest.destination_name.clone()),
                    mode: Set(dest.mode.clone()),
                    created_at: Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()),
                };
                destination::Entity::insert(dest_active).exec(conn).await?;
            }
        }

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let mut settings_to_upsert: Vec<(String, String)> = vec![
            (
                "cache_ttl_days".to_string(),
                config.settings.cache_ttl_days.to_string(),
            ),
            (
                "pause_timeout_hours".to_string(),
                config.settings.pause_timeout_hours.to_string(),
            ),
            (
                "log_retention_days".to_string(),
                config.settings.log_retention_days.to_string(),
            ),
            (
                "log_retention_count".to_string(),
                config.settings.log_retention_count.to_string(),
            ),
            (
                "log_auto_cleanup_interval".to_string(),
                config.settings.log_auto_cleanup_interval.to_string(),
            ),
            (
                "api_quota_threshold".to_string(),
                config.settings.api_quota_threshold.to_string(),
            ),
            (
                "disk_space_threshold_gb".to_string(),
                config.settings.disk_space_threshold_gb.to_string(),
            ),
            (
                "runtime_config_retention_days".to_string(),
                config.settings.runtime_config_retention_days.to_string(),
            ),
        ];

        if let Some(ref v) = config.settings.theme {
            settings_to_upsert.push(("theme".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.default_proxy {
            settings_to_upsert.push(("default_proxy".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.db_path {
            settings_to_upsert.push(("db_path".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.git_path {
            settings_to_upsert.push(("git_path".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.language {
            settings_to_upsert.push(("language".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.font_size {
            settings_to_upsert.push(("font_size".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.wizard_completed {
            settings_to_upsert.push(("wizard_completed".to_string(), v.clone()));
        }
        if let Some(v) = config.settings.listen_port {
            settings_to_upsert.push(("listen_port".to_string(), v.to_string()));
        }
        if let Some(v) = config.settings.auto_start {
            settings_to_upsert.push(("auto_start".to_string(), v.to_string()));
        }
        if let Some(ref v) = config.settings.scheduled_checksum_action {
            settings_to_upsert.push(("scheduled_checksum_action".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.default_landing_page {
            settings_to_upsert.push(("default_landing_page".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.custom_primary_color {
            settings_to_upsert.push(("custom_primary_color".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.custom_secondary_color {
            settings_to_upsert.push(("custom_secondary_color".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.custom_background_color {
            settings_to_upsert.push(("custom_background_color".to_string(), v.clone()));
        }
        if let Some(v) = config.settings.max_concurrent_syncs {
            settings_to_upsert.push(("max_concurrent_syncs".to_string(), v.to_string()));
        }
        if let Some(v) = config.settings.sync_timeout_minutes {
            settings_to_upsert.push(("sync_timeout_minutes".to_string(), v.to_string()));
        }
        if let Some(v) = config.settings.max_retry_attempts {
            settings_to_upsert.push(("max_retry_attempts".to_string(), v.to_string()));
        }
        if let Some(v) = config.settings.notif_sync_events {
            settings_to_upsert.push(("notif_sync_events".to_string(), v.to_string()));
        }
        if let Some(v) = config.settings.notif_disk_warnings {
            settings_to_upsert.push(("notif_disk_warnings".to_string(), v.to_string()));
        }
        if let Some(v) = config.settings.notif_auth_events {
            settings_to_upsert.push(("notif_auth_events".to_string(), v.to_string()));
        }
        if let Some(v) = config.settings.notif_email_digest {
            settings_to_upsert.push(("notif_email_digest".to_string(), v.to_string()));
        }
        if let Some(v) = config.settings.scheduler_interval_secs {
            settings_to_upsert.push(("scheduler_interval_secs".to_string(), v.to_string()));
        }
        if let Some(ref v) = config.settings.log_level {
            settings_to_upsert.push(("log_level".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.log_file_path {
            settings_to_upsert.push(("log_file_path".to_string(), v.clone()));
        }
        if let Some(v) = config.settings.log_rotation_size_mb {
            settings_to_upsert.push(("log_rotation_size_mb".to_string(), v.to_string()));
        }
        if let Some(v) = config.settings.log_rotation_count {
            settings_to_upsert.push(("log_rotation_count".to_string(), v.to_string()));
        }
        if let Some(ref v) = config.settings.webhook_url {
            settings_to_upsert.push(("webhook_url".to_string(), v.clone()));
        }
        if let Some(ref v) = config.settings.webhook_payload_template {
            settings_to_upsert.push(("webhook_payload_template".to_string(), v.clone()));
        }
        if let Some(ref v) = config.llm.api_key {
            settings_to_upsert.push(("llm_api_key".to_string(), v.clone()));
        }
        if let Some(ref v) = config.llm.model {
            settings_to_upsert.push(("llm_model".to_string(), v.clone()));
        }
        if let Some(ref v) = config.llm.endpoint {
            settings_to_upsert.push(("llm_endpoint".to_string(), v.clone()));
        }
        if let Some(ref v) = config.llm.api_format {
            settings_to_upsert.push(("llm_api_format".to_string(), v.clone()));
        }

        let keys: Vec<String> = settings_to_upsert.iter().map(|(k, _)| k.clone()).collect();
        setting::Entity::delete_many()
            .filter(setting::Column::Key.is_in(keys))
            .exec(conn)
            .await?;

        let active_models: Vec<setting::ActiveModel> = settings_to_upsert
            .into_iter()
            .map(|(k, v)| setting::ActiveModel {
                key: Set(k),
                value: Set(v),
                updated_at: Set(now.clone()),
            })
            .collect();
        setting::Entity::insert_many(active_models)
            .exec(conn)
            .await?;

        Ok(())
    }
}

#[async_trait]
impl ConfigRepository for ConfigRepo {
    async fn export_config(&self) -> Result<Config, DbError> {
        let roots = root_directory::Entity::find()
            .order_by_asc(root_directory::Column::Path)
            .all(&self.db)
            .await?;
        let all_folder_groups = folder_group::Entity::find().all(&self.db).await?;
        let all_settings = setting::Entity::find().all(&self.db).await?;
        let settings_map: HashMap<String, String> =
            all_settings.into_iter().map(|s| (s.key, s.value)).collect();
        let items = sync_item::Entity::find()
            .order_by_desc(sync_item::Column::CreatedAt)
            .all(&self.db)
            .await?;
        let all_dests = destination::Entity::find().all(&self.db).await?;
        let dests_by_item: HashMap<String, Vec<destination::Model>> =
            all_dests.into_iter().fold(HashMap::new(), |mut acc, d| {
                acc.entry(d.item_id.clone()).or_default().push(d);
                acc
            });
        let all_repos = git_repository::Entity::find().all(&self.db).await?;
        let repo_urls: HashMap<String, String> =
            all_repos.into_iter().map(|r| (r.id, r.url)).collect();

        let root_dirs: Vec<ConfigRootDirectory> = roots
            .iter()
            .map(|r| ConfigRootDirectory {
                id: r.id.clone(),
                path: r.path.clone(),
            })
            .collect();
        let folder_groups: Vec<ConfigFolderGroup> = all_folder_groups
            .iter()
            .map(|fg| ConfigFolderGroup {
                root_id: fg.root_id.clone(),
                path: fg.path.clone(),
            })
            .collect();

        let mut config_items = Vec::new();
        for item in &items {
            let repo_id = item.repo_id.clone().unwrap_or_default();
            let repo_url = repo_urls.get(&repo_id).cloned().unwrap_or_default();
            if repo_url.is_empty() {
                continue;
            }
            let dests = dests_by_item.get(&item.id).cloned().unwrap_or_default();
            let config_dests: Vec<ConfigDestination> = dests
                .iter()
                .map(|d| ConfigDestination {
                    root_id: d.root_id.clone(),
                    folder_group: d.folder_group.clone(),
                    destination_name: d.destination_name.clone(),
                    mode: d.mode.clone(),
                })
                .collect();
            let exclude_patterns: Vec<String> =
                serde_json::from_str(&item.exclude_patterns).unwrap_or_default();
            let release_filter = item
                .release_filter
                .as_ref()
                .filter(|s| !s.is_empty())
                .and_then(|s| match serde_json::from_str(s) {
                    Ok(val) => Some(val),
                    Err(e) => {
                        tracing::warn!(
                            error = %e,
                            raw_value = %s,
                            "db: failed to deserialize release_filter"
                        );
                        None
                    }
                });
            config_items.push(ConfigItem {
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
                item_type: item.item_type.clone(),
                mirror: item.mirror,
                proxy: item.proxy.clone(),
                exclude_patterns,
                release_filter,
                destinations: config_dests,
                schedule: None,
            });
        }

        let cache_ttl = settings_map
            .get("cache_ttl_days")
            .and_then(|v| match v.parse() {
                Ok(val) => Some(val),
                Err(e) => {
                    tracing::warn!(
                        error = %e,
                        raw_value = %v,
                        "db: failed to parse cache_ttl_days setting"
                    );
                    None
                }
            })
            .unwrap_or(7);
        let pause_timeout = settings_map
            .get("pause_timeout_hours")
            .and_then(|v| match v.parse() {
                Ok(val) => Some(val),
                Err(e) => {
                    tracing::warn!(
                        error = %e,
                        raw_value = %v,
                        "db: failed to parse pause_timeout_hours setting"
                    );
                    None
                }
            })
            .unwrap_or(24);

        let default_proxy_raw = settings_map.get("default_proxy").cloned();
        let default_proxy_masked = default_proxy_raw.as_ref().map(|p| redact_credentials(p));

        let raw_api_key = settings_map.get("llm_api_key").cloned();
        let masked_api_key = raw_api_key.as_deref().map(Self::mask_api_key);

        Ok(Config {
            schema_version: 4,
            settings: ConfigSettings {
                default_proxy: default_proxy_masked,
                cache_ttl_days: cache_ttl,
                db_path: settings_map.get("db_path").cloned(),
                pause_timeout_hours: pause_timeout,
                git_path: settings_map.get("git_path").cloned(),
                theme: settings_map.get("theme").cloned(),
                language: settings_map.get("language").cloned(),
                font_size: settings_map.get("font_size").cloned(),
                log_retention_days: settings_map
                    .get("log_retention_days")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(30),
                log_retention_count: settings_map
                    .get("log_retention_count")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(1000),
                log_auto_cleanup_interval: settings_map
                    .get("log_auto_cleanup_interval")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(300),
                wizard_completed: settings_map.get("wizard_completed").cloned(),
                listen_port: settings_map.get("listen_port").and_then(|v| v.parse().ok()),
                auto_start: settings_map.get("auto_start").map(|v| v == "true"),
                scheduled_checksum_action: settings_map.get("scheduled_checksum_action").cloned(),
                api_quota_threshold: settings_map
                    .get("api_quota_threshold")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(5),
                disk_space_threshold_gb: settings_map
                    .get("disk_space_threshold_gb")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(1),
                default_landing_page: settings_map.get("default_landing_page").cloned(),
                runtime_config_retention_days: settings_map
                    .get("runtime_config_retention_days")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(14),
                custom_primary_color: settings_map.get("custom_primary_color").cloned(),
                custom_secondary_color: settings_map.get("custom_secondary_color").cloned(),
                custom_background_color: settings_map.get("custom_background_color").cloned(),
                max_concurrent_syncs: settings_map
                    .get("max_concurrent_syncs")
                    .and_then(|v| v.parse().ok()),
                sync_timeout_minutes: settings_map
                    .get("sync_timeout_minutes")
                    .and_then(|v| v.parse().ok()),
                max_retry_attempts: settings_map
                    .get("max_retry_attempts")
                    .and_then(|v| v.parse().ok()),
                notif_sync_events: settings_map.get("notif_sync_events").map(|v| v == "true"),
                notif_disk_warnings: settings_map.get("notif_disk_warnings").map(|v| v == "true"),
                notif_auth_events: settings_map.get("notif_auth_events").map(|v| v == "true"),
                notif_email_digest: settings_map.get("notif_email_digest").map(|v| v == "true"),
                scheduler_interval_secs: settings_map
                    .get("scheduler_interval_secs")
                    .and_then(|v| v.parse().ok()),
                log_level: settings_map.get("log_level").cloned(),
                log_file_path: settings_map.get("log_file_path").cloned(),
                log_rotation_size_mb: settings_map
                    .get("log_rotation_size_mb")
                    .and_then(|v| v.parse().ok()),
                log_rotation_count: settings_map
                    .get("log_rotation_count")
                    .and_then(|v| v.parse().ok()),
                webhook_url: settings_map.get("webhook_url").cloned(),
                webhook_payload_template: settings_map.get("webhook_payload_template").cloned(),
            },
            root_directories: root_dirs,
            folder_groups,
            items: config_items,
            llm: ConfigLlm {
                api_key: masked_api_key,
                model: settings_map.get("llm_model").cloned(),
                endpoint: settings_map.get("llm_endpoint").cloned(),
                api_format: settings_map.get("llm_api_format").cloned(),
            },
            exported_at: Some(chrono::Utc::now().to_rfc3339()),
        })
    }

    async fn import_config(&self, config: &Config) -> Result<(), DbError> {
        let _lock = self._import_lock.lock().await;

        self.db
            .execute_unprepared("BEGIN")
            .await
            .map_err(DbError::SeaOrm)?;

        let result = Self::do_import(&self.db, config).await;

        match result {
            Ok(()) => {
                self.db
                    .execute_unprepared("COMMIT")
                    .await
                    .map_err(DbError::SeaOrm)?;
                Ok(())
            }
            Err(e) => {
                let _ = self.db.execute_unprepared("ROLLBACK").await;
                Err(e)
            }
        }
    }

    async fn import_config_in_transaction(
        &self,
        config: &Config,
        txn: &sea_orm::DatabaseTransaction,
    ) -> Result<(), DbError> {
        Self::do_import(txn, config).await
    }

    async fn create_root_directory(&self, path: &str) -> Result<RootDirectory, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let active = root_directory::ActiveModel {
            id: Set(id.clone()),
            path: Set(path.to_string()),
            created_at: Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()),
        };
        root_directory::Entity::insert(active)
            .exec(&self.db)
            .await?;
        Ok(RootDirectory {
            id,
            path: path.to_string(),
        })
    }

    async fn delete_root_directory(&self, id: &str) -> Result<(), DbError> {
        root_directory::Entity::delete_many()
            .filter(root_directory::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn list_root_directories(&self) -> Result<Vec<RootDirectory>, DbError> {
        let rows = root_directory::Entity::find()
            .order_by_asc(root_directory::Column::Path)
            .all(&self.db)
            .await?;
        Ok(rows
            .into_iter()
            .map(|m| RootDirectory {
                id: m.id,
                path: m.path,
            })
            .collect())
    }

    async fn get_root_directory(&self, id: &str) -> Result<Option<RootDirectory>, DbError> {
        let row = root_directory::Entity::find()
            .filter(root_directory::Column::Id.eq(id))
            .one(&self.db)
            .await?;
        Ok(row.map(|m| RootDirectory {
            id: m.id,
            path: m.path,
        }))
    }

    async fn create_folder_group(&self, root_id: &str, path: &str) -> Result<(), DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let active = folder_group::ActiveModel {
            id: Set(id),
            root_id: Set(root_id.to_string()),
            path: Set(path.to_string()),
            created_at: Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()),
        };
        folder_group::Entity::insert(active).exec(&self.db).await?;
        Ok(())
    }

    async fn delete_folder_group(&self, root_id: &str, path: &str) -> Result<(), DbError> {
        folder_group::Entity::delete_many()
            .filter(folder_group::Column::RootId.eq(root_id))
            .filter(folder_group::Column::Path.eq(path))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn list_folder_groups_by_root(&self, root_id: &str) -> Result<Vec<FolderGroup>, DbError> {
        let rows = folder_group::Entity::find()
            .filter(folder_group::Column::RootId.eq(root_id))
            .order_by_asc(folder_group::Column::Path)
            .all(&self.db)
            .await?;
        Ok(rows
            .into_iter()
            .map(|m| FolderGroup {
                root_id: m.root_id,
                path: m.path,
            })
            .collect())
    }
}
