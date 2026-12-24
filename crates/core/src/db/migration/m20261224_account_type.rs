use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum PlatformAccounts {
    Table,
    AccountType,
}

/// The kind of identity an account is: `user` or `organization`, as the
/// platform reports it. Rows that predate the column keep the default and
/// read as personal accounts.
pub struct M20261224AccountType;

impl MigrationName for M20261224AccountType {
    fn name(&self) -> &str {
        "m20261224_account_type"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20261224AccountType {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(PlatformAccounts::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(PlatformAccounts::AccountType)
                            .text()
                            .not_null()
                            .default("user"),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(PlatformAccounts::Table)
                    .drop_column(PlatformAccounts::AccountType)
                    .to_owned(),
            )
            .await
    }
}
