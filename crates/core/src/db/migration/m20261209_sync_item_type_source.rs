use sea_orm_migration::prelude::*;

pub struct M20261209SyncItemTypeSource;

impl MigrationName for M20261209SyncItemTypeSource {
    fn name(&self) -> &str {
        "m20261209_sync_item_type_source"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20261209SyncItemTypeSource {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // Unify the sync item type vocabulary: default items auto-created by
        // add_repo_to_dock used the legacy value 'repo', while the creation
        // API and the frontend use 'source'. Both values resolve to the same
        // naming-strategy segment ("source") and the same scheduler branch,
        // so this rewrite is behavior-preserving. The UPDATE is idempotent:
        // re-running it on an already-migrated database is a no-op.
        manager
            .get_connection()
            .execute_unprepared(
                "UPDATE sync_items SET item_type = 'source' WHERE item_type = 'repo'",
            )
            .await?;
        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // Before this migration the only writer of source-type items used
        // 'repo', so a downgrade restores that vocabulary.
        manager
            .get_connection()
            .execute_unprepared(
                "UPDATE sync_items SET item_type = 'repo' WHERE item_type = 'source'",
            )
            .await?;
        Ok(())
    }
}
