use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum SyncItems {
    Table,
    StorageSize,
}

pub struct M20250908StorageSize;

impl MigrationName for M20250908StorageSize {
    fn name(&self) -> &str {
        "m20250908_storage_size"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20250908StorageSize {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .add_column(
                        ColumnDef::new(SyncItems::StorageSize)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .drop_column(SyncItems::StorageSize)
                    .to_owned(),
            )
            .await
    }
}
