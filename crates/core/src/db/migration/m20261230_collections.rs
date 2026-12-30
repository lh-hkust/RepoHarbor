use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum Collections {
    Table,
    Id,
    ParentId,
    Name,
    Position,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden)]
enum RepoCollections {
    Table,
    RepoId,
    CollectionId,
    AddedAt,
}

/// Sibling-order lookups walk `collections(parent_id)`.
const COLLECTIONS_PARENT_INDEX: &str = "idx_collections_parent";
/// Recursive subtree aggregation walks `repo_collections(collection_id)`.
const REPO_COLLECTIONS_COLLECTION_INDEX: &str = "idx_repo_collections_collection";

/// Adds the `collections` and `repo_collections` tables: fleets of
/// repositories as pure metadata (INV-RC-1).
///
/// No SQL foreign keys and no `ON DELETE` cascades: like every other
/// RepoHarbor table, cleanup is explicit in the repository layer, so
/// deleting a collection promotes its children and releases members
/// (INV-RC-2) and deleting a repository clears its memberships
/// (INV-RC-3).
pub struct M20261230Collections;

impl MigrationName for M20261230Collections {
    fn name(&self) -> &str {
        "m20261230_collections"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20261230Collections {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // The hierarchy tree. `parent_id` is NULL at the root; `position`
        // orders siblings. Both timestamps follow the repo-wide
        // `%Y-%m-%d %H:%M:%S` UTC text convention.
        manager
            .create_table(
                Table::create()
                    .table(Collections::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(Collections::Id)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(Collections::ParentId).text())
                    .col(ColumnDef::new(Collections::Name).text().not_null())
                    .col(
                        ColumnDef::new(Collections::Position)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(ColumnDef::new(Collections::CreatedAt).text().not_null())
                    .col(ColumnDef::new(Collections::UpdatedAt).text().not_null())
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name(COLLECTIONS_PARENT_INDEX)
                    .table(Collections::Table)
                    .col(Collections::ParentId)
                    .to_owned(),
            )
            .await?;

        // N:N membership, keyed by `(repo_id, collection_id)`. The key
        // covers the per-repository reads; the collection-side index
        // covers the per-fleet reads.
        let mut repo_collections = Table::create()
            .table(RepoCollections::Table)
            .if_not_exists()
            .col(ColumnDef::new(RepoCollections::RepoId).text().not_null())
            .col(
                ColumnDef::new(RepoCollections::CollectionId)
                    .text()
                    .not_null(),
            )
            .col(ColumnDef::new(RepoCollections::AddedAt).text().not_null())
            .to_owned();
        let mut repo_collections_pk = Index::create();
        repo_collections_pk
            .col(RepoCollections::RepoId)
            .col(RepoCollections::CollectionId);
        repo_collections.primary_key(&mut repo_collections_pk);
        manager.create_table(repo_collections).await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name(REPO_COLLECTIONS_COLLECTION_INDEX)
                    .table(RepoCollections::Table)
                    .col(RepoCollections::CollectionId)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // Membership first, then the tree: reverse creation order.
        manager
            .drop_table(Table::drop().table(RepoCollections::Table).to_owned())
            .await?;
        manager
            .drop_table(Table::drop().table(Collections::Table).to_owned())
            .await
    }
}
