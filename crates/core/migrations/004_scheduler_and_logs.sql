ALTER TABLE sync_tasks ADD COLUMN error_category TEXT;

CREATE INDEX IF NOT EXISTS idx_sync_tasks_started_at ON sync_tasks(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_tasks_dock_id ON sync_tasks(dock_id);
CREATE INDEX IF NOT EXISTS idx_sync_tasks_status ON sync_tasks(status);