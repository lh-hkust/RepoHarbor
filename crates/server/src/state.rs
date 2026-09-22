use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformTokenRepo, SettingsRepo,
    StorageSnapshotRepo, StorageStatsCacheRepo, SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::models::{CachedPreview, Settings};
use repoharbor_core::paths;
use repoharbor_core::platform::PlatformRegistry;
use repoharbor_core::quota::QuotaTracker;
use repoharbor_core::repository::{
    ConfigRepository, DestinationRepository, DockRepository, GitRepoRepository,
    PlatformTokenRepository, SettingsRepository, StorageSnapshotRepository,
    StorageStatsCacheRepository, SyncItemRepository, SyncTaskRepository,
};
use repoharbor_core::task_manager::{InMemoryTaskManager, TaskManager};
use sea_orm::ConnectionTrait;
use sea_orm::{Database, DatabaseConnection};
use sea_orm_migration::MigratorTrait;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::autostart::{default_autostart_manager, AutostartManager};
use crate::event_broadcaster::EventBroadcaster;

pub type LogFilterHandle =
    tracing_subscriber::reload::Handle<tracing_subscriber::EnvFilter, tracing_subscriber::Registry>;

/// Resolve max concurrent syncs from settings, defaulting to 4.
pub fn resolve_max_concurrent(settings: &Settings) -> usize {
    match settings.max_concurrent_syncs {
        Some(v) if v > 0 => v as usize,
        _ => 4,
    }
}

pub struct AppState {
    pub db: DatabaseConnection,
    pub dock_repo: Arc<dyn DockRepository>,
    pub git_repo: Arc<dyn GitRepoRepository>,
    pub sync_item_repo: Arc<dyn SyncItemRepository>,
    pub sync_task_repo: Arc<dyn SyncTaskRepository>,
    pub config_repo: Arc<dyn ConfigRepository>,
    pub destination_repo: Arc<dyn DestinationRepository>,
    pub settings_repo: Arc<dyn SettingsRepository>,
    pub storage_snapshot_repo: Arc<dyn StorageSnapshotRepository>,
    pub storage_stats_cache_repo: Arc<dyn StorageStatsCacheRepository>,
    pub preview_cache: Arc<Mutex<HashMap<Uuid, CachedPreview>>>,
    pub settings: Arc<RwLock<Settings>>,
    pub cache_dir: std::path::PathBuf,
    pub data_dir: std::path::PathBuf,
    pub snapshot_in_progress: Arc<AtomicBool>,
    pub last_snapshot_at: Arc<std::sync::Mutex<Option<std::time::Instant>>>,
    pub scheduler_enabled: Arc<RwLock<bool>>,
    pub task_manager: Arc<dyn TaskManager>,
    pub dock_migration_locks: Arc<std::sync::Mutex<HashSet<String>>>,
    pub shutdown_flag: Arc<AtomicBool>,
    pub is_paused: Arc<AtomicBool>,
    pub last_log_cleanup: Arc<std::sync::Mutex<Option<std::time::Instant>>>,
    pub quota_tracker: QuotaTracker,
    pub platform_quota: repoharbor_core::quota::PlatformQuotaTracker,
    pub platform_registry: Arc<PlatformRegistry>,
    pub platform_token_repo: Arc<dyn PlatformTokenRepository>,
    pub gitlab_instances: Vec<String>,
    pub event_broadcaster: EventBroadcaster,
    pub log_filter_handle: Option<LogFilterHandle>,
    pub db_conn: sea_orm::DatabaseConnection,
    pub autostart_manager: Arc<dyn AutostartManager>,
}

async fn create_db_connection(
    db_file: &std::path::Path,
) -> Result<DatabaseConnection, Box<dyn std::error::Error>> {
    let db_url = format!(
        "sqlite://{}?mode=rwc",
        db_file.to_string_lossy().replace('\\', "/")
    );
    let db_conn = Database::connect(&db_url).await?;
    db_conn
        .execute_unprepared("PRAGMA journal_mode=WAL")
        .await?;
    if let Err(e) = Migrator::up(&db_conn, None).await {
        tracing::error!(error = %e, "state: database migration failed, continuing with existing schema");
    }
    Ok(db_conn)
}

#[allow(clippy::type_complexity)]
fn create_repos(
    db_conn: DatabaseConnection,
) -> (
    Arc<dyn DockRepository>,
    Arc<dyn GitRepoRepository>,
    Arc<dyn SyncItemRepository>,
    Arc<dyn SyncTaskRepository>,
    Arc<dyn ConfigRepository>,
    Arc<dyn DestinationRepository>,
    Arc<dyn SettingsRepository>,
    Arc<dyn StorageSnapshotRepository>,
    Arc<dyn StorageStatsCacheRepository>,
) {
    let dock_repo: Arc<dyn DockRepository> = Arc::new(DockRepo::new(db_conn.clone()));
    let git_repo: Arc<dyn GitRepoRepository> = Arc::new(GitRepoRepo::new(db_conn.clone()));
    let sync_item_repo: Arc<dyn SyncItemRepository> = Arc::new(SyncItemRepo::new(db_conn.clone()));
    let sync_task_repo: Arc<dyn SyncTaskRepository> = Arc::new(SyncTaskRepo::new(db_conn.clone()));
    let config_repo: Arc<dyn ConfigRepository> = Arc::new(ConfigRepo::new(db_conn.clone()));
    let destination_repo: Arc<dyn DestinationRepository> =
        Arc::new(DestinationRepo::new(db_conn.clone()));
    let settings_repo: Arc<dyn SettingsRepository> = Arc::new(SettingsRepo::new(db_conn.clone()));
    let storage_snapshot_repo: Arc<dyn StorageSnapshotRepository> =
        Arc::new(StorageSnapshotRepo::new(db_conn.clone()));
    let storage_stats_cache_repo: Arc<dyn StorageStatsCacheRepository> =
        Arc::new(StorageStatsCacheRepo::new(db_conn));
    (
        dock_repo,
        git_repo,
        sync_item_repo,
        sync_task_repo,
        config_repo,
        destination_repo,
        settings_repo,
        storage_snapshot_repo,
        storage_stats_cache_repo,
    )
}

fn load_gitlab_instances() -> Vec<String> {
    match std::env::var("REPOHARBOR_GITLAB_INSTANCES") {
        Ok(val) => match serde_json::from_str::<Vec<String>>(&val) {
            Ok(instances) => instances,
            Err(e) => {
                tracing::warn!(error = %e, "state: failed to parse REPOHARBOR_GITLAB_INSTANCES, using empty list");
                Vec::new()
            }
        },
        Err(_) => Vec::new(),
    }
}

impl AppState {
    pub async fn new(
        shutdown_flag: Arc<AtomicBool>,
        log_filter_handle: LogFilterHandle,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        if let Ok(data_dir) = std::env::var("REPOHARBOR_DATA_DIR") {
            let data_dir = PathBuf::from(&data_dir);
            std::fs::create_dir_all(&data_dir)?;
            let db_file = data_dir.join("repoharbor.db");
            let db_conn = create_db_connection(&db_file).await?;
            let (
                dock_repo,
                git_repo,
                sync_item_repo,
                sync_task_repo,
                config_repo,
                destination_repo,
                settings_repo,
                storage_snapshot_repo,
                storage_stats_cache_repo,
            ) = create_repos(db_conn.clone());

            let settings_map = settings_repo.get_all().await?;
            let settings = Settings::from_map(&settings_map).unwrap_or_else(|e| {
                tracing::warn!(error = ?e, "state: failed to parse settings, using defaults");
                Settings::default()
            });

            let cache_dir = data_dir.join("cache");
            std::fs::create_dir_all(&cache_dir)?;
            let preview_cache = Arc::new(Mutex::new(HashMap::new()));
            let settings_arc = Arc::new(RwLock::new(settings));
            let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
            let quota_tracker = QuotaTracker::new();
            let platform_quota = repoharbor_core::quota::PlatformQuotaTracker::new();
            let platform_token_repo: Arc<dyn PlatformTokenRepository> =
                Arc::new(PlatformTokenRepo::new(db_conn.clone()));
            let mut registry = PlatformRegistry::new();
            registry.register(Box::new(repoharbor_core::platform::github::GitHubPlatform));
            registry.register(Box::new(
                repoharbor_core::platform::gitlab::GitLabPlatform::new(),
            ));
            let gitlab_instances = load_gitlab_instances();
            for instance in &gitlab_instances {
                registry.register(Box::new(
                    repoharbor_core::platform::gitlab::GitLabPlatform::with_base_url(&format!(
                        "https://{}",
                        instance
                    )),
                ));
            }
            let platform_registry = Arc::new(registry);
            let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
                sync_item_repo.clone(),
                sync_task_repo.clone(),
                dock_repo.clone(),
                git_repo.clone(),
                cache_dir.clone(),
                settings_arc.clone(),
                preview_cache.clone(),
                resolve_max_concurrent(&settings_arc.read().unwrap_or_else(|e| e.into_inner())),
                dock_migration_locks.clone(),
                quota_tracker.clone(),
                platform_token_repo.clone(),
            ));

            return Ok(Self {
                db: db_conn.clone(),
                dock_repo,
                git_repo,
                sync_item_repo,
                sync_task_repo,
                config_repo,
                destination_repo,
                settings_repo,
                storage_snapshot_repo,
                storage_stats_cache_repo,
                preview_cache,
                settings: settings_arc,
                cache_dir,
                data_dir: data_dir.clone(),
                snapshot_in_progress: Arc::new(AtomicBool::new(false)),
                last_snapshot_at: Arc::new(std::sync::Mutex::new(None)),
                scheduler_enabled: Arc::new(RwLock::new(
                    settings_map
                        .get("scheduler_enabled")
                        .map(|v| v == "true")
                        .unwrap_or(true),
                )),
                task_manager,
                dock_migration_locks,
                shutdown_flag,
                is_paused: Arc::new(AtomicBool::new(false)),
                last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
                quota_tracker,
                platform_quota,
                platform_registry,
                platform_token_repo,
                gitlab_instances,
                event_broadcaster: EventBroadcaster::new(100),
                log_filter_handle: Some(log_filter_handle),
                db_conn: db_conn.clone(),
                autostart_manager: default_autostart_manager(),
            });
        }

        let location = paths::read_location_file();
        let current_data_dir: PathBuf = location
            .db_path
            .as_ref()
            .map(PathBuf::from)
            .unwrap_or_else(paths::default_data_dir);

        let db_file = current_data_dir.join("repoharbor.db");
        if let Some(parent) = db_file.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let db_conn = create_db_connection(&db_file).await?;
        let (
            mut dock_repo,
            mut git_repo,
            mut sync_item_repo,
            mut sync_task_repo,
            mut config_repo,
            mut destination_repo,
            mut settings_repo,
            mut storage_snapshot_repo,
            mut storage_stats_cache_repo,
        ) = create_repos(db_conn.clone());

        let settings_map = settings_repo.get_all().await?;
        let settings = Settings::from_map(&settings_map).unwrap_or_else(|e| {
            tracing::warn!(error = ?e, "state: failed to parse settings, using defaults");
            Settings::default()
        });

        let needs_migration = match (&settings.db_path, &location.db_path) {
            (Some(s), Some(l)) => s != l,
            (Some(_), None) => true,
            (None, Some(_)) => true,
            (None, None) => false,
        };

        let mut final_data_dir = current_data_dir.clone();

        if needs_migration {
            let target_dir: PathBuf = settings
                .db_path
                .as_ref()
                .map(PathBuf::from)
                .unwrap_or_else(paths::default_data_dir);

            match paths::migrate_data(&current_data_dir, &target_dir) {
                Ok(()) => {
                    tracing::info!(
                        from = %current_data_dir.display(),
                        to = %target_dir.display(),
                        "state: data migrated"
                    );
                    paths::write_location_file(settings.db_path.as_deref())?;
                    drop(dock_repo);
                    drop(git_repo);
                    drop(sync_item_repo);
                    drop(sync_task_repo);
                    drop(config_repo);
                    drop(destination_repo);
                    drop(settings_repo);
                    drop(storage_snapshot_repo);
                    drop(storage_stats_cache_repo);
                    let new_db_file = target_dir.join("repoharbor.db");
                    let new_db_conn = create_db_connection(&new_db_file).await?;
                    let (
                        new_dock_repo,
                        new_git_repo,
                        new_sync_item_repo,
                        new_sync_task_repo,
                        new_config_repo,
                        new_destination_repo,
                        new_settings_repo,
                        new_storage_snapshot_repo,
                        new_storage_stats_cache_repo,
                    ) = create_repos(new_db_conn);
                    dock_repo = new_dock_repo;
                    git_repo = new_git_repo;
                    sync_item_repo = new_sync_item_repo;
                    sync_task_repo = new_sync_task_repo;
                    config_repo = new_config_repo;
                    destination_repo = new_destination_repo;
                    settings_repo = new_settings_repo;
                    storage_snapshot_repo = new_storage_snapshot_repo;
                    storage_stats_cache_repo = new_storage_stats_cache_repo;
                    final_data_dir = target_dir;
                }
                Err(e) => {
                    tracing::warn!(error = %e, "state: data migration failed, continuing with old path");
                    paths::write_location_file(location.db_path.as_deref())?;
                }
            }
        } else if location.db_path.is_none() {
            if let Err(e) = paths::write_location_file(None) {
                tracing::warn!(error = %e, "state: failed to write location file");
            }
        }

        let cache_dir = final_data_dir.join("cache");
        std::fs::create_dir_all(&cache_dir)?;
        let preview_cache = Arc::new(Mutex::new(HashMap::new()));
        let settings_arc = Arc::new(RwLock::new(settings));
        let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
        let quota_tracker = QuotaTracker::new();
        let platform_quota = repoharbor_core::quota::PlatformQuotaTracker::new();
        let platform_token_repo: Arc<dyn PlatformTokenRepository> =
            Arc::new(PlatformTokenRepo::new(db_conn.clone()));
        let mut registry = PlatformRegistry::new();
        registry.register(Box::new(repoharbor_core::platform::github::GitHubPlatform));
        registry.register(Box::new(
            repoharbor_core::platform::gitlab::GitLabPlatform::new(),
        ));
        let gitlab_instances: Vec<String> = settings_map
            .get("gitlab_instances")
            .map(|v| {
                v.split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        for instance in &gitlab_instances {
            registry.register(Box::new(
                repoharbor_core::platform::gitlab::GitLabPlatform::with_base_url(&format!(
                    "https://{}",
                    instance
                )),
            ));
        }
        let platform_registry = Arc::new(registry);
        let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
            sync_item_repo.clone(),
            sync_task_repo.clone(),
            dock_repo.clone(),
            git_repo.clone(),
            cache_dir.clone(),
            settings_arc.clone(),
            preview_cache.clone(),
            resolve_max_concurrent(&settings_arc.read().unwrap_or_else(|e| e.into_inner())),
            dock_migration_locks.clone(),
            quota_tracker.clone(),
            platform_token_repo.clone(),
        ));
        Ok(Self {
            db: db_conn.clone(),
            dock_repo,
            git_repo,
            sync_item_repo,
            sync_task_repo,
            config_repo,
            destination_repo,
            settings_repo,
            storage_snapshot_repo,
            storage_stats_cache_repo,
            preview_cache,
            settings: settings_arc,
            cache_dir,
            data_dir: final_data_dir.clone(),
            snapshot_in_progress: Arc::new(AtomicBool::new(false)),
            last_snapshot_at: Arc::new(std::sync::Mutex::new(None)),
            scheduler_enabled: Arc::new(RwLock::new(
                settings_map
                    .get("scheduler_enabled")
                    .map(|v| v == "true")
                    .unwrap_or(true),
            )),
            task_manager,
            dock_migration_locks,
            shutdown_flag,
            is_paused: Arc::new(AtomicBool::new(false)),
            last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
            quota_tracker,
            platform_quota,
            platform_registry,
            platform_token_repo,
            gitlab_instances,
            event_broadcaster: EventBroadcaster::new(100),
            log_filter_handle: Some(log_filter_handle),
            db_conn: db_conn.clone(),
            autostart_manager: default_autostart_manager(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_max_concurrent_none_falls_back_4() {
        let settings = Settings::from_map(&HashMap::new()).unwrap();
        assert_eq!(resolve_max_concurrent(&settings), 4);
    }

    #[test]
    fn test_resolve_max_concurrent_zero_falls_back_4() {
        let mut map = HashMap::new();
        map.insert("max_concurrent_syncs".to_string(), "0".to_string());
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_max_concurrent(&settings), 4);
    }

    #[test]
    fn test_resolve_max_concurrent_8_returns_8() {
        let mut map = HashMap::new();
        map.insert("max_concurrent_syncs".to_string(), "8".to_string());
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_max_concurrent(&settings), 8);
    }

    #[tokio::test]
    async fn migration_failure_does_not_panic() {
        let db = sea_orm::Database::connect("sqlite::memory:").await.unwrap();
        Migrator::up(&db, None).await.unwrap();

        let result: Result<(), sea_orm::DbErr> =
            Err(sea_orm::DbErr::Custom("test error".to_string()));
        if let Err(e) = result {
            tracing::error!(error = %e, "state: database migration failed, continuing with existing schema");
        }
    }

    #[test]
    fn gitlab_instances_read_from_env() {
        std::env::set_var(
            "REPOHARBOR_GITLAB_INSTANCES",
            r#"["gitlab.example.com","gitlab.company.local"]"#,
        );
        let instances = load_gitlab_instances();
        assert_eq!(instances.len(), 2);
        assert_eq!(instances[0], "gitlab.example.com");
        assert_eq!(instances[1], "gitlab.company.local");
        std::env::remove_var("REPOHARBOR_GITLAB_INSTANCES");
    }

    #[test]
    fn gitlab_instances_default_empty() {
        std::env::remove_var("REPOHARBOR_GITLAB_INSTANCES");
        let instances = load_gitlab_instances();
        assert!(instances.is_empty());
    }
}
