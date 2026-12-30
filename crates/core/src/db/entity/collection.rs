use sea_orm::entity::prelude::*;

/// One row of `collections`: a fleet node of the hierarchy tree. Pure
/// metadata — nothing here ever moves files or touches sync items
/// (INV-RC-1).
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "collections")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: String,
    /// NULL at the root; cycles and depth > 10 are rejected by the
    /// repository layer (INV-RC-4).
    pub parent_id: Option<String>,
    /// Trimmed to 1..64 characters; unique among siblings ignoring case.
    pub name: String,
    /// Sibling order within the same parent.
    pub position: i32,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
