use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum SyncTasks {
    Table,
    RepoName,
}

pub struct M20260913AddRepoName;

impl MigrationName for M20260913AddRepoName {
    fn name(&self) -> &str {
        "m20260913_add_repo_name"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260913AddRepoName {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(SyncTasks::Table)
                    .add_column_if_not_exists(ColumnDef::new(SyncTasks::RepoName).text())
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name("idx_sync_tasks_repo_name")
                    .table(SyncTasks::Table)
                    .col(SyncTasks::RepoName)
                    .to_owned(),
            )
            .await?;

        manager
            .get_connection()
            .execute_unprepared(
                r#"UPDATE sync_tasks SET repo_name = (
                    SELECT gr.owner || '/' || gr.repo
                    FROM sync_items si
                    JOIN git_repositories gr ON si.repo_id = gr.id
                    WHERE si.id = sync_tasks.sync_item_id
                ) WHERE repo_name IS NULL"#,
            )
            .await?;

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_index(
                Index::drop()
                    .name("idx_sync_tasks_repo_name")
                    .to_owned(),
            )
            .await?;

        manager
            .alter_table(
                Table::alter()
                    .table(SyncTasks::Table)
                    .drop_column(SyncTasks::RepoName)
                    .to_owned(),
            )
            .await
    }
}
