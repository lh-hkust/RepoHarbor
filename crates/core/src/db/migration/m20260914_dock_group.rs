use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum Docks {
    Table,
    GroupName,
}

pub struct M20260914DockGroup;

impl MigrationName for M20260914DockGroup {
    fn name(&self) -> &str {
        "m20260914_dock_group"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260914DockGroup {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .add_column(ColumnDef::new(Docks::GroupName).text().null())
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Docks::Table)
                    .drop_column(Docks::GroupName)
                    .to_owned(),
            )
            .await
    }
}
