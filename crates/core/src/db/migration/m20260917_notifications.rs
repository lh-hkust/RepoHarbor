use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum Notifications {
    Table,
    Id,
    EventType,
    Severity,
    Title,
    Message,
    Timestamp,
    Read,
    ActionLabel,
    ActionRoute,
}

pub struct M20260917Notifications;

impl MigrationName for M20260917Notifications {
    fn name(&self) -> &str {
        "m20260917_notifications"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260917Notifications {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .create_table(
                Table::create()
                    .table(Notifications::Table)
                    .col(
                        ColumnDef::new(Notifications::Id)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(Notifications::EventType).text().not_null())
                    .col(ColumnDef::new(Notifications::Severity).text().not_null())
                    .col(ColumnDef::new(Notifications::Title).text().not_null())
                    .col(ColumnDef::new(Notifications::Message).text().not_null())
                    .col(ColumnDef::new(Notifications::Timestamp).text().not_null())
                    .col(
                        ColumnDef::new(Notifications::Read)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(ColumnDef::new(Notifications::ActionLabel).text().null())
                    .col(ColumnDef::new(Notifications::ActionRoute).text().null())
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .name("idx_notifications_timestamp")
                    .table(Notifications::Table)
                    .col(Notifications::Timestamp)
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .name("idx_notifications_read")
                    .table(Notifications::Table)
                    .col(Notifications::Read)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(Notifications::Table).to_owned())
            .await
    }
}
