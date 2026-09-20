use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum Docks {
    Table,
    RootPath,
}

pub struct M20260920DropUniqueRootPath;

impl MigrationName for M20260920DropUniqueRootPath {
    fn name(&self) -> &str {
        "m20260920_drop_unique_root_path"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260920DropUniqueRootPath {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_index(Index::drop().name("idx_docks_root_path").to_owned())
            .await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name("idx_docks_root_path")
                    .table(Docks::Table)
                    .col(Docks::RootPath)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_index(Index::drop().name("idx_docks_root_path").to_owned())
            .await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name("idx_docks_root_path")
                    .table(Docks::Table)
                    .col(Docks::RootPath)
                    .unique()
                    .to_owned(),
            )
            .await
    }
}
