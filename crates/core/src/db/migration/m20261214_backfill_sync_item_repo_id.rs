use sea_orm_migration::prelude::*;

pub struct M20261214BackfillSyncItemRepoId;

impl MigrationName for M20261214BackfillSyncItemRepoId {
    fn name(&self) -> &str {
        "m20261214_backfill_sync_item_repo_id"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20261214BackfillSyncItemRepoId {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // Legacy backfill for FB-27: config imports before the import-time
        // linking landed wrote sync_items.repo_id = NULL even when a
        // git_repositories row with the same URL existed, and the
        // repository-scoped task query (resolve_item_ids_for_filter) joins
        // on sync_items.repo_id, so those items were invisible in the
        // repository drawer task tab. Backfill the link with the exact
        // repo_url = url match the import path uses: git_repositories.url
        // is unique so the match is unambiguous, and the export side
        // writes the canonical repository URL into repo_url. URLs that
        // merely differ in form (trailing slash, ".git" suffix) stay
        // unlinked, mirroring the runtime find_by_url precedent. The
        // UPDATE is idempotent: re-running it on an already-migrated
        // database is a no-op.
        manager
            .get_connection()
            .execute_unprepared(
                "UPDATE sync_items SET repo_id = (SELECT id FROM git_repositories WHERE url = sync_items.repo_url) WHERE repo_id IS NULL AND repo_url <> ''",
            )
            .await?;
        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // Best-effort inverse: null the links this migration backfilled.
        // Rows whose repo_id was established through the runtime creation
        // flow with the same exact-match URL share the same link, so they
        // are cleared as well (the value is derived data and will be
        // re-resolved on the next import or backfill).
        manager
            .get_connection()
            .execute_unprepared(
                "UPDATE sync_items SET repo_id = NULL WHERE repo_id IS NOT NULL AND repo_id = (SELECT id FROM git_repositories WHERE url = sync_items.repo_url)",
            )
            .await?;
        Ok(())
    }
}
