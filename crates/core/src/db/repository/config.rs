use async_trait::async_trait;
use sea_orm::*;
use std::collections::HashMap;
use tokio::sync::Mutex;

use crate::config::{
    Config, ConfigDestination, ConfigFolderGroup, ConfigItem, ConfigLlm, ConfigRootDirectory,
    ConfigSettings, GroupPresence, MergeMode,
};
use crate::db::entity::{
    destination, dock_repository, folder_group, git_repository, repo_collection, root_directory,
    run_log, schedule, setting, sync_item,
};
use crate::error::DbError;
use crate::models::{FolderGroup, RootDirectory};
use crate::repository::ConfigRepository;

fn is_truthy(v: &str) -> bool {
    matches!(v.to_ascii_lowercase().as_str(), "true" | "1" | "yes")
}

pub struct ConfigRepo {
    db: DatabaseConnection,
    import_lock: Mutex<()>,
}

impl ConfigRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self {
            db,
            import_lock: Mutex::new(()),
        }
    }

    async fn do_import<C: ConnectionTrait>(
        conn: &C,
        config: &Config,
        merge_mode: MergeMode,
        presence: &GroupPresence,
    ) -> Result<(), DbError> {
        let is_full = merge_mode == MergeMode::Full;

        if is_full || presence.root_directories {
            root_directory::Entity::delete_many().exec(conn).await?;
            for root in &config.root_directories {
                let active = root_directory::ActiveModel {
                    id: Set(root.id.clone()),
                    path: Set(root.path.clone()),
                    created_at: Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()),
                };
                root_directory::Entity::insert(active).exec(conn).await?;
            }
        }

        if is_full || presence.folder_groups {
            folder_group::Entity::delete_many().exec(conn).await?;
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
        }

        if is_full || presence.items {
            destination::Entity::delete_many().exec(conn).await?;
            schedule::Entity::delete_many().exec(conn).await?;
            sync_item::Entity::delete_many().exec(conn).await?;

            for item in &config.items {
                let id = uuid::Uuid::new_v4().to_string();
                let excludes = serde_json::to_string(&item.exclude_patterns).unwrap_or_else(|e| {
                    tracing::warn!(error = %e, "import: failed to serialize exclude_patterns, using empty array");
                    "[]".to_string()
                });
                let release_filter = item.release_filter.as_ref().map(|f| {
                    serde_json::to_string(f).unwrap_or_else(|e| {
                        tracing::warn!(error = %e, "import: failed to serialize release_filter");
                        "{}".to_string()
                    })
                });
                let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

                // Config files exported before the item-type vocabulary
                // unification may still carry the legacy 'repo' value for
                // source items; normalize it on import so the database keeps
                // the canonical 'source' vocabulary.
                let item_type = if item.item_type == "repo" {
                    "source".to_string()
                } else {
                    item.item_type.clone()
                };

                let active = sync_item::ActiveModel {
                    id: Set(id.clone()),
                    source_url: Set(item.source_url.clone()),
                    repo_url: Set(item.repo_url.clone()),
                    branch: Set(item.branch.clone()),
                    source_path: Set(item.source_path.clone()),
                    item_type: Set(item_type),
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
                    sync_timeout_seconds: Set(None),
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

                if let Some(ref schedule) = item.schedule {
                    let schedule_active = schedule::ActiveModel {
                        item_id: Set(id.clone()),
                        cron: Set(schedule.cron.clone()),
                        enabled: Set(schedule.enabled),
                        created_at: Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()),
                    };
                    schedule::Entity::insert(schedule_active).exec(conn).await?;
                }
            }
        }

        if is_full {
            tracing::warn!("config: full import will delete run_log, dock_repository, repo_collection, and git_repository tables");
            run_log::Entity::delete_many().exec(conn).await?;
            dock_repository::Entity::delete_many().exec(conn).await?;
            // INV-RC-3: memberships go with the repositories they point
            // at — a full import rebuilds git_repository from scratch, so
            // stale repo_collections rows would be orphans.
            repo_collection::Entity::delete_many().exec(conn).await?;
            git_repository::Entity::delete_many().exec(conn).await?;
        }

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let mut settings_to_upsert: Vec<(String, String)> = Vec::new();

        if is_full || presence.settings {
            settings_to_upsert.extend(build_settings_pairs(&config.settings));
        }

        if is_full || presence.llm {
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
        }

        if !settings_to_upsert.is_empty() {
            if is_full {
                setting::Entity::delete_many().exec(conn).await?;
            } else {
                let keys: Vec<String> = settings_to_upsert.iter().map(|(k, _)| k.clone()).collect();
                setting::Entity::delete_many()
                    .filter(setting::Column::Key.is_in(keys))
                    .exec(conn)
                    .await?;
            }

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
        }

        let items_modified = is_full || presence.items;

        if items_modified {
            link_sync_items_to_repositories(conn).await?;
            cleanup_orphan_sync_items(conn).await?;
        }

        Ok(())
    }
}

// Import-time twin of the m20261214_backfill_sync_item_repo_id migration:
// resolve sync_items.repo_id from git_repositories by exact repo_url == url
// match. Runs after the full-import table wipes (a full import empties
// git_repositories), so a resolved id always references a surviving
// repository and the orphan cleanup that follows never deletes a freshly
// linked item. Exact match reuses the runtime precedent
// (GitRepoRepository::find_by_url) and the export contract, which writes the
// canonical git_repositories.url into each item's repo_url; URLs that merely
// differ in form (trailing slash, ".git" suffix) stay unlinked.
async fn link_sync_items_to_repositories<C: ConnectionTrait>(conn: &C) -> Result<(), DbError> {
    let result = conn
        .execute_unprepared(
            "UPDATE sync_items SET repo_id = (SELECT id FROM git_repositories WHERE url = sync_items.repo_url) WHERE repo_id IS NULL AND repo_url <> ''",
        )
        .await
        .map_err(DbError::SeaOrm)?;

    if result.rows_affected() > 0 {
        tracing::debug!(
            linked_items = result.rows_affected(),
            "import: linked sync items to repositories by repo_url"
        );
    }

    // Items whose repo_url matches no repository keep repo_id NULL on
    // purpose: a config may legitimately reference repositories that were
    // not imported alongside it. Log the gap so it stays visible.
    let unmatched: Vec<sync_item::Model> = sync_item::Entity::find()
        .filter(sync_item::Column::RepoId.is_null())
        .filter(sync_item::Column::RepoUrl.ne(""))
        .all(conn)
        .await?;
    if !unmatched.is_empty() {
        let urls: Vec<String> = unmatched
            .iter()
            .map(|m| crate::utils::redact_credentials(&m.repo_url))
            .collect();
        tracing::debug!(
            unmatched_items = unmatched.len(),
            repo_urls = ?urls,
            "import: sync items kept unlinked (no repository matches repo_url)"
        );
    }

    Ok(())
}

fn build_settings_pairs(settings: &ConfigSettings) -> Vec<(String, String)> {
    let mut pairs: Vec<(String, String)> = vec![
        (
            "cache_ttl_days".to_string(),
            settings.cache_ttl_days.to_string(),
        ),
        (
            "pause_timeout_hours".to_string(),
            settings.pause_timeout_hours.to_string(),
        ),
        (
            "log_retention_days".to_string(),
            settings.log_retention_days.to_string(),
        ),
        (
            "log_retention_count".to_string(),
            settings.log_retention_count.to_string(),
        ),
        (
            "log_auto_cleanup_interval".to_string(),
            settings.log_auto_cleanup_interval.to_string(),
        ),
        (
            "api_quota_threshold".to_string(),
            settings.api_quota_threshold.to_string(),
        ),
        (
            "disk_space_threshold_gb".to_string(),
            settings.disk_space_threshold_gb.to_string(),
        ),
        (
            "runtime_config_retention_days".to_string(),
            settings.runtime_config_retention_days.to_string(),
        ),
    ];

    if let Some(ref v) = settings.theme {
        pairs.push(("theme".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.default_proxy {
        pairs.push(("default_proxy".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.db_path {
        pairs.push(("db_path".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.git_path {
        pairs.push(("git_path".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.language {
        pairs.push(("language".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.font_size {
        pairs.push(("font_size".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.wizard_completed {
        pairs.push(("wizard_completed".to_string(), v.clone()));
    }
    if let Some(v) = settings.listen_port {
        pairs.push(("listen_port".to_string(), v.to_string()));
    }
    if let Some(v) = settings.auto_start {
        pairs.push(("auto_start".to_string(), v.to_string()));
    }
    if let Some(ref v) = settings.scheduled_checksum_action {
        pairs.push(("scheduled_checksum_action".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.default_landing_page {
        pairs.push(("default_landing_page".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.custom_primary_color {
        pairs.push(("custom_primary_color".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.custom_secondary_color {
        pairs.push(("custom_secondary_color".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.custom_background_color {
        pairs.push(("custom_background_color".to_string(), v.clone()));
    }
    if let Some(v) = settings.max_concurrent_syncs {
        pairs.push(("max_concurrent_syncs".to_string(), v.to_string()));
    }
    if let Some(v) = settings.max_concurrent_release_syncs {
        pairs.push(("max_concurrent_release_syncs".to_string(), v.to_string()));
    }
    if let Some(v) = settings.sync_timeout_minutes {
        pairs.push(("sync_timeout_minutes".to_string(), v.to_string()));
    }
    if let Some(v) = settings.max_retry_attempts {
        pairs.push(("max_retry_attempts".to_string(), v.to_string()));
    }
    if let Some(v) = settings.notif_sync_events {
        pairs.push(("notif_sync_events".to_string(), v.to_string()));
    }
    if let Some(v) = settings.notif_disk_warnings {
        pairs.push(("notif_disk_warnings".to_string(), v.to_string()));
    }
    if let Some(v) = settings.notif_auth_events {
        pairs.push(("notif_auth_events".to_string(), v.to_string()));
    }
    if let Some(v) = settings.notif_email_digest {
        pairs.push(("notif_email_digest".to_string(), v.to_string()));
    }
    if let Some(v) = settings.scheduler_interval_secs {
        pairs.push(("scheduler_interval_secs".to_string(), v.to_string()));
    }
    if let Some(ref v) = settings.log_level {
        pairs.push(("log_level".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.log_file_path {
        pairs.push(("log_file_path".to_string(), v.clone()));
    }
    if let Some(v) = settings.log_rotation_size_mb {
        pairs.push(("log_rotation_size_mb".to_string(), v.to_string()));
    }
    if let Some(v) = settings.log_rotation_count {
        pairs.push(("log_rotation_count".to_string(), v.to_string()));
    }
    if let Some(ref v) = settings.webhook_url {
        pairs.push(("webhook_url".to_string(), v.clone()));
    }
    if let Some(ref v) = settings.webhook_payload_template {
        pairs.push(("webhook_payload_template".to_string(), v.clone()));
    }
    pairs.push((
        "anomaly_threshold_percent".to_string(),
        settings.anomaly_threshold_percent.to_string(),
    ));
    pairs.push((
        "mass_deletion_threshold_percent".to_string(),
        settings.mass_deletion_threshold_percent.to_string(),
    ));

    pairs
}

async fn cleanup_orphan_sync_items<C: ConnectionTrait>(conn: &C) -> Result<(), DbError> {
    conn.execute_unprepared(
        "DELETE FROM sync_items WHERE repo_id IS NOT NULL AND repo_id NOT IN (SELECT id FROM git_repositories)",
    )
    .await
    .map_err(DbError::SeaOrm)?;

    conn.execute_unprepared(
        "DELETE FROM sync_items WHERE dock_id IS NOT NULL AND dock_id NOT IN (SELECT id FROM docks)",
    )
    .await
    .map_err(DbError::SeaOrm)?;

    Ok(())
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

        let all_schedules = schedule::Entity::find().all(&self.db).await?;
        let schedules_by_item: HashMap<String, schedule::Model> = all_schedules
            .into_iter()
            .map(|s| (s.item_id.clone(), s))
            .collect();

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
        let mut skipped_count = 0u64;
        for item in &items {
            let repo_id = item.repo_id.clone().unwrap_or_default();
            let repo_url = repo_urls
                .get(&repo_id)
                .cloned()
                .filter(|u| !u.is_empty())
                .unwrap_or_else(|| item.repo_url.clone());
            if repo_url.is_empty() {
                skipped_count += 1;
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
            let exclude_patterns: Vec<String> = match serde_json::from_str(&item.exclude_patterns) {
                Ok(val) => val,
                Err(e) => {
                    tracing::warn!(
                        error = %e,
                        item_id = %item.id,
                        raw_value = %item.exclude_patterns,
                        "db: failed to deserialize exclude_patterns"
                    );
                    Vec::new()
                }
            };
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
            let schedule = schedules_by_item
                .get(&item.id)
                .map(|s| crate::config::ConfigSchedule {
                    cron: s.cron.clone(),
                    enabled: s.enabled,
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
                schedule,
            });
        }
        if skipped_count > 0 {
            tracing::warn!(
                skipped_count = skipped_count,
                "export: skipped items with empty repo_url"
            );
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

        let raw_api_key = settings_map.get("llm_api_key").cloned();

        Ok(Config {
            schema_version: 4,
            settings: ConfigSettings {
                default_proxy: default_proxy_raw,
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
                auto_start: settings_map.get("auto_start").map(|v| is_truthy(v)),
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
                max_concurrent_release_syncs: settings_map
                    .get("max_concurrent_release_syncs")
                    .and_then(|v| v.parse().ok()),
                sync_timeout_minutes: settings_map
                    .get("sync_timeout_minutes")
                    .and_then(|v| v.parse().ok()),
                max_retry_attempts: settings_map
                    .get("max_retry_attempts")
                    .and_then(|v| v.parse().ok()),
                notif_sync_events: settings_map
                    .get("notif_sync_events")
                    .map(|v| is_truthy(v))
                    .or(Some(true)),
                notif_disk_warnings: settings_map
                    .get("notif_disk_warnings")
                    .map(|v| is_truthy(v))
                    .or(Some(true)),
                notif_auth_events: settings_map
                    .get("notif_auth_events")
                    .map(|v| is_truthy(v))
                    .or(Some(true)),
                notif_email_digest: settings_map
                    .get("notif_email_digest")
                    .map(|v| is_truthy(v))
                    .or(Some(false)),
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
                anomaly_threshold_percent: settings_map
                    .get("anomaly_threshold_percent")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(10.0),
                mass_deletion_threshold_percent: settings_map
                    .get("mass_deletion_threshold_percent")
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(50),
            },
            root_directories: root_dirs,
            folder_groups,
            items: config_items,
            llm: ConfigLlm {
                api_key: raw_api_key,
                model: settings_map.get("llm_model").cloned(),
                endpoint: settings_map.get("llm_endpoint").cloned(),
                api_format: settings_map.get("llm_api_format").cloned(),
            },
            exported_at: Some(chrono::Utc::now().to_rfc3339()),
        })
    }

    async fn import_config(
        &self,
        config: &Config,
        merge_mode: MergeMode,
        presence: &GroupPresence,
    ) -> Result<(), DbError> {
        let _lock = self.import_lock.lock().await;

        let config = config.clone();
        let presence = presence.clone();

        self.db
            .transaction::<_, _, DbError>(|txn| {
                Box::pin(async move { Self::do_import(txn, &config, merge_mode, &presence).await })
            })
            .await
            .map_err(|e| match e {
                TransactionError::Connection(e) => DbError::SeaOrm(e),
                TransactionError::Transaction(e) => e,
            })
    }

    async fn import_config_in_transaction(
        &self,
        config: &Config,
        merge_mode: MergeMode,
        presence: &GroupPresence,
        txn: &sea_orm::DatabaseTransaction,
    ) -> Result<(), DbError> {
        Self::do_import(txn, config, merge_mode, presence).await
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migration::Migrator;
    use sea_orm_migration::MigratorTrait;

    async fn setup_test_db() -> DatabaseConnection {
        let db = Database::connect("sqlite::memory:").await.unwrap();
        Migrator::up(&db, None).await.unwrap();
        db
    }

    async fn insert_sync_item(
        db: &DatabaseConnection,
        id: &str,
        repo_id: Option<&str>,
        dock_id: Option<&str>,
    ) {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = sync_item::ActiveModel {
            id: Set(id.to_string()),
            source_url: Set("https://example.com/repo.git".to_string()),
            repo_url: Set("https://example.com/repo.git".to_string()),
            branch: Set("main".to_string()),
            source_path: Set("".to_string()),
            item_type: Set("source".to_string()),
            mirror: Set(false),
            proxy: Set(None),
            exclude_patterns: Set("[]".to_string()),
            release_filter: Set(None),
            last_status: Set(None),
            last_synced_at: Set(None),
            last_commit: Set(None),
            dock_id: Set(dock_id.map(|s| s.to_string())),
            repo_id: Set(repo_id.map(|s| s.to_string())),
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
            sync_timeout_seconds: Set(None),
        };
        sync_item::Entity::insert(active).exec(db).await.unwrap();
    }

    async fn insert_git_repo(db: &DatabaseConnection, id: &str) {
        insert_git_repo_with_url(db, id, "https://example.com/repo.git").await;
    }

    async fn insert_git_repo_with_url(db: &DatabaseConnection, id: &str, url: &str) {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = git_repository::ActiveModel {
            id: Set(id.to_string()),
            url: Set(url.to_string()),
            protocol: Set("https".to_string()),
            platform: Set(crate::platform::detection::detect_platform(url, &[])
                .unwrap_or_else(|_| "unknown".to_string())),
            owner: Set("owner".to_string()),
            repo: Set("repo".to_string()),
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

    async fn insert_dock(db: &DatabaseConnection, id: &str) {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = crate::db::entity::dock::ActiveModel {
            id: Set(id.to_string()),
            name: Set("test-dock".to_string()),
            root_path: Set("/tmp/dock".to_string()),
            naming_strategy: Set("flat".to_string()),
            default_proxy: Set(None),
            default_sync_frequency: Set(None),
            scheduler_enabled: Set(false),
            path_size: Set(None),
            path_files_count: Set(None),
            group_name: Set(None),
            migration_state: Set("none".to_string()),
            sort_order: Set(None),
            created_at: Set(now),
        };
        crate::db::entity::dock::Entity::insert(active)
            .exec(db)
            .await
            .unwrap();
    }

    async fn count_sync_items(db: &DatabaseConnection) -> u64 {
        sync_item::Entity::find().count(db).await.unwrap()
    }

    #[tokio::test]
    async fn orphan_cleanup_removes_dangling_sync_items() {
        let db = setup_test_db().await;

        insert_git_repo(&db, "repo-1").await;
        insert_dock(&db, "dock-1").await;

        insert_sync_item(&db, "valid-repo", Some("repo-1"), None).await;
        insert_sync_item(&db, "valid-dock", None, Some("dock-1")).await;
        insert_sync_item(&db, "orphan-repo", Some("nonexistent-repo"), None).await;
        insert_sync_item(&db, "orphan-dock", None, Some("nonexistent-dock")).await;
        insert_sync_item(&db, "orphan-both", Some("bad-repo"), Some("bad-dock")).await;

        assert_eq!(count_sync_items(&db).await, 5);

        cleanup_orphan_sync_items(&db).await.unwrap();

        assert_eq!(count_sync_items(&db).await, 2);

        let remaining: Vec<String> = sync_item::Entity::find()
            .all(&db)
            .await
            .unwrap()
            .into_iter()
            .map(|m| m.id)
            .collect();
        assert!(remaining.contains(&"valid-repo".to_string()));
        assert!(remaining.contains(&"valid-dock".to_string()));
        assert!(!remaining.contains(&"orphan-repo".to_string()));
        assert!(!remaining.contains(&"orphan-dock".to_string()));
        assert!(!remaining.contains(&"orphan-both".to_string()));
    }

    #[tokio::test]
    async fn orphan_cleanup_preserves_valid_records() {
        let db = setup_test_db().await;

        insert_git_repo(&db, "repo-1").await;
        insert_dock(&db, "dock-1").await;

        insert_sync_item(&db, "valid-repo-id", Some("repo-1"), None).await;
        insert_sync_item(&db, "valid-dock-id", None, Some("dock-1")).await;
        insert_sync_item(&db, "valid-both", Some("repo-1"), Some("dock-1")).await;
        insert_sync_item(&db, "null-both", None, None).await;

        assert_eq!(count_sync_items(&db).await, 4);

        cleanup_orphan_sync_items(&db).await.unwrap();

        assert_eq!(count_sync_items(&db).await, 4);

        let remaining: Vec<String> = sync_item::Entity::find()
            .all(&db)
            .await
            .unwrap()
            .into_iter()
            .map(|m| m.id)
            .collect();
        assert!(remaining.contains(&"valid-repo-id".to_string()));
        assert!(remaining.contains(&"valid-dock-id".to_string()));
        assert!(remaining.contains(&"valid-both".to_string()));
        assert!(remaining.contains(&"null-both".to_string()));
    }

    async fn insert_root_directory(db: &DatabaseConnection, id: &str, path: &str) {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = root_directory::ActiveModel {
            id: Set(id.to_string()),
            path: Set(path.to_string()),
            created_at: Set(now),
        };
        root_directory::Entity::insert(active)
            .exec(db)
            .await
            .unwrap();
    }

    async fn insert_folder_group(db: &DatabaseConnection, root_id: &str, path: &str) {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = folder_group::ActiveModel {
            id: Set(id),
            root_id: Set(root_id.to_string()),
            path: Set(path.to_string()),
            created_at: Set(now),
        };
        folder_group::Entity::insert(active).exec(db).await.unwrap();
    }

    async fn insert_setting(db: &DatabaseConnection, key: &str, value: &str) {
        setting::Entity::delete_many()
            .filter(setting::Column::Key.eq(key))
            .exec(db)
            .await
            .unwrap();
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = setting::ActiveModel {
            key: Set(key.to_string()),
            value: Set(value.to_string()),
            updated_at: Set(now),
        };
        setting::Entity::insert(active).exec(db).await.unwrap();
    }

    fn make_test_config(settings: ConfigSettings) -> Config {
        Config {
            schema_version: 4,
            settings,
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        }
    }

    #[tokio::test]
    async fn incremental_import_preserves_other_groups() {
        let db = setup_test_db().await;

        insert_root_directory(&db, "root-1", "/data/repos").await;
        insert_folder_group(&db, "root-1", "group-a").await;
        insert_sync_item(&db, "item-1", None, None).await;
        insert_setting(&db, "theme", "dark").await;
        insert_setting(&db, "llm_model", "gpt-4").await;

        assert_eq!(count_sync_items(&db).await, 1);
        assert_eq!(root_directory::Entity::find().count(&db).await.unwrap(), 1);
        assert_eq!(folder_group::Entity::find().count(&db).await.unwrap(), 1);

        let config = make_test_config(ConfigSettings {
            theme: Some("light".to_string()),
            ..Default::default()
        });

        let presence = GroupPresence {
            settings: true,
            ..Default::default()
        };

        ConfigRepo::do_import(&db, &config, MergeMode::Incremental, &presence)
            .await
            .unwrap();

        assert_eq!(
            root_directory::Entity::find().count(&db).await.unwrap(),
            1,
            "root_directories should be untouched"
        );
        assert_eq!(
            folder_group::Entity::find().count(&db).await.unwrap(),
            1,
            "folder_groups should be untouched"
        );
        assert_eq!(
            count_sync_items(&db).await,
            1,
            "sync_items should be untouched"
        );

        let theme_setting = setting::Entity::find()
            .filter(setting::Column::Key.eq("theme"))
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(theme_setting.value, "light");

        let llm_setting = setting::Entity::find()
            .filter(setting::Column::Key.eq("llm_model"))
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(llm_setting.value, "gpt-4");
    }

    #[tokio::test]
    async fn full_import_wipes_and_replaces() {
        let db = setup_test_db().await;

        insert_root_directory(&db, "root-old", "/old/path").await;
        insert_folder_group(&db, "root-old", "old-group").await;
        insert_sync_item(&db, "old-item", None, None).await;
        insert_setting(&db, "theme", "dark").await;

        let config = Config {
            schema_version: 4,
            settings: ConfigSettings {
                theme: Some("light".to_string()),
                ..Default::default()
            },
            root_directories: vec![ConfigRootDirectory {
                id: "root-new".to_string(),
                path: "/new/path".to_string(),
            }],
            folder_groups: vec![ConfigFolderGroup {
                root_id: "root-new".to_string(),
                path: "new-group".to_string(),
            }],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };

        ConfigRepo::do_import(&db, &config, MergeMode::Full, &GroupPresence::all_true())
            .await
            .unwrap();

        assert_eq!(root_directory::Entity::find().count(&db).await.unwrap(), 1);
        let root = root_directory::Entity::find()
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(root.id, "root-new");
        assert_eq!(root.path, "/new/path");

        assert_eq!(folder_group::Entity::find().count(&db).await.unwrap(), 1);
        let fg = folder_group::Entity::find()
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(fg.root_id, "root-new");
        assert_eq!(fg.path, "new-group");

        assert_eq!(count_sync_items(&db).await, 0);

        let theme_setting = setting::Entity::find()
            .filter(setting::Column::Key.eq("theme"))
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(theme_setting.value, "light");
    }

    #[tokio::test]
    async fn import_normalizes_legacy_repo_item_type() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![ConfigItem {
                source_url: "https://example.com/repo.git".to_string(),
                repo_url: "https://example.com/repo.git".to_string(),
                branch: "main".to_string(),
                source_path: String::new(),
                item_type: "repo".to_string(),
                mirror: false,
                proxy: None,
                exclude_patterns: vec![],
                release_filter: None,
                destinations: vec![],
                schedule: None,
            }],
            llm: ConfigLlm::default(),
            exported_at: None,
        };

        repo.import_config(&config, MergeMode::Full, &GroupPresence::all_true())
            .await
            .unwrap();

        let item = sync_item::Entity::find().one(&db).await.unwrap().unwrap();
        assert_eq!(
            item.item_type, "source",
            "importing a config with the legacy 'repo' item type must write 'source'"
        );
    }

    fn make_config_item_with_repo_url(repo_url: &str) -> ConfigItem {
        ConfigItem {
            source_url: repo_url.to_string(),
            repo_url: repo_url.to_string(),
            branch: "main".to_string(),
            source_path: String::new(),
            item_type: "source".to_string(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            destinations: vec![],
            schedule: None,
        }
    }

    fn make_config_with_items(items: Vec<ConfigItem>) -> Config {
        Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![],
            folder_groups: vec![],
            items,
            llm: ConfigLlm::default(),
            exported_at: None,
        }
    }

    #[tokio::test]
    async fn import_links_sync_items_to_matching_repositories() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        insert_git_repo_with_url(&db, "repo-1", "https://example.com/linked.git").await;

        let config = make_config_with_items(vec![make_config_item_with_repo_url(
            "https://example.com/linked.git",
        )]);
        let presence = GroupPresence {
            items: true,
            ..Default::default()
        };

        repo.import_config(&config, MergeMode::Incremental, &presence)
            .await
            .unwrap();

        let item = sync_item::Entity::find().one(&db).await.unwrap().unwrap();
        assert_eq!(
            item.repo_id.as_deref(),
            Some("repo-1"),
            "an imported item must link to the repository matching its repo_url"
        );

        // The repository drawer task filter resolves items through exactly
        // this repo_id lookup, so the linked item must be visible to it.
        let visible_ids: Vec<String> = sync_item::Entity::find()
            .filter(sync_item::Column::RepoId.eq("repo-1"))
            .all(&db)
            .await
            .unwrap()
            .into_iter()
            .map(|m| m.id)
            .collect();
        assert!(
            visible_ids.contains(&item.id),
            "the repository-scoped item lookup must find the linked item"
        );
    }

    #[tokio::test]
    async fn import_keeps_repo_id_null_without_matching_repository() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        insert_git_repo_with_url(&db, "repo-1", "https://example.com/other.git").await;

        let config = make_config_with_items(vec![make_config_item_with_repo_url(
            "https://example.com/linked.git",
        )]);
        let presence = GroupPresence {
            items: true,
            ..Default::default()
        };

        repo.import_config(&config, MergeMode::Incremental, &presence)
            .await
            .unwrap();

        assert_eq!(
            count_sync_items(&db).await,
            1,
            "an item without a matching repository must not block the import"
        );
        let item = sync_item::Entity::find().one(&db).await.unwrap().unwrap();
        assert_eq!(
            item.repo_id, None,
            "an item whose repo_url matches no repository must keep repo_id NULL"
        );
    }

    #[tokio::test]
    async fn full_import_wipes_repositories_before_linking_items() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        insert_git_repo_with_url(&db, "repo-old", "https://example.com/linked.git").await;

        let config = make_config_with_items(vec![make_config_item_with_repo_url(
            "https://example.com/linked.git",
        )]);

        repo.import_config(&config, MergeMode::Full, &GroupPresence::all_true())
            .await
            .unwrap();

        // A full import empties git_repositories before the linking pass
        // runs, so the item finds no match and keeps repo_id NULL — a
        // dangling id would make the orphan cleanup delete the item.
        assert_eq!(
            count_sync_items(&db).await,
            1,
            "the imported item must survive the orphan cleanup"
        );
        let item = sync_item::Entity::find().one(&db).await.unwrap().unwrap();
        assert_eq!(item.repo_id, None);
        assert_eq!(
            git_repository::Entity::find().count(&db).await.unwrap(),
            0,
            "full import must still wipe git_repositories"
        );
    }

    #[tokio::test]
    async fn import_config_atomic_success_persists_all() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        let config = Config {
            schema_version: 4,
            settings: ConfigSettings {
                theme: Some("dark".to_string()),
                ..Default::default()
            },
            root_directories: vec![ConfigRootDirectory {
                id: "root-1".to_string(),
                path: "/data/repos".to_string(),
            }],
            folder_groups: vec![ConfigFolderGroup {
                root_id: "root-1".to_string(),
                path: "group-a".to_string(),
            }],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };

        repo.import_config(&config, MergeMode::Full, &GroupPresence::all_true())
            .await
            .unwrap();

        assert_eq!(root_directory::Entity::find().count(&db).await.unwrap(), 1);
        let root = root_directory::Entity::find()
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(root.id, "root-1");
        assert_eq!(root.path, "/data/repos");

        assert_eq!(folder_group::Entity::find().count(&db).await.unwrap(), 1);

        let theme = setting::Entity::find()
            .filter(setting::Column::Key.eq("theme"))
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(theme.value, "dark");
    }

    #[tokio::test]
    async fn import_config_atomic_rollback_on_failure() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        insert_root_directory(&db, "root-original", "/original/path").await;
        insert_setting(&db, "theme", "dark").await;

        assert_eq!(root_directory::Entity::find().count(&db).await.unwrap(), 1);

        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![
                ConfigRootDirectory {
                    id: "dup-1".to_string(),
                    path: "/dup/path".to_string(),
                },
                ConfigRootDirectory {
                    id: "dup-2".to_string(),
                    path: "/dup/path".to_string(),
                },
            ],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };

        let result = repo
            .import_config(&config, MergeMode::Full, &GroupPresence::all_true())
            .await;

        assert!(result.is_err(), "import should fail on duplicate path");

        assert_eq!(
            root_directory::Entity::find().count(&db).await.unwrap(),
            1,
            "original root_directory should be preserved after rollback"
        );
        let root = root_directory::Entity::find()
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(root.id, "root-original");
        assert_eq!(root.path, "/original/path");

        let theme = setting::Entity::find()
            .filter(setting::Column::Key.eq("theme"))
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            theme.value, "dark",
            "original setting should be preserved after rollback"
        );
    }

    #[tokio::test]
    async fn export_import_json_roundtrip() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        insert_setting(&db, "theme", "dark").await;
        insert_setting(&db, "language", "zh-CN").await;
        insert_setting(&db, "cache_ttl_days", "14").await;
        insert_setting(&db, "pause_timeout_hours", "48").await;
        insert_setting(&db, "log_retention_days", "60").await;
        insert_setting(&db, "log_retention_count", "2000").await;
        insert_setting(&db, "listen_port", "9000").await;
        insert_setting(&db, "auto_start", "true").await;
        insert_setting(&db, "api_quota_threshold", "10").await;
        insert_setting(&db, "disk_space_threshold_gb", "5").await;
        insert_setting(&db, "max_concurrent_syncs", "8").await;
        insert_setting(&db, "sync_timeout_minutes", "120").await;
        insert_setting(&db, "notif_sync_events", "true").await;
        insert_setting(&db, "notif_disk_warnings", "true").await;
        insert_setting(&db, "scheduler_interval_secs", "60").await;
        insert_setting(&db, "log_level", "debug").await;
        insert_setting(&db, "log_file_path", "/var/log/repoharbor.log").await;
        insert_setting(&db, "webhook_url", "https://example.com/webhook").await;

        let config1 = repo.export_config().await.unwrap();

        let json_str = serde_json::to_string(&config1).unwrap();
        let config2 = crate::config::parse_config_auto(&json_str, &[]).unwrap();

        let db2 = setup_test_db().await;
        let repo2 = ConfigRepo::new(db2.clone());
        repo2
            .import_config(&config2, MergeMode::Full, &GroupPresence::all_true())
            .await
            .unwrap();

        let config3 = repo2.export_config().await.unwrap();

        assert_eq!(config3.settings.theme, config1.settings.theme);
        assert_eq!(config3.settings.language, config1.settings.language);
        assert_eq!(
            config3.settings.cache_ttl_days,
            config1.settings.cache_ttl_days
        );
        assert_eq!(
            config3.settings.pause_timeout_hours,
            config1.settings.pause_timeout_hours
        );
        assert_eq!(
            config3.settings.log_retention_days,
            config1.settings.log_retention_days
        );
        assert_eq!(
            config3.settings.log_retention_count,
            config1.settings.log_retention_count
        );
        assert_eq!(config3.settings.listen_port, config1.settings.listen_port);
        assert_eq!(config3.settings.auto_start, config1.settings.auto_start);
        assert_eq!(
            config3.settings.api_quota_threshold,
            config1.settings.api_quota_threshold
        );
        assert_eq!(
            config3.settings.disk_space_threshold_gb,
            config1.settings.disk_space_threshold_gb
        );
        assert_eq!(
            config3.settings.max_concurrent_syncs,
            config1.settings.max_concurrent_syncs
        );
        assert_eq!(
            config3.settings.sync_timeout_minutes,
            config1.settings.sync_timeout_minutes
        );
        assert_eq!(
            config3.settings.notif_sync_events,
            config1.settings.notif_sync_events
        );
        assert_eq!(
            config3.settings.notif_disk_warnings,
            config1.settings.notif_disk_warnings
        );
        assert_eq!(
            config3.settings.scheduler_interval_secs,
            config1.settings.scheduler_interval_secs
        );
        assert_eq!(config3.settings.log_level, config1.settings.log_level);
        assert_eq!(
            config3.settings.log_file_path,
            config1.settings.log_file_path
        );
        assert_eq!(config3.settings.webhook_url, config1.settings.webhook_url);
    }

    #[tokio::test]
    async fn export_import_toml_roundtrip() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        insert_setting(&db, "theme", "dark").await;
        insert_setting(&db, "language", "zh-CN").await;
        insert_setting(&db, "cache_ttl_days", "14").await;
        insert_setting(&db, "pause_timeout_hours", "48").await;
        insert_setting(&db, "log_retention_days", "60").await;
        insert_setting(&db, "log_retention_count", "2000").await;
        insert_setting(&db, "listen_port", "9000").await;
        insert_setting(&db, "auto_start", "true").await;
        insert_setting(&db, "api_quota_threshold", "10").await;
        insert_setting(&db, "disk_space_threshold_gb", "5").await;
        insert_setting(&db, "max_concurrent_syncs", "8").await;
        insert_setting(&db, "sync_timeout_minutes", "120").await;
        insert_setting(&db, "notif_sync_events", "true").await;
        insert_setting(&db, "notif_disk_warnings", "true").await;
        insert_setting(&db, "scheduler_interval_secs", "60").await;
        insert_setting(&db, "log_level", "debug").await;
        insert_setting(&db, "log_file_path", "/var/log/repoharbor.log").await;
        insert_setting(&db, "webhook_url", "https://example.com/webhook").await;

        let config1 = repo.export_config().await.unwrap();

        let toml_str = toml::to_string(&config1).unwrap();
        let config2 = crate::config::parse_config_auto(&toml_str, &[]).unwrap();

        let db2 = setup_test_db().await;
        let repo2 = ConfigRepo::new(db2.clone());
        repo2
            .import_config(&config2, MergeMode::Full, &GroupPresence::all_true())
            .await
            .unwrap();

        let config3 = repo2.export_config().await.unwrap();

        assert_eq!(config3.settings.theme, config1.settings.theme);
        assert_eq!(config3.settings.language, config1.settings.language);
        assert_eq!(
            config3.settings.cache_ttl_days,
            config1.settings.cache_ttl_days
        );
        assert_eq!(
            config3.settings.pause_timeout_hours,
            config1.settings.pause_timeout_hours
        );
        assert_eq!(
            config3.settings.log_retention_days,
            config1.settings.log_retention_days
        );
        assert_eq!(
            config3.settings.log_retention_count,
            config1.settings.log_retention_count
        );
        assert_eq!(config3.settings.listen_port, config1.settings.listen_port);
        assert_eq!(config3.settings.auto_start, config1.settings.auto_start);
        assert_eq!(
            config3.settings.api_quota_threshold,
            config1.settings.api_quota_threshold
        );
        assert_eq!(
            config3.settings.disk_space_threshold_gb,
            config1.settings.disk_space_threshold_gb
        );
        assert_eq!(
            config3.settings.max_concurrent_syncs,
            config1.settings.max_concurrent_syncs
        );
        assert_eq!(
            config3.settings.sync_timeout_minutes,
            config1.settings.sync_timeout_minutes
        );
        assert_eq!(
            config3.settings.notif_sync_events,
            config1.settings.notif_sync_events
        );
        assert_eq!(
            config3.settings.notif_disk_warnings,
            config1.settings.notif_disk_warnings
        );
        assert_eq!(
            config3.settings.scheduler_interval_secs,
            config1.settings.scheduler_interval_secs
        );
        assert_eq!(config3.settings.log_level, config1.settings.log_level);
        assert_eq!(
            config3.settings.log_file_path,
            config1.settings.log_file_path
        );
        assert_eq!(config3.settings.webhook_url, config1.settings.webhook_url);
    }

    #[tokio::test]
    async fn export_includes_all_config_settings_fields() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        let settings = vec![
            ("default_proxy", "http://proxy.example.com:8080"),
            ("cache_ttl_days", "14"),
            ("db_path", "/custom/db/path"),
            ("pause_timeout_hours", "48"),
            ("git_path", "/usr/bin/git"),
            ("theme", "dark"),
            ("language", "zh-CN"),
            ("font_size", "large"),
            ("log_retention_days", "60"),
            ("log_retention_count", "2000"),
            ("log_auto_cleanup_interval", "600"),
            ("wizard_completed", "true"),
            ("listen_port", "9000"),
            ("auto_start", "true"),
            ("scheduled_checksum_action", "verify"),
            ("api_quota_threshold", "10"),
            ("disk_space_threshold_gb", "5"),
            ("default_landing_page", "dashboard"),
            ("runtime_config_retention_days", "30"),
            ("custom_primary_color", "#ff0000"),
            ("custom_secondary_color", "#00ff00"),
            ("custom_background_color", "#000000"),
            ("max_concurrent_syncs", "8"),
            ("sync_timeout_minutes", "120"),
            ("max_retry_attempts", "5"),
            ("notif_sync_events", "true"),
            ("notif_disk_warnings", "true"),
            ("notif_auth_events", "true"),
            ("notif_email_digest", "true"),
            ("scheduler_interval_secs", "60"),
            ("log_level", "debug"),
            ("log_file_path", "/var/log/repoharbor.log"),
            ("log_rotation_size_mb", "50"),
            ("log_rotation_count", "10"),
            ("webhook_url", "https://example.com/webhook"),
            ("webhook_payload_template", "{}"),
        ];

        for (key, value) in &settings {
            insert_setting(&db, key, value).await;
        }

        let config = repo.export_config().await.unwrap();

        assert!(config.settings.default_proxy.is_some());
        assert_eq!(config.settings.cache_ttl_days, 14);
        assert_eq!(config.settings.pause_timeout_hours, 48);
        assert_eq!(config.settings.db_path.as_deref(), Some("/custom/db/path"));
        assert_eq!(config.settings.git_path.as_deref(), Some("/usr/bin/git"));
        assert_eq!(config.settings.theme.as_deref(), Some("dark"));
        assert_eq!(config.settings.language.as_deref(), Some("zh-CN"));
        assert_eq!(config.settings.font_size.as_deref(), Some("large"));
        assert_eq!(config.settings.log_retention_days, 60);
        assert_eq!(config.settings.log_retention_count, 2000);
        assert_eq!(config.settings.log_auto_cleanup_interval, 600);
        assert_eq!(config.settings.wizard_completed.as_deref(), Some("true"));
        assert_eq!(config.settings.listen_port, Some(9000));
        assert_eq!(config.settings.auto_start, Some(true));
        assert_eq!(
            config.settings.scheduled_checksum_action.as_deref(),
            Some("verify")
        );
        assert_eq!(config.settings.api_quota_threshold, 10);
        assert_eq!(config.settings.disk_space_threshold_gb, 5);
        assert_eq!(
            config.settings.default_landing_page.as_deref(),
            Some("dashboard")
        );
        assert_eq!(config.settings.runtime_config_retention_days, 30);
        assert_eq!(
            config.settings.custom_primary_color.as_deref(),
            Some("#ff0000")
        );
        assert_eq!(
            config.settings.custom_secondary_color.as_deref(),
            Some("#00ff00")
        );
        assert_eq!(
            config.settings.custom_background_color.as_deref(),
            Some("#000000")
        );
        assert_eq!(config.settings.max_concurrent_syncs, Some(8));
        assert_eq!(config.settings.sync_timeout_minutes, Some(120));
        assert_eq!(config.settings.max_retry_attempts, Some(5));
        assert_eq!(config.settings.notif_sync_events, Some(true));
        assert_eq!(config.settings.notif_disk_warnings, Some(true));
        assert_eq!(config.settings.notif_auth_events, Some(true));
        assert_eq!(config.settings.notif_email_digest, Some(true));
        assert_eq!(config.settings.scheduler_interval_secs, Some(60));
        assert_eq!(config.settings.log_level.as_deref(), Some("debug"));
        assert_eq!(
            config.settings.log_file_path.as_deref(),
            Some("/var/log/repoharbor.log")
        );
        assert_eq!(config.settings.log_rotation_size_mb, Some(50));
        assert_eq!(config.settings.log_rotation_count, Some(10));
        assert_eq!(
            config.settings.webhook_url.as_deref(),
            Some("https://example.com/webhook")
        );
        assert_eq!(
            config.settings.webhook_payload_template.as_deref(),
            Some("{}")
        );
    }

    async fn insert_destination(
        db: &DatabaseConnection,
        id: &str,
        item_id: &str,
        root_id: &str,
        folder_group: &str,
        destination_name: &str,
        mode: &str,
    ) {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = destination::ActiveModel {
            id: Set(id.to_string()),
            item_id: Set(item_id.to_string()),
            root_id: Set(root_id.to_string()),
            folder_group: Set(folder_group.to_string()),
            destination_name: Set(destination_name.to_string()),
            mode: Set(mode.to_string()),
            created_at: Set(now),
        };
        destination::Entity::insert(active).exec(db).await.unwrap();
    }

    async fn insert_schedule(db: &DatabaseConnection, item_id: &str, cron: &str, enabled: bool) {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = schedule::ActiveModel {
            item_id: Set(item_id.to_string()),
            cron: Set(cron.to_string()),
            enabled: Set(enabled),
            created_at: Set(now),
        };
        schedule::Entity::insert(active).exec(db).await.unwrap();
    }

    #[tokio::test]
    async fn export_includes_destinations_schedules_and_release_filters() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        insert_root_directory(&db, "root-1", "/data/repos").await;
        insert_folder_group(&db, "root-1", "group-a").await;
        insert_git_repo(&db, "repo-1").await;

        let release_filter = crate::models::ReleaseFilter {
            platforms: vec!["linux".to_string(), "windows".to_string()],
            architectures: vec!["x86_64".to_string()],
            formats: vec![".tar.gz".to_string()],
            keep_versions: 5,
            include_patterns: vec!["v*".to_string()],
            exclude_patterns: vec!["*-rc*".to_string()],
            checksum_protection: true,
        };
        let release_filter_json = serde_json::to_string(&release_filter).unwrap();

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = sync_item::ActiveModel {
            id: Set("item-1".to_string()),
            source_url: Set("https://example.com/repo.git".to_string()),
            repo_url: Set("https://example.com/repo.git".to_string()),
            branch: Set("main".to_string()),
            source_path: Set("".to_string()),
            item_type: Set("source".to_string()),
            mirror: Set(false),
            proxy: Set(None),
            exclude_patterns: Set(serde_json::to_string(&vec!["*.log".to_string()]).unwrap()),
            release_filter: Set(Some(release_filter_json)),
            last_status: Set(None),
            last_synced_at: Set(None),
            last_commit: Set(None),
            dock_id: Set(None),
            repo_id: Set(Some("repo-1".to_string())),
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
            sync_timeout_seconds: Set(None),
        };
        sync_item::Entity::insert(active).exec(&db).await.unwrap();

        insert_destination(
            &db, "dest-1", "item-1", "root-1", "group-a", "repo", "direct",
        )
        .await;
        insert_schedule(&db, "item-1", "0 * * * *", true).await;

        let config = repo.export_config().await.unwrap();

        assert_eq!(config.root_directories.len(), 1);
        assert_eq!(config.root_directories[0].id, "root-1");
        assert_eq!(config.root_directories[0].path, "/data/repos");

        assert_eq!(config.folder_groups.len(), 1);
        assert_eq!(config.folder_groups[0].root_id, "root-1");
        assert_eq!(config.folder_groups[0].path, "group-a");

        assert_eq!(config.items.len(), 1);
        let item = &config.items[0];
        assert_eq!(item.source_url, "https://example.com/repo.git");
        assert_eq!(item.repo_url, "https://example.com/repo.git");
        assert_eq!(item.branch, "main");
        assert_eq!(item.item_type, "source");
        assert!(!item.mirror);
        assert_eq!(item.exclude_patterns, vec!["*.log".to_string()]);

        assert!(item.release_filter.is_some());
        let rf = item.release_filter.as_ref().unwrap();
        assert_eq!(
            rf.platforms,
            vec!["linux".to_string(), "windows".to_string()]
        );
        assert_eq!(rf.architectures, vec!["x86_64".to_string()]);
        assert_eq!(rf.formats, vec![".tar.gz".to_string()]);
        assert_eq!(rf.keep_versions, 5);
        assert_eq!(rf.include_patterns, vec!["v*".to_string()]);
        assert_eq!(rf.exclude_patterns, vec!["*-rc*".to_string()]);
        assert!(rf.checksum_protection);

        assert_eq!(item.destinations.len(), 1);
        assert_eq!(item.destinations[0].root_id, "root-1");
        assert_eq!(item.destinations[0].folder_group, "group-a");
        assert_eq!(item.destinations[0].destination_name, "repo");
        assert_eq!(item.destinations[0].mode, "direct");

        assert!(item.schedule.is_some());
        let sched = item.schedule.as_ref().unwrap();
        assert_eq!(sched.cron, "0 * * * *");
        assert!(sched.enabled);
    }

    #[tokio::test]
    async fn import_config_in_transaction_rolls_back_on_error() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        insert_root_directory(&db, "root-original", "/original/path").await;
        insert_setting(&db, "theme", "dark").await;

        assert_eq!(root_directory::Entity::find().count(&db).await.unwrap(), 1);

        let config = Config {
            schema_version: 4,
            settings: ConfigSettings::default(),
            root_directories: vec![
                ConfigRootDirectory {
                    id: "dup-1".to_string(),
                    path: "/dup/path".to_string(),
                },
                ConfigRootDirectory {
                    id: "dup-2".to_string(),
                    path: "/dup/path".to_string(),
                },
            ],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };

        let txn = db.begin().await.unwrap();

        let result = repo
            .import_config_in_transaction(
                &config,
                MergeMode::Full,
                &GroupPresence::all_true(),
                &txn,
            )
            .await;

        assert!(result.is_err(), "import should fail on duplicate path");

        txn.rollback().await.unwrap();

        assert_eq!(
            root_directory::Entity::find().count(&db).await.unwrap(),
            1,
            "original root_directory should be preserved after rollback"
        );
        let root = root_directory::Entity::find()
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(root.id, "root-original");
        assert_eq!(root.path, "/original/path");

        let theme = setting::Entity::find()
            .filter(setting::Column::Key.eq("theme"))
            .one(&db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            theme.value, "dark",
            "original setting should be preserved after rollback"
        );
    }

    #[tokio::test]
    async fn import_then_export_preserves_items_with_destinations() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        insert_root_directory(&db, "root-1", "/data/repos").await;
        insert_folder_group(&db, "root-1", "group-a").await;
        insert_git_repo(&db, "repo-1").await;

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = sync_item::ActiveModel {
            id: Set("item-persist-1".to_string()),
            source_url: Set("https://example.com/repo.git".to_string()),
            repo_url: Set("https://example.com/repo.git".to_string()),
            branch: Set("main".to_string()),
            source_path: Set("".to_string()),
            item_type: Set("source".to_string()),
            mirror: Set(false),
            proxy: Set(None),
            exclude_patterns: Set(serde_json::to_string(&vec!["*.log".to_string()]).unwrap()),
            release_filter: Set(None),
            last_status: Set(None),
            last_synced_at: Set(None),
            last_commit: Set(None),
            dock_id: Set(None),
            repo_id: Set(Some("repo-1".to_string())),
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
            sync_timeout_seconds: Set(None),
        };
        sync_item::Entity::insert(active).exec(&db).await.unwrap();

        insert_destination(
            &db,
            "dest-persist-1",
            "item-persist-1",
            "root-1",
            "group-a",
            "repo",
            "direct",
        )
        .await;

        let config1 = repo.export_config().await.unwrap();

        let db2 = setup_test_db().await;
        let repo2 = ConfigRepo::new(db2.clone());
        repo2
            .import_config(&config1, MergeMode::Full, &GroupPresence::all_true())
            .await
            .unwrap();

        let config2 = repo2.export_config().await.unwrap();

        assert_eq!(
            config2.items.len(),
            1,
            "items should persist through export-import cycle"
        );
        let item = &config2.items[0];
        assert_eq!(item.source_url, "https://example.com/repo.git");
        assert_eq!(item.branch, "main");
        assert_eq!(item.exclude_patterns, vec!["*.log".to_string()]);
        assert_eq!(
            item.destinations.len(),
            1,
            "destinations should persist through export-import cycle"
        );
        assert_eq!(item.destinations[0].root_id, "root-1");
        assert_eq!(item.destinations[0].folder_group, "group-a");
        assert_eq!(item.destinations[0].destination_name, "repo");
        assert_eq!(item.destinations[0].mode, "direct");
    }

    #[tokio::test]
    async fn import_default_merge_mode_is_full() {
        let db = setup_test_db().await;
        let repo = ConfigRepo::new(db.clone());

        insert_setting(&db, "theme", "dark").await;

        let config = Config {
            schema_version: 4,
            settings: ConfigSettings {
                cache_ttl_days: 30,
                ..Default::default()
            },
            root_directories: vec![],
            folder_groups: vec![],
            items: vec![],
            llm: ConfigLlm::default(),
            exported_at: None,
        };

        repo.import_config(&config, MergeMode::Full, &GroupPresence::all_true())
            .await
            .unwrap();

        let exported = repo.export_config().await.unwrap();
        assert_eq!(exported.settings.cache_ttl_days, 30);
    }
}
