use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum PlatformAccounts {
    Table,
    OauthExpiresAt,
    OauthRefreshToken,
}

/// Adds `oauth_expires_at` and `oauth_refresh_token` to `platform_accounts`.
///
/// Both columns are nullable: classic OAuth apps issue tokens that never
/// expire and carry no refresh token. The values are stored verbatim from
/// the token exchange response so a future automatic-refresh step can use
/// them; the current runtime does not read them.
pub struct M20261225OauthRefresh;

impl MigrationName for M20261225OauthRefresh {
    fn name(&self) -> &str {
        "m20261225_oauth_refresh"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20261225OauthRefresh {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(PlatformAccounts::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(PlatformAccounts::OauthExpiresAt).text(),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(PlatformAccounts::Table)
                    .add_column_if_not_exists(
                        ColumnDef::new(PlatformAccounts::OauthRefreshToken).text(),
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
                    .drop_column(PlatformAccounts::OauthRefreshToken)
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(PlatformAccounts::Table)
                    .drop_column(PlatformAccounts::OauthExpiresAt)
                    .to_owned(),
            )
            .await
    }
}
