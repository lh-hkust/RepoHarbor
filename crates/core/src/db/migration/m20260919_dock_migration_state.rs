use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum Docks {
    Table,
    MigrationState,
}

pub struct M20260919DockMigrationState;

impl MigrationName for M20260919DockMigrationState {
    fn name(&self) -> &str {
        "m20260919_dock_migration_state"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260919DockMigrationState {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .add_column(
                        ColumnDef::new(Docks::MigrationState)
                            .text()
                            .not_null()
                            .default("idle"),
                    )
                    .to_owned(),
            )
            .await?;

        manager
            .drop_index(
                Index::drop()
                    .table(Docks::Table)
                    .name("idx_docks_root_path")
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name("idx_docks_root_path")
                    .table(Docks::Table)
                    .col(Docks::MigrationState)
                    .unique()
                    .to_owned(),
            )
            .await?;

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
