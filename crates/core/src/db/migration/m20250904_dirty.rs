use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum SyncItems {
    Table,
    Dirty,
}

pub struct M20250904Dirty;

impl MigrationName for M20250904Dirty {
    fn name(&self) -> &str {
        "m20250904_dirty"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20250904Dirty {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .add_column(
                        ColumnDef::new(SyncItems::Dirty)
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
                    .drop_column(SyncItems::Dirty)
                    .to_owned(),
            )
            .await
    }
}
