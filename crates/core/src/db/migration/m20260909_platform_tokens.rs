use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum PlatformTokens {
    Table,
    Platform,
    Token,
    UpdatedAt,
}

pub struct M20260909PlatformTokens;

impl MigrationName for M20260909PlatformTokens {
    fn name(&self) -> &str {
        "m20260909_platform_tokens"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260909PlatformTokens {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .create_table(
                Table::create()
                    .table(PlatformTokens::Table)
                    .col(
                        ColumnDef::new(PlatformTokens::Platform)
                            .string()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(PlatformTokens::Token).string())
                    .col(
                        ColumnDef::new(PlatformTokens::UpdatedAt)
                            .string()
                            .not_null(),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(PlatformTokens::Table).to_owned())
            .await
    }
}
