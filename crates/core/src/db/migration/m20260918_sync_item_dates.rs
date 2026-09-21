use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum SyncItems {
    Table,
    LastCommitDate,
    LatestReleaseDate,
}

pub struct M20260918SyncItemDates;

impl MigrationName for M20260918SyncItemDates {
    fn name(&self) -> &str {
        "m20260918_sync_item_dates"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260918SyncItemDates {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(SyncItems::LastCommitDate).text().null(),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(SyncItems::LatestReleaseDate).text().null(),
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
                    .drop_column(SyncItems::LastCommitDate)
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(SyncItems::Table)
                    .drop_column(SyncItems::LatestReleaseDate)
                    .to_owned(),
            )
            .await
    }
}
