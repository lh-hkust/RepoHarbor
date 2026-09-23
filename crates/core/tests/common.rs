// Test helpers kept for future integration tests.
#![allow(dead_code)]

use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformTokenRepo, SettingsRepo,
    SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::repository::{
    ConfigRepository, DestinationRepository, DockRepository, GitRepoRepository,
    PlatformTokenRepository, SettingsRepository, SyncItemRepository, SyncTaskRepository,
};
use sea_orm::{ConnectionTrait, Database};
use sea_orm_migration::MigratorTrait;
use std::process::Command;
use std::sync::Arc;
use tempfile::TempDir;

pub struct TestDb {
    pub dock_repo: Arc<dyn DockRepository>,
    pub git_repo: Arc<dyn GitRepoRepository>,
    pub sync_item_repo: Arc<dyn SyncItemRepository>,
    pub sync_task_repo: Arc<dyn SyncTaskRepository>,
    pub config_repo: Arc<dyn ConfigRepository>,
    pub destination_repo: Arc<dyn DestinationRepository>,
    pub settings_repo: Arc<dyn SettingsRepository>,
    pub platform_token_repo: Arc<dyn PlatformTokenRepository>,
    _tmp: tempfile::TempDir,
}

pub async fn setup_test_db() -> TestDb {
    let tmp = tempfile::tempdir().unwrap();
    let db_path = tmp.path().join("test.db");
    let db_url = format!("sqlite://{}?mode=rwc", db_path.to_str().unwrap());
    let db_conn = Database::connect(&db_url).await.unwrap();
    db_conn
        .execute_unprepared("PRAGMA journal_mode=WAL")
        .await
        .unwrap();
    Migrator::up(&db_conn, None).await.unwrap();
    TestDb {
        dock_repo: Arc::new(DockRepo::new(db_conn.clone())),
        git_repo: Arc::new(GitRepoRepo::new(db_conn.clone())),
        sync_item_repo: Arc::new(SyncItemRepo::new(db_conn.clone())),
        sync_task_repo: Arc::new(SyncTaskRepo::new(db_conn.clone())),
        config_repo: Arc::new(ConfigRepo::new(db_conn.clone())),
        destination_repo: Arc::new(DestinationRepo::new(db_conn.clone())),
        settings_repo: Arc::new(SettingsRepo::new(db_conn.clone())),
        platform_token_repo: Arc::new(PlatformTokenRepo::new(db_conn)),
        _tmp: tmp,
    }
}

pub fn create_test_git_repo() -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    Command::new("git")
        .arg("init")
        .current_dir(dir.path())
        .output()
        .unwrap();
    Command::new("git")
        .args(["config", "user.email", "test@test.com"])
        .current_dir(dir.path())
        .output()
        .unwrap();
    Command::new("git")
        .args(["config", "user.name", "Test"])
        .current_dir(dir.path())
        .output()
        .unwrap();
    dir
}

pub fn commit_file(dir: &std::path::Path, name: &str, content: &str) {
    std::fs::write(dir.join(name), content).unwrap();
    Command::new("git")
        .args(["add", "."])
        .current_dir(dir)
        .output()
        .unwrap();
    Command::new("git")
        .args(["commit", "-m", &format!("add {}", name)])
        .current_dir(dir)
        .output()
        .unwrap();
}
