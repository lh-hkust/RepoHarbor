# RepoHarbor

[中文文档](README.zh-CN.md)

RepoHarbor is a cross-platform, low-memory tool for mirroring GitHub repositories, repository subdirectories, and GitHub Releases artifacts into local folder trees.

It uses the operating system's existing `git` executable and credentials — it stores no accounts or tokens.

## Why "RepoHarbor"?

GitHub is the ocean of repositories. RepoHarbor is your local harbor where they dock.

| Metaphor | Feature |
|----------|---------|
| **Harbor** | Your local storage — repos travel from the GitHub ocean and dock at your harbor |
| **Docks** (渡口) | Group-level harbors — each dock has its own root path and naming strategy for organizing repos |
| **Cargo inspection** (验货) | Preview-then-confirm — every sync shows file-level changes before a single file is written |
| **Harbor log** (港口日志) | Sync tasks — every sync operation is recorded with status, file counts, and error classification |
| **Customs check** (海关查验) | LLM smart agent — optional pre-sync analysis detects mass deletions, license changes, and suspicious artifacts |
| **Tides** (潮汐) | Scheduling — repos sync on a rhythm you set, like tides arriving on schedule |

## Features

### Domain Model (v2 Redesign)

RepoHarbor uses a **Dock-based** domain model:

- **Dock (渡口):** A local harbor with a root path and naming strategy. Repositories are organized into docks.
- **GitRepository:** A parsed GitHub repository (owner/repo) that can be shared across multiple docks.
- **SyncItem:** A sync configuration linking a repository to a dock, with branch, mirror mode, proxy, exclude patterns, and release filter.
- **SyncTask:** A run record for each sync operation, with file counts and status.

### Feature List

- **Dock-based organization:** Create multiple docks with independent root paths and naming strategies (e.g., `{owner}/{repo}`, `{type}/{owner}/{repo}`).
- **Repository management:** Add GitHub repositories by URL; repos are deduplicated and can belong to multiple docks.
- **Three-column UI:** Dock list | Repository list | Sync item panel with task history.
- **Auto-created sync items:** Adding a repo to a dock auto-creates a default sync item (repo type, main branch).
- **Per-item mirror mode:** File-by-file preview before every write; mirror mode deletes files not in source.
- **Manual synchronization:** One-click "Sync Now" per sync item with preview-then-execute flow.
- **Sync item move:** Move items between docks with a choice of "item-only" (move config) or "with files" (relocate local files).
- **Dock editing with file migration:** Edit a dock's `root_path` or `naming_strategy` with preview-then-confirm flow; shows affected items with old/new paths, file counts, and sizes; path overlap detection prevents unsafe migrations; "Move files" option migrates existing files to new paths, "Don't move" leaves them as orphans; migration lock prevents sync tasks from starting during migration; `dock_snapshot` stored on sync tasks for historical traceability.
- **GitHub Releases sync:** Download release assets with platform and format filtering.
- **Release filter:** Per-item rules for platforms (win/linux/macos), formats (exe/msi/dmg/zip/tar.gz/rpm/deb), and version retention.
- **Glob-pattern exclude rules:** Exclude files matching patterns like `*.tmp`, `.git/*`, `node_modules`.
- **Per-item HTTP proxy:** Route individual sync items through a proxy without affecting others.
- **Local path override:** Custom destination path per sync item, bypassing the dock's naming strategy.
- **Config import/export:** v3 configs auto-migrated to v4+; `llm_api_key` always excluded from exports; release items export cleanly (no branch/source_path).
- **Settings management:** Four-tab settings UI — **Program** (proxy, cache TTL, pause timeout, git path), **Docks** (dock CRUD), **Appearance** (theme, language, font size), **Advanced** (LLM config, import/export).
- **Multi-language UI:** English and Chinese (中文) with language preference persisted to database.
- **Adjustable font size:** Small / Medium / Large font options via CSS variable overrides, persisted to database.
- **Drag-and-drop repos:** Drag a repository row from the table to a dock in the sidebar to batch-move all its sync items.
- **Interaction zone management:** Drawer backdrop click-to-close, ESC key closes all modals and drawers, outside-click closes popup menus.
- **Legacy API support:** Backward-compatible endpoints for root directories, folder groups, and destinations.
- **Exception detection:** Mass deletion (>50% files), license type change, and source unavailable detection with pause-and-force-sync flow.
- **Sync scheduler:** Background scheduler with 60-second polling cycle; per-item frequency (`1d`, `12h`, `30m`, `1h30m`); toggle on/off with persistent state; minimum interval 1 minute; **dock-level scheduler toggle** to independently pause all scheduled syncs per dock.
- **Enhanced task history:** Filter by status, error category, date range; sort by started time, status, or repository name; pagination; duration column (finished_at − started_at); error category badges.
- **Log cleanup:** Dual-strategy cleanup — by retention days (default 30) and by retention count (default 1000); manual trigger via UI or API.
- **Error categorization:** Sync errors classified into network, auth, not_found, git_error, api_rate_limit, unknown — stored per task and filterable.
- **Setup wizard:** 4-step first-run guide (Welcome → Storage Path → Create Dock → Get Started); auto-appears on fresh databases.
- **Persistent light/dark theme:** Theme preference persisted in database.
- **Async task manager:** Non-blocking sync operations with `Arc<Semaphore>` concurrency control (max 4 concurrent tasks); SSE (Server-Sent Events) real-time progress streaming; task cancellation via `CancellationToken`; orphaned task cleanup on server restart; scheduler integration for automatic scheduled syncs.
- **Release checksum protection:** SHA256 checksum verification for GitHub Release assets; detects file content changes between syncs; user decision modal (overwrite / keep existing / skip mismatched); temporary file download before applying changes; `scheduled_checksum_action` setting for automated scheduler-driven syncs (default: `skip_mismatched`); `checksum_protection` flag per release filter (default: enabled); `checksum_mismatches` array in SSE `task_completed` events.
- **Release sync cleanup confirmation:** Two-phase release sync flow (preview → confirm → execute); file-level diff showing files to download, delete, and unchanged; secondary confirmation required when deleting >50 files or >1GB; checksum protection upper-bound notice when deletions may be fewer than listed; `.repoharbor-manifest.json` excluded from deletion; file size comparison detects content changes without re-downloading; bypasses preview for checksum-mismatch re-sync.

## Safety

Synchronizing never starts without a preview. Mirror mode may remove files from a destination when they do not exist in the source; disabling mirror mode preserves local extra files.

`.git`, `.DS_Store`, and `node_modules` are never changed by synchronization. Deleting a dock removes its configuration; you may separately opt in to delete the affected managed files. RepoHarbor never deletes unrelated local files.

---

# For Users

## Download and Install

### System Requirements

| Requirement | Details |
|-------------|---------|
| **OS** | Windows 10+ (64-bit), Linux (x64/arm64), or macOS (x64/arm64) |
| **Git** | Must be installed and available on `PATH` |
| **Network** | Internet access to `github.com` |
| **Disk** | ~20MB for the application + space for mirrored repos |

### Quick Install

1. Go to the [Releases page](../../releases) (or run `scripts/build-release.ps1` / `scripts/build-release.sh` to build locally).
2. Download the artifact for your platform:

   **Windows (three variants):**
   - `repoharbor-v0.2.0-windows-x64-setup.exe` — Installer with shortcuts, protocol association, and autostart
   - `repoharbor-v0.2.0-windows-x64-portable.exe` — Single executable, just double-click to run
   - `repoharbor-v0.2.0-windows-x64-portable.zip` — ZIP archive with launcher script

   **Linux (two variants):**
   - `repoharbor-v0.2.0-linux-x64.tar.gz` — Archive with binary, launcher, and .desktop file
   - `repoharbor-v0.2.0-linux-x64-portable.zip` — ZIP archive with binary and launcher

3. **Windows installer:** Run the setup exe and follow the wizard.
   **Windows portable:** Extract ZIP and run `start.bat`, or just run the portable `.exe`.
   **Linux:** Extract the archive and run `./start.sh`.

4. Open `http://localhost:8080` in your browser.

> **Private repositories:** Ensure Git can already authenticate on your machine (SSH keys or credential helper). RepoHarbor does not store any tokens.

## Basic Usage

### Step 1: Create a Dock

Click **+ 渡口** in the toolbar. Enter a name, root path (e.g., `D:\mirrors`), and naming strategy (default: `{owner}/{repo}`). The naming strategy determines the subfolder structure within the dock's root path.

### Step 2: Add a Repository

Select a dock in the left column, then click **+ 仓库**. Paste a GitHub URL (e.g., `https://github.com/octocat/Hello-World`). The repository is parsed (owner/repo) and added to the selected dock. A default sync item is auto-created.

### Step 3: Sync

Select a repository in the middle column to see its sync items in the right panel. Click **Sync Now** on a sync item to trigger a sync:

1. RepoHarbor fetches the source (git clone/pull to cache).
2. Compares source and destination trees.
3. If no exceptions, executes the sync automatically.
4. If exceptions detected (mass deletion, license change), the sync pauses with a toast notification.

### Step 4: Mirror Mode (Optional)

Update a sync item via API (`PATCH /api/sync-items/:id` with `mirror: true`) to enable mirror mode. In mirror mode, files that no longer exist in the source are **deleted** from the destination.

### Step 5: GitHub Releases (Optional)

Create a release-type sync item (`POST /api/sync-items` with `item_type: "release"`) to download GitHub Release assets. Configure release filter via API (`PATCH /api/sync-items/:id` with `release_filter`).

### Step 6: Settings

Click **Settings** in the toolbar to open the four-tab settings page:

- **Program:** Default proxy, cache TTL, pause timeout, git executable path.
- **Docks:** Create, edit, and delete docks with root path and naming strategy.
- **Appearance:** Theme (system/light/dark), UI language (English/中文), font size (small/medium/large). Each saved independently and persisted to database.
- **Advanced:** LLM API key, model, endpoint, API format. Full configuration import/export.

## Configuration

### Settings (via Web UI)

| Setting | Default | Description |
|---------|---------|-------------|
| `default_proxy` | none | HTTP proxy for git operations (e.g., `http://127.0.0.1:7890`) |
| `cache_ttl_days` | 7 | Cache retention period in days |
| `pause_timeout_hours` | 24 | Hours before a paused sync auto-expires |
| `git_path` | none | Custom git executable path (uses `PATH` if unset) |
| `theme` | system | `light` or `dark` |
| `language` | en | UI language: `en` (English) or `zh` (Chinese) |
| `font_size` | medium | `small`, `medium`, or `large` |
| `scheduler_enabled` | true | Whether the sync scheduler is active |
| `log_retention_days` | 30 | Auto-delete sync tasks older than this many days |
| `log_retention_count` | 1000 | Keep at most this many sync task records |
| `llm_api_key` | none | API key for LLM safety checks (never exported) |
| `llm_model` | none | LLM model identifier |
| `scheduled_checksum_action` | skip_mismatched | Default checksum mismatch action for scheduled release syncs: `overwrite`, `keep_existing`, or `skip_mismatched` |

### Data Locations

| Platform | Database | Cache |
|----------|----------|-------|
| **Windows** | `%APPDATA%\repoharbor\repoharbor.db` | `%APPDATA%\repoharbor\cache\` |
| **macOS** | `~/Library/Application Support/repoharbor/repoharbor.db` | `~/Library/Application Support/repoharbor/cache/` |
| **Linux** | `~/.local/share/repoharbor/repoharbor.db` | `~/.local/share/repoharbor/cache/` |

### Config Import/Export

- **Import:** Click **Import Config** and paste a v3 or v4 JSON config. v3 configs are automatically migrated to v4.
- **Export:** Click **Export Config** to download the current configuration as JSON. **`llm_api_key` is always excluded** from exports for security.

---

# For Developers

## Build from Source

### Prerequisites

- **Rust** 1.75+ (with `cargo`)
- **Node.js** 18+ (with `npm`)
- **Git** — installed and on `PATH`

### Manual Build

```bash
# 1. Build the frontend (outputs to frontend/dist/)
cd frontend
npm install
npm run build
cd ..

# 2. Build the server (embeds the frontend via rust-embed)
cargo build --release -p repoharbor-server

# 3. Run the server (default port 8080)
cargo run --release -p repoharbor-server

# Or specify a custom port:
cargo run --release -p repoharbor-server -- --port 3000
```

### Build Release Package

Use the build scripts to create distributable artifacts for end users:

```bash
# Windows (PowerShell) — produces 3 artifacts:
#   1. portable exe (renamed binary)
#   2. portable zip (binary + start.bat + README.txt)
#   3. setup exe (Inno Setup installer, if ISCC.exe is available)
.\scripts\build-release.ps1

# Linux (Bash) — produces 2 artifacts:
#   1. .tar.gz archive (binary + start.sh + .desktop + README.txt)
#   2. portable zip (binary + start.sh + README.txt)
chmod +x scripts/build-release.sh
./scripts/build-release.sh

# Custom version and port:
.\scripts\build-release.ps1 -Version "0.2.0" -Port 3000
./scripts/build-release.sh --version 0.2.0 --port 3000

# Skip Inno Setup installer (Windows):
.\scripts\build-release.ps1 -SkipInstaller
```

Artifacts are output to `dist/` with naming convention:
`repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}`

**Windows prerequisites for installer:**
- [Inno Setup 6](https://jrsoftware.org/isdl.php) — required for `setup.exe` (optional, script skips if not found)

**Linux prerequisites for ZIP:**
- `zip` command or Python 3 (one of them must be available)

### Development Mode

For frontend development with hot reload:

```bash
# Terminal 1: Start the Rust API server
cargo run -p repoharbor-server

# Terminal 2: Start Vite dev server (proxies API calls to :8080)
cd frontend
npm run dev
```

Open the Vite dev URL (typically `http://localhost:5173`) for live UI editing.

### Run Tests

```bash
# All Rust unit tests
cargo test

# Frontend type check
cd frontend && npx tsc --noEmit
```

## Tech Stack

- **Backend:** Rust (Axum web server, SQLite via sqlx, system git CLI)
- **Frontend:** React 18, TypeScript, Vite
- **Architecture:** 3-crate Cargo workspace (`core` / `server` / `desktop`) with shared frontend
- **Memory:** Target 15-25MB RSS for the server process
- **Platform:** Windows, Linux, macOS

## Project Layout

```
crates/
  core/       Sync engine, git operations, config, database, scheduler, logging
  server/     Axum HTTP server, embedded frontend, API routes
  desktop/    Tauri 2 wrapper (Phase 5)
frontend/     React interface (shared by server and desktop)
scripts/     Build scripts for release packaging
docs/         Architecture decisions and configuration contract
```

## API Reference

All endpoints are prefixed with `/api`. Responses are JSON. Errors return `{ "error": "...", "category": "..." }` with appropriate HTTP status codes.

### Docks

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/docks` | List all docks |
| `POST` | `/api/docks` | Create a dock (body: `{ "name": "...", "root_path": "...", "naming_strategy": "{owner}/{repo}", "scheduler_enabled": true }`) |
| `GET` | `/api/docks/:id` | Get dock details |
| `PATCH` | `/api/docks/:id` | Update dock (name, root_path, naming_strategy, default_proxy, default_sync_frequency, scheduler_enabled, move_files). When root_path or naming_strategy changes, triggers file migration preview-then-confirm flow. Setting `scheduler_enabled: false` cancels running sync tasks for that dock. |
| `POST` | `/api/docks/:id/edit-preview` | Preview dock edit changes (body: `{ "root_path": "...", "naming_strategy": "..." }`). Returns affected items with old/new paths, file counts, sizes, and truncated flag. |
| `DELETE` | `/api/docks/:id` | Delete dock |
| `POST` | `/api/docks/:id/repositories` | Add repo to dock (body: `{ "repo_id": "...", "create_default_sync_items": true }`) |
| `DELETE` | `/api/docks/:id/repositories/:repo_id` | Remove repo from dock |

### Repositories

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/repositories` | List all repos (optional: `?dock_id=...`) |
| `POST` | `/api/repositories` | Create repo from URL (body: `{ "url": "https://github.com/owner/repo" }`) |
| `GET` | `/api/repositories/:id` | Get repo details |
| `DELETE` | `/api/repositories/:id` | Delete repo |

### Sync Items

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/sync-items` | Create sync item (body: `{ "repo_id", "dock_id", "item_type", "branch", "source_path" }`) |
| `GET` | `/api/sync-items` | List items (query: `?dock_id=&repo_id=&status=`) |
| `GET` | `/api/sync-items/:id` | Get item details |
| `PATCH` | `/api/sync-items/:id` | Update item (mirror, proxy, exclude_patterns, branch, release_filter, local_path_override, sync_frequency) |
| `DELETE` | `/api/sync-items/:id` | Delete item |
| `POST` | `/api/sync-items/:id/move` | Move item to another dock (body: `{ "target_dock_id", "move_files": bool }`) |

### Sync Tasks

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/sync-tasks` | List all sync tasks (optional: `?limit=20&offset=0` for pagination) |
| `GET` | `/api/sync-tasks?item_id=...` | List sync task history for an item |
| `GET` | `/api/sync-tasks?status=...&error_category=...&date_from=...&date_to=...&sort=...&page=...&per_page=...` | Filtered/paginated task list |
| `POST` | `/api/logs/cleanup` | Delete old tasks per retention policy |
| `GET` | `/api/logs/stats` | Get task log statistics (total, by status, by error category) |

### Scheduler

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/scheduler/status` | Get scheduler status (enabled, scheduled item count, per-dock scheduler states) |
| `POST` | `/api/scheduler/toggle` | Enable/disable scheduler (body: `{ "enabled": bool }`) |

### Sync Operations (Async)

Sync operations are asynchronous. Preview and execute return HTTP 202 with a task ID. Progress is streamed via SSE.

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/sync/preview` | Start preview task(s) (body: `{ "item_ids": ["..."] }`). Returns 202 with `[{ task_id, sync_item_id }]`. |
| `POST` | `/api/sync/execute` | Start execute task from preview result (body: `{ "preview_id": "..." }`, optional query: `?checksum_action=overwrite|keep_existing|skip_mismatched`). Returns 202 with `{ task_id, status }`. |
| `POST` | `/api/releases/sync` | Start release sync task (body: `{ "item_id": "...", "checksum_action": "overwrite|keep_existing|skip_mismatched" }`). Returns 202 with `{ task_id, status }`. |
| `POST` | `/api/tasks/:id/cancel` | Cancel a running task. Returns 200 with `{ status: "cancel_requested" }`. Returns 404 if task not found or already completed. |
| `GET` | `/api/tasks/:id/events` | SSE stream for task events (`text/event-stream`). Emits `phase_change` and `task_completed` events with 30s heartbeat. Returns 404 if task not found. |

**Task Event Types (SSE):**
- `phase_change`: `{ task_id, phase, current, total }` — progress update (e.g., `phase: "clone"`, `current: 0`, `total: 1`)
- `task_completed`: `{ task_id, status, duration_secs, checksum_mismatches, ... }` — final result (status: `success`/`failed`/`cancelled`). `checksum_mismatches` is `null` when no mismatches, or an array of `{ path, old_checksum, new_checksum }` when release asset checksums have changed.

**Concurrency:** Maximum 4 concurrent tasks. Excess tasks are queued with `current_state: "queued"`.

**409 Conflict:** Attempting to sync an item that is already syncing returns 409 with `{ "error": "正在同步中", "category": "conflict" }`. Attempting to sync while a dock migration is in progress also returns 409 with `{ "error": "Dock migration in progress", "category": "conflict" }`.

### GitHub Releases

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/releases/list?owner=...&repo=...` | List recent releases from a GitHub repo |
| `POST` | `/api/releases/preview` | Preview release sync changes (body: `{ "item_id": "..." }`). Returns 202 with `{ task_id, status }`. SSE `task_completed` event includes `preview` with file-level diff (to_download, to_delete, unchanged). |
| `POST` | `/api/releases/sync` | Execute release sync (body: `{ "item_id": "...", "preview_id": "...", "checksum_action": "overwrite|keep_existing|skip_mismatched" }`). If `preview_id` is provided, uses cached preview data; otherwise syncs directly. Returns 202 with `{ task_id, status }`. |
| `POST` | `/api/releases/classify` | Classify release assets by platform/architecture (body: `{ "owner": "...", "repo": "...", "proxy": "..." }`). Returns `{ "assets": [{ "name": "...", "os": "windows|null", "arch": "x64|null" }], "summary": { "platforms": [...], "architectures": [...] }` }. |

### Configuration

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/config` | Get full configuration (docks, repos, items, settings) |
| `POST` | `/api/config/import` | Import config JSON (body: `{ "json": "..." }`) |
| `GET` | `/api/config/export` | Export config JSON (excludes `llm_api_key`) |

### Settings

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/settings` | Get all settings |
| `PUT` | `/api/settings` | Update settings |

### Filesystem

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/fs/browse?path=...` | Browse directory contents |
| `POST` | `/api/fs/validate?path=...` | Validate a path (exists, is_dir, is_readable) |
| `POST` | `/api/fs/mkdir` | Create directory (body: `{ "path": "..." }`) |
| `GET` | `/api/fs/canonical?path=...` | Get canonical path |

### Legacy APIs (Backward Compatible)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/roots` | List root directories (legacy) |
| `POST` | `/api/roots` | Create root directory (legacy) |
| `DELETE` | `/api/roots/:id` | Delete root directory (legacy) |
| `POST` | `/api/groups` | Create folder group (legacy) |
| `DELETE` | `/api/groups` | Delete folder group (legacy) |
| `GET` | `/api/items/:id/destinations` | List destinations (legacy) |
| `POST` | `/api/items/:id/destinations` | Add destination (legacy) |
| `PATCH` | `/api/items/:id/destinations/:destId` | Update destination (legacy) |
| `DELETE` | `/api/items/:id/destinations/:destId` | Delete destination (legacy) |

### Error Categories

| Category | HTTP Status | Description |
|----------|-------------|-------------|
| `validation` | 400 | Invalid input or path |
| `not_found` | 404 | Resource not found |
| `conflict` | 409 | Conflict (e.g., duplicate direct destination) |
| `network` | 502 | Git network error |
| `auth` | 401 | Authentication failed |
| `git_error` | 502 | Git operation failed |
| `api_rate_limit` | 429 | GitHub API rate limit |
| `database` | 500 | Database error |

### Sync Exceptions

When `detect_exceptions` finds issues, the preview response includes an `exceptions` array:

| Kind | Description |
|------|-------------|
| `MassDeletion` | Deletion ratio > 50% of total files |
| `LicenseTypeChange` | LICENSE file type changed (Warning or Critical severity) |
| `SourceUnavailable` | Source repo is unreachable |

If exceptions exist, the preview task completes with exception details in the `task_completed` SSE event. The user can review and decide whether to proceed with execution.

### Config JSON Schema (v4+)

```json
{
  "schemaVersion": 4,
  "settings": {
    "defaultProxy": "http://127.0.0.1:7890",
    "cacheTtlDays": 7,
    "pauseTimeoutHours": 24,
    "gitPath": null,
    "theme": "dark",
    "language": "en",
    "fontSize": "medium"
  },
  "docks": [
    {
      "id": "dock-1",
      "name": "Main Harbor",
      "rootPath": "D:/mirrors",
      "namingStrategy": "{owner}/{repo}",
      "defaultProxy": null,
      "defaultSyncFrequency": null
    }
  ],
  "repositories": [
    {
      "id": "repo-1",
      "url": "https://github.com/octocat/Hello-World",
      "owner": "octocat",
      "repo": "Hello-World"
    }
  ],
  "dockRepositories": [
    { "dockId": "dock-1", "repoId": "repo-1" }
  ],
  "syncItems": [
    {
      "repoId": "repo-1",
      "dockId": "dock-1",
      "itemType": "repo",
      "branch": "main",
      "sourcePath": "",
      "mirror": false,
      "proxy": null,
      "excludePatterns": [],
      "releaseFilter": null,
      "localPathOverride": null,
      "syncFrequency": null
    }
  ],
  "llm": {
    "model": "gpt-4o"
  }
}
```

**v3 → v4 Migration:** v3 configs are auto-migrated. Each v3 item's `rootId`/`folderGroup`/`destinationName` are mapped to docks via the root_directories → docks migration. The `llm.apiKey` field is always dropped during migration.

## Roadmap

### Value Assessment System

Optimization items are scored on 5 dimensions (1-5 each): Safety Risk Elimination (30%), UX Improvement (25%), Core Value Enhancement (20%), Cost-Effectiveness (15%), Technical Debt (10%). See [`docs/analysis/2026-08-26-value-assessment.md`](docs/analysis/2026-08-26-value-assessment.md) for full scoring details.

### Completed Phases

| Phase | Name | Status | Key Features |
|-------|------|--------|--------------|
| 1 | Core Sync Engine | **Done** | Dock/Repository/SyncItem/SyncTask domain model, git clone/pull, preview-then-confirm sync, mirror mode, config import/export |
| 2 | Extended Sync | **Done** | GitHub Releases sync, glob exclude patterns, per-item proxy, release filter (platform/format/version), local path override, sync item move between docks, **release checksum protection** (SHA256 mismatch detection, user decision modal, scheduled action setting, temporary file download) |
| 3 | Operations | **Done** | Settings management UI (4-tab: Program/Docks/Appearance/Advanced), sync task history, exception detection (mass deletion, license change, source unavailable), multi-language UI, font size options, drag-and-drop repo to dock, interaction zone management (ESC/backdrop/outside-click), sync scheduler (per-item frequency, toggle, persistent state), enhanced task history (filter/sort/pagination/duration/error category), log cleanup (retention days + count), setup wizard, **async task manager** (concurrency-limited sync, SSE real-time progress, task cancellation, orphan cleanup) |
| 3.1 | UX Quick Wins | **Done** | Release OS/arch multi-select UI, path selector with disk validation, non-empty directory warning, naming strategy validation (partial: unknown variable warning + real-time preview), dock deletion cascade strategy (running task check, cascade delete, file cleanup option, deletion-preview endpoint) |

### Active Optimization Items

Items are ordered by value score (highest first). See value assessment doc for scoring rationale.

| Priority | ID | Item | Score | Status | Description |
|----------|----|------|-------|--------|-------------|
| **P2** | C2b | Release asset naming pattern matching — LLM fallback | — | Blocked on Phase 4 | LLM fallback for asset classification; depends on Phase 4 (LLM Intelligence) completion |

### Completed Optimization Items

| Priority | ID | Item | Score | Description |
|----------|----|------|-------|-------------|
| **P1** | C1 | Dock editing with file migration | 3.65 | Preview-then-confirm dock editing with file migration; path overlap detection; target-exists check; "Move files" / "Don't move" options; migration lock prevents sync during migration; `dock_snapshot` for historical traceability; `spawn_blocking` for non-blocking I/O; 10K file truncation with `truncated` flag |
| **P2** | C3 | Dock-level scheduler toggle | 2.85 | Per-dock `scheduler_enabled` boolean flag; LEFT JOIN filtering excludes disabled dock items from scheduler ticks; task cancellation on scheduler disable; toggle switch in Settings > Docks UI; i18n support (en/zh); `GET /api/scheduler/status` returns per-dock scheduler states |
| **P0** | B3 | Release cleanup confirmation | 3.80 | Two-phase release sync (preview → confirm → execute); file-level diff; secondary confirmation for >50 files or >1GB; checksum protection upper-bound notice; manifest exclusion |
| **P0** | B2 | Sync item modify/delete guidance | 3.55 | `move_files` parameter now executes file migration; cross-filesystem fallback (copy + delete); delete guidance with confirmation modal |
| **P1** | A3 | Naming strategy validation | 2.85 | Path separator normalization (backslash warning); length limits (>200 chars); unknown variable warning + real-time preview |
| **P1** | #5 | Settings UI: `scheduled_checksum_action` | 2.90 | Dropdown selector in Settings > Program tab (backend already supports it) |
| **P2** | C2a | Release asset naming pattern matching — Rule engine | 2.55 | ✅ Completed: Rule engine (extension + keyword + architecture alias table) for asset classification; `POST /api/releases/classify` endpoint; auto-detect button in UI |

### Future Phases

| Phase | Name | Status | Key Features |
|-------|------|--------|--------------|
| 4 | Intelligence | Planned | LLM-assisted safety checks (mass deletion, license change, suspicious artifacts) |
| 5 | Desktop App | Planned | Tauri 2 wrapper for native desktop experience |
| 6 | Browser Extension | Planned | One-click mirror from GitHub page |

## License

MIT
