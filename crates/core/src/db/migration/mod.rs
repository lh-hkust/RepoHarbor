//! Sea-ORM 迁移模块

pub mod m20250902_initial;
pub mod m20250904_dirty;
pub mod m20250908_storage_size;
pub mod m20250909_storage_snapshots;
pub mod m20260909_platform_tokens;
pub mod m20260910_dock_path_size;
pub mod m20260911_paused;
pub mod m20260912_rename_dock_snapshot;
pub mod m20260912_storage_stats_cache;
pub mod m20260913_add_repo_name;
pub mod m20260914_dock_group;
pub mod m20260915_sync_item_priority;
pub mod m20260916_repo_detail;
pub mod m20260917_notifications;
pub mod m20260918_sync_item_dates;
pub mod m20260920_add_migration_state;
pub mod m20260920_drop_unique_root_path;
pub mod m20260922_dock_sort_order;
pub mod m20260924_sync_item_timeout;
pub mod m20261209_sync_item_type_source;
pub mod m20261214_backfill_sync_item_repo_id;
pub mod m20261216_repo_storage_snapshots;
pub mod m20261223_platform_accounts;
pub mod m20261224_account_type;
pub mod m20261225_oauth_refresh;
pub mod m20261230_collections;

pub use m20250902_initial::M20250902Initial;
pub use m20250904_dirty::M20250904Dirty;
pub use m20250908_storage_size::M20250908StorageSize;
pub use m20250909_storage_snapshots::M20250909StorageSnapshots;
pub use m20260909_platform_tokens::M20260909PlatformTokens;
pub use m20260910_dock_path_size::M20260910DockPathSize;
pub use m20260911_paused::M20260911Paused;
pub use m20260912_rename_dock_snapshot::M20260912RenameDockSnapshot;
pub use m20260912_storage_stats_cache::M20260912StorageStatsCache;
pub use m20260913_add_repo_name::M20260913AddRepoName;
pub use m20260914_dock_group::M20260914DockGroup;
pub use m20260915_sync_item_priority::M20260915SyncItemPriority;
pub use m20260916_repo_detail::M20260916RepoDetail;
pub use m20260917_notifications::M20260917Notifications;
pub use m20260918_sync_item_dates::M20260918SyncItemDates;
pub use m20260920_add_migration_state::M20260920AddMigrationState;
pub use m20260920_drop_unique_root_path::M20260920DropUniqueRootPath;
pub use m20260922_dock_sort_order::M20260922DockSortOrder;
pub use m20260924_sync_item_timeout::M20260924SyncItemTimeout;
pub use m20261209_sync_item_type_source::M20261209SyncItemTypeSource;
pub use m20261214_backfill_sync_item_repo_id::M20261214BackfillSyncItemRepoId;
pub use m20261216_repo_storage_snapshots::M20261216RepoStorageSnapshots;
pub use m20261223_platform_accounts::M20261223PlatformAccounts;
pub use m20261224_account_type::M20261224AccountType;
pub use m20261225_oauth_refresh::M20261225OauthRefresh;
pub use m20261230_collections::M20261230Collections;

use sea_orm_migration::prelude::*;

pub struct Migrator;

impl MigratorTrait for Migrator {
    fn migrations() -> Vec<Box<dyn MigrationTrait>> {
        vec![
            Box::new(M20250902Initial),
            Box::new(M20250904Dirty),
            Box::new(M20250908StorageSize),
            Box::new(M20250909StorageSnapshots),
            Box::new(M20260909PlatformTokens),
            Box::new(M20260910DockPathSize),
            Box::new(M20260911Paused),
            Box::new(M20260912RenameDockSnapshot),
            Box::new(M20260912StorageStatsCache),
            Box::new(M20260913AddRepoName),
            Box::new(M20260914DockGroup),
            Box::new(M20260915SyncItemPriority),
            Box::new(M20260916RepoDetail),
            Box::new(M20260917Notifications),
            Box::new(M20260918SyncItemDates),
            Box::new(M20260920DropUniqueRootPath),
            Box::new(M20260920AddMigrationState),
            Box::new(M20260922DockSortOrder),
            Box::new(M20260924SyncItemTimeout),
            Box::new(M20261209SyncItemTypeSource),
            Box::new(M20261214BackfillSyncItemRepoId),
            Box::new(M20261216RepoStorageSnapshots),
            Box::new(M20261223PlatformAccounts),
            Box::new(M20261224AccountType),
            Box::new(M20261225OauthRefresh),
            Box::new(M20261230Collections),
        ]
    }
}
