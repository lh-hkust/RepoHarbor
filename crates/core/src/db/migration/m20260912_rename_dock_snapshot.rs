use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum SyncTasks {
    Table,
    DockSnapshot,
    RuntimeConfigSnapshot,
}

pub struct M20260912RenameDockSnapshot;

impl MigrationName for M20260912RenameDockSnapshot {
    fn name(&self) -> &str {
        "m20260912_rename_dock_snapshot"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260912RenameDockSnapshot {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncTasks::Table)
                    .rename_column(SyncTasks::DockSnapshot, SyncTasks::RuntimeConfigSnapshot)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncTasks::Table)
                    .rename_column(SyncTasks::RuntimeConfigSnapshot, SyncTasks::DockSnapshot)
                    .to_owned(),
            )
            .await
    }
}
