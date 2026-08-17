use std::path::PathBuf;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use chrono::{DateTime, Utc};
use crate::error::SyncException;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RootDirectory { pub id: String, pub path: String }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderGroup { pub root_id: String, pub path: String }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncItem {
    pub id: String, pub source_url: String, pub repo_url: String,
    pub branch: String, pub source_path: String, pub item_type: String,
    pub mirror: bool, pub proxy: Option<String>, pub exclude_patterns: Vec<String>,
    pub last_status: Option<String>, pub last_synced_at: Option<DateTime<Utc>>,
    pub last_commit: Option<String>, pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Destination {
    pub id: String, pub item_id: String, pub root_id: String,
    pub folder_group: String, pub destination_name: String, pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Schedule { pub item_id: String, pub cron: String, pub enabled: bool }

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Settings {
    pub default_proxy: Option<String>, pub cache_ttl_days: u32,
    pub db_path: Option<String>, pub pause_timeout_hours: u32,
    pub git_path: Option<String>, pub theme: Option<String>,
    pub llm_api_key: Option<String>, pub llm_model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewSyncItem {
    pub source_url: String, pub repo_url: String, pub branch: String,
    pub source_path: String, pub item_type: String, pub mirror: bool,
    pub proxy: Option<String>, pub exclude_patterns: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ItemFilter {
    pub root_id: Option<String>, pub folder_group: Option<String>, pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ItemPatch {
    pub mirror: Option<bool>, pub proxy: Option<String>,
    pub exclude_patterns: Option<Vec<String>>, pub branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewDestination {
    pub root_id: String, pub folder_group: String,
    pub destination_name: String, pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DestinationPatch {
    pub destination_name: Option<String>, pub mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewChange { pub path: PathBuf, pub kind: ChangeKind }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ChangeKind { Add, Modify, Delete }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncResult {
    pub files_added: usize, pub files_modified: usize, pub files_deleted: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedPreview {
    pub preview_id: Uuid, pub item_id: String, pub commit: String,
    pub cache_dir: PathBuf, pub changes: Vec<PreviewChange>,
    pub exceptions: Vec<SyncException>,
    pub created_at: DateTime<Utc>, pub expires_at: DateTime<Utc>,
}
