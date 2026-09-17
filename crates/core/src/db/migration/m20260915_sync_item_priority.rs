use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum SyncItems {
    Table,
    Priority,
}

pub struct M20260915SyncItemPriority;

impl MigrationName for M20260915SyncItemPriority {
    fn name(&self) -> &str {
        "m20260915_sync_item_priority"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260915SyncItemPriority {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .add_column(
                        ColumnDef::new(SyncItems::Priority)
                            .integer()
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
                    .drop_column(SyncItems::Priority)
                    .to_owned(),
            )
            .await
    }
}
