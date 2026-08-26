-- Add scheduler_enabled column to docks
ALTER TABLE docks ADD COLUMN scheduler_enabled INTEGER NOT NULL DEFAULT 1;