use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum Docks {
    Table,
    MigrationState,
}

pub struct M20260920AddMigrationState;

impl MigrationName for M20260920AddMigrationState {
    fn name(&self) -> &str {
        "m20260920_add_migration_state"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260920AddMigrationState {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(Docks::MigrationState)
                            .text()
                            .not_null()
                            .default("idle"),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .drop_column(Docks::MigrationState)
                    .to_owned(),
            )
            .await
    }
}
