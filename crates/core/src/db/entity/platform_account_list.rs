use sea_orm::entity::prelude::*;

/// One row of `platform_account_lists`: the sync state of one list of one
/// account, keyed by `(account_id, list_kind)`.
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "platform_account_lists")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub account_id: String,
    #[sea_orm(primary_key, auto_increment = false)]
    pub list_kind: String,
    pub synced_at: String,
    pub item_count: i64,
    pub truncated: bool,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
