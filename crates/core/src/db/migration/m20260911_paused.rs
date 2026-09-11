use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum SyncItems {
    Table,
    Paused,
}

pub struct M20260911Paused;

impl MigrationName for M20260911Paused {
    fn name(&self) -> &str {
        "m20260911_paused"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260911Paused {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .add_column(
                        ColumnDef::new(SyncItems::Paused)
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
                    .drop_column(SyncItems::Paused)
                    .to_owned(),
            )
            .await
    }
}
