use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "dock_repositories")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub dock_id: String,
    #[sea_orm(primary_key)]
    pub repo_id: String,
    pub added_at: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
