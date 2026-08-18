-- crates/core/migrations/002_add_release_filter.sql

ALTER TABLE sync_items ADD COLUMN release_filter TEXT;
