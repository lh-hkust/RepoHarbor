# Dashboard Backend Pipeline

## Overview

Backend data pipeline for RepoHarbor dashboard and storage statistics. This spec covers the complete behavior after Track 1 fixes: data correctness, new metrics, and anomaly detection improvements.

## Data correctness

### Trend total_size (DPL-006)

The trend API (`GET /api/storage/trend`) computes `total_size` as `dock_path_size` only (the on-disk superset). The `sync_items_size` is stored separately in the snapshot and returned in the trend response for informational purposes, but is NOT added to `total_size`. Both `total_size` and `prev_total` use this formula.

```rust
// BEFORE (buggy):
let total_size = snap.dock_path_size + snap.sync_items_size;
let prev_total = prev_snap.dock_path_size + prev_snap.sync_items_size;

// AFTER (fixed):
let total_size = snap.dock_path_size;
let prev_total = prev_snap.dock_path_size;
```

### Growth rate normalization (DPL-004)

Growth rate between consecutive snapshots is normalized by the time interval. The gap threshold is relaxed from 36 hours to 7 days (168 hours) so multi-day gaps can still be normalized:

```rust
let diff = c - p; // NaiveDate difference
let days_between = diff.num_days();

let growth_rate = if days_between == 0 {
    None // same-day snapshot
} else if diff.num_hours() > 168 {
    None // gap too large (>7 days)
} else if prev_total == 0 {
    None // cannot compute percentage from zero base
} else {
    let rate = ((total_size as f64 - prev_total as f64) / prev_total as f64) * 100.0;
    Some(rate / days_between as f64) // normalize to daily rate
};
```

After normalization, the anomaly threshold (default 10.0) represents "daily growth %" — 10% daily growth means doubling in ~7 days, which is still a reasonable anomaly signal.

### Dashboard summary — no list_all() (DPL-001, DPL-017)

`get_dashboard_summary` does NOT call `list_all()`. Instead, it uses dedicated SQL queries:

- `count_by_status()` — returns `StatusCounts` via single aggregate SQL:
  ```sql
  SELECT
    COUNT(*) as total,
    COUNT(CASE WHEN last_status = 'success' THEN 1 END) as success,
    COUNT(CASE WHEN last_status = 'failed' THEN 1 END) as failed,
    COUNT(CASE WHEN current_state IN ('syncing', 'queued') THEN 1 END) as in_progress
  FROM sync_items
  ```
  Note: `in_progress` uses `current_state` (not `last_status`) because an item can be syncing with a previous `last_status` of `success` or `failed`.

- `sum_storage_size()` — returns total `storage_size` via `SELECT COALESCE(SUM(storage_size), 0) FROM sync_items`

- The `item_id_to_repo_id` mapping for recent tasks is replaced by: after getting `sync_item_id`s from `sync_task_repo.list_recent(10)`, query `SELECT id, repo_id FROM sync_items WHERE id IN (...)` to build the mapping.

- `StatusCounts` fields use `i64` (SQL COUNT return type).

### Storage stats cache upsert (DPL-007, DPL-015)

`storage_stats_cache.upsert()` uses `INSERT OR REPLACE` instead of `UPDATE ... WHERE id = 1`:

```sql
INSERT OR REPLACE INTO storage_stats_cache
  (id, cache_size, program_data_size, source_size, release_size,
   sync_items_size, dock_path_size, total_docks, total_repos,
   total_sync_items, disk_total_bytes, disk_used_bytes,
   disk_available_bytes, data_dir_path, cache_dir_path, collected_at)
VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
```

This is atomic in SQLite and handles both insert (if seeded row was deleted) and update (normal case) cases. No additional transaction or retry needed.

### Snapshot compensation on startup (DPL-003)

`spawn_snapshot_task` checks on startup whether today's global snapshot exists:

1. After the initial 30-second delay, re-compute today's date (`chrono::Utc::now().date_naive()`)
2. Call `has_snapshot_for_date(today)` — checks `WHERE dock_id IS NULL AND snapshot_date = ?`
3. If `has_any_snapshot()` returns false OR `has_snapshot_for_date(today)` returns false, collect immediately
4. If today's snapshot exists, wait until next midnight as normal

The new `has_snapshot_for_date(date: &str) -> Result<bool, DbError>` method is added to `StorageSnapshotRepository` trait.

### Storage size refresh (DPL-002)

During daily snapshot collection (`collect_snapshot`), after scanning the dock path, each sync item's destination path is also scanned:

1. Load all sync_items via `list_all()` (only in snapshot task, not in API endpoint — acceptable since this runs once daily)
2. For each item, resolve destination path via `paths::resolve_dest_path(dock, repo, item)`
3. Skip items where Dock or GitRepository has been deleted (orphan items)
4. Scan destination path with `count_files_and_size_unbounded` in `spawn_blocking`
5. Update `storage_size` column via `update_status(id, status, None, Some(new_size))`
6. Log total refresh time and any skipped items

### Walkdir error tracking (DPL-008)

`count_files_and_size_unbounded` returns `(u64, u64, u64)` — (file_count, total_size, error_count):

```rust
pub fn count_files_and_size_unbounded(path: &Path) -> (u64, u64, u64) {
    let mut file_count: u64 = 0;
    let mut total_size: u64 = 0;
    let mut error_count: u64 = 0;
    for entry in walkdir::WalkDir::new(path).into_iter() {
        match entry {
            Ok(e) if !e.file_type().is_symlink() => {
                if e.file_type().is_file() {
                    file_count += 1;
                    if let Ok(meta) = e.metadata() {
                        total_size += meta.len();
                    }
                }
            }
            Ok(_) => {} // symlinks skipped
            Err(e) => {
                error_count += 1;
                tracing::warn!(path = ?e.path(), error = %e, "walkdir error");
            }
        }
    }
    (file_count, total_size, error_count)
}
```

The bounded `count_files_and_size` returns `(u64, u64, bool, u64)` — (count, size, truncated, error_count).

All call sites updated: `snapshot.rs` (2), `stats.rs` (4), `task_manager.rs` (2).

### LEFT JOIN fix (DPL-014)

`get_storage_breakdown_by_repo` with a `dock_id` filter moves the filter into the JOIN condition:

```sql
-- BEFORE (buggy — becomes INNER JOIN):
SELECT r.id, ... FROM git_repositories r
LEFT JOIN sync_items si ON si.repo_id = r.id
WHERE si.dock_id = ?

-- AFTER (fixed — true LEFT JOIN):
SELECT r.id, ... FROM git_repositories r
LEFT JOIN sync_items si ON si.repo_id = r.id AND si.dock_id = ?
```

Repositories with no sync items appear with NULL/0 storage values (COALESCE to 0).

### Fresh disk scan in collect_stats_cache (DPL-016)

`collect_stats_cache` performs a fresh on-disk scan of all dock paths:

1. Load all docks
2. For each dock, scan `dock.root_path` with `count_files_and_size_unbounded` in `spawn_blocking`
3. Use `JoinSet` for parallel scanning across docks
4. If a scan fails or returns 0 unexpectedly, fall back to the last snapshot's `dock_path_size` and log warning
5. Sum results for `global_dock_path_size`

The `data_source` field remains `"snapshot"` (frontend compatibility constraint).

### Database indexes (DPL-018)

New migration creates indexes:

```sql
CREATE INDEX IF NOT EXISTS idx_sync_items_dock_id ON sync_items (dock_id);
CREATE INDEX IF NOT EXISTS idx_sync_items_repo_id ON sync_items (repo_id);
CREATE INDEX IF NOT EXISTS idx_sync_items_dock_type ON sync_items (dock_id, item_type);
CREATE INDEX IF NOT EXISTS idx_sync_items_last_status ON sync_items (last_status);
CREATE INDEX IF NOT EXISTS idx_sync_tasks_started_at ON sync_tasks (started_at);
```

Migration file: `m20260920_sync_item_indexes` (following existing naming convention).

### Limit parameter (DPL-020)

`get_storage_top_repos` accepts any valid u32 for `limit`:

```rust
let limit = match query.limit.as_deref() {
    None => 10,
    Some(s) => {
        let parsed = s.parse::<u32>().map_err(|_| ApiError::BadRequest("invalid limit".into()))?;
        parsed.min(1000) // clamp to 1000
    }
};
```

`limit=0` returns empty list (SQL `LIMIT 0`). Parse errors return BadRequest.

## New metrics

### Sync success rate (DPL-011)

`DashboardSummary` includes `sync_success_rate: f64`:

```rust
let sync_success_rate = if status_counts.total > 0 {
    (status_counts.success as f64 / status_counts.total as f64) * 100.0
} else {
    0.0 // no data, not an error
};
```

Note: `total` includes all sync_items (even never-synced ones). This represents "percentage of all items that have succeeded."

### Days until disk full (DPL-010)

`StorageOverviewResponse` includes `days_until_full: Option<u64>`:

```rust
let trend = state.storage_snapshot_repo.query_trend(7, None).await.unwrap_or_default();
let days_until_full = compute_days_until_full(&trend, disk_available_bytes);

fn compute_days_until_full(trend: &[StorageSnapshot], available: u64) -> Option<u64> {
    if trend.len() < 2 || available == 0 { return None; }
    let first = &trend[0];
    let last = &trend[trend.len() - 1];
    let days = (last.snapshot_date - first.snapshot_date).num_days();
    if days <= 0 { return None; }
    let daily_avg_growth = (last.dock_path_size - first.dock_path_size) as f64 / days as f64;
    if daily_avg_growth <= 0.0 { return None; }
    let result = (available as f64 / daily_avg_growth) as u64;
    Some(result.min(36500)) // cap at 100 years
}
```

Uses `dock_path_size` (per 1A-1 fix). `disk_available_bytes` validated as non-negative before casting from i64.

### Average sync duration and frequency (DPL-012)

`DashboardSummary` includes:
- `avg_sync_duration_secs: Option<f64>` — average duration of completed (non-interrupted) tasks in the last 7 days
- `sync_frequency: Option<f64>` — average syncs per day

New `SyncTaskRepository` trait methods:
- `avg_duration_since(days: u32) -> Result<Option<f64>, DbError>` — SQL: `SELECT AVG(julianday(finished_at) - julianday(started_at)) * 86400 FROM sync_tasks WHERE finished_at IS NOT NULL AND status != 'interrupted' AND started_at >= date('now', '-N days')`
- `count_tasks_since(days: u32) -> Result<i64, DbError>` — SQL: `SELECT COUNT(*) FROM sync_tasks WHERE started_at >= date('now', '-N days')`

```rust
let avg_sync_duration_secs = state.sync_task_repo.avg_duration_since(7).await.unwrap_or(None);
let task_count = state.sync_task_repo.count_tasks_since(7).await.unwrap_or(0);
let sync_frequency = if task_count > 0 {
    let days = min(7, days_since_first_task); // actual days since first task, capped at 7
    Some(task_count as f64 / days as f64)
} else {
    None
};
```

## Anomaly detection

### Configurable threshold (DPL-005)

Anomaly threshold is configurable via `Settings`:

```rust
// In models.rs Settings struct:
#[serde(default = "default_anomaly_threshold")]
pub anomaly_threshold_percent: f64,

fn default_anomaly_threshold() -> f64 { 10.0 }

// In from_map:
anomaly_threshold_percent: map.get("anomaly_threshold_percent")
    .and_then(|v| v.parse().ok())
    .unwrap_or(10.0),

// In Default:
anomaly_threshold_percent: 10.0,
```

Settings API (`routes/settings.rs`):
- `SettingsResponse` includes `anomaly_threshold_percent: f64`
- `UpdateSettingsBody` includes `anomaly_threshold_percent: Option<f64>`
- `update_settings()` handler validates `> 0.0` and persists to DB

Trend API usage:
```rust
let threshold = state.settings.read().unwrap().anomaly_threshold_percent;
let anom = rate.map(|r| r.abs() > threshold).unwrap_or(false);
```

### Anomaly type (AMB-013)

`anomaly_type: Option<String>` is already correctly populated as `Some("growth")` / `Some("shrink")`. Only change: use configurable threshold (1C-1) instead of hardcoded 10.0.

## Scenario: Trend API returns correct total_size

When the trend API is called with `GET /api/storage/trend?days=30`:
- Each `StorageTrendPoint.total_dock_path_size` equals the on-disk scan of dock root directories for that date
- `total_sync_items_size` is reported separately
- `total_size` (used for growth_rate calculation) = `dock_path_size` only
- `growth_rate` is normalized by days between snapshots (up to 7-day gaps)
- `anomaly` and `anomaly_type` use the configured threshold

## Scenario: Dashboard summary uses SQL counts

When the dashboard summary API is called with `GET /api/dashboard/summary`:
- Status counts come from single aggregate SQL with CASE WHEN
- No `list_all()` call is made
- `item_id_to_repo_id` mapping built via batch WHERE IN query
- Response includes `sync_success_rate`, `avg_sync_duration_secs`, `sync_frequency`

## Scenario: Fresh install cache works

When the `storage_stats_cache` row with id=1 is missing:
- `collect_stats_cache` calls `upsert()` with INSERT OR REPLACE
- `get_latest()` returns the cached data (not `None`)
- `get_storage_overview()` returns `data_source: "snapshot"` with real values

## Scenario: Startup snapshot compensation

When the server starts and today's global snapshot is missing:
- After 30-second delay, re-computes today's date
- Calls `has_snapshot_for_date(today)`
- If false, collects a snapshot immediately
- Trend data has no gap for today

## Scenario: Walkdir errors are tracked

When `count_files_and_size_unbounded` encounters permission-denied directories:
- Error count is incremented
- Warning is logged with path and error message
- File count and size reflect only accessible files
- Caller receives `(file_count, total_size, error_count)`

## Scenario: Storage size refresh during snapshot

During daily snapshot collection:
- Each sync_item's destination path is scanned
- Orphan items (Dock/Repo deleted) are skipped
- `storage_size` column is updated with fresh on-disk size
- Total refresh time is logged

## Scenario: Days until full calculation

When storage overview is called:
- Queries last 7 days of trend data
- If >=2 data points: computes daily_avg_growth = (last - first) / days
- If avg_growth > 0 and available > 0: returns min(available / avg_growth, 36500)
- Otherwise: returns None
