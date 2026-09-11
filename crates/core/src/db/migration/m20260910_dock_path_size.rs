use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum Docks {
    Table,
    PathSize,
    PathFilesCount,
}

pub struct M20260910DockPathSize;

impl MigrationName for M20260910DockPathSize {
    fn name(&self) -> &str {
        "m20260910_dock_path_size"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260910DockPathSize {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(Docks::PathSize)
                            .big_integer()
                            .null(),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(Docks::PathFilesCount)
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
                    .table(Docks::Table)
                    .drop_column(Docks::PathSize)
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .drop_column(Docks::PathFilesCount)
                    .to_owned(),
            )
            .await
    }
}
