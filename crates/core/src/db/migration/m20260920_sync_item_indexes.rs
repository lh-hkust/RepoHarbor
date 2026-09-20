use sea_orm_migration::prelude::*;

pub struct M20260920SyncItemIndexes;

impl MigrationName for M20260920SyncItemIndexes {
    fn name(&self) -> &str {
        "m20260920_sync_item_indexes"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20260920SyncItemIndexes {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        let conn = manager.get_connection();

        conn.execute_unprepared(
            "CREATE INDEX IF NOT EXISTS idx_sync_items_dock_id ON sync_items (dock_id)",
        )
        .await?;

        conn.execute_unprepared(
            "CREATE INDEX IF NOT EXISTS idx_sync_items_repo_id ON sync_items (repo_id)",
        )
        .await?;

        conn.execute_unprepared(
            "CREATE INDEX IF NOT EXISTS idx_sync_items_dock_type ON sync_items (dock_id, item_type)",
        )
        .await?;

        conn.execute_unprepared(
            "CREATE INDEX IF NOT EXISTS idx_sync_items_last_status ON sync_items (last_status)",
        )
        .await?;

        conn.execute_unprepared(
            "CREATE INDEX IF NOT EXISTS idx_sync_tasks_started_at ON sync_tasks (started_at)",
        )
        .await?;

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        let conn = manager.get_connection();

        conn.execute_unprepared("DROP INDEX IF EXISTS idx_sync_items_dock_id")
            .await?;

        conn.execute_unprepared("DROP INDEX IF EXISTS idx_sync_items_repo_id")
            .await?;

        conn.execute_unprepared("DROP INDEX IF EXISTS idx_sync_items_dock_type")
            .await?;

        conn.execute_unprepared("DROP INDEX IF EXISTS idx_sync_items_last_status")
            .await?;

        conn.execute_unprepared("DROP INDEX IF EXISTS idx_sync_tasks_started_at")
            .await?;

        Ok(())
    }
}
