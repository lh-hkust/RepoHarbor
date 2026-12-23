use sea_orm::entity::prelude::*;

/// One row of `platform_account_repos`: a repository of one list snapshot,
/// keyed by `(account_id, list_kind, remote_id)`.
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "platform_account_repos")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub account_id: String,
    #[sea_orm(primary_key, auto_increment = false)]
    pub list_kind: String,
    #[sea_orm(primary_key, auto_increment = false)]
    pub remote_id: i64,
    pub owner: String,
    pub repo: String,
    pub full_name: String,
    pub html_url: String,
    pub description: Option<String>,
    pub is_private: bool,
    pub is_archived: bool,
    pub is_fork: bool,
    pub default_branch: Option<String>,
    pub listed_at: Option<String>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
