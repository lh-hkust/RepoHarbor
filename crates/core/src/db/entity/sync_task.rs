use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "sync_tasks")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub sync_item_id: String,
    pub dock_id: Option<String>,
    pub status: String,
    pub commit: Option<String>,
    pub files_added: i64,
    pub files_modified: i64,
    pub files_deleted: i64,
    pub error_message: Option<String>,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub source: String,
    pub cancel_requested: bool,
    pub progress_phase: Option<String>,
    pub progress_current: i64,
    pub progress_total: i64,
    pub error_category: Option<String>,
    pub runtime_config_snapshot: Option<String>,
    pub repo_name: Option<String>,
    pub created_at: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
