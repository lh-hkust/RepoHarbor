use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "git_repositories")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    pub url: String,
    pub protocol: String,
    pub platform: String,
    pub owner: String,
    pub repo: String,
    pub repo_created_at: Option<String>,
    pub repo_updated_at: Option<String>,
    pub created_at: String,
    pub license: Option<String>,
    pub description: Option<String>,
    pub default_branch: Option<String>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
