# Project Roadmap

## Completed Features

### Core Sync Engine (Phase 1)

Dock/repository/sync item/sync task domain model, git clone/pull, preview-then-confirm sync, mirror mode, config import/export.

### Extended Sync (Phase 2)

GitHub Releases sync, glob exclusion rules, per-item proxy, artifact filtering (platform/format/version), local path override, cross-dock sync item moves, release validation and protection.

### Operations (Phase 3)

Settings management UI (four tabs), sync task history, anomaly detection, multi-language interface, font size options, drag-and-drop repository to dock, interaction zone management, sync scheduler, enhanced task history, log cleanup, first-run wizard, async task manager.

### UX Quick Wins (Phase 3.1)

Release OS/architecture multi-select UI, path selector, non-empty directory warning, naming strategy validation, dock deletion cascade strategy.

### Storage Statistics Dashboard (Phase 3.2)

Storage overview (disk usage donut chart, dock/repository/file statistics cards, dock cards with path size mismatch warnings, cache directory cards), repository ranking (search/platform filter/sorting/quantity limit/pagination), storage trends (AreaChart dual-series area chart, Okabe-Ito colorblind-safe palette, anomaly point markers, time range selection, growth rate calculation), platform analysis (BarChart bar chart, platform table, click to expand repository list), storage snapshot trigger, dark/light theme adaptation, English/Chinese internationalization, accessibility (role/aria-label), recharts chart library integration, useContainerWidth adaptive width hook.

### Repository List UX Redesign (Phase 3.3)

Five-column aggregated table (platform badge, name, owner, sync item count, dock name, aggregated status, size), hover action buttons (sync/stop, pause/resume, delete), click hot zones (repository name → drawer, status → popup, size → popup), delete confirmation dialog with cascade impact preview, `GET /api/repositories/:id/delete-preview` endpoint, `DELETE /api/repositories/:id` cascade delete (sync_items, sync_tasks, dock_repository, local files with `?delete_files=true`), `GET /api/repositories` aggregated fields (`sync_item_count`, `dock_names`, `aggregated_status`, `has_dirty_items`), SyncItem `paused` field and scheduler skip logic.

### Sync Item Management Experience (Phase 3.4)

Branch dropdown with Autocomplete freeSolo in AddSyncItemModal (fetches branches via `GET /api/repositories/:id/branches`, supports manual entry when fetch fails), collapsible filter toolbar in SyncItemListView (toggle button with `aria-expanded`/`aria-controls`, search always visible when >10 items), relative time display in SyncItemRow (formatRelativeTime with minute/hour/day/week degradation chain + Tooltip with absolute date), responsive RepositoryView drawer (breakpoint-based width: xs 100%, sm 560, md 600, lg 640), removed auto-select first repo on page load (ConfigContext), `last_commit_date` and `latest_release_date` fields on SyncItem (sourced from repo `pushed_at`), `list_branches` endpoint with error logging, 9 new i18n keys (EN + ZH).

### Fleet Management (Collections, Phase 1)

Fleets (`collections` in code): nested, many-to-many repository groups that are pure metadata — no fleet operation moves a file, touches a sync item or triggers a sync. A collapsible fleet panel on the repositories page (filter-first), a `/collections` fleet center with a metrics bar (members direct and recursive, storage, sync health in five buckets, last sync) and a member grid with the batch toolbar, drag-and-drop tagging of single or multi-selected repository rows onto fleet tree nodes, an "Add to fleet" picker with search and instant create, fleet chips in the repository drawer, a URL-persistent fleet filter (`collection=<id>`, sub-fleets included by default), remove-only membership semantics with an optional "Ask every time" confirmation, a repository delete confirmation that names the fleets the deletion releases, the `/api/collections` API with fleet stats and seven error codes, and three fleet settings (`collection_removal_behavior`, `collection_panel_visible`, `collection_filter_recursive`).

## Active Optimization Items

| Priority | ID | Item | Status | Notes |
|----------|----|------|--------|-------|
| **P1** | FF-1 | Feature flag system — Settings fields + backend conditional startup | Planned | Runtime toggle for Level 2 features; see [product decisions summary](../explanation/product-decisions.md) |
| **P1** | FF-2 | PlatformRegistry consistency fix | Planned | Replace `create_platform()` calls with registry; prerequisite for platform-level toggles |
| **P1** | FF-3 | Frontend lazy loading + route gating | Planned | `React.lazy()` for heavy views; `FeatureRoute` wrapper for disabled features |
| **P2** | C2b | Release asset naming pattern matching — LLM fallback | Blocked by Phase 4 | Depends on Phase 4 (LLM Intelligence) completion |
| **P2** | CL-1b | Collections Phase 1b — fleet list in storage statistics, dashboard fleet-health card, fleet center header quick actions, "Add to fleet" action on the add-repository toast, `g f` shortcut | Planned | Registered candidates of the fleet stage, evaluated after Phase 1; none of them is implemented yet |
| **P2** | CL-2 | Collections Phase 2 — buoys (automatic tags) | Planned | Suggestion-style AI topic tags adopted in batches; they never rewrite a fleet. Design exists, implementation not started |
| **P2** | SD-1 | Storage dashboard activity feed tab | Pending proposal | Add Activity Tab, real-time display of push/pull/GC events, reuse SSE pattern |
| **P2** | SD-2 | Sidebar responsive collapse and mobile adaptation | Pending proposal | Replace fixed 240px sidebar with responsive, auto-collapse on narrow screens |
| **P2** | SD-3 | Local web font packaging | Pending proposal | Package Inter + Geist Mono woff2 fonts, maintain offline availability |
| **P2** | SD-4 | Storage quota alert dashboard integration | Pending proposal | Reuse QuotaTracker infrastructure, display per-dock quota status on dashboard |
| **P2** | SD-5 | Storage snapshot comparison view | Pending proposal | Select two historical snapshot dates, display per-dock storage changes |

## Future Plans

| Phase | Name | Key Features |
|-------|------|-------------|
| 4 | Intelligence | LLM-assisted safety checks (batch deletion, protocol changes, suspicious artifacts) |
| 5 | Desktop App | Tauri 2 wrapper, native desktop experience |
| 6 | Browser Extension | One-click mirror from GitHub pages |
