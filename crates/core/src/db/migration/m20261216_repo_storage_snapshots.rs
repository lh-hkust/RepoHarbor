use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum RepoStorageSnapshots {
    Table,
    Id,
    SnapshotDate,
    RepoId,
    DockId,
    StorageSize,
    SourceSize,
    ReleaseSize,
    CreatedAt,
}

pub struct M20261216RepoStorageSnapshots;

impl MigrationName for M20261216RepoStorageSnapshots {
    fn name(&self) -> &str {
        "m20261216_repo_storage_snapshots"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20261216RepoStorageSnapshots {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .create_table(
                Table::create()
                    .table(RepoStorageSnapshots::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(RepoStorageSnapshots::Id)
                            .integer()
                            .not_null()
                            .auto_increment()
                            .primary_key(),
                    )
                    .col(
                        ColumnDef::new(RepoStorageSnapshots::SnapshotDate)
                            .text()
                            .not_null(),
                    )
                    .col(
                        ColumnDef::new(RepoStorageSnapshots::RepoId)
                            .text()
                            .not_null(),
                    )
                    .col(
                        ColumnDef::new(RepoStorageSnapshots::DockId)
                            .text()
                            .not_null(),
                    )
                    .col(
                        ColumnDef::new(RepoStorageSnapshots::StorageSize)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(RepoStorageSnapshots::SourceSize)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(RepoStorageSnapshots::ReleaseSize)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(RepoStorageSnapshots::CreatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name("idx_repo_storage_snapshots_date_repo_dock")
                    .table(RepoStorageSnapshots::Table)
                    .col(RepoStorageSnapshots::SnapshotDate)
                    .col(RepoStorageSnapshots::RepoId)
                    .col(RepoStorageSnapshots::DockId)
                    .unique()
                    .to_owned(),
            )
            .await?;

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(RepoStorageSnapshots::Table).to_owned())
            .await
    }
}
