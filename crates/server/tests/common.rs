#![allow(dead_code)]

use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    CollectionRepo, ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformAccountsRepo,
    PlatformTokenRepo, RepoStorageSnapshotRepo, SettingsRepo, StorageSnapshotRepo,
    StorageStatsCacheRepo, SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::git::{CliGitBackend, GitBackend};
use repoharbor_core::load_monitor::{LoadMonitor, NoopLoadMonitor};
use repoharbor_core::models::NewSyncItem;
use repoharbor_core::platform::{github::GitHubPlatform, gitlab::GitLabPlatform, PlatformRegistry};
use repoharbor_core::repository::{
    CollectionRepository, ConfigRepository, DestinationRepository, DockRepository,
    GitRepoRepository, PlatformAccountRepository, PlatformTokenRepository,
    RepoStorageSnapshotRepository, SettingsRepository, StorageSnapshotRepository,
    StorageStatsCacheRepository, SyncItemRepository, SyncTaskRepository,
};
use repoharbor_core::task_manager::{InMemoryTaskManager, TaskManager, TaskManagerConfig};
use repoharbor_server::autostart::{default_autostart_manager, AutostartManager};
use repoharbor_server::event_broadcaster::EventBroadcaster;
use repoharbor_server::routes::platform_accounts::DEFAULT_ACCOUNT_SYNC_BUDGET_MS;
use repoharbor_server::state::AppState;
use sea_orm::{ConnectionTrait, Database, DatabaseConnection, DbBackend, Statement};
use sea_orm_migration::MigratorTrait;
use std::collections::HashMap;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, OnceLock, RwLock};
use tokio::sync::Mutex;

static TEMP_DIRS: std::sync::Mutex<Vec<tempfile::TempDir>> = std::sync::Mutex::new(Vec::new());

fn keep_temp_dir(dir: tempfile::TempDir) -> std::path::PathBuf {
    let path = dir.path().to_path_buf();
    TEMP_DIRS.lock().unwrap().push(dir);
    path
}

static SCHEMA_CACHE: OnceLock<Vec<String>> = OnceLock::new();

fn build_schema_cache() -> Vec<String> {
    std::thread::spawn(|| {
        let rt =
            tokio::runtime::Runtime::new().expect("Failed to create runtime for schema cache");
        rt.block_on(async {
            let conn = Database::connect("sqlite::memory:")
                .await
                .expect("Failed to connect to template DB");
            Migrator::up(&conn, None)
                .await
                .expect("Failed to run migrations on template DB");

            let mut stmts: Vec<String> = Vec::new();

            let ddl_rows = conn
                .query_all_raw(Statement::from_string(
                    DbBackend::Sqlite,
                    "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_sqlx_%' AND name NOT LIKE 'seaql_%'".to_string(),
                ))
                .await
                .expect("Failed to query sqlite_master");

            for row in &ddl_rows {
                let sql: String = row
                    .try_get("", "sql")
                    .expect("Failed to extract DDL");
                stmts.push(sql);
            }

            let settings_rows = conn
                .query_all_raw(Statement::from_string(
                    DbBackend::Sqlite,
                    "SELECT key, value FROM settings".to_string(),
                ))
                .await
                .expect("Failed to query default settings");

            for row in &settings_rows {
                let key: String = row
                    .try_get("", "key")
                    .expect("Failed to extract settings key");
                let value: String = row
                    .try_get("", "value")
                    .expect("Failed to extract settings value");
                stmts.push(format!(
                    "INSERT INTO settings (key, value) VALUES ('{}', '{}')",
                    key.replace('\'', "''"),
                    value.replace('\'', "''")
                ));
            }

            stmts.push(
                "INSERT INTO storage_stats_cache (id) VALUES (1) ON CONFLICT DO NOTHING"
                    .to_string(),
            );

            stmts
        })
    })
    .join()
    .expect("Schema cache thread panicked")
}

pub async fn create_db_connection() -> DatabaseConnection {
    let db_conn = Database::connect("sqlite::memory:").await.unwrap();
    let schema = SCHEMA_CACHE.get_or_init(build_schema_cache);
    for sql in schema {
        db_conn.execute_unprepared(sql).await.unwrap();
    }
    db_conn
}

fn build_state_from_conn(
    db: DatabaseConnection,
    db_conn: DatabaseConnection,
    settings_repo: Option<Arc<dyn SettingsRepository>>,
    autostart_manager: Arc<dyn AutostartManager>,
    max_concurrent: usize,
    token_repo: Option<Arc<dyn PlatformTokenRepository>>,
    accounts: AccountFixture,
) -> Arc<AppState> {
    let dock_repo: Arc<dyn DockRepository> = Arc::new(DockRepo::new(db.clone()));
    let git_repo: Arc<dyn GitRepoRepository> = Arc::new(GitRepoRepo::new(db.clone()));
    let collection_repo: Arc<dyn CollectionRepository> = Arc::new(CollectionRepo::new(db.clone()));
    let sync_item_repo: Arc<dyn SyncItemRepository> = Arc::new(SyncItemRepo::new(db.clone()));
    let sync_task_repo: Arc<dyn SyncTaskRepository> = Arc::new(SyncTaskRepo::new(db.clone()));
    let config_repo: Arc<dyn ConfigRepository> = Arc::new(ConfigRepo::new(db.clone()));
    let destination_repo: Arc<dyn DestinationRepository> =
        Arc::new(DestinationRepo::new(db.clone()));
    let settings_repo: Arc<dyn SettingsRepository> =
        settings_repo.unwrap_or_else(|| Arc::new(SettingsRepo::new(db.clone())));
    let platform_token_repo: Arc<dyn PlatformTokenRepository> =
        token_repo.unwrap_or_else(|| Arc::new(PlatformTokenRepo::new(db.clone())));
    let storage_snapshot_repo: Arc<dyn StorageSnapshotRepository> =
        Arc::new(StorageSnapshotRepo::new(db.clone()));
    let storage_stats_cache_repo: Arc<dyn StorageStatsCacheRepository> =
        Arc::new(StorageStatsCacheRepo::new(db.clone()));
    let repo_storage_snapshot_repo: Arc<dyn RepoStorageSnapshotRepository> =
        Arc::new(RepoStorageSnapshotRepo::new(db.clone()));
    let account_repo: Arc<dyn PlatformAccountRepository> =
        Arc::new(PlatformAccountsRepo::new(db.clone()));

    let cache_dir = keep_temp_dir(tempfile::tempdir().unwrap());
    let settings = Arc::new(RwLock::new(repoharbor_core::models::Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let quota_tracker = repoharbor_core::quota::QuotaTracker::new();
    let platform_quota = repoharbor_core::quota::PlatformQuotaTracker::new();
    let last_activity_at = Arc::new(AtomicU64::new(0));
    let load_monitor: Arc<dyn LoadMonitor> = Arc::new(NoopLoadMonitor);
    let git_backend: Arc<dyn GitBackend> = Arc::new(CliGitBackend::new(None));
    let tm_config = TaskManagerConfig {
        max_concurrent_syncs: max_concurrent,
        ..Default::default()
    };
    let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
        sync_item_repo.clone(),
        sync_task_repo.clone(),
        dock_repo.clone(),
        git_repo.clone(),
        cache_dir.clone(),
        settings.clone(),
        preview_cache.clone(),
        tm_config,
        dock_migration_locks.clone(),
        quota_tracker.clone(),
        platform_token_repo.clone(),
        load_monitor,
        last_activity_at.clone(),
        git_backend,
    ));

    let mut registry = PlatformRegistry::new();
    registry.register(Box::new(GitHubPlatform::default()));
    registry.register(Box::new(GitLabPlatform::new()));
    let platform_registry = Arc::new(registry);

    let data_dir = keep_temp_dir(tempfile::tempdir().unwrap());

    Arc::new(AppState {
        db,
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
        settings,
        cache_dir: Arc::new(RwLock::new(cache_dir)),
        data_dir,
        snapshot_in_progress: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        scan_progress: Arc::new(std::sync::Mutex::new(None)),
        last_snapshot_at: Arc::new(std::sync::Mutex::new(None)),
        scheduler_enabled: Arc::new(RwLock::new(true)),
        task_manager,
        dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        is_paused: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
        quota_tracker,
        platform_quota,
        platform_registry,
        platform_token_repo,
        account_repo,
        account_api_base_override: accounts.api_base,
        account_sync_budget_ms: accounts.sync_budget_ms,
        account_ops_lock: Arc::new(Mutex::new(())),
        gitlab_instances: vec![],
        event_broadcaster: EventBroadcaster::new(100),
        log_filter_handle: None,
        db_conn,
        autostart_manager,
        last_activity_at,
    })
}

async fn setup_with_params(
    settings_repo: Option<Arc<dyn SettingsRepository>>,
    autostart_manager: Arc<dyn AutostartManager>,
    max_concurrent: usize,
    accounts: AccountFixture,
) -> Arc<AppState> {
    let db = create_db_connection().await;
    let db_conn = db.clone();
    build_state_from_conn(
        db,
        db_conn,
        settings_repo,
        autostart_manager,
        max_concurrent,
        None,
        accounts,
    )
}

pub async fn setup_test_state() -> Arc<AppState> {
    setup_test_state_with_concurrency(4).await
}

pub async fn setup_test_state_with_concurrency(max_concurrent: usize) -> Arc<AppState> {
    setup_with_params(
        None,
        default_autostart_manager(),
        max_concurrent,
        AccountFixture::default(),
    )
    .await
}

/// What a test fixture decides about the account routes before the state
/// is built.
#[derive(Debug, Clone)]
pub struct AccountFixture {
    /// Replaces the API root of the platform clients. Production leaves it
    /// unset; a test points it at its loopback stand-in of the platform.
    pub api_base: Option<String>,
    /// Total budget of one list sync, in milliseconds. A small value makes
    /// a sync against a stand-in that never answers fail fast.
    pub sync_budget_ms: u64,
}

impl Default for AccountFixture {
    fn default() -> Self {
        Self {
            api_base: None,
            sync_budget_ms: DEFAULT_ACCOUNT_SYNC_BUDGET_MS,
        }
    }
}

/// Test state whose account routes send their platform requests to
/// `api_base`; a list sync gets the budget of production.
pub async fn setup_test_state_with_account_api(api_base: Option<String>) -> Arc<AppState> {
    setup_test_state_with_account_fixture(AccountFixture {
        api_base,
        ..AccountFixture::default()
    })
    .await
}

/// Test state built with every setting of [`AccountFixture`].
pub async fn setup_test_state_with_account_fixture(accounts: AccountFixture) -> Arc<AppState> {
    setup_with_params(None, default_autostart_manager(), 4, accounts).await
}

/// Test state whose task manager resolves platform tokens through
/// `token_repo` — the injection point tests use to make a worker panic
/// before it reaches the network or git.
pub async fn setup_test_state_with_token_repo(
    token_repo: Arc<dyn PlatformTokenRepository>,
) -> Arc<AppState> {
    let db = create_db_connection().await;
    let db_conn = db.clone();
    let state = build_state_from_conn(
        db,
        db_conn,
        None,
        default_autostart_manager(),
        4,
        Some(token_repo),
        AccountFixture::default(),
    );
    create_standard_test_data(&state).await;
    state
}

pub async fn create_standard_test_data(state: &Arc<AppState>) {
    let dock = state
        .dock_repo
        .create("test-dock", "C:/tmp/test", "flat")
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/test/test.git", &[])
        .await
        .unwrap();
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();

    let _item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "branch".to_string(),
            branch: "main".to_string(),
            source_path: "".to_string(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();
}

pub async fn setup_test_state_with_data() -> Arc<AppState> {
    let state = setup_test_state().await;
    create_standard_test_data(&state).await;
    state
}

pub async fn setup_test_state_with_autostart(
    autostart_manager: Arc<dyn AutostartManager>,
) -> Arc<AppState> {
    setup_test_state_with_autostart_and_repo(autostart_manager, None).await
}

pub async fn setup_test_state_with_autostart_and_repo(
    autostart_manager: Arc<dyn AutostartManager>,
    settings_repo: Option<Arc<dyn SettingsRepository>>,
) -> Arc<AppState> {
    setup_with_params(
        settings_repo,
        autostart_manager,
        4,
        AccountFixture::default(),
    )
    .await
}

pub async fn setup_test_state_with_settings_repo(
    settings_repo: Arc<dyn SettingsRepository>,
) -> Arc<AppState> {
    setup_with_params(
        Some(settings_repo),
        default_autostart_manager(),
        4,
        AccountFixture::default(),
    )
    .await
}
