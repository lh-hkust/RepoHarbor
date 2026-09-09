use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "storage_snapshots")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    pub dock_id: Option<String>,
    pub snapshot_date: String,
    pub dock_path_size: i64,
    pub sync_items_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub files_count: i64,
    pub sync_items_count: i32,
    pub created_at: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
