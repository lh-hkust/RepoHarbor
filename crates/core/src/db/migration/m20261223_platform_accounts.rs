use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum PlatformAccounts {
    Table,
    Id,
    Platform,
    RemoteId,
    Login,
    DisplayName,
    AvatarUrl,
    ProfileUrl,
    Token,
    CreatedAt,
    UpdatedAt,
    LastVerifiedAt,
}

#[derive(DeriveIden)]
enum PlatformAccountLists {
    Table,
    AccountId,
    ListKind,
    SyncedAt,
    ItemCount,
    Truncated,
}

#[derive(DeriveIden)]
enum PlatformAccountRepos {
    Table,
    AccountId,
    ListKind,
    RemoteId,
    Owner,
    Repo,
    FullName,
    HtmlUrl,
    Description,
    IsPrivate,
    IsArchived,
    IsFork,
    DefaultBranch,
    ListedAt,
}

/// Unique index identifying an account by `(platform, remote_id)`. The
/// repository's upsert relies on it as the `ON CONFLICT` target.
const PLATFORM_ACCOUNTS_IDENTITY_INDEX: &str = "idx_platform_accounts_platform_remote_id";

pub struct M20261223PlatformAccounts;

impl MigrationName for M20261223PlatformAccounts {
    fn name(&self) -> &str {
        "m20261223_platform_accounts"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20261223PlatformAccounts {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // Accounts. `remote_id` uses sea-query's `big_integer`: platform-side
        // ids are 64-bit and must not depend on a narrower column type.
        manager
            .create_table(
                Table::create()
                    .table(PlatformAccounts::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(PlatformAccounts::Id)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(PlatformAccounts::Platform).text().not_null())
                    .col(
                        ColumnDef::new(PlatformAccounts::RemoteId)
                            .big_integer()
                            .not_null(),
                    )
                    .col(ColumnDef::new(PlatformAccounts::Login).text().not_null())
                    .col(ColumnDef::new(PlatformAccounts::DisplayName).text())
                    .col(ColumnDef::new(PlatformAccounts::AvatarUrl).text())
                    .col(ColumnDef::new(PlatformAccounts::ProfileUrl).text())
                    .col(ColumnDef::new(PlatformAccounts::Token).text().not_null())
                    .col(
                        ColumnDef::new(PlatformAccounts::CreatedAt)
                            .text()
                            .not_null(),
                    )
                    .col(
                        ColumnDef::new(PlatformAccounts::UpdatedAt)
                            .text()
                            .not_null(),
                    )
                    .col(ColumnDef::new(PlatformAccounts::LastVerifiedAt).text())
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name(PLATFORM_ACCOUNTS_IDENTITY_INDEX)
                    .table(PlatformAccounts::Table)
                    .col(PlatformAccounts::Platform)
                    .col(PlatformAccounts::RemoteId)
                    .unique()
                    .to_owned(),
            )
            .await?;

        // Per-account list sync state, keyed by `(account_id, list_kind)`.
        let mut lists = Table::create()
            .table(PlatformAccountLists::Table)
            .if_not_exists()
            .col(
                ColumnDef::new(PlatformAccountLists::AccountId)
                    .text()
                    .not_null(),
            )
            .col(
                ColumnDef::new(PlatformAccountLists::ListKind)
                    .text()
                    .not_null(),
            )
            .col(
                ColumnDef::new(PlatformAccountLists::SyncedAt)
                    .text()
                    .not_null(),
            )
            .col(
                ColumnDef::new(PlatformAccountLists::ItemCount)
                    .integer()
                    .not_null(),
            )
            .col(
                ColumnDef::new(PlatformAccountLists::Truncated)
                    .integer()
                    .not_null()
                    .default(0),
            )
            .to_owned();
        let mut lists_pk = Index::create();
        lists_pk
            .col(PlatformAccountLists::AccountId)
            .col(PlatformAccountLists::ListKind);
        lists.primary_key(&mut lists_pk);
        manager.create_table(lists).await?;

        // List snapshots, keyed by `(account_id, list_kind, remote_id)`. The
        // composite key already covers the per-account, per-list reads, so
        // the table carries no index of its own.
        let mut repos = Table::create()
            .table(PlatformAccountRepos::Table)
            .if_not_exists()
            .col(
                ColumnDef::new(PlatformAccountRepos::AccountId)
                    .text()
                    .not_null(),
            )
            .col(
                ColumnDef::new(PlatformAccountRepos::ListKind)
                    .text()
                    .not_null(),
            )
            .col(
                ColumnDef::new(PlatformAccountRepos::RemoteId)
                    .big_integer()
                    .not_null(),
            )
            .col(
                ColumnDef::new(PlatformAccountRepos::Owner)
                    .text()
                    .not_null(),
            )
            .col(ColumnDef::new(PlatformAccountRepos::Repo).text().not_null())
            .col(
                ColumnDef::new(PlatformAccountRepos::FullName)
                    .text()
                    .not_null(),
            )
            .col(
                ColumnDef::new(PlatformAccountRepos::HtmlUrl)
                    .text()
                    .not_null(),
            )
            .col(ColumnDef::new(PlatformAccountRepos::Description).text())
            .col(
                ColumnDef::new(PlatformAccountRepos::IsPrivate)
                    .integer()
                    .not_null()
                    .default(0),
            )
            .col(
                ColumnDef::new(PlatformAccountRepos::IsArchived)
                    .integer()
                    .not_null()
                    .default(0),
            )
            .col(
                ColumnDef::new(PlatformAccountRepos::IsFork)
                    .integer()
                    .not_null()
                    .default(0),
            )
            .col(ColumnDef::new(PlatformAccountRepos::DefaultBranch).text())
            .col(ColumnDef::new(PlatformAccountRepos::ListedAt).text())
            .to_owned();
        let mut repos_pk = Index::create();
        repos_pk
            .col(PlatformAccountRepos::AccountId)
            .col(PlatformAccountRepos::ListKind)
            .col(PlatformAccountRepos::RemoteId);
        repos.primary_key(&mut repos_pk);
        manager.create_table(repos).await?;

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // Children first: nothing references these tables through SQL
        // foreign keys, but dropping in reverse creation order keeps the
        // schema consistent at every step.
        manager
            .drop_table(Table::drop().table(PlatformAccountRepos::Table).to_owned())
            .await?;
        manager
            .drop_table(Table::drop().table(PlatformAccountLists::Table).to_owned())
            .await?;
        manager
            .drop_table(Table::drop().table(PlatformAccounts::Table).to_owned())
            .await
    }
}
