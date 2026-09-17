use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum GitRepositories {
    Table,
    License,
    Description,
    DefaultBranch,
}

pub struct M20260916RepoDetail;

impl MigrationName for M20260916RepoDetail {
    fn name(&self) -> &str {
        "m20260916_repo_detail"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260916RepoDetail {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(GitRepositories::Table)
                    .add_column(ColumnDef::new(GitRepositories::License).text().null())
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(GitRepositories::Table)
                    .add_column(ColumnDef::new(GitRepositories::Description).text().null())
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(GitRepositories::Table)
                    .add_column(ColumnDef::new(GitRepositories::DefaultBranch).text().null())
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(GitRepositories::Table)
                    .drop_column(GitRepositories::License)
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(GitRepositories::Table)
                    .drop_column(GitRepositories::Description)
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(GitRepositories::Table)
                    .drop_column(GitRepositories::DefaultBranch)
                    .to_owned(),
            )
            .await
    }
}
