-- sync_items: 添加 current_state 列
ALTER TABLE sync_items ADD COLUMN current_state TEXT NOT NULL DEFAULT 'idle';

-- sync_tasks: 添加新列
ALTER TABLE sync_tasks ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE sync_tasks ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_tasks ADD COLUMN progress_phase TEXT;
ALTER TABLE sync_tasks ADD COLUMN progress_current INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_tasks ADD COLUMN progress_total INTEGER NOT NULL DEFAULT 0;

-- 索引：按 status 查询孤儿任务
CREATE INDEX IF NOT EXISTS idx_sync_tasks_source ON sync_tasks(source);
CREATE INDEX IF NOT EXISTS idx_sync_tasks_cancel_requested ON sync_tasks(cancel_requested);
