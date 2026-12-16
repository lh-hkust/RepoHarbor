use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "repo_storage_snapshots")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    pub snapshot_date: String,
    pub repo_id: String,
    pub dock_id: String,
    pub storage_size: i64,
    pub source_size: i64,
    pub release_size: i64,
    pub created_at: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
