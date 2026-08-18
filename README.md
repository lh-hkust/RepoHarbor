# RepoHarbor

[中文文档](README.zh-CN.md)

RepoHarbor is a cross-platform, low-memory tool for mirroring GitHub repositories, repository subdirectories, and GitHub Releases artifacts into local folder trees.

It uses the operating system's existing `git` executable and credentials — it stores no accounts or tokens.

## Why "RepoHarbor"?

GitHub is the ocean of repositories. RepoHarbor is your local harbor where they dock.

| Metaphor | Feature |
|----------|---------|
| **Harbor** | Your local storage — repos travel from the GitHub ocean and dock at your harbor |
| **Berths** (泊位) | Folder groups — repos are organized into path-based berths like `tools/browser` |
| **Cargo inspection** (验货) | Preview-then-confirm — every sync shows file-level changes before a single file is written |
| **Harbor log** (港口日志) | Run logging — every sync operation is recorded with status, duration, and error classification |
| **Customs check** (海关查验) | LLM smart agent — optional pre-sync analysis detects mass deletions, license changes, and suspicious artifacts |
| **Tides** (潮汐) | Scheduling — repos sync on a rhythm you set, like tides arriving on schedule |
| **Channels** (航道) | Multi-destination — one repo can be delivered to multiple local berths via copy or symlink |

## Features

- Multiple user-selected root directories, displayed as one folder tree.
- Expandable path-based folder groups such as `tools/browser` beneath each root.
- GitHub repository, `tree/<branch>/<path>` directory, and GitHub Releases links.
- Batch source addition and optional custom destination names.
- Per-item mirror mode, with a file-by-file preview before every write.
- Manual single-item synchronization and scope-aware batch synchronization.
- Drag a sync item to another root directory or folder group, with an option to move its managed local destination too.
- Multi-destination sync: deliver one source to multiple local folders via copy or symlink.
- GitHub Releases sync: download release assets (binaries, archives) with platform and format filtering.
- Release filter: per-item rules for platforms (win/linux/macos), formats (exe/msi/dmg/zip/tar.gz/rpm/deb), and version retention.
- Glob-pattern exclude rules: exclude files matching patterns like `*.tmp`, `.git/*`, `node_modules`.
- Per-item HTTP proxy: route individual sync items through a proxy without affecting others.
- Config import/export, persistent light/dark appearance, and no account or token storage.
- Scheduled sync with per-item frequency (hourly, daily, weekly, or cron).
- Run logs with filtering, sorting, and failure classification.
- Optional LLM-assisted safety checks before sync confirmation.

## Safety

Synchronizing never starts without a preview and confirmation. Mirror mode may remove files from a destination when they do not exist in the source; disabling mirror mode preserves local extra files.

`.git`, `.DS_Store`, and `node_modules` are never changed by synchronization. Deleting a root directory or folder group recursively removes its configuration. You may separately opt in to delete the affected managed destinations; RepoHarbor never deletes the root directory itself or unrelated local files inside it.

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
2. Download the archive for your platform:
   - Windows: `repoharbor-0.1.0-windows-x64.zip`
   - Linux: `repoharbor-0.1.0-linux-x64.tar.gz`
   - macOS: `repoharbor-0.1.0-macos-x64.tar.gz` (or `arm64`)
3. Extract the archive to any folder.
4. Run the launcher:
   - **Windows:** Double-click `start.bat`
   - **Linux/macOS:** Run `./start.sh` in a terminal
5. Open `http://localhost:8080` in your browser.

> **Private repositories:** Ensure Git can already authenticate on your machine (SSH keys or credential helper). RepoHarbor does not store any tokens.

## Basic Usage

### Step 1: Add a Root Directory

Click **Add Root** in the sidebar. Browse or type a local folder path. This will be the top-level destination for synced repositories.

### Step 2: Create Folder Groups (Optional)

Under a root directory, create path-based folder groups (e.g., `tools/browser`) to organize synced items. Drag-and-drop items between groups to reorganize.

### Step 3: Add Sync Sources

Click **Add Sources** and paste one or more GitHub URLs:

- **Full repo:** `https://github.com/owner/repo`
- **Subdirectory:** `https://github.com/owner/repo/tree/main/src/components`

Each source is assigned to a root directory and folder group. A default destination folder is created automatically.

### Step 4: Preview and Sync

1. Click **Sync** on an item (or **Sync All** for batch).
2. RepoHarbor shows a **file-level preview** — files to add, modify, or delete.
3. Review and click **Confirm** to execute.
4. If exceptions are detected (mass deletion, license change, source unavailable), the sync pauses. Click **Force Sync** to proceed or **Cancel** to abort.

### Step 5: Mirror Mode (Optional)

Toggle **Mirror** on an item. In mirror mode, files that no longer exist in the source are **deleted** from the destination. Disable mirror mode to keep local-only files.

### Step 6: Multi-Destination (Optional)

Add additional destinations (copy or symlink mode) to deliver the same source to multiple folders. Each item can have at most one **direct** destination and unlimited copy/symlink destinations.

### Step 7: GitHub Releases (Optional)

For release-type items, RepoHarbor can download GitHub Release assets (binaries, archives) alongside the repository. Use the **Release Filter** button to configure:

- **Platforms:** Filter by target OS (Windows, Linux, macOS)
- **Formats:** Filter by file extension (exe, msi, dmg, zip, tar.gz, rpm, deb)
- **Keep Versions:** Limit to the N most recent releases

Assets are downloaded to a `_releases/` subfolder within the item's destination.

## Configuration

### Settings (via Web UI)

| Setting | Default | Description |
|---------|---------|-------------|
| `default_proxy` | none | HTTP proxy for git operations (e.g., `http://127.0.0.1:7890`) |
| `cache_ttl_days` | 7 | Cache retention period in days |
| `pause_timeout_hours` | 24 | Hours before a paused sync auto-expires |
| `git_path` | none | Custom git executable path (uses `PATH` if unset) |
| `theme` | system | `light` or `dark` |
| `llm_api_key` | none | API key for LLM safety checks (never exported) |
| `llm_model` | none | LLM model identifier |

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

Use the build scripts to create a distributable archive for end users:

```bash
# Windows (PowerShell)
.\scripts\build-release.ps1

# Linux / macOS (Bash)
chmod +x scripts/build-release.sh
./scripts/build-release.sh

# Custom version and port:
.\scripts\build-release.ps1 -Version "0.2.0" -Port 3000
./scripts/build-release.sh --version 0.2.0 --port 3000
```

The archive is output to `dist/` and contains:
- `repoharbor-server` (or `.exe`) — server binary with embedded UI
- `start.bat` / `start.sh` — launcher script
- `README.txt` — user quick-start guide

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

### Configuration

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/config` | Get full configuration (roots, groups, items, settings) |
| `POST` | `/api/config/import` | Import config JSON (body: `{ "json": "..." }`) |
| `GET` | `/api/config/export` | Export config JSON (excludes `llm_api_key`) |

### Root Directories

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/roots` | List all root directories |
| `POST` | `/api/roots` | Create a root (body: `{ "path": "..." }`) |
| `DELETE` | `/api/roots/:id` | Delete a root and its config |

### Folder Groups

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/groups` | Create a folder group (body: `{ "rootId": "...", "path": "..." }`) |
| `DELETE` | `/api/groups` | Delete a folder group (same body) |

### Sync Items

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/items` | Create sync items from GitHub URLs (body: `{ "urls": [...], "rootId": "...", "folderGroup": "..." }`) |
| `GET` | `/api/items` | List items (query: `?rootId=&folderGroup=&status=`) |
| `GET` | `/api/items/:id` | Get item details |
| `PATCH` | `/api/items/:id` | Update item (mirror, proxy, excludePatterns, branch, releaseFilter) |
| `DELETE` | `/api/items/:id` | Delete item |
| `POST` | `/api/items/:id/move` | Move item to another group (body: `{ "rootId": "...", "folderGroup": "...", "moveFiles": bool }`) |

### Destinations

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/items/:id/destinations` | List destinations for an item |
| `POST` | `/api/items/:id/destinations` | Add a destination (copy/symlink) |
| `PATCH` | `/api/items/:id/destinations/:destId` | Update destination |
| `DELETE` | `/api/items/:id/destinations/:destId` | Delete destination |

### Sync Operations

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/sync/preview` | Preview sync changes (body: `{ "itemIds": [...] }`) |
| `POST` | `/api/sync/execute` | Execute sync (body: `{ "previewId": "...", "force": bool }`) |
| `POST` | `/api/sync/cancel` | Cancel a preview (body: `{ "previewId": "..." }`) |

### GitHub Releases

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/releases/list?owner=...&repo=...` | List recent releases from a GitHub repo |
| `POST` | `/api/releases/sync` | Download release assets for an item (body: `{ "itemId": "..." }`) |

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

If exceptions exist, `POST /api/sync/execute` with `force: true` is required to proceed.

### Config JSON Schema (v4)

```json
{
  "schemaVersion": 4,
  "settings": {
    "defaultProxy": "http://127.0.0.1:7890",
    "cacheTtlDays": 7,
    "pauseTimeoutHours": 24,
    "gitPath": null,
    "theme": "dark"
  },
  "rootDirectories": [
    { "id": "root-1", "path": "D:/mirrors" }
  ],
  "folderGroups": [
    { "rootId": "root-1", "path": "tools/browser" }
  ],
  "items": [
    {
      "sourceUrl": "https://github.com/facebook/react",
      "repoUrl": "https://github.com/facebook/react",
      "branch": "",
      "sourcePath": "",
      "type": "repo",
      "mirror": false,
      "proxy": null,
      "excludePatterns": [],
      "releaseFilter": null,
      "destinations": [
        { "rootId": "root-1", "folderGroup": "tools/browser", "destinationName": "react", "mode": "direct" }
      ],
      "schedule": { "cron": "0 2 * * *", "enabled": true }
    }
  ],
  "llm": {
    "model": "gpt-4o"
  }
}
```

**v3 → v4 Migration:** v3 configs are auto-migrated. Each v3 item's `rootId`/`folderGroup`/`destinationName` are wrapped into a `destinations` array with `mode: "direct"`. The `llm.apiKey` field is always dropped during migration.

## Roadmap

| Phase | Name | Status | Key Features |
|-------|------|--------|--------------|
| 1 | Core Sync Engine | **Done** | Root/group/item CRUD, git clone/pull, preview-then-confirm sync, mirror mode, drag-and-drop move, config import/export |
| 2 | Extended Sync | **Done** | GitHub Releases sync, multi-destination (copy/symlink), glob exclude patterns, per-item proxy, release filter (platform/format/version) |
| 3 | Operations | Planned | Scheduled sync (cron), run logging with filtering, full settings management |
| 4 | Intelligence | Planned | LLM-assisted safety checks (mass deletion, license change, suspicious artifacts) |
| 5 | Desktop App | Planned | Tauri 2 wrapper for native desktop experience |
| 6 | Browser Extension | Planned | One-click mirror from GitHub page |

## License

MIT
