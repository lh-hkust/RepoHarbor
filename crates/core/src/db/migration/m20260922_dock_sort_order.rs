use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum Docks {
    Table,
    SortOrder,
}

pub struct M20260922DockSortOrder;

impl MigrationName for M20260922DockSortOrder {
    fn name(&self) -> &str {
        "m20260922_dock_sort_order"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260922DockSortOrder {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(Docks::SortOrder).integer().null().default(0),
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
                    .drop_column(Docks::SortOrder)
                    .to_owned(),
            )
            .await
    }
}
