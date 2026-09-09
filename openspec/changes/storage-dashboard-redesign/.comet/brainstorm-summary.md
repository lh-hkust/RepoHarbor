# Brainstorm Summary — storage-dashboard-redesign

## Date: 2026-09-09
## Revised: 2026-09-09 (after subagent cross-review)

## Design Decisions

### 1. Snapshot Collection Trigger — Separate tokio interval task (midnight-aligned)

Spawn a new tokio task in `main.rs` (alongside the existing 60s scheduler task).

**Timing**: Midnight-aligned — compute next midnight timestamp, `tokio::time::sleep_until(next_midnight)`, then `tokio::time::interval(Duration::from_secs(86400))` for subsequent ticks. Prevents interval drift over weeks.

**Startup behavior**: On startup, query `storage_snapshots` table. If empty, collect one immediately after 30s delay (let server bind). If snapshots exist, wait for next midnight tick.

**Shutdown**: Use `tokio::select!` with shutdown signal for graceful shutdown during wait between ticks.

### 2. Non-blocking Snapshot Flag (replaces scheduler pause/resume)

**Critical fix from subagent review**: Do NOT mutate `scheduler_enabled` during snapshot collection. Instead:

- Add `snapshot_in_progress: Arc<AtomicBool>` to `AppState`
- Snapshot task sets `snapshot_in_progress = true` before collection, `false` after
- `scheduler_tick()` checks BOTH `scheduler_enabled` AND `!snapshot_in_progress` before processing sync items
- This eliminates the TOCTOU race condition where user toggles scheduler during snapshot

**Task wait with timeout**: Wait for `task_manager.running_count() == 0` with 5-minute timeout. If timeout expires, log warning and proceed with collection anyway (snapshot is point-in-time approximation).

**Shutdown during traversal**: Check `shutdown_flag` periodically during filesystem traversal. Wrap DB write in a transaction — insert snapshot record only after traversal is complete and all data is aggregated.

**Snapshot mutex**: The `snapshot_in_progress` flag also prevents concurrent collection (startup + interval overlap).

### 3. Tab Layout — Reordered + Progressive Loading

**Tab order**: Overview → Ranking → Trend → Platform
- Overview = current state (what)
- Ranking = actionable insight (which repos to clean up)
- Trend = temporal context (how it changed)
- Platform = demographic breakdown (nice-to-know)

**Tab pattern**: Follow existing SettingsView pattern (`useState<Tab>` + button elements + conditional rendering).

**Visual focus on Overview**: Split into two zones:
- **Top zone (above the fold)**: DonutChart (disk usage) + 3 key stat cards (total size, dock count, file count)
- **Bottom zone (scroll)**: Dock cards grid + cache section

**Loading strategy**: Progressive loading with prefetch (NOT lazy loading):
- Fetch Overview data immediately (blocking render)
- Prefetch Ranking + Trend + Platform data in background after Overview renders
- Show cached data instantly when switching tabs, with subtle "refreshing" indicator if stale

**Tab icons**: Add icons above text labels for scanability.

### 4. Chart Components — All recharts + Okabe-Ito palette

**Critical fix from subagent review**: Migrate ALL charts to recharts for visual consistency.

| Chart | recharts Type | Rationale |
|-------|--------------|-----------|
| Disk usage % | PieChart (donut via `innerRadius`) | Migrate from hand-written SVG for consistency |
| Platform distribution | BarChart (horizontal) | Better than pie for 4+ categories |
| Storage trend | AreaChart | Conveys volume/cumulative quantity better than line |

**Remove hand-written DonutChart**: Migrate to recharts `PieChart` with `innerRadius`. Eliminates dual maintenance, ensures consistent theming/tooltips/responsive behavior.

**Color palette**: Use Okabe-Ito color-blind safe palette (NOT the originally proposed blue/green/orange/purple):
- Light theme: `#E69F00, #56B4E9, #009E73, #F0E442, #0072B2, #D55E00, #CC79A7, #000000`
- Dark theme: brighter variants for contrast
- Map to CSS variables `--chart-color-1` through `--chart-color-8`
- `useChartTheme()` hook reads CSS variables and returns color array

**ResponsiveContainer**: Always wrap in container with explicit height (e.g., `<div style={{ height: 300 }}>`) to prevent 0px render bug.

**Accessibility**: Add `role="img"` and `aria-label` to chart containers.

**Tooltip formatter**: Use shared `formatBytes()` for all storage values in chart tooltips.

### 5. Platform Detection — New platform.rs module

Create `crates/core/src/platform.rs` with `detect_platform(url: &str) -> String`:

- HTTPS: `https://github.com/user/repo.git` → `github`
- SSH: `git@github.com:user/repo.git` → `github`
- SSH with port: `ssh://git@github.com:22/user/repo.git` → `github`
- HTTPS with port: `https://github.com:443/user/repo.git` → `github`
- No `.git` suffix: `https://github.com/user/repo` → `github`
- Trailing slash: `https://github.com/user/repo/` → `github`
- Known hosts: `github.com` → `github`, `gitee.com` → `gitee`, `gitlab.com` → `gitlab`
- Unknown hosts → `unknown`
- Use URL parser to extract host, strip port, match against known-hosts map
- Unit tested with all edge cases

### 6. Growth Rate — Staleness Detection + f64 Cast

- No previous day snapshot → `growth_rate: null`, `anomaly: false`, `anomaly_type: null`
- Previous snapshot >36h old (stale) → `growth_rate: null`, `anomaly: false`, `anomaly_type: null` (don't compute daily growth from stale data)
- Previous snapshot exists but `total_size == 0` → `growth_rate: null` (avoid division by zero)
- Normal case: `growth_rate = ((today as f64 - yesterday as f64) / yesterday as f64) * 100.0` (cast to f64 before division)
- Anomaly when `|growth_rate| > 10%`: `anomaly: true`, `anomaly_type: "growth"` or `"shrink"`
- Frontend displays '—' for null growth rate

### 7. Drill-down Reuse

- Existing `GET /api/stats/storage-analysis?group_by=repository&dock_id=<id>` for repository drill-down
- Existing `GET /api/stats/storage-analysis?group_by=dock_repository&dock_id=<id>` for dock+repository detail
- No new drill-down API needed

### 8. Ranking Tab Enhancements

- Search by repo name (text input)
- Filter by platform (dropdown)
- Sort by: storage size (default), growth rate, file count
- Top 10/20/50 selector
- Compact toolbar row above ranking list

### 9. Trend Tab Range Selector

- Time range options: 7d / 30d / 90d / All
- Default: 30d
- Anomaly points highlighted on area chart

## Open Questions
None — all design decisions resolved after subagent cross-review.
