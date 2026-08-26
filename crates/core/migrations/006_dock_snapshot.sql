-- Add dock_snapshot column to sync_tasks for historical dock config
ALTER TABLE sync_tasks ADD COLUMN dock_snapshot TEXT;
