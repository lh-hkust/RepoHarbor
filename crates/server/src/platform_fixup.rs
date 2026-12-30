use crate::state::AppState;
use repoharbor_core::platform::detection::detect_platform;

pub async fn fixup_platforms(state: &AppState) {
    let repos = match state.git_repo.list().await {
        Ok(r) => r,
        Err(e) => {
            tracing::warn!(error = %e, "platform_fixup: failed to list repos");
            return;
        }
    };

    let mut fixed = 0;
    for repo in &repos {
        let detected = detect_platform(&repo.url, &state.gitlab_instances)
            .unwrap_or_else(|_| "unknown".to_string());
        if repo.platform != detected {
            if let Err(e) = state.git_repo.update_platform(&repo.id, &detected).await {
                tracing::warn!(repo_id = %repo.id, repo_url = %repo.url, error = %e, "platform_fixup: failed to update platform");
            } else {
                fixed += 1;
            }
        }
    }

    if fixed > 0 {
        tracing::info!(count = fixed, "platform_fixup: corrected repo platforms");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::autostart::default_autostart_manager;
    use crate::event_broadcaster::EventBroadcaster;
    use repoharbor_core::db::entity::git_repository;
    use repoharbor_core::db::migration::Migrator;
    use repoharbor_core::db::repository::{
        CollectionRepo, ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformAccountsRepo,
        PlatformTokenRepo, RepoStorageSnapshotRepo, SettingsRepo, StorageSnapshotRepo,
        StorageStatsCacheRepo, SyncItemRepo, SyncTaskRepo,
    };
    use repoharbor_core::load_monitor::{LoadMonitor, NoopLoadMonitor};
    use repoharbor_core::models::Settings;
    use repoharbor_core::platform::PlatformRegistry;
    use repoharbor_core::quota::QuotaTracker;
    use repoharbor_core::repository::{
        CollectionRepository, ConfigRepository, DestinationRepository, DockRepository,
        GitRepoRepository, PlatformAccountRepository, PlatformTokenRepository,
        RepoStorageSnapshotRepository, SettingsRepository, StorageSnapshotRepository,
        StorageStatsCacheRepository, SyncItemRepository, SyncTaskRepository,
    };
    use repoharbor_core::task_manager::{InMemoryTaskManager, TaskManager, TaskManagerConfig};
    use sea_orm::{Database, DatabaseConnection, EntityTrait, Set};
    use sea_orm_migration::MigratorTrait;
    use std::collections::{HashMap, HashSet};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, AtomicU64};
    use std::sync::{Arc, RwLock};
    use tokio::sync::Mutex;

    async fn setup_test_state() -> (AppState, DatabaseConnection) {
        let db = Database::connect("sqlite::memory:").await.unwrap();
        Migrator::up(&db, None).await.unwrap();

        let dock_repo: Arc<dyn DockRepository> = Arc::new(DockRepo::new(db.clone()));
        let git_repo: Arc<dyn GitRepoRepository> = Arc::new(GitRepoRepo::new(db.clone()));
        let collection_repo: Arc<dyn CollectionRepository> =
            Arc::new(CollectionRepo::new(db.clone()));
        let sync_item_repo: Arc<dyn SyncItemRepository> = Arc::new(SyncItemRepo::new(db.clone()));
        let sync_task_repo: Arc<dyn SyncTaskRepository> = Arc::new(SyncTaskRepo::new(db.clone()));
        let config_repo: Arc<dyn ConfigRepository> = Arc::new(ConfigRepo::new(db.clone()));
        let destination_repo: Arc<dyn DestinationRepository> =
            Arc::new(DestinationRepo::new(db.clone()));
        let settings_repo: Arc<dyn SettingsRepository> = Arc::new(SettingsRepo::new(db.clone()));
        let storage_snapshot_repo: Arc<dyn StorageSnapshotRepository> =
            Arc::new(StorageSnapshotRepo::new(db.clone()));
        let storage_stats_cache_repo: Arc<dyn StorageStatsCacheRepository> =
            Arc::new(StorageStatsCacheRepo::new(db.clone()));
        let repo_storage_snapshot_repo: Arc<dyn RepoStorageSnapshotRepository> =
            Arc::new(RepoStorageSnapshotRepo::new(db.clone()));
        let platform_token_repo: Arc<dyn PlatformTokenRepository> =
            Arc::new(PlatformTokenRepo::new(db.clone()));
        let account_repo: Arc<dyn PlatformAccountRepository> =
            Arc::new(PlatformAccountsRepo::new(db.clone()));

        let settings = Settings {
            default_proxy: None,
            cache_ttl_days: 7,
            db_path: None,
            pause_timeout_hours: 24,
            git_path: None,
            theme: None,
            llm_api_key: None,
            llm_model: None,
            llm_endpoint: None,
            llm_api_format: None,
            language: None,
            font_size: None,
            log_retention_days: 30,
            log_retention_count: 1000,
            log_auto_cleanup_interval: 300,
            wizard_completed: None,
            scheduled_checksum_action: Some("skip_mismatched".to_string()),
            listen_port: None,
            auto_start: None,
            api_quota_threshold: 5,
            disk_space_threshold_gb: 1,
            default_landing_page: None,
            runtime_config_retention_days: 14,
            custom_primary_color: None,
            custom_secondary_color: None,
            custom_background_color: None,
            max_concurrent_syncs: None,
            sync_timeout_minutes: None,
            max_retry_attempts: None,
            notif_sync_events: Some(true),
            notif_disk_warnings: Some(true),
            notif_auth_events: Some(true),
            notif_email_digest: Some(false),
            scheduler_interval_secs: None,
            log_level: None,
            log_file_path: None,
            log_rotation_size_mb: None,
            log_rotation_count: None,
            webhook_url: None,
            webhook_payload_template: None,
            anomaly_threshold_percent: 10.0,
            mass_deletion_threshold_percent: 50,
            max_concurrent_release_syncs: None,
            cache_dir_path: None,
            cache_cleanup_interval: 0,
            last_cache_cleanup: None,
            open_browser_on_tray_fail: Some(true),
            default_sync_frequency: None,
            sync_item_editor_mode: None,
            collection_removal_behavior: "remove_only".to_string(),
            collection_panel_visible: true,
            collection_filter_recursive: true,
        };

        let settings_arc = Arc::new(RwLock::new(settings));
        let preview_cache = Arc::new(Mutex::new(HashMap::new()));
        let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
        let quota_tracker = QuotaTracker::new();
        let platform_quota = repoharbor_core::quota::PlatformQuotaTracker::new();
        let cache_dir_path = PathBuf::from("/tmp/test_cache");
        let cache_dir = Arc::new(RwLock::new(cache_dir_path.clone()));
        let mut registry = PlatformRegistry::new();
        registry.register(Box::new(
            repoharbor_core::platform::github::GitHubPlatform::default(),
        ));
        registry.register(Box::new(
            repoharbor_core::platform::gitlab::GitLabPlatform::new(),
        ));
        let platform_registry = Arc::new(registry);
        let last_activity_at = Arc::new(AtomicU64::new(0));
        let load_monitor: Arc<dyn LoadMonitor> = Arc::new(NoopLoadMonitor);
        let git_backend: Arc<dyn repoharbor_core::git::GitBackend> =
            Arc::new(repoharbor_core::git::CliGitBackend::new(None));
        let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
            sync_item_repo.clone(),
            sync_task_repo.clone(),
            dock_repo.clone(),
            git_repo.clone(),
            cache_dir_path.clone(),
            settings_arc.clone(),
            preview_cache.clone(),
            TaskManagerConfig::default(),
            dock_migration_locks.clone(),
            quota_tracker.clone(),
            platform_token_repo.clone(),
            load_monitor,
            last_activity_at.clone(),
            git_backend,
        ));

        let state = AppState {
            db: db.clone(),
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
            cache_dir,
            data_dir: PathBuf::from("/tmp/test_data"),
            snapshot_in_progress: Arc::new(AtomicBool::new(false)),
            scan_progress: Arc::new(std::sync::Mutex::new(None)),
            last_snapshot_at: Arc::new(std::sync::Mutex::new(None)),
            scheduler_enabled: Arc::new(RwLock::new(true)),
            task_manager,
            dock_migration_locks,
            shutdown_flag: Arc::new(AtomicBool::new(false)),
            is_paused: Arc::new(AtomicBool::new(false)),
            last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
            quota_tracker,
            platform_quota,
            platform_registry,
            platform_token_repo,
            account_repo,
            account_api_base_override: None,
            account_sync_budget_ms:
                crate::routes::platform_accounts::DEFAULT_ACCOUNT_SYNC_BUDGET_MS,
            account_ops_lock: Arc::new(Mutex::new(())),
            gitlab_instances: Vec::new(),
            event_broadcaster: EventBroadcaster::new(100),
            log_filter_handle: None,
            db_conn: sea_orm::Database::connect("sqlite::memory:").await.unwrap(),
            autostart_manager: default_autostart_manager(),
            last_activity_at,
        };

        (state, db)
    }

    async fn insert_repo_with_platform(
        db: &DatabaseConnection,
        id: &str,
        url: &str,
        platform: &str,
    ) {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = git_repository::ActiveModel {
            id: Set(id.to_string()),
            url: Set(url.to_string()),
            protocol: Set("https".to_string()),
            platform: Set(platform.to_string()),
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

    #[tokio::test]
    async fn test_fixup_corrects_wrong_platform() {
        let (state, db) = setup_test_state().await;
        insert_repo_with_platform(&db, "repo-1", "https://github.com/user/repo.git", "unknown")
            .await;

        fixup_platforms(&state).await;

        let repos = state.git_repo.list().await.unwrap();
        assert_eq!(repos.len(), 1);
        assert_eq!(repos[0].platform, "github");
    }

    #[tokio::test]
    async fn test_fixup_skips_correct_platform() {
        let (state, db) = setup_test_state().await;
        insert_repo_with_platform(&db, "repo-1", "https://github.com/user/repo.git", "github")
            .await;

        fixup_platforms(&state).await;

        let repos = state.git_repo.list().await.unwrap();
        assert_eq!(repos.len(), 1);
        assert_eq!(repos[0].platform, "github");
    }

    #[tokio::test]
    async fn test_fixup_handles_multiple_repos() {
        let (state, db) = setup_test_state().await;
        insert_repo_with_platform(&db, "repo-1", "https://github.com/user/repo.git", "unknown")
            .await;
        insert_repo_with_platform(&db, "repo-2", "https://gitlab.com/user/repo.git", "github")
            .await;
        insert_repo_with_platform(&db, "repo-3", "https://gitlab.com/user/repo2.git", "gitlab")
            .await;

        fixup_platforms(&state).await;

        let repos = state.git_repo.list().await.unwrap();
        assert_eq!(repos.len(), 3);
        let by_id: HashMap<_, _> = repos.into_iter().map(|r| (r.id, r.platform)).collect();
        assert_eq!(by_id.get("repo-1"), Some(&"github".to_string()));
        assert_eq!(by_id.get("repo-2"), Some(&"gitlab".to_string()));
        assert_eq!(by_id.get("repo-3"), Some(&"gitlab".to_string()));
    }

    #[tokio::test]
    async fn test_fixup_empty_db() {
        let (state, _db) = setup_test_state().await;
        fixup_platforms(&state).await;

        let repos = state.git_repo.list().await.unwrap();
        assert!(repos.is_empty());
    }
}
