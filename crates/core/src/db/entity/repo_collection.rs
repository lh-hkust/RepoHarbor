use sea_orm::entity::prelude::*;

/// One row of `repo_collections`: a repository is a member of a fleet.
/// Pure metadata — removing a membership never deletes the repository,
/// its sync items or local assets (INV-RC-5).
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "repo_collections")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub repo_id: String,
    #[sea_orm(primary_key, auto_increment = false)]
    pub collection_id: String,
    pub added_at: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
