use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum SyncItems {
    Table,
    SyncTimeoutSeconds,
}

pub struct M20260924SyncItemTimeout;

impl MigrationName for M20260924SyncItemTimeout {
    fn name(&self) -> &str {
        "m20260924_sync_item_timeout"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260924SyncItemTimeout {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .add_column(
                        ColumnDef::new(SyncItems::SyncTimeoutSeconds)
                            .big_integer()
                            .null(),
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
                    .drop_column(SyncItems::SyncTimeoutSeconds)
                    .to_owned(),
            )
            .await
    }
}
