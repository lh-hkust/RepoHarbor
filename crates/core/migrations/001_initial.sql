-- crates/core/migrations/001_initial.sql

CREATE TABLE IF NOT EXISTS root_directories (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(path)
);

CREATE TABLE IF NOT EXISTS folder_groups (
    id TEXT PRIMARY KEY,
    root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(root_id, path)
);

CREATE TABLE IF NOT EXISTS sync_items (
    id TEXT PRIMARY KEY,
    source_url TEXT NOT NULL,
    repo_url TEXT NOT NULL,
    branch TEXT NOT NULL DEFAULT '',
    source_path TEXT NOT NULL DEFAULT '',
    item_type TEXT NOT NULL DEFAULT 'repo',
    mirror INTEGER NOT NULL DEFAULT 0,
    proxy TEXT,
    exclude_patterns TEXT NOT NULL DEFAULT '[]',
    last_status TEXT,
    last_synced_at TEXT,
    last_commit TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS destinations (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
    root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
    folder_group TEXT NOT NULL DEFAULT '',
    destination_name TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'direct',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(item_id, root_id, folder_group, destination_name)
);

CREATE TABLE IF NOT EXISTS schedules (
    item_id TEXT PRIMARY KEY REFERENCES sync_items(id) ON DELETE CASCADE,
    cron TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS run_logs (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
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

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO settings (key, value) VALUES ('cache_ttl_days', '7');
INSERT OR IGNORE INTO settings (key, value) VALUES ('pause_timeout_hours', '24');
INSERT OR IGNORE INTO settings (key, value) VALUES ('theme', 'light');
