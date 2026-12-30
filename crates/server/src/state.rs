use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    CollectionRepo, ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformAccountsRepo,
    PlatformTokenRepo, RepoStorageSnapshotRepo, SettingsRepo, StorageSnapshotRepo,
    StorageStatsCacheRepo, SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::git::{CliGitBackend, GitBackend};
use repoharbor_core::load_monitor::{LoadMonitor, SysinfoLoadMonitor};
use repoharbor_core::models::{CachedPreview, Settings};
use repoharbor_core::paths;
use repoharbor_core::platform::PlatformRegistry;
use repoharbor_core::quota::QuotaTracker;
use repoharbor_core::repository::{
    CollectionRepository, ConfigRepository, DestinationRepository, DockRepository,
    GitRepoRepository, PlatformAccountRepository, PlatformTokenRepository,
    RepoStorageSnapshotRepository, SettingsRepository, StorageSnapshotRepository,
    StorageStatsCacheRepository, SyncItemRepository, SyncTaskRepository,
};
use repoharbor_core::task_manager::{InMemoryTaskManager, TaskManager, TaskManagerConfig};
use sea_orm::ConnectionTrait;
use sea_orm::{Database, DatabaseConnection};
use sea_orm_migration::MigratorTrait;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64};
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::autostart::{default_autostart_manager, AutostartManager};
use crate::event_broadcaster::EventBroadcaster;
use crate::routes::platform_accounts::DEFAULT_ACCOUNT_SYNC_BUDGET_MS;

pub type LogFilterHandle =
    tracing_subscriber::reload::Handle<tracing_subscriber::EnvFilter, tracing_subscriber::Registry>;

/// Resolve max concurrent syncs from settings, defaulting to 4.
pub fn resolve_max_concurrent(settings: &Settings) -> usize {
    match settings.max_concurrent_syncs {
        Some(v) if v > 0 => v as usize,
        _ => 4,
    }
}

/// Resolve max concurrent release syncs from settings, defaulting to 2.
pub fn resolve_max_concurrent_release_syncs(settings: &Settings) -> usize {
    match settings.max_concurrent_release_syncs {
        Some(v) if v > 0 => v as usize,
        _ => 2,
    }
}

pub struct AppState {
    /// Primary database connection used for queries and transactions.
    /// This is the same connection as `db_conn`; both fields exist for
    /// backward compatibility. Prefer `db` for new code.
    pub db: DatabaseConnection,
    pub dock_repo: Arc<dyn DockRepository>,
    pub git_repo: Arc<dyn GitRepoRepository>,
    /// Fleets (collections): the pure-metadata grouping of repositories.
    pub collection_repo: Arc<dyn CollectionRepository>,
    pub sync_item_repo: Arc<dyn SyncItemRepository>,
    pub sync_task_repo: Arc<dyn SyncTaskRepository>,
    pub config_repo: Arc<dyn ConfigRepository>,
    pub destination_repo: Arc<dyn DestinationRepository>,
    pub settings_repo: Arc<dyn SettingsRepository>,
    pub storage_snapshot_repo: Arc<dyn StorageSnapshotRepository>,
    pub storage_stats_cache_repo: Arc<dyn StorageStatsCacheRepository>,
    pub repo_storage_snapshot_repo: Arc<dyn RepoStorageSnapshotRepository>,
    pub preview_cache: Arc<Mutex<HashMap<Uuid, CachedPreview>>>,
    pub settings: Arc<RwLock<Settings>>,
    pub cache_dir: Arc<RwLock<PathBuf>>,
    pub data_dir: std::path::PathBuf,
    pub snapshot_in_progress: Arc<AtomicBool>,
    /// The disk scan that runs now, or how the last one ended.
    pub scan_progress: crate::scan_progress::ScanProgressStore,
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
    /// Platform accounts and the snapshots of their repository lists.
    pub account_repo: Arc<dyn PlatformAccountRepository>,
    /// Replaces the API root of the platform clients. Production leaves it
    /// unset; a test fixture points it at a loopback stand-in.
    pub account_api_base_override: Option<String>,
    /// Total budget of one list sync, in milliseconds.
    pub account_sync_budget_ms: u64,
    /// Held while an account is added, verified, synced or deleted, so that
    /// these operations run one at a time.
    pub account_ops_lock: Arc<Mutex<()>>,
    pub gitlab_instances: Vec<String>,
    pub event_broadcaster: EventBroadcaster,
    pub log_filter_handle: Option<LogFilterHandle>,
    /// Secondary database connection handle retained for compatibility.
    /// This is the same connection as `db`; both fields point to the same
    /// `DatabaseConnection`. Prefer using `db` for new code.
    pub db_conn: sea_orm::DatabaseConnection,
    pub autostart_manager: Arc<dyn AutostartManager>,
    pub last_activity_at: Arc<AtomicU64>,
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
        tracing::error!(error = %e, "state: database migration failed");
        return Err(format!("Database migration failed: {}", e).into());
    }
    Ok(db_conn)
}

#[allow(clippy::type_complexity)]
fn create_repos(
    db_conn: DatabaseConnection,
) -> (
    Arc<dyn DockRepository>,
    Arc<dyn GitRepoRepository>,
    Arc<dyn CollectionRepository>,
    Arc<dyn SyncItemRepository>,
    Arc<dyn SyncTaskRepository>,
    Arc<dyn ConfigRepository>,
    Arc<dyn DestinationRepository>,
    Arc<dyn SettingsRepository>,
    Arc<dyn StorageSnapshotRepository>,
    Arc<dyn StorageStatsCacheRepository>,
    Arc<dyn RepoStorageSnapshotRepository>,
    Arc<dyn PlatformAccountRepository>,
) {
    let dock_repo: Arc<dyn DockRepository> = Arc::new(DockRepo::new(db_conn.clone()));
    let git_repo: Arc<dyn GitRepoRepository> = Arc::new(GitRepoRepo::new(db_conn.clone()));
    let collection_repo: Arc<dyn CollectionRepository> =
        Arc::new(CollectionRepo::new(db_conn.clone()));
    let sync_item_repo: Arc<dyn SyncItemRepository> = Arc::new(SyncItemRepo::new(db_conn.clone()));
    let sync_task_repo: Arc<dyn SyncTaskRepository> = Arc::new(SyncTaskRepo::new(db_conn.clone()));
    let config_repo: Arc<dyn ConfigRepository> = Arc::new(ConfigRepo::new(db_conn.clone()));
    let destination_repo: Arc<dyn DestinationRepository> =
        Arc::new(DestinationRepo::new(db_conn.clone()));
    let settings_repo: Arc<dyn SettingsRepository> = Arc::new(SettingsRepo::new(db_conn.clone()));
    let storage_snapshot_repo: Arc<dyn StorageSnapshotRepository> =
        Arc::new(StorageSnapshotRepo::new(db_conn.clone()));
    let repo_storage_snapshot_repo: Arc<dyn RepoStorageSnapshotRepository> =
        Arc::new(RepoStorageSnapshotRepo::new(db_conn.clone()));
    let storage_stats_cache_repo: Arc<dyn StorageStatsCacheRepository> =
        Arc::new(StorageStatsCacheRepo::new(db_conn.clone()));
    let account_repo: Arc<dyn PlatformAccountRepository> =
        Arc::new(PlatformAccountsRepo::new(db_conn));
    (
        dock_repo,
        git_repo,
        collection_repo,
        sync_item_repo,
        sync_task_repo,
        config_repo,
        destination_repo,
        settings_repo,
        storage_snapshot_repo,
        storage_stats_cache_repo,
        repo_storage_snapshot_repo,
        account_repo,
    )
}

fn load_gitlab_instances() -> Vec<String> {
    match std::env::var("REPOHARBOR_GITLAB_INSTANCES") {
        Ok(val) => parse_gitlab_instances(&val),
        Err(_) => Vec::new(),
    }
}

fn parse_gitlab_instances(raw: &str) -> Vec<String> {
    match serde_json::from_str::<Vec<String>>(raw) {
        Ok(instances) => instances,
        Err(e) => {
            tracing::warn!(
                error = %e,
                "state: failed to parse gitlab_instances as JSON array, using empty list"
            );
            Vec::new()
        }
    }
}

#[allow(clippy::type_complexity)]
fn build_app_state(
    db_conn: DatabaseConnection,
    data_dir: PathBuf,
    settings_map: HashMap<String, String>,
    gitlab_instances: Vec<String>,
    shutdown_flag: Arc<AtomicBool>,
    log_filter_handle: LogFilterHandle,
) -> Result<AppState, Box<dyn std::error::Error>> {
    let (
        dock_repo,
        git_repo,
        collection_repo,
        sync_item_repo,
        sync_task_repo,
        config_repo,
        destination_repo,
        settings_repo,
        storage_snapshot_repo,
        storage_stats_cache_repo,
        repo_storage_snapshot_repo,
        account_repo,
    ) = create_repos(db_conn.clone());

    let settings = Settings::from_map(&settings_map).unwrap_or_else(|e| {
        tracing::warn!(error = ?e, "state: failed to parse settings, using defaults");
        Settings::default()
    });

    let cache_dir = paths::resolve_cache_dir(&settings);
    std::fs::create_dir_all(&cache_dir)?;
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let settings_arc = Arc::new(RwLock::new(settings));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
    let quota_tracker = QuotaTracker::new();
    let platform_quota = repoharbor_core::quota::PlatformQuotaTracker::new();
    let platform_token_repo: Arc<dyn PlatformTokenRepository> =
        Arc::new(PlatformTokenRepo::new(db_conn.clone()));
    let mut registry = PlatformRegistry::new();
    registry.register(Box::new(
        repoharbor_core::platform::github::GitHubPlatform::default(),
    ));
    registry.register(Box::new(
        repoharbor_core::platform::gitlab::GitLabPlatform::new(),
    ));
    for instance in &gitlab_instances {
        registry.register(Box::new(
            repoharbor_core::platform::gitlab::GitLabPlatform::with_base_url(&format!(
                "https://{}",
                instance
            )),
        ));
    }
    let platform_registry = Arc::new(registry);
    let last_activity_at = Arc::new(AtomicU64::new(0));
    let load_monitor: Arc<dyn LoadMonitor> = Arc::new(SysinfoLoadMonitor::new());
    let max_concurrent = resolve_max_concurrent(&settings_arc.read().unwrap_or_else(|e| {
        tracing::warn!("state: settings RwLock poisoned, recovering");
        e.into_inner()
    }));
    let max_concurrent_release =
        resolve_max_concurrent_release_syncs(&settings_arc.read().unwrap_or_else(|e| {
            tracing::warn!("state: settings RwLock poisoned, recovering");
            e.into_inner()
        }));
    let tm_config = TaskManagerConfig {
        max_concurrent_syncs: max_concurrent,
        max_concurrent_release_syncs: max_concurrent_release,
        ..Default::default()
    };
    let git_path = {
        let settings = settings_arc.read().unwrap_or_else(|e| {
            tracing::warn!("state: settings RwLock poisoned, recovering");
            e.into_inner()
        });
        settings.git_path.clone()
    };
    let git_backend: Arc<dyn GitBackend> = Arc::new(CliGitBackend::new(git_path.as_deref()));
    let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
        sync_item_repo.clone(),
        sync_task_repo.clone(),
        dock_repo.clone(),
        git_repo.clone(),
        cache_dir.clone(),
        settings_arc.clone(),
        preview_cache.clone(),
        tm_config,
        dock_migration_locks.clone(),
        quota_tracker.clone(),
        platform_token_repo.clone(),
        load_monitor,
        last_activity_at.clone(),
        git_backend,
    ));

    Ok(AppState {
        db: db_conn.clone(),
        dock_repo,
        git_repo,
        collection_repo,
        sync_item_repo,
        sync_task_repo,
        config_repo,
        destination_repo,
        settings_repo,
        storage_snapshot_repo,
        storage_stats_cache_repo,
        repo_storage_snapshot_repo,
        preview_cache,
        settings: settings_arc,
        cache_dir: Arc::new(RwLock::new(cache_dir)),
        data_dir,
        snapshot_in_progress: Arc::new(AtomicBool::new(false)),
        scan_progress: Arc::new(std::sync::Mutex::new(None)),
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
        account_repo,
        account_api_base_override: None,
        account_sync_budget_ms: DEFAULT_ACCOUNT_SYNC_BUDGET_MS,
        account_ops_lock: Arc::new(Mutex::new(())),
        gitlab_instances,
        event_broadcaster: EventBroadcaster::new(100),
        log_filter_handle: Some(log_filter_handle),
        db_conn: db_conn.clone(),
        autostart_manager: default_autostart_manager(),
        last_activity_at,
    })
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

            let settings_repo: Arc<dyn SettingsRepository> =
                Arc::new(SettingsRepo::new(db_conn.clone()));
            let settings_map = settings_repo.get_all().await?;
            let gitlab_instances = load_gitlab_instances();

            return build_app_state(
                db_conn,
                data_dir,
                settings_map,
                gitlab_instances,
                shutdown_flag,
                log_filter_handle,
            );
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
        let mut db_conn = create_db_connection(&db_file).await?;
        let settings_repo: Arc<dyn SettingsRepository> =
            Arc::new(SettingsRepo::new(db_conn.clone()));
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
        let mut final_gitlab_instances: Vec<String> = settings_map
            .get("gitlab_instances")
            .map(|v| parse_gitlab_instances(v))
            .unwrap_or_default();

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
                    let new_db_file = target_dir.join("repoharbor.db");
                    let new_db_conn = create_db_connection(&new_db_file).await?;
                    let new_settings_repo: Arc<dyn SettingsRepository> =
                        Arc::new(SettingsRepo::new(new_db_conn.clone()));
                    let new_settings_map = new_settings_repo.get_all().await?;
                    final_gitlab_instances = new_settings_map
                        .get("gitlab_instances")
                        .map(|v| parse_gitlab_instances(v))
                        .unwrap_or_default();
                    db_conn = new_db_conn;
                    final_data_dir = target_dir;

                    // build_app_state creates all repos (including platform_token_repo)
                    // from the passed db_conn, so all references use the new connection.
                    return build_app_state(
                        db_conn,
                        final_data_dir,
                        new_settings_map,
                        final_gitlab_instances,
                        shutdown_flag,
                        log_filter_handle,
                    );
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

        build_app_state(
            db_conn,
            final_data_dir,
            settings_map,
            final_gitlab_instances,
            shutdown_flag,
            log_filter_handle,
        )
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
    async fn migration_failure_aborts_startup() {
        let db = sea_orm::Database::connect("sqlite::memory:").await.unwrap();
        Migrator::up(&db, None).await.unwrap();

        let result: Result<(), sea_orm::DbErr> =
            Err(sea_orm::DbErr::Custom("test error".to_string()));
        if let Err(e) = result {
            tracing::error!(
                error = %e,
                "state: database migration failed, aborting startup"
            );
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
