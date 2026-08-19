use async_trait::async_trait;
use std::collections::HashMap;
use crate::error::DbError;
use crate::models::*;
use crate::config::Config;

#[async_trait]
pub trait RootDirectoryRepository: Send + Sync {
    async fn create(&self, path: &str) -> Result<RootDirectory, DbError>;
    async fn delete(&self, id: &str) -> Result<(), DbError>;
    async fn list(&self) -> Result<Vec<RootDirectory>, DbError>;
    async fn get(&self, id: &str) -> Result<Option<RootDirectory>, DbError>;
}

#[async_trait]
pub trait FolderGroupRepository: Send + Sync {
    async fn create(&self, root_id: &str, path: &str) -> Result<(), DbError>;
    async fn delete(&self, root_id: &str, path: &str) -> Result<(), DbError>;
    async fn list_by_root(&self, root_id: &str) -> Result<Vec<FolderGroup>, DbError>;
}

#[async_trait]
pub trait SyncItemRepository: Send + Sync {
    async fn create(&self, item: NewSyncItem) -> Result<SyncItem, DbError>;
    async fn get(&self, id: &str) -> Result<Option<SyncItem>, DbError>;
    async fn find_by_repo_url(&self, repo_url: &str) -> Result<Option<SyncItem>, DbError>;
    async fn find_by_repo_url_and_type(&self, repo_url: &str, item_type: &str) -> Result<Option<SyncItem>, DbError>;
    async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError>;
    async fn update(&self, id: &str, patch: ItemPatch) -> Result<SyncItem, DbError>;
    async fn delete(&self, id: &str) -> Result<(), DbError>;
    async fn move_item(&self, id: &str, root_id: &str, folder_group: &str, move_files: bool) -> Result<(), DbError>;
    async fn update_status(&self, id: &str, status: &str, commit: Option<&str>) -> Result<(), DbError>;
}

#[async_trait]
pub trait DestinationRepository: Send + Sync {
    async fn create(&self, item_id: &str, dest: NewDestination) -> Result<Destination, DbError>;
    async fn get(&self, dest_id: &str) -> Result<Option<Destination>, DbError>;
    async fn update(&self, dest_id: &str, patch: DestinationPatch) -> Result<Destination, DbError>;
    async fn delete(&self, dest_id: &str) -> Result<(), DbError>;
    async fn list_by_item(&self, item_id: &str) -> Result<Vec<Destination>, DbError>;
    async fn count_direct(&self, item_id: &str) -> Result<i64, DbError>;
}

#[async_trait]
pub trait SettingsRepository: Send + Sync {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError>;
    async fn set(&self, key: &str, value: &str) -> Result<(), DbError>;
    async fn get_all(&self) -> Result<HashMap<String, String>, DbError>;
}

#[async_trait]
pub trait ConfigRepository: Send + Sync {
    async fn export_config(&self) -> Result<Config, DbError>;
    async fn import_config(&self, config: &Config) -> Result<(), DbError>;
}

#[async_trait]
pub trait DatabaseRepository:
    RootDirectoryRepository + FolderGroupRepository + SyncItemRepository
    + DestinationRepository + SettingsRepository + ConfigRepository + Send + Sync
{}
