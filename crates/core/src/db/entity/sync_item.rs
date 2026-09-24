use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "sync_items")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub source_url: String,
    pub repo_url: String,
    pub branch: String,
    pub source_path: String,
    pub item_type: String,
    pub mirror: bool,
    pub proxy: Option<String>,
    pub exclude_patterns: String,
    pub release_filter: Option<String>,
    pub last_status: Option<String>,
    pub last_synced_at: Option<String>,
    pub last_commit: Option<String>,
    pub dock_id: Option<String>,
    pub repo_id: Option<String>,
    pub local_path_override: Option<String>,
    pub sync_frequency: Option<String>,
    pub updated_at: Option<String>,
    pub current_state: String,
    pub created_at: String,
    pub dirty: bool,
    pub dirty_old_path: Option<String>,
    pub storage_size: i64,
    pub paused: bool,
    pub priority: i32,
    pub last_commit_date: Option<String>,
    pub latest_release_date: Option<String>,
    pub sync_timeout_seconds: Option<i64>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
