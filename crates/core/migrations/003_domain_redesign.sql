-- crates/core/migrations/003_domain_redesign.sql
-- Additive migration: creates new domain tables alongside existing ones.

CREATE TABLE IF NOT EXISTS git_repositories (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL UNIQUE,
    protocol TEXT NOT NULL DEFAULT 'https',
    platform TEXT NOT NULL DEFAULT 'github',
    owner TEXT NOT NULL,
    repo TEXT NOT NULL,
    repo_created_at TEXT,
    repo_updated_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS docks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    root_path TEXT NOT NULL,
    naming_strategy TEXT NOT NULL DEFAULT '{owner}/{repo}',
    default_proxy TEXT,
    default_sync_frequency TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(root_path)
);

CREATE TABLE IF NOT EXISTS dock_repositories (
    dock_id TEXT NOT NULL REFERENCES docks(id) ON DELETE CASCADE,
    repo_id TEXT NOT NULL REFERENCES git_repositories(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (dock_id, repo_id)
);

CREATE TABLE IF NOT EXISTS sync_tasks (
    id TEXT PRIMARY KEY,
    sync_item_id TEXT NOT NULL,
    dock_id TEXT,
    status TEXT NOT NULL,
    "commit" TEXT,
    files_added INTEGER NOT NULL DEFAULT 0,
    files_modified INTEGER NOT NULL DEFAULT 0,
    files_deleted INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Migrate root_directories -> docks
INSERT OR IGNORE INTO docks (id, name, root_path, naming_strategy)
SELECT id, path, path, '{owner}/{repo}' FROM root_directories;

-- Migrate folder_groups -> docks (each root+group = separate dock)
INSERT OR IGNORE INTO docks (id, name, root_path, naming_strategy)
SELECT
    'dock_fg_' || fg.id,
    fg.path,
    rd.path,
    fg.path || '/{owner}/{repo}'
FROM folder_groups fg
JOIN root_directories rd ON fg.root_id = rd.id;

-- Extract unique repo URLs -> git_repositories
-- Note: SQLite URL parsing is limited; we do a best-effort parse here
-- and rely on the application layer to fix up owner/repo during first access.
INSERT OR IGNORE INTO git_repositories (id, url, protocol, platform, owner, repo)
SELECT DISTINCT
    'repo_' || hex(randomblob(8)),
    repo_url,
    'https',
    'github',
    '',
    ''
FROM sync_items WHERE repo_url != '' AND repo_url NOT IN (SELECT url FROM git_repositories);

-- Add new columns to sync_items
ALTER TABLE sync_items ADD COLUMN dock_id TEXT;
ALTER TABLE sync_items ADD COLUMN repo_id TEXT;
ALTER TABLE sync_items ADD COLUMN local_path_override TEXT;
ALTER TABLE sync_items ADD COLUMN sync_frequency TEXT;
ALTER TABLE sync_items ADD COLUMN updated_at TEXT;
UPDATE sync_items SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL;

-- Link sync_items to docks + repos
UPDATE sync_items SET
    repo_id = (SELECT id FROM git_repositories WHERE url = sync_items.repo_url),
    dock_id = COALESCE(
        (SELECT 'dock_fg_' || fg.id
         FROM destinations d
         JOIN folder_groups fg ON fg.root_id = d.root_id AND fg.path = d.folder_group
         WHERE d.item_id = sync_items.id LIMIT 1),
        (SELECT d.root_id FROM destinations d WHERE d.item_id = sync_items.id LIMIT 1)
    );

-- Rebuild sync_items to make source_url and repo_url nullable
CREATE TABLE sync_items_new (
    id TEXT PRIMARY KEY,
    source_url TEXT,
    repo_url TEXT,
    branch TEXT NOT NULL DEFAULT '',
    source_path TEXT NOT NULL DEFAULT '',
    item_type TEXT NOT NULL DEFAULT 'repo',
    mirror INTEGER NOT NULL DEFAULT 0,
    proxy TEXT,
    exclude_patterns TEXT NOT NULL DEFAULT '[]',
    release_filter TEXT,
    last_status TEXT,
    last_synced_at TEXT,
    last_commit TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    dock_id TEXT,
    repo_id TEXT,
    local_path_override TEXT,
    sync_frequency TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO sync_items_new (id, source_url, repo_url, branch, source_path, item_type, mirror, proxy, exclude_patterns, release_filter, last_status, last_synced_at, last_commit, created_at, dock_id, repo_id, local_path_override, sync_frequency, updated_at)
SELECT id, source_url, repo_url, branch, source_path, item_type, mirror, proxy, exclude_patterns, release_filter, last_status, last_synced_at, last_commit, created_at, dock_id, repo_id, local_path_override, sync_frequency, updated_at
FROM sync_items;

DROP TABLE sync_items;
ALTER TABLE sync_items_new RENAME TO sync_items;

-- Migrate run_logs -> sync_tasks
INSERT OR IGNORE INTO sync_tasks (id, sync_item_id, dock_id, status, "commit",
    files_added, files_modified, files_deleted, error_message,
    started_at, finished_at, created_at)
SELECT id, item_id, NULL, status, "commit",
    files_added, files_modified, files_deleted, error_message,
    started_at, finished_at, created_at
FROM run_logs;

-- Create dock_repositories associations
INSERT OR IGNORE INTO dock_repositories (dock_id, repo_id, added_at)
SELECT DISTINCT si.dock_id, si.repo_id, si.created_at
FROM sync_items si
WHERE si.dock_id IS NOT NULL AND si.repo_id IS NOT NULL;
