# Tiered Snapshot-Driven Storage Dashboard

## Problem

- `get_storage_overview` takes ~10s (scans data_dir including 2GB cache)
- Page cannot scroll (`.storage-stats-view` lacks `overflow-y: auto`)
- Cache section and program-data section have unequal heights
- Platform chart shows no data (sync_items have source_size=0, release_size=0)

## Solution: Approach A — Two-Table Tiered Snapshot

### Architecture

```
Fast layer (30 min):  storage_stats_cache   — single-row, overwritten each cycle
Slow layer (daily):   storage_snapshots     — unchanged, per-dock daily snapshot
```

API reads from `storage_stats_cache` (sub-10ms). Drill-down (by-platform, by-repo) stays real-time DB query.

### New Table: `storage_stats_cache`

Single-row pattern (id=1, upserted each cycle).

Columns: cache_size, program_data_size, source_size, release_size, sync_items_size, dock_path_size, total_docks, total_repos, total_sync_items, disk_total_bytes, disk_used_bytes, disk_available_bytes, data_dir_path, cache_dir_path, collected_at.

### Background Task

`spawn_stats_cache_task`:
1. On startup: collect immediately if cache is empty or stale (>30 min)
2. Then every 30 min:
   - `statvfs(data_dir)` → disk usage
   - `walkdir(data_dir, skip cache_dir)` → program_data_size
   - `walkdir(cache_dir)` → cache_size
   - DB: COUNT(docks), COUNT(repos), SUM(sync_items), SUM(source_size), SUM(release_size)
   - Copy `dock_path_size` from latest daily snapshot (avoid re-scanning dock paths)
   - Upsert id=1
   - Cleanup: delete cache rows older than 24h (keep only latest), delete snapshots older than 90 days

### API Changes

| Endpoint | Before | After |
|---|---|---|
| `get_storage_overview` | Full scan (~10s) | Read `storage_stats_cache` (<10ms) |
| `get_storage_stats` | Full scan | Read `storage_stats_cache` for global; per-dock stays real-time |
| `get_storage_trend` | Read `storage_snapshots` | Unchanged |
| `get_storage_by_platform` | Real-time DB query | Unchanged |

Response adds `last_snapshot_at` and `snapshot_age_seconds`.

### CSS Fixes

- `.storage-stats-view`: add `flex: 1; overflow-y: auto;`
- `.ss-info-cards-grid`: add `align-items: stretch;`
- Program-data section: add 2 stats to match cache section height

### Mock Data

Insert logically consistent sync_items: 3 docks, 2-3 repos each, 3-5 sync_items per repo, with non-zero source_size/release_size.

### Future Extension

`storage_snapshot_details` child table for per-repo snapshot metrics when needed.
