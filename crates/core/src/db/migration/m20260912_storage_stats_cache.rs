use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum StorageStatsCache {
    Table,
    Id,
    CacheSize,
    ProgramDataSize,
    SourceSize,
    ReleaseSize,
    SyncItemsSize,
    DockPathSize,
    TotalDocks,
    TotalRepos,
    TotalSyncItems,
    DiskTotalBytes,
    DiskUsedBytes,
    DiskAvailableBytes,
    DataDirPath,
    CacheDirPath,
    CollectedAt,
}

pub struct M20260912StorageStatsCache;

impl MigrationName for M20260912StorageStatsCache {
    fn name(&self) -> &str {
        "m20260912_storage_stats_cache"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260912StorageStatsCache {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .create_table(
                Table::create()
                    .table(StorageStatsCache::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(StorageStatsCache::Id)
                            .integer()
                            .not_null()
                            .primary_key(),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::CacheSize)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::ProgramDataSize)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::SourceSize)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::ReleaseSize)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::SyncItemsSize)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::DockPathSize)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::TotalDocks)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::TotalRepos)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::TotalSyncItems)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::DiskTotalBytes)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::DiskUsedBytes)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::DiskAvailableBytes)
                            .big_integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::DataDirPath)
                            .text()
                            .not_null()
                            .default(""),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::CacheDirPath)
                            .text()
                            .not_null()
                            .default(""),
                    )
                    .col(
                        ColumnDef::new(StorageStatsCache::CollectedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .to_owned(),
            )
            .await?;

        manager
            .get_connection()
            .execute_unprepared(
                "INSERT INTO storage_stats_cache (id) VALUES (1) ON CONFLICT DO NOTHING",
            )
            .await?;

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(
                Table::drop()
                    .table(StorageStatsCache::Table)
                    .to_owned(),
            )
            .await
    }
}
