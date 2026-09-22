# Outcome

Fix all backend data pipeline correctness issues in the dashboard/storage stats Rust code, add missing metrics (sync success rate, days-until-full, avg sync duration), and improve anomaly detection (configurable threshold, expose anomaly_type). This is Track 1 of the dashboard improvement plan — the backend foundation that Tracks 2-5 depend on.

# Scope

## Source coverage

Source documents (provided by user as local file paths):

| Source unit | Status | Coverage |
|-------------|--------|----------|
| `dashboard-cross-audit-report.zh-CN.md` — Group B: Data pipeline correctness (B1-B6) | complete | Maps to 1A-1 through 1A-13 |
| `dashboard-cross-audit-report.zh-CN.md` — Group I: Metric richness (I1-I3) | complete | Maps to 1B-1, 1B-2, 1B-3, 1C-1, 1C-2 |
| `dashboard-phase-plan.zh-CN.md` — Track 1: Backend data pipeline fix (1A, 1B, 1C) | complete | Full scope definition, dependencies, execution order |

### 1A. Data correctness fixes (P0-P1)

- **1A-1** (DPL-006): Trend `total_size = dock_path_size + sync_items_size` double-counts. Fix: use only `dock_path_size` as total (it is the superset — on-disk scan includes sync item files). Both `total_size` and `prev_total` calculations in `get_storage_trend` are updated.
- **1A-2** (DPL-001): `get_dashboard_summary` calls `list_all()` loading all sync_items into memory. Fix: add `count_by_status()` method to `SyncItemRepository` trait using a single aggregate SQL: `SELECT COUNT(*) as total, COUNT(CASE WHEN last_status='success' THEN 1 END) as success, COUNT(CASE WHEN last_status='failed' THEN 1 END) as failed, COUNT(CASE WHEN current_state IN ('syncing','queued') THEN 1 END) as in_progress FROM sync_items`. Add `sum_storage_size()` for storage totals. The `item_id_to_repo_id` mapping for recent tasks is replaced by a batch query: after getting recent task `sync_item_id`s from `sync_task_repo.list_recent(10)`, query `SELECT id, repo_id FROM sync_items WHERE id IN (...)` to build the mapping.
- **1A-3** (DPL-007): `storage_stats_cache.upsert` uses UPDATE-only (`WHERE id=1`), which is not robust if the seeded row is deleted or migration didn't run. Fix: use `INSERT OR REPLACE INTO storage_stats_cache (id, ...) VALUES (1, ...)` which is atomic in SQLite and handles both insert and update cases. Note: migration `m20260912` already seeds id=1 row, but INSERT OR REPLACE provides better robustness.
- **1A-4** (DPL-003): Daily snapshot has no compensation if server was down at midnight. Fix: add `has_snapshot_for_date(date: &str)` to `StorageSnapshotRepository` trait. On startup (after the 30-second delay), re-compute today's date and check if a global snapshot (dock_id IS NULL) exists for today. If missing, collect immediately. Handle midnight race: re-check date after delay.
- **1A-5** (DPL-002): `storage_size` goes stale for items not recently synced. Fix: during daily snapshot collection, after scanning the dock path, also scan each sync item's destination path using `paths::resolve_dest_path(dock, repo, item)` and update `storage_size`. Skip orphan items (Dock or GitRepository deleted). Use `spawn_blocking` for disk scans. Log total refresh time. If a scan fails, skip that item and continue.
- **1A-6** (DPL-008): `count_files_and_size_unbounded` silently drops walkdir errors via `filter_map(|e| e.ok())`. Fix: return `(u64, u64, u64)` — (file_count, total_size, error_count). Log each walkdir error at warning level with path and error message. Update all 8+ call sites across `snapshot.rs`, `stats.rs`, and `task_manager.rs`. Also update bounded `count_files_and_size` to return `(u64, u64, bool, u64)` — (file_count, total_size, truncated, error_count).
- **1A-7** (DPL-014): `get_storage_breakdown_by_repo` LEFT JOIN + WHERE on `si.dock_id` becomes INNER JOIN. Fix: move dock_id filter into JOIN condition: `LEFT JOIN sync_items si ON si.repo_id = r.id AND si.dock_id = ?`. Repositories with no sync_items appear with zero/NULL storage values (COALESCE to 0).
- **1A-8** (DPL-016): `collect_stats_cache` reuses up to 24h-old `dock_path_size` from last daily snapshot. Fix: perform fresh on-disk scan of all dock paths using `spawn_blocking` and `JoinSet` for parallelism. If a dock path scan fails or returns 0 unexpectedly, fall back to the last snapshot's value and log a warning.
- **1A-9** (DPL-015): `storage_stats_cache` upsert has no transaction/retry. Fix: fully addressed by 1A-3's INSERT OR REPLACE approach (atomic in SQLite). No additional work needed.
- **1A-10** (DPL-018): Missing indexes on `sync_items` table. Fix: add migration creating indexes: `idx_sync_items_dock_id` on `dock_id`, `idx_sync_items_repo_id` on `repo_id`, composite `idx_sync_items_dock_type` on `(dock_id, item_type)`, `idx_sync_items_last_status` on `last_status`. Also add `idx_sync_tasks_started_at` on `sync_tasks.started_at` for time-range queries.
- **1A-11** (DPL-004): Growth rate not normalized by time interval. Fix: divide percentage growth by days between snapshots. Relax the 36-hour gap check to 7 days (168 hours) so multi-day gaps can still be normalized. If `days_between == 0`, return None. Threshold semantics change from "total growth %" to "daily growth %"; default 10.0 now means 10% daily growth (which is still reasonable — it means doubling in ~7 days).
- **1A-12** (DPL-020): `limit` parameter only accepts 0/10/20/50/100, silently falls back to 10. Fix: accept any valid u32, clamp to 0-1000 range using `parsed.min(1000)`. `limit=0` returns empty list. Parse errors return BadRequest.
- **1A-13** (DPL-017): 30s auto-refresh + `list_all()` = full table load every 30s. Fix: fully addressed by 1A-2 (SQL COUNT replaces list_all). No additional work needed.

### 1B. New metrics (P2)

- **1B-1** (DPL-011): Add `sync_success_rate: f64` to `DashboardSummary`. Compute as `success / total * 100.0` (guard against division by zero — return 0.0 when total=0). Note: `total` includes all sync_items (even never-synced ones with `last_status IS NULL`), so success_rate represents "percentage of all items that have succeeded." `StatusCounts` fields should use `i64` (SQL COUNT return type).
- **1B-2** (DPL-010): Add `days_until_full: Option<u64>` to `StorageOverviewResponse`. Compute `daily_avg_growth` from last 7 days of trend data using: `(trend[last].dock_path_size - trend[0].dock_path_size) / days_between_first_and_last` (bytes/day, using dock_path_size per 1A-1 fix). If avg_growth > 0 and `disk_available_bytes > 0`, return `min(available / avg_growth, 36500)` as u64 (cap at 100 years). If <2 trend data points, avg_growth <= 0, or available <= 0, return None. Validate `disk_available_bytes` is non-negative before casting i64 to u64.
- **1B-3** (DPL-012): Add `avg_sync_duration_secs: Option<f64>` and `sync_frequency: Option<f64>` to `DashboardSummary`. Add `avg_duration_since(days: u32)` and `count_tasks_since(days: u32)` methods to `SyncTaskRepository` trait. `avg_sync_duration_since`: SQL `AVG(julianday(finished_at) - julianday(started_at)) * 86400` where `finished_at IS NOT NULL AND status != 'interrupted' AND started_at >= date('now', '-N days')`. `sync_frequency`: `count_tasks_since(7) / min(7, days_since_first_task)`. If no tasks, both return None. SQLite `julianday()` handles ISO 8601 timestamps.

### 1C. Anomaly detection improvements (P1)

- **1C-1** (DPL-005): Anomaly threshold hardcoded at 10%. Fix: add `anomaly_threshold_percent: f64` to `Settings` struct (in `models.rs`), with default 10.0. Update `Settings::from_map()` to parse from DB, `Default` impl, `SettingsResponse` and `UpdateSettingsBody` in `routes/settings.rs`, and `update_settings()` handler. Validate input: `anomaly_threshold_percent > 0.0` in update handler. Trend API reads via `state.settings.read().unwrap().anomaly_threshold_percent`.
- **1C-2** (AMB-013): `anomaly_type` field already correctly populated (`Some("growth")` / `Some("shrink")`). No code change needed beyond ensuring 1C-1's configurable threshold replaces the hardcoded 10.0 in the comparison.

### File scope

| File | Changes |
|------|---------|
| `crates/server/src/routes/dashboard.rs` | 1A-2, 1B-1, 1B-3: Replace list_all with SQL queries, add new fields to DashboardSummary |
| `crates/server/src/routes/stats.rs` | 1A-1, 1A-8, 1A-11, 1A-12, 1B-2, 1C-1: Fix trend total_size, fix limit, normalize growth rate, add days_until_full, configurable anomaly threshold |
| `crates/server/src/routes/settings.rs` | 1C-1: Update SettingsResponse, UpdateSettingsBody, update_settings handler |
| `crates/server/src/snapshot.rs` | 1A-4, 1A-5, 1A-8: Startup snapshot compensation, refresh storage_size, fresh disk scan in collect_stats_cache |
| `crates/server/src/task_manager.rs` | 1A-6: Update count_files_and_size_unbounded call sites |
| `crates/core/src/db/repository/sync_item.rs` | 1A-2, 1A-7: Add count_by_status/sum_storage_size methods, fix LEFT JOIN |
| `crates/core/src/db/repository/storage_stats_cache.rs` | 1A-3, 1A-9: Fix upsert to INSERT OR REPLACE |
| `crates/core/src/db/repository/storage_snapshot.rs` | 1A-4: Add has_snapshot_for_date method |
| `crates/core/src/repository.rs` | 1A-2, 1A-4, 1B-3: Add trait method declarations |
| `crates/core/src/paths.rs` | 1A-6: Return error count from count_files_and_size_unbounded and count_files_and_size |
| `crates/core/src/models.rs` | 1C-1: Add anomaly_threshold_percent to Settings, update from_map and Default |
| `crates/core/src/db/repository/sync_task.rs` | 1B-3: Add avg_duration_since and count_tasks_since methods |
| New migration file | 1A-10: Add indexes on sync_items and sync_tasks tables |

# Non-goals

- Frontend changes (Tracks 2-4 handle UI)
- Service layer abstraction (Track 5)
- Prometheus/Grafana integration (Phase 2)
- data_source enum formalization (Track 5C)
- Changing auto-refresh interval on frontend (Track 2)
- SSE real-time integration (Track 2)
- Per-dock anomaly threshold configuration (global is sufficient)
- Optimizing storage_size refresh to reuse dock_path scan subdirectory tracking (accepted as N scans for simplicity)

# Acceptance examples

**A1**: Trend API (`GET /api/storage/trend`) computes `total_size` using only `dock_path_size` (not `dock_path_size + sync_items_size`). Both `total_size` and `prev_total` use this formula. The `growth_rate` is normalized by dividing by days between snapshots. Gaps up to 7 days are still normalized; gaps >7 days return `None` for growth_rate.

**A2**: Dashboard summary API (`GET /api/dashboard/summary`) does NOT call `list_all()`. Status counts (total, success, failed, in_progress) use a single SQL aggregate query with `COUNT(*)` and `CASE WHEN`. The `item_id_to_repo_id` mapping for recent tasks uses a batch `WHERE id IN (...)` query. The response includes new fields: `sync_success_rate: f64` (0.0 when total=0), `avg_sync_duration_secs: Option<f64>`, and `sync_frequency: Option<f64>`.

**A3**: Storage stats cache upsert uses `INSERT OR REPLACE INTO storage_stats_cache (id, ...) VALUES (1, ...)` instead of `UPDATE ... WHERE id = 1`. When the id=1 row is missing (simulating deletion), calling `upsert()` followed by `get_latest()` returns the cached data, not `None`.

**A4**: On server startup, `spawn_snapshot_task` checks if a global snapshot (dock_id IS NULL) exists for today's date (re-computed after the 30-second delay). If missing, it collects a snapshot immediately. The check uses a new `has_snapshot_for_date(date)` method on `StorageSnapshotRepository`.

**A5**: `count_files_and_size_unbounded` returns `(u64, u64, u64)` — file count, total size, and error count. Walkdir errors are counted and logged at warning level with path and error message. All call sites in `snapshot.rs`, `stats.rs`, and `task_manager.rs` are updated. The bounded `count_files_and_size` returns `(u64, u64, bool, u64)` — (count, size, truncated, error_count).

**A6**: `get_storage_breakdown_by_repo` with a `dock_id` filter uses `LEFT JOIN sync_items si ON si.repo_id = r.id AND si.dock_id = ?` (filter in JOIN condition). Repositories with no sync_items in the specified dock are included with zero storage values (COALESCE to 0).

**A7**: `collect_stats_cache` performs a fresh on-disk scan of all dock paths using `spawn_blocking` and `JoinSet` for parallelism, instead of reusing the last daily snapshot's `dock_path_size`. If a scan fails or returns 0 unexpectedly, it falls back to the last snapshot's value and logs a warning. The `data_source` field remains `"snapshot"`.

**A8**: A new database migration creates indexes: `idx_sync_items_dock_id` on `sync_items(dock_id)`, `idx_sync_items_repo_id` on `sync_items(repo_id)`, `idx_sync_items_dock_type` on `sync_items(dock_id, item_type)`, `idx_sync_items_last_status` on `sync_items(last_status)`, and `idx_sync_tasks_started_at` on `sync_tasks(started_at)`.

**A9**: The `limit` parameter in `get_storage_top_repos` accepts any valid u32, clamped to 0-1000. `limit=5` returns 5 items. `limit=0` returns empty list. Parse errors return BadRequest. No silent fallback to 10.

**A10**: Storage overview API (`GET /api/storage/overview`) response includes `days_until_full: Option<u64>`. Computed as `min(disk_available_bytes / daily_avg_growth, 36500)` when avg_growth > 0, available > 0, and >=2 trend data points exist. Uses `dock_path_size` from trend data (per 1A-1 fix). Otherwise returns `None`.

**A11**: Anomaly detection threshold is configurable via `Settings.anomaly_threshold_percent` (default 10.0). The trend API reads this from `state.settings.read().unwrap()`. Settings API (`GET/PUT /api/settings`) includes this field. Update handler validates `> 0.0`.

**A12**: `cargo build --release -p repoharbor-server` compiles without errors. `cargo test` passes all existing and new tests. `cargo clippy -- -D warnings` passes. `cargo fmt --check` passes.

# Constraints and invariants

- SQLite backend (SeaORM) — all SQL must be SQLite-compatible
- Existing API response structs can only have fields ADDED, not removed (frontend compatibility)
- `data_source` string values (`"db"`, `"fallback"`, `"snapshot"`, `"empty"`) must not change (frontend depends on them)
- Migration must be forward-only (no down migration needed for indexes)
- New `DashboardSummary` fields must be optional or have sensible defaults so old frontends don't break
- `count_files_and_size` (bounded version) signature change is acceptable
- Commit messages must follow `<type>(<scope>): <subject>` format, English only
- Code must pass `cargo fmt --check && cargo clippy -- -D warnings`
- `collect_stats_cache` and `collect_snapshot` may run concurrently; SQLite WAL mode handles write serialization
- `days_until_full` capped at 36500 days (100 years) to avoid meaningless large numbers
- `sync_success_rate` returns 0.0 when total=0 (not None) to keep field type as f64
- Anomaly threshold semantics change from "total growth %" to "daily growth %" after 1A-11 normalization

# Decisions

- **D1**: For 1A-1, use `dock_path_size` as the authoritative total. `sync_items_size` stored separately but not summed.
- **D2**: For 1A-2, add `count_by_status()` using single aggregate SQL with CASE WHEN (not GROUP BY, since in_progress uses current_state not last_status). Replace item_id_to_repo_id mapping with batch WHERE IN query.
- **D3**: For 1A-3, use INSERT OR REPLACE. Migration already seeds id=1, but this provides robustness.
- **D4**: For 1A-4, add `has_snapshot_for_date(date)` to trait. Re-compute date after 30s delay. Check global snapshot (dock_id IS NULL).
- **D5**: For 1A-5, use `paths::resolve_dest_path` for each item. Skip orphans. Use spawn_blocking. No transaction needed (individual updates).
- **D6**: For 1A-6, return (u64, u64, u64) from unbounded, (u64, u64, bool, u64) from bounded. Log each error with path.
- **D7**: For 1A-8, fresh disk scan with JoinSet parallelism. Fall back to last snapshot value on failure.
- **D8**: For 1A-11, relax gap check from 36h to 7 days. Divide by days_between. Threshold becomes "daily growth %" semantics.
- **D9**: For 1C-1, add field to Settings in models.rs. Update from_map, Default, SettingsResponse, UpdateSettingsBody, update_settings. Validate > 0.0.
- **D10**: For 1B-2, daily_avg_growth = (trend[last].dock_path_size - trend[0].dock_path_size) / days_between. Cap at 36500. Need >=2 data points.
- **D11**: For 1B-3, add avg_duration_since and count_tasks_since to SyncTaskRepository trait. Use julianday() for SQL-level duration calculation. Exclude interrupted tasks. sync_frequency denominator = min(7, actual_days).

# Open questions

- CONFIRMED: Track 1 backend data pipeline fix — 13 data correctness fixes (1A-1 through 1A-13), 3 new metrics (1B-1 through 1B-3), 2 anomaly detection improvements (1C-1, 1C-2). File scope covers 12 existing Rust files + 1 new migration. All fixes are backend-only with no frontend changes. Acceptance criteria A1-A12 define the verification targets. User confirmed on 2026-09-20.

# Verification expectations

- `cargo build --release -p repoharbor-server` — must compile without errors
- `cargo test` — all existing and new tests pass
- `cargo clippy -- -D warnings` — no warnings
- `cargo fmt --check` — properly formatted
- New unit tests for: count_by_status SQL, upsert on missing row, growth rate normalization with multi-day gaps, limit clamping, days_until_full calculation with edge cases, anomaly threshold from settings
