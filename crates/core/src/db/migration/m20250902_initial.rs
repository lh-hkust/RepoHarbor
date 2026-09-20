use sea_orm_migration::prelude::*;

#[derive(DeriveIden)]
enum RootDirectories {
    Table,
    Id,
    Path,
    CreatedAt,
}

#[derive(DeriveIden)]
enum FolderGroups {
    Table,
    Id,
    RootId,
    Path,
    CreatedAt,
}

#[derive(DeriveIden)]
enum SyncItems {
    Table,
    Id,
    SourceUrl,
    RepoUrl,
    Branch,
    SourcePath,
    ItemType,
    Mirror,
    Proxy,
    ExcludePatterns,
    ReleaseFilter,
    LastStatus,
    LastSyncedAt,
    LastCommit,
    DockId,
    RepoId,
    LocalPathOverride,
    SyncFrequency,
    UpdatedAt,
    CurrentState,
    CreatedAt,
}

#[derive(DeriveIden)]
enum Destinations {
    Table,
    Id,
    ItemId,
    RootId,
    FolderGroup,
    DestinationName,
    Mode,
    CreatedAt,
}

#[derive(DeriveIden)]
enum Schedules {
    Table,
    ItemId,
    Cron,
    Enabled,
    CreatedAt,
}

#[derive(DeriveIden)]
enum RunLogs {
    Table,
    Id,
    ItemId,
    Status,
    Commit,
    FilesAdded,
    FilesModified,
    FilesDeleted,
    ErrorMessage,
    StartedAt,
    FinishedAt,
    CreatedAt,
}

#[derive(DeriveIden)]
enum Settings {
    Table,
    Key,
    Value,
    UpdatedAt,
}

#[derive(DeriveIden)]
enum GitRepositories {
    Table,
    Id,
    Url,
    Protocol,
    Platform,
    Owner,
    Repo,
    RepoCreatedAt,
    RepoUpdatedAt,
    CreatedAt,
}

#[derive(DeriveIden)]
enum Docks {
    Table,
    Id,
    Name,
    RootPath,
    NamingStrategy,
    DefaultProxy,
    DefaultSyncFrequency,
    SchedulerEnabled,
    CreatedAt,
}

#[derive(DeriveIden)]
enum DockRepositories {
    Table,
    DockId,
    RepoId,
    AddedAt,
}

#[derive(DeriveIden)]
enum SyncTasks {
    Table,
    Id,
    SyncItemId,
    DockId,
    Status,
    Commit,
    FilesAdded,
    FilesModified,
    FilesDeleted,
    ErrorMessage,
    StartedAt,
    FinishedAt,
    Source,
    CancelRequested,
    ProgressPhase,
    ProgressCurrent,
    ProgressTotal,
    ErrorCategory,
    DockSnapshot,
    CreatedAt,
}

pub struct M20250902Initial;

impl MigrationName for M20250902Initial {
    fn name(&self) -> &str {
        "m20250902_initial"
    }
}

#[async_trait::async_trait]
impl MigrationTrait for M20250902Initial {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // Table 1: root_directories
        manager
            .create_table(
                Table::create()
                    .table(RootDirectories::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(RootDirectories::Id)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(RootDirectories::Path).text().not_null())
                    .col(
                        ColumnDef::new(RootDirectories::CreatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .to_owned(),
            )
            .await?;

        // UNIQUE(path) on root_directories
        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name("idx_root_directories_path")
                    .table(RootDirectories::Table)
                    .col(RootDirectories::Path)
                    .unique()
                    .to_owned(),
            )
            .await?;

        // Table 2: folder_groups
        manager
            .create_table(
                Table::create()
                    .table(FolderGroups::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(FolderGroups::Id)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(FolderGroups::RootId).text().not_null())
                    .col(ColumnDef::new(FolderGroups::Path).text().not_null())
                    .col(
                        ColumnDef::new(FolderGroups::CreatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(FolderGroups::Table, FolderGroups::RootId)
                            .to(RootDirectories::Table, RootDirectories::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;

        // UNIQUE(root_id, path) on folder_groups
        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name("idx_folder_groups_root_id_path")
                    .table(FolderGroups::Table)
                    .col(FolderGroups::RootId)
                    .col(FolderGroups::Path)
                    .unique()
                    .to_owned(),
            )
            .await?;

        // Table 3: sync_items
        manager
            .create_table(
                Table::create()
                    .table(SyncItems::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(SyncItems::Id)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(SyncItems::SourceUrl).text().not_null())
                    .col(ColumnDef::new(SyncItems::RepoUrl).text().not_null())
                    .col(
                        ColumnDef::new(SyncItems::Branch)
                            .text()
                            .not_null()
                            .default(""),
                    )
                    .col(
                        ColumnDef::new(SyncItems::SourcePath)
                            .text()
                            .not_null()
                            .default(""),
                    )
                    .col(
                        ColumnDef::new(SyncItems::ItemType)
                            .text()
                            .not_null()
                            .default("repo"),
                    )
                    .col(
                        ColumnDef::new(SyncItems::Mirror)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(ColumnDef::new(SyncItems::Proxy).text())
                    .col(
                        ColumnDef::new(SyncItems::ExcludePatterns)
                            .text()
                            .not_null()
                            .default("[]"),
                    )
                    .col(ColumnDef::new(SyncItems::ReleaseFilter).text())
                    .col(ColumnDef::new(SyncItems::LastStatus).text())
                    .col(ColumnDef::new(SyncItems::LastSyncedAt).text())
                    .col(ColumnDef::new(SyncItems::LastCommit).text())
                    .col(ColumnDef::new(SyncItems::DockId).text())
                    .col(ColumnDef::new(SyncItems::RepoId).text())
                    .col(ColumnDef::new(SyncItems::LocalPathOverride).text())
                    .col(ColumnDef::new(SyncItems::SyncFrequency).text())
                    .col(ColumnDef::new(SyncItems::UpdatedAt).text())
                    .col(
                        ColumnDef::new(SyncItems::CurrentState)
                            .text()
                            .not_null()
                            .default("idle"),
                    )
                    .col(
                        ColumnDef::new(SyncItems::CreatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .to_owned(),
            )
            .await?;

        // Table 4: destinations
        manager
            .create_table(
                Table::create()
                    .table(Destinations::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(Destinations::Id)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(Destinations::ItemId).text().not_null())
                    .col(ColumnDef::new(Destinations::RootId).text().not_null())
                    .col(
                        ColumnDef::new(Destinations::FolderGroup)
                            .text()
                            .not_null()
                            .default(""),
                    )
                    .col(
                        ColumnDef::new(Destinations::DestinationName)
                            .text()
                            .not_null(),
                    )
                    .col(
                        ColumnDef::new(Destinations::Mode)
                            .text()
                            .not_null()
                            .default("direct"),
                    )
                    .col(
                        ColumnDef::new(Destinations::CreatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(Destinations::Table, Destinations::ItemId)
                            .to(SyncItems::Table, SyncItems::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(Destinations::Table, Destinations::RootId)
                            .to(RootDirectories::Table, RootDirectories::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;

        // UNIQUE(item_id, root_id, folder_group, destination_name) on destinations
        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .name("idx_destinations_unique")
                    .table(Destinations::Table)
                    .col(Destinations::ItemId)
                    .col(Destinations::RootId)
                    .col(Destinations::FolderGroup)
                    .col(Destinations::DestinationName)
                    .unique()
                    .to_owned(),
            )
            .await?;

        // Table 5: schedules
        manager
            .create_table(
                Table::create()
                    .table(Schedules::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(Schedules::ItemId)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(Schedules::Cron).text().not_null())
                    .col(
                        ColumnDef::new(Schedules::Enabled)
                            .integer()
                            .not_null()
                            .default(1),
                    )
                    .col(
                        ColumnDef::new(Schedules::CreatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(Schedules::Table, Schedules::ItemId)
                            .to(SyncItems::Table, SyncItems::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;

        // Table 6: run_logs
        manager
            .create_table(
                Table::create()
                    .table(RunLogs::Table)
                    .if_not_exists()
                    .col(ColumnDef::new(RunLogs::Id).text().not_null().primary_key())
                    .col(ColumnDef::new(RunLogs::ItemId).text().not_null())
                    .col(ColumnDef::new(RunLogs::Status).text().not_null())
                    .col(ColumnDef::new(RunLogs::Commit).text())
                    .col(
                        ColumnDef::new(RunLogs::FilesAdded)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(RunLogs::FilesModified)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(RunLogs::FilesDeleted)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(ColumnDef::new(RunLogs::ErrorMessage).text())
                    .col(ColumnDef::new(RunLogs::StartedAt).text().not_null())
                    .col(ColumnDef::new(RunLogs::FinishedAt).text())
                    .col(
                        ColumnDef::new(RunLogs::CreatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(RunLogs::Table, RunLogs::ItemId)
                            .to(SyncItems::Table, SyncItems::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;

        // Table 7: settings
        manager
            .create_table(
                Table::create()
                    .table(Settings::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(Settings::Key)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(Settings::Value).text().not_null())
                    .col(
                        ColumnDef::new(Settings::UpdatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .to_owned(),
            )
            .await?;

        // Table 8: git_repositories
        manager
            .create_table(
                Table::create()
                    .table(GitRepositories::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(GitRepositories::Id)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(
                        ColumnDef::new(GitRepositories::Url)
                            .text()
                            .not_null()
                            .unique_key(),
                    )
                    .col(
                        ColumnDef::new(GitRepositories::Protocol)
                            .text()
                            .not_null()
                            .default("https"),
                    )
                    .col(
                        ColumnDef::new(GitRepositories::Platform)
                            .text()
                            .not_null()
                            .default("github"),
                    )
                    .col(ColumnDef::new(GitRepositories::Owner).text().not_null())
                    .col(ColumnDef::new(GitRepositories::Repo).text().not_null())
                    .col(ColumnDef::new(GitRepositories::RepoCreatedAt).text())
                    .col(ColumnDef::new(GitRepositories::RepoUpdatedAt).text())
                    .col(
                        ColumnDef::new(GitRepositories::CreatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .to_owned(),
            )
            .await?;

        // Table 9: docks
        manager
            .create_table(
                Table::create()
                    .table(Docks::Table)
                    .if_not_exists()
                    .col(ColumnDef::new(Docks::Id).text().not_null().primary_key())
                    .col(ColumnDef::new(Docks::Name).text().not_null())
                    .col(ColumnDef::new(Docks::RootPath).text().not_null())
                    .col(
                        ColumnDef::new(Docks::NamingStrategy)
                            .text()
                            .not_null()
                            .default("{owner}/{repo}"),
                    )
                    .col(ColumnDef::new(Docks::DefaultProxy).text())
                    .col(ColumnDef::new(Docks::DefaultSyncFrequency).text())
                    .col(
                        ColumnDef::new(Docks::SchedulerEnabled)
                            .integer()
                            .not_null()
                            .default(1),
                    )
                    .col(
                        ColumnDef::new(Docks::CreatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .to_owned(),
            )
            .await?;

        // UNIQUE(root_path) on docks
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
            .await?;

        // Table 10: dock_repositories
        manager
            .create_table(
                Table::create()
                    .table(DockRepositories::Table)
                    .if_not_exists()
                    .col(ColumnDef::new(DockRepositories::DockId).text().not_null())
                    .col(ColumnDef::new(DockRepositories::RepoId).text().not_null())
                    .col(
                        ColumnDef::new(DockRepositories::AddedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .primary_key(
                        Index::create()
                            .col(DockRepositories::DockId)
                            .col(DockRepositories::RepoId),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(DockRepositories::Table, DockRepositories::DockId)
                            .to(Docks::Table, Docks::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(DockRepositories::Table, DockRepositories::RepoId)
                            .to(GitRepositories::Table, GitRepositories::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;

        // Table 11: sync_tasks
        manager
            .create_table(
                Table::create()
                    .table(SyncTasks::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(SyncTasks::Id)
                            .text()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(SyncTasks::SyncItemId).text().not_null())
                    .col(ColumnDef::new(SyncTasks::DockId).text())
                    .col(ColumnDef::new(SyncTasks::Status).text().not_null())
                    .col(ColumnDef::new(SyncTasks::Commit).text())
                    .col(
                        ColumnDef::new(SyncTasks::FilesAdded)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(SyncTasks::FilesModified)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(SyncTasks::FilesDeleted)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(ColumnDef::new(SyncTasks::ErrorMessage).text())
                    .col(ColumnDef::new(SyncTasks::StartedAt).text().not_null())
                    .col(ColumnDef::new(SyncTasks::FinishedAt).text())
                    .col(
                        ColumnDef::new(SyncTasks::Source)
                            .text()
                            .not_null()
                            .default("manual"),
                    )
                    .col(
                        ColumnDef::new(SyncTasks::CancelRequested)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(ColumnDef::new(SyncTasks::ProgressPhase).text())
                    .col(
                        ColumnDef::new(SyncTasks::ProgressCurrent)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(
                        ColumnDef::new(SyncTasks::ProgressTotal)
                            .integer()
                            .not_null()
                            .default(0),
                    )
                    .col(ColumnDef::new(SyncTasks::ErrorCategory).text())
                    .col(ColumnDef::new(SyncTasks::DockSnapshot).text())
                    .col(
                        ColumnDef::new(SyncTasks::CreatedAt)
                            .text()
                            .not_null()
                            .default(Expr::current_timestamp()),
                    )
                    .to_owned(),
            )
            .await?;

        // Indexes on sync_tasks
        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .table(SyncTasks::Table)
                    .col(SyncTasks::StartedAt)
                    .name("idx_sync_tasks_started_at")
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .table(SyncTasks::Table)
                    .col(SyncTasks::DockId)
                    .name("idx_sync_tasks_dock_id")
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .table(SyncTasks::Table)
                    .col(SyncTasks::Status)
                    .name("idx_sync_tasks_status")
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .table(SyncTasks::Table)
                    .col(SyncTasks::Source)
                    .name("idx_sync_tasks_source")
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .if_not_exists()
                    .table(SyncTasks::Table)
                    .col(SyncTasks::CancelRequested)
                    .name("idx_sync_tasks_cancel_requested")
                    .to_owned(),
            )
            .await?;

        // Default settings data
        manager
            .get_connection()
            .execute_unprepared(
                "INSERT OR IGNORE INTO settings (key, value) VALUES ('cache_ttl_days', '7')",
            )
            .await?;

        manager
            .get_connection()
            .execute_unprepared(
                "INSERT OR IGNORE INTO settings (key, value) VALUES ('pause_timeout_hours', '24')",
            )
            .await?;

        manager
            .get_connection()
            .execute_unprepared(
                "INSERT OR IGNORE INTO settings (key, value) VALUES ('theme', 'light')",
            )
            .await?;

        manager
            .get_connection()
            .execute_unprepared(
                "INSERT OR IGNORE INTO settings (key, value) VALUES ('log_level', 'info')",
            )
            .await?;

        manager
            .get_connection()
            .execute_unprepared(
                "INSERT OR IGNORE INTO settings (key, value) VALUES ('log_rotation_size_mb', '10')",
            )
            .await?;

        manager
            .get_connection()
            .execute_unprepared(
                "INSERT OR IGNORE INTO settings (key, value) VALUES ('log_rotation_count', '5')",
            )
            .await?;

        Ok(())
    }

    async fn down(&self, _manager: &SchemaManager) -> Result<(), DbErr> {
        Ok(())
    }
}
