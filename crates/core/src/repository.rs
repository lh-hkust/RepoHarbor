use crate::config::{Config, GroupPresence, MergeMode};
use crate::error::DbError;
use crate::models::*;
use async_trait::async_trait;
use std::collections::HashMap;

// The collection domain types, re-exported at the facade so callers
// import them from `crate::repository` like every other domain model;
// the defining module path stays available.
pub use crate::db::repository::collection::{
    AddReposOutcome, Collection, CollectionPatch, CollectionStats, StatusBreakdown,
};

use crate::platform::account::{
    AccountListKind, AccountRepoCounts, AccountRepoEntry, AccountRepoQuery, PlatformAccount,
    PlatformAccountRepo, PlatformAccountUpsert,
};

#[async_trait]
pub trait DockRepository: Send + Sync {
    async fn create(
        &self,
        name: &str,
        root_path: &str,
        naming_strategy: &str,
    ) -> Result<Dock, DbError>;
    async fn delete(&self, id: &str) -> Result<(), DbError>;
    async fn list(&self) -> Result<Vec<Dock>, DbError>;
    async fn get(&self, id: &str) -> Result<Option<Dock>, DbError>;
    async fn update(&self, id: &str, patch: DockPatch) -> Result<Dock, DbError>;
    async fn remove_all_repos(&self, dock_id: &str) -> Result<(), DbError>;
    async fn update_migration_state(&self, id: &str, state: &str) -> Result<(), DbError>;
    async fn reorder(&self, dock_ids: Vec<String>) -> Result<(), DbError>;
}

#[async_trait]
pub trait GitRepoRepository: Send + Sync {
    async fn create(
        &self,
        url: &str,
        gitlab_instances: &[String],
    ) -> Result<GitRepository, DbError>;
    async fn delete(&self, id: &str) -> Result<(), DbError>;
    async fn list(&self) -> Result<Vec<GitRepository>, DbError>;
    async fn get(&self, id: &str) -> Result<Option<GitRepository>, DbError>;
    async fn find_by_url(&self, url: &str) -> Result<Option<GitRepository>, DbError>;
    async fn list_by_dock(&self, dock_id: &str) -> Result<Vec<GitRepository>, DbError>;
    async fn add_to_dock(&self, dock_id: &str, repo_id: &str) -> Result<(), DbError>;
    async fn remove_from_dock(&self, dock_id: &str, repo_id: &str) -> Result<(), DbError>;
    async fn remove_all_dock_associations(&self, repo_id: &str) -> Result<(), DbError>;
    async fn update_platform(&self, id: &str, platform: &str) -> Result<(), DbError>;
}

#[async_trait]
pub trait CollectionRepository: Send + Sync {
    /// Creates a fleet under `parent` (None = root). Fails with
    /// [`DbError::Validation`] on a name outside 1..64 characters after
    /// trimming or on depth beyond 10, [`DbError::Conflict`] on a
    /// case-insensitive sibling name clash, and [`DbError::NotFound`]
    /// when the parent does not exist.
    async fn create(&self, name: &str, parent_id: Option<&str>) -> Result<Collection, DbError>;

    /// Every fleet, flattened, with direct and recursive member counts.
    async fn list(&self) -> Result<Vec<Collection>, DbError>;

    /// The fleet `id` with its member counts.
    async fn get(&self, id: &str) -> Result<Option<Collection>, DbError>;

    /// Renames and/or moves a fleet and/or reorders it among its
    /// siblings. Fails like [`CollectionRepository::create`], plus
    /// [`DbError::Validation`] when the new parent is the fleet itself
    /// or one of its descendants.
    async fn update(&self, id: &str, patch: CollectionPatch) -> Result<Collection, DbError>;

    /// Deletes a fleet: children move up one level and memberships are
    /// released; repositories, sync items and files stay untouched
    /// (INV-RC-2).
    async fn delete(&self, id: &str) -> Result<(), DbError>;

    /// Adds repositories to a fleet, idempotently: existing memberships
    /// are skipped and reported. The whole batch is validated before
    /// anything is written; more than 100 ids is
    /// [`DbError::Validation`].
    async fn add_repos(
        &self,
        collection_id: &str,
        repo_ids: &[String],
    ) -> Result<AddReposOutcome, DbError>;

    /// Removes repositories from a fleet. Never cascades into
    /// repositories, sync items or files (INV-RC-5). Returns the number
    /// of removed membership rows.
    async fn remove_repos(&self, collection_id: &str, repo_ids: &[String]) -> Result<u64, DbError>;

    /// Aggregates the fleet metrics over its recursive subtree (design
    /// §3.3) from the given repository summaries. Read-only.
    async fn stats(
        &self,
        id: &str,
        repo_summaries: &HashMap<String, RepoSummary>,
    ) -> Result<CollectionStats, DbError>;
}

#[async_trait]
pub trait SyncItemRepository: Send + Sync {
    async fn create(&self, item: NewSyncItem) -> Result<SyncItem, DbError>;
    async fn get(&self, id: &str) -> Result<Option<SyncItem>, DbError>;
    async fn find_by_repo_dock_type(
        &self,
        repo_id: &str,
        dock_id: &str,
        item_type: &str,
    ) -> Result<Option<SyncItem>, DbError>;
    async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError>;
    async fn update(&self, id: &str, patch: ItemPatch) -> Result<SyncItem, DbError>;
    async fn delete(&self, id: &str) -> Result<(), DbError>;
    async fn delete_by_dock(&self, dock_id: &str) -> Result<u64, DbError>;
    async fn delete_by_repo(&self, repo_id: &str) -> Result<u64, DbError>;
    /// Links still-unlinked sync items to one repository by exact
    /// `repo_url` match; see the implementing repo for the scenario.
    async fn link_items_to_repo(&self, repo_url: &str, repo_id: &str) -> Result<u64, DbError>;
    async fn count_by_dock(&self, dock_id: &str) -> Result<i64, DbError>;
    async fn move_item(
        &self,
        id: &str,
        target_dock_id: &str,
        move_files: bool,
    ) -> Result<(), DbError>;
    async fn update_status(
        &self,
        id: &str,
        status: &str,
        commit: Option<&str>,
        storage_size: Option<i64>,
    ) -> Result<(), DbError>;
    async fn update_storage_size(&self, id: &str, size: i64) -> Result<(), DbError>;
    async fn list_all(&self) -> Result<Vec<SyncItem>, DbError>;
    async fn count_by_status(&self) -> Result<StatusCounts, DbError>;
    async fn sum_storage_size(&self) -> Result<i64, DbError>;
    async fn get_repo_id_map_for_items(
        &self,
        ids: &[String],
    ) -> Result<HashMap<String, String>, DbError>;
    async fn list_with_frequency(&self) -> Result<Vec<SyncItem>, DbError>;
    async fn find_paused_before(
        &self,
        hours: u32,
        now: chrono::DateTime<chrono::Utc>,
    ) -> Result<Vec<SyncItem>, DbError>;
    async fn update_current_state(&self, id: &str, state: &str) -> Result<(), DbError>;
    async fn mark_dirty(&self, id: &str, old_path: Option<String>) -> Result<(), DbError>;
    async fn clear_dirty(&self, id: &str) -> Result<(), DbError>;
    async fn update_commit_date(&self, id: &str, date: &str) -> Result<(), DbError>;
    async fn update_release_date(&self, id: &str, date: &str) -> Result<(), DbError>;
    async fn get_dock_sizes(&self) -> Result<HashMap<String, i64>, DbError>;
    async fn get_repo_sizes(&self) -> Result<HashMap<String, i64>, DbError>;
    async fn get_repo_summaries(&self) -> Result<HashMap<String, RepoSummary>, DbError>;
    async fn get_storage_breakdown(
        &self,
        dock_id: Option<&str>,
    ) -> Result<StorageBreakdown, DbError>;
    async fn get_storage_breakdown_by_dock(
        &self,
        dock_id: Option<&str>,
    ) -> Result<Vec<DockStorageBreakdown>, DbError>;
    async fn get_storage_breakdown_by_repo(
        &self,
        dock_id: Option<&str>,
    ) -> Result<Vec<RepoStorageBreakdown>, DbError>;
    async fn get_storage_breakdown_by_dock_repo(
        &self,
        dock_id: Option<&str>,
    ) -> Result<Vec<DockRepoStorageBreakdown>, DbError>;
    async fn get_storage_by_platform(
        &self,
        dock_id: Option<&str>,
    ) -> Result<Vec<PlatformStorageBreakdown>, DbError>;
    async fn get_storage_top_repos(
        &self,
        dock_id: Option<&str>,
        limit: u32,
    ) -> Result<Vec<TopRepoStorageBreakdown>, DbError>;
}

#[async_trait]
pub trait SyncTaskRepository: Send + Sync {
    async fn create(&self, task: NewSyncTask) -> Result<SyncTask, DbError>;
    async fn list_by_item(&self, item_id: &str, limit: i64) -> Result<Vec<SyncTask>, DbError>;
    async fn list_filtered(
        &self,
        filter: TaskFilter,
        sort: TaskSort,
        limit: i64,
        offset: i64,
    ) -> Result<TaskListResponse, DbError>;
    async fn count_filtered(&self, filter: TaskFilter) -> Result<i64, DbError>;
    async fn cleanup_old_tasks(
        &self,
        retention_days: u32,
        retention_count: u32,
    ) -> Result<u64, DbError>;
    async fn cleanup_runtime_config_snapshots(&self, retention_days: u32) -> Result<u64, DbError>;
    async fn cleanup_tasks_with_filter(&self, filter: &TaskCleanupFilter) -> Result<u64, DbError>;
    async fn cleanup_tasks_preview(&self, filter: &TaskCleanupFilter) -> Result<i64, DbError>;
    #[allow(clippy::too_many_arguments)]
    async fn update_task_status(
        &self,
        id: &str,
        status: &str,
        finished_at: Option<&str>,
        files_added: Option<i64>,
        files_modified: Option<i64>,
        files_deleted: Option<i64>,
        error_message: Option<&str>,
        error_category: Option<&str>,
        commit: Option<&str>,
    ) -> Result<(), DbError>;
    async fn set_cancel_requested(&self, id: &str) -> Result<(), DbError>;
    async fn find_orphaned(&self) -> Result<Vec<SyncTask>, DbError>;
    async fn mark_interrupted(&self, ids: &[String]) -> Result<(), DbError>;
    /// Outstanding `awaiting_confirmation` tasks of an item — checksum
    /// conflict decision points waiting for the user (T9, ER-06).
    async fn find_awaiting_by_item(&self, item_id: &str) -> Result<Vec<SyncTask>, DbError>;
    /// Distinct item ids that have an open mass-deletion guard decision
    /// point: an `awaiting_confirmation` task tagged `mass_deletion` (U4b).
    /// Checksum-mismatch parks are deliberately not included — T9 keeps
    /// those items schedulable.
    async fn find_mass_deletion_parked_item_ids(&self) -> Result<Vec<String>, DbError>;
    async fn delete_by_item(&self, item_id: &str) -> Result<u64, DbError>;
    async fn delete_by_dock(&self, dock_id: &str) -> Result<u64, DbError>;
    async fn count_by_item(&self, item_id: &str) -> Result<i64, DbError>;
    async fn count_by_dock(&self, dock_id: &str) -> Result<i64, DbError>;
    async fn list_recent(&self, limit: u64) -> Result<Vec<SyncTask>, DbError>;
    async fn get_by_id(&self, task_id: &str) -> Result<Option<SyncTask>, DbError>;
    async fn avg_duration_since(&self, days: u32) -> Result<Option<f64>, DbError>;
    async fn count_tasks_since(&self, days: u32) -> Result<i64, DbError>;
    async fn days_since_first_task(&self) -> Result<Option<i64>, DbError>;
}

#[async_trait]
pub trait SettingsRepository: Send + Sync {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError>;
    async fn set(&self, key: &str, value: &str) -> Result<(), DbError>;
    async fn delete(&self, key: &str) -> Result<(), DbError>;
    async fn get_all(&self) -> Result<HashMap<String, String>, DbError>;
    async fn factory_reset(&self) -> Result<(), DbError>;
    async fn batch_set(&self, items: &[(String, String)]) -> Result<(), DbError>;
}

#[async_trait]
pub trait PlatformTokenRepository: Send + Sync {
    async fn get_token(&self, platform: &str) -> Result<Option<String>, DbError>;
    async fn upsert_token(&self, platform: &str, token: &str) -> Result<(), DbError>;
    async fn delete_token(&self, platform: &str) -> Result<(), DbError>;
}

#[async_trait]
pub trait ConfigRepository: Send + Sync {
    async fn export_config(&self) -> Result<Config, DbError>;
    async fn import_config(
        &self,
        config: &Config,
        merge_mode: MergeMode,
        presence: &GroupPresence,
    ) -> Result<(), DbError>;
    async fn import_config_in_transaction(
        &self,
        config: &Config,
        merge_mode: MergeMode,
        presence: &GroupPresence,
        txn: &sea_orm::DatabaseTransaction,
    ) -> Result<(), DbError>;
    async fn create_root_directory(&self, path: &str) -> Result<RootDirectory, DbError>;
    async fn delete_root_directory(&self, id: &str) -> Result<(), DbError>;
    async fn list_root_directories(&self) -> Result<Vec<RootDirectory>, DbError>;
    async fn get_root_directory(&self, id: &str) -> Result<Option<RootDirectory>, DbError>;
    async fn create_folder_group(&self, root_id: &str, path: &str) -> Result<(), DbError>;
    async fn delete_folder_group(&self, root_id: &str, path: &str) -> Result<(), DbError>;
    async fn list_folder_groups_by_root(&self, root_id: &str) -> Result<Vec<FolderGroup>, DbError>;
}

#[async_trait]
pub trait DestinationRepository: Send + Sync {
    async fn create(&self, item_id: &str, dest: NewDestination) -> Result<Destination, DbError>;
    async fn get(&self, dest_id: &str) -> Result<Option<Destination>, DbError>;
    async fn update(&self, dest_id: &str, patch: DestinationPatch) -> Result<Destination, DbError>;
    async fn delete(&self, dest_id: &str) -> Result<(), DbError>;
    async fn list_by_item(&self, item_id: &str) -> Result<Vec<Destination>, DbError>;
    async fn count_direct(&self, item_id: &str) -> Result<i64, DbError>;
}

#[async_trait]
pub trait StorageSnapshotRepository: Send + Sync {
    async fn upsert(&self, snapshot: StorageSnapshot) -> Result<(), DbError>;
    async fn query_trend(
        &self,
        days: u32,
        dock_id: Option<&str>,
    ) -> Result<Vec<StorageSnapshot>, DbError>;
    /// Newest row of the dock (`dock_id = Some(id)`) or the newest global row
    /// (`dock_id = None`). Not limited by any date window; returns `None`
    /// when no such row exists.
    async fn latest_snapshot(
        &self,
        dock_id: Option<&str>,
    ) -> Result<Option<StorageSnapshot>, DbError>;
    async fn delete_before_date(&self, date: &str) -> Result<u64, DbError>;
    async fn has_any_snapshot(&self) -> Result<bool, DbError>;
    async fn has_snapshot_for_date(&self, date: &str) -> Result<bool, DbError>;
}

#[async_trait]
pub trait RepoStorageSnapshotRepository: Send + Sync {
    /// Replaces every row of `date` with `rows` inside one transaction.
    /// The rows are expected to carry `date` as their `snapshot_date`.
    async fn replace_date(&self, date: &str, rows: Vec<RepoStorageSnapshot>)
        -> Result<(), DbError>;
    /// Rows whose `snapshot_date` lies in `[from_date, to_date]` (both
    /// bounds inclusive), ordered by date, `repo_id`, `dock_id` ascending.
    async fn query_range(
        &self,
        from_date: &str,
        to_date: &str,
    ) -> Result<Vec<RepoStorageSnapshot>, DbError>;
    /// Largest `snapshot_date` in the table; `None` when the table is empty.
    async fn latest_date(&self) -> Result<Option<String>, DbError>;
    /// Deletes the rows whose `snapshot_date` is strictly earlier than
    /// `date` and returns the number of deleted rows.
    async fn delete_before_date(&self, date: &str) -> Result<u64, DbError>;
}

#[async_trait]
pub trait StorageStatsCacheRepository: Send + Sync {
    async fn upsert(&self, cache: StorageStatsCache) -> Result<(), DbError>;
    async fn get_latest(&self) -> Result<Option<StorageStatsCache>, DbError>;
    async fn delete_before(&self, cutoff: &str) -> Result<u64, DbError>;
}

/// One page of a list snapshot, as returned by
/// [`PlatformAccountRepository::list_repos`]: the rows of the page, the
/// number of rows left after the filters were applied, and — when the query
/// named a dock — the per-state counts of the whole list.
pub type AccountRepoListing = (Vec<PlatformAccountRepo>, usize, Option<AccountRepoCounts>);

/// Platform accounts and the snapshots of their repository lists. None of
/// the returned models carries a token; only
/// [`PlatformAccountRepository::get_token`] hands it out.
#[async_trait]
pub trait PlatformAccountRepository: Send + Sync {
    /// Every account with the sync state of each list that was synced at
    /// least once, oldest first.
    async fn list_accounts(&self) -> Result<Vec<PlatformAccount>, DbError>;

    /// The account `id`, when it exists.
    async fn get_account(&self, id: &str) -> Result<Option<PlatformAccount>, DbError>;

    /// The stored token of the account `id`, for server-side use only.
    async fn get_token(&self, id: &str) -> Result<Option<String>, DbError>;

    /// Creates the account described by `input` or, when an account with the
    /// same `(platform, remote_id)` exists, updates its token and profile —
    /// with a single `INSERT … ON CONFLICT` statement. Either way the
    /// account counts as verified now; its `id` and `created_at` never change.
    async fn upsert_account(
        &self,
        input: &PlatformAccountUpsert,
    ) -> Result<PlatformAccount, DbError>;

    /// Deletes the account `id` together with the states and snapshots of
    /// its lists. Returns `false` when there is no such account.
    async fn delete_account(&self, id: &str) -> Result<bool, DbError>;

    /// Replaces the snapshot of the account's list `kind` with `entries`:
    /// the previous rows go, the new ones are stored and the list state
    /// becomes `synced_at`, the number of rows written and `truncated`.
    /// Nothing is written when the account no longer exists; the call then
    /// fails with [`DbError::NotFound`].
    async fn replace_list(
        &self,
        account_id: &str,
        kind: AccountListKind,
        synced_at: &str,
        entries: &[AccountRepoEntry],
        truncated: bool,
    ) -> Result<(), DbError>;

    /// One page of the snapshot of the account's list `kind`, ordered by the
    /// contract: rows without `listed_at` last, then newest `listed_at`
    /// first, then `full_name`. `query.q` keeps the rows whose `full_name`
    /// contains it, ignoring case; with a `query.dock_id`,
    /// `query.only_actionable` additionally keeps only the rows in state
    /// `new` or `not_in_dock`. Filters run before paging. Fails with
    /// [`DbError::NotFound`] when the account does not exist.
    async fn list_repos(
        &self,
        account_id: &str,
        kind: AccountListKind,
        query: &AccountRepoQuery,
    ) -> Result<AccountRepoListing, DbError>;

    /// The repositories of `platform` whose owner and name equal one of
    /// `keys` — lowercase `(owner, repo)` pairs — ignoring case. The map is
    /// keyed by the lowercase `"owner/repo"` and holds every match, oldest
    /// first; a key without a match is absent.
    async fn find_identities(
        &self,
        platform: &str,
        keys: &[(String, String)],
    ) -> Result<HashMap<String, Vec<GitRepository>>, DbError>;
}
