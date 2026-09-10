use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum StorageSnapshots {
    Table,
    Id,
    DockId,
    SnapshotDate,
    DockPathSize,
    SyncItemsSize,
    SourceSize,
    ReleaseSize,
    FilesCount,
    SyncItemsCount,
    CreatedAt,
}

pub struct M20250909StorageSnapshots;

impl MigrationName for M20250909StorageSnapshots {
    fn name(&self) -> &str {
        "m20250909_storage_snapshots"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20250909StorageSnapshots {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .create_table(
                Table::create()
                    .table(StorageSnapshots::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(StorageSnapshots::Id)
                            .integer()
                            .not_null()
                            .auto_increment()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(StorageSnapshots::DockId).text())
                    .col(
                        ColumnDef::new(StorageSnapshots::SnapshotDate)
                            .text()
                            .not_null(),
                    )
                    .col(
                        ColumnDef::new(StorageSnapshots::DockPathSize)
                            .big_integer()
                            .not_null(),
                    )
                    .col(
                        ColumnDef::new(StorageSnapshots::SyncItemsSize)
                            .big_integer()
                            .not_null(),
                    )
                    .col(
                        ColumnDef::new(StorageSnapshots::SourceSize)
                            .big_integer()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageSnapshots::ReleaseSize)
                            .big_integer()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageSnapshots::FilesCount)
                            .big_integer()
                            .not_null(),
                    )
                    .col(
                        ColumnDef::new(StorageSnapshots::SyncItemsCount)
                            .integer()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageSnapshots::CreatedAt)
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
                    .name("idx_storage_snapshots_dock_date")
                    .table(StorageSnapshots::Table)
                    .col(StorageSnapshots::DockId)
                    .col(StorageSnapshots::SnapshotDate)
                    .unique()
                    .to_owned(),
            )
            .await?;

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(
                Table::drop()
                    .table(StorageSnapshots::Table)
                    .to_owned(),
            )
            .await
    }
}
