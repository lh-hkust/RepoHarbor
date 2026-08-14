# RepoMirror — Design Document

**Date:** 2026-08-14  
**Status:** Approved  
**Author:** CodeAgent + User

## Overview

RepoMirror is a cross-platform, low-memory tool for mirroring GitHub repositories, repository subdirectories, and GitHub Releases artifacts to local folder trees. It is built with a Rust core library (Axum web server) and a React frontend, designed for web-first deployment with a Tauri desktop wrapper planned for a later phase.

The tool uses the operating system's existing `git` executable and credentials — it stores no accounts or tokens. It supports multiple root directories, path-based folder groups, per-item configuration (source, destination, mirror mode, proxy, schedule), preview-then-confirm sync, drag-and-drop item relocation, and config import/export.

### Design Goals

1. **Extremely low memory** — target 15-25MB RSS for the server process
2. **Cross-platform** — Windows, Linux, macOS from a single codebase
3. **No stored credentials** — use OS git credentials and credential helpers
4. **Web-first** — local HTTP server + browser UI; desktop wrapper later
5. **Preview before write** — every sync shows file-level changes before confirmation
6. **Incremental delivery** — 6-phase plan, each phase delivers usable value

### Reference Project

The reference project at `D:\OpenSource\wutongyuonce\RepoMirror` is a macOS-only Tauri 2 + React app. Its core sync logic (`src-tauri/src/lib.rs`, ~810 lines) is well-designed and will be reused. Key functions ported directly:

- `prepare_source` — shallow clone with sparse-checkout for subdirectories
- `compare_trees` — file-by-file comparison between source and destination
- `apply_sync` — write new/changed files, remove absent files in mirror mode
- `validate_config` — comprehensive config validation
- `should_ignore` — hardcoded exclusions (`.git`, `node_modules`, `.DS_Store`)

---

## 1. Project Structure

### Cargo Workspace

```
repomirror/
├── Cargo.toml                    # [workspace] root
├── crates/
│   ├── core/                     # repomirror-core: shared library
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs            # public API surface
│   │       ├── config.rs         # JSON config model, validation, import/export, v3 migration
│   │       ├── db.rs             # SQLite via sqlx (async)
│   │       ├── git.rs            # git CLI wrapper (clone, sparse-checkout, rev-parse)
│   │       ├── sync.rs           # prepare_source, compare_trees, apply_sync
│   │       ├── releases.rs       # GitHub Releases API + download
│   │       ├── scheduler.rs     # tokio task scheduler
│   │       ├── logging.rs        # run log model + queries
│   │       └── llm.rs            # LLM change analysis (Phase 4)
│   ├── server/                   # repomirror-server: Axum HTTP binary
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── main.rs           # CLI entry → starts Axum, opens browser
│   │       ├── routes/           # API handlers (config, items, sync, logs, settings)
│   │       │   ├── config.rs
│   │       │   ├── items.rs
│   │       │   ├── sync.rs
│   │       │   ├── logs.rs
│   │       │   ├── schedules.rs
│   │       │   ├── settings.rs
│   │       │   └── filesystem.rs
│   │       ├── embed.rs          # rust-embed: serve React build from binary
│   │       └── state.rs          # AppState (DB pool, scheduler handle)
│   └── desktop/                 # repomirror-desktop: Tauri wrapper (Phase 5)
│       ├── Cargo.toml
│       └── src/main.rs           # Tauri app, reuses core + embeds server
├── frontend/                     # React frontend (shared by server + desktop)
│   ├── package.json
│   ├── vite.config.ts            # dev: proxy /api → localhost:8080
│   ├── src/
│   │   ├── App.tsx               # root component, routing, context
│   │   ├── api.ts                # fetch-based API client
│   │   ├── domain.ts             # TypeScript types (mirror Rust types)
│   │   ├── hooks/
│   │   │   ├── useConfig.ts
│   │   │   ├── useSync.ts
│   │   │   ├── useLogs.ts
│   │   │   ├── useScheduler.ts
│   │   │   └── useTheme.ts
│   │   ├── components/
│   │   │   ├── Sidebar.tsx
│   │   │   ├── FolderTree.tsx
│   │   │   ├── ItemList.tsx
│   │   │   ├── ItemRow.tsx
│   │   │   ├── DetailPanel.tsx
│   │   │   ├── LogViewer.tsx
│   │   │   ├── SettingsPanel.tsx
│   │   │   ├── Toast.tsx
│   │   │   ├── ProgressBar.tsx
│   │   │   └── modals/
│   │   │       ├── AddGroupModal.tsx
│   │   │       ├── AddSourcesModal.tsx
│   │   │       ├── SyncScopeModal.tsx
│   │   │       ├── PreviewModal.tsx
│   │   │       ├── DeleteModal.tsx
│   │   │       ├── MoveModal.tsx
│   │   │       ├── ImportModal.tsx
│   │   │       ├── FolderPickerModal.tsx
│   │   │       ├── DestinationModal.tsx
│   │   │       ├── ReleaseFilterModal.tsx
│   │   │       └── SettingsModal.tsx
│   │   └── styles.css
│   └── tsconfig.json
├── docs/                         # architecture docs, config schema
└── README.md
```

### Crate Dependency Rules

- `core` depends on: `sqlx`, `tokio`, `serde`, `serde_json`, `tempfile`, `walkdir`, `url`, `glob`, `reqwest` (HTTP client for GitHub API only), `cron` (cron expression parsing, Phase 3)
- `core` has **zero** HTTP server framework or UI dependencies — `reqwest` is an HTTP *client* for outbound GitHub API calls, not an inbound server. Pure business logic, fully testable.
- `server` depends on: `core`, `axum`, `tower`, `rust-embed`, `tokio`, `serde`
- `desktop` depends on: `server` (or `core` + `tauri`), Phase 5 only
- Frontend: React 18, TypeScript, Vite, `lucide-react` (icons) — no state management library

---

## 2. Data Model

### SQLite Schema

The SQLite database is the working state. JSON config is a portable snapshot for import/export.

```sql
-- Configuration tables (mirrored in JSON export)
CREATE TABLE root_directories (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE
);

CREATE TABLE folder_groups (
    root_id TEXT NOT NULL REFERENCES root_directories(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    PRIMARY KEY (root_id, path)
);

CREATE TABLE sync_items (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL DEFAULT 'repo',    -- 'repo' | 'directory' | 'release'
    source_url TEXT NOT NULL,
    repo_url TEXT NOT NULL,
    branch TEXT,
    source_path TEXT,
    mirror INTEGER NOT NULL DEFAULT 1,
    proxy TEXT,                            -- per-item proxy override (null = use global/gitconfig)
    exclude_patterns TEXT,                 -- JSON array of glob patterns
    release_filter TEXT,                   -- JSON: { platforms: [], formats: [], keepVersions: N }
    last_status TEXT NOT NULL DEFAULT 'not_synced',
    last_synced_at TEXT,
    last_commit TEXT,
    last_message TEXT
);

CREATE TABLE destinations (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES sync_items(id) ON DELETE CASCADE,
    root_id TEXT NOT NULL REFERENCES root_directories(id),
    folder_group TEXT NOT NULL DEFAULT '',
    destination_name TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'direct',   -- 'direct' | 'copy' | 'symlink'
    UNIQUE(item_id, root_id, folder_group, destination_name)
);

CREATE TABLE schedules (
    item_id TEXT PRIMARY KEY REFERENCES sync_items(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 0,
    interval TEXT NOT NULL DEFAULT 'manual', -- 'manual' | 'hourly' | 'daily' | 'weekly' | cron expression
    last_run TEXT,
    next_run TEXT
);

-- Runtime tables (NOT in JSON export)
CREATE TABLE run_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id TEXT NOT NULL,
    operation TEXT NOT NULL,    -- 'preview' | 'sync' | 'scheduled_sync' | 'release_sync'
    status TEXT NOT NULL,       -- 'success' | 'failed'
    start_time TEXT NOT NULL,
    end_time TEXT,
    duration_ms INTEGER,
    commit TEXT,
    files_added INTEGER DEFAULT 0,
    files_modified INTEGER DEFAULT 0,
    files_deleted INTEGER DEFAULT 0,
    error_message TEXT,
    error_category TEXT         -- 'network' | 'auth' | 'not_found' | 'git_error' | 'api_rate_limit' | 'unknown'
);

CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
```

### Settings Table Keys

| Key | Default | Exported | Description |
|-----|---------|----------|-------------|
| `theme` | `light` | Yes | UI theme |
| `git_path` | `git` | Yes | Path to git executable |
| `default_proxy` | `null` | Yes | Global proxy for git operations |
| `default_storage_strategy` | `owner_repo` | Yes | Auto-naming: `owner_repo` = `{owner}/{repo}` from URL, `repo_only` = `{repo}`, `full_path` = mirrors URL path segments |
| `log_retention_days` | `30` | Yes | Log retention in days |
| `auto_start` | `false` | Yes | Start with OS (Phase 5) |
| `port` | `8080` | Yes | Server listen port |
| `scheduler_paused` | `false` | Yes | Global scheduler pause flag |
| `llm_enabled` | `false` | Yes | LLM analysis enabled |
| `llm_provider` | `openai` | Yes | LLM provider |
| `llm_api_base` | `https://api.openai.com/v1` | Yes | LLM API endpoint |
| `llm_api_key` | `""` | **No** | LLM API key (local only, never exported) |
| `llm_model` | `gpt-4o-mini` | Yes | LLM model name |

### Config JSON Format (schemaVersion: 4)

```json
{
  "schemaVersion": 4,
  "theme": "dark",
  "settings": {
    "gitPath": "git",
    "defaultProxy": null,
    "defaultStorageStrategy": "owner_repo",
    "logRetentionDays": 30,
    "autoStart": false,
    "port": 8080
  },
  "rootDirectories": [
    { "id": "library", "path": "D:\\RepoMirror Library" }
  ],
  "folderGroups": [
    { "rootId": "library", "path": "tools/browser" }
  ],
  "items": [
    {
      "id": "5ac18832-4c2f-4a61-a8ca-cf7b5f9c4a44",
      "type": "repo",
      "sourceUrl": "https://github.com/owner/repo",
      "repoUrl": "https://github.com/owner/repo.git",
      "branch": "main",
      "sourcePath": null,
      "destinations": [
        {
          "rootId": "library",
          "folderGroup": "tools/browser",
          "destinationName": "plugin",
          "mode": "direct"
        }
      ],
      "mirror": true,
      "schedule": { "enabled": false, "interval": "manual" },
      "proxy": null,
      "excludePatterns": [],
      "releaseFilter": null,
      "lastStatus": "not_synced",
      "lastSyncedAt": null,
      "lastCommit": null,
      "lastMessage": null
    }
  ],
  "llm": {
    "enabled": false,
    "provider": "openai",
    "apiBase": "https://api.openai.com/v1",
    "model": "gpt-4o-mini"
  }
}
```

### v3 Migration

Version 3 configs (from the reference project) are auto-migrated to v4:

| v3 Field | v4 Mapping |
|----------|------------|
| `item.rootId` + `item.folderGroup` + `item.destinationName` | `item.destinations[0]` with `mode: "direct"` |
| (no `type` field) | `type: "directory"` if `sourcePath` present, else `"repo"` |
| (no `schedule`) | `schedule: { enabled: false, interval: "manual" }` |
| (no `proxy`) | `proxy: null` |
| (no `excludePatterns`) | `excludePatterns: []` |
| (no `releaseFilter`) | `releaseFilter: null` |
| (no `settings`) | `settings: { defaults }` |
| (no `llm`) | `llm: { defaults }` |

Version 2 configs are rejected (same as reference project).

### Validation Rules

Inherited from reference project, extended:

- Root directory paths must exist and be directories (canonicalized, no duplicates via symlinks)
- Folder group paths must be relative, no `.` or `..` components
- Sync item IDs must be unique and non-empty
- `sourceUrl` must be `https://github.com/...` with no query/fragment
- `repoUrl` must match `sourceUrl`'s owner/repo
- `branch` and `sourcePath` must be consistent with `sourceUrl` (both present for directory URLs, both absent for repo URLs)
- Destination names must not contain `/`, `\`, be `.`, or be `..`
- No two destinations may resolve to the same path
- Each sync item must have exactly one destination with `mode: "direct"`; all others must be `copy` or `symlink`
- Folder groups cannot be inside sync item destinations
- `deny_unknown_fields` on all structs (strict parsing)
- Exclude patterns must be valid glob expressions
- Release filter (if present) must have valid platforms/formats

---

## 3. Sync Engine

### Git-based Sync (repo / directory types)

Reuses the reference project's proven approach:

```
prepare_source(item) → PreparedSource
├── Create tempfile::TempDir (auto-cleanup on drop)
├── git clone --depth 1 --filter=blob:none [--sparse] [--branch <branch>] <repo_url>
│   ├── Env: GIT_TERMINAL_PROMPT=0 (never prompt for credentials)
│   └── Per-item proxy: git -c http.proxy=<proxy> or env HTTPS_PROXY=<proxy>
├── If source_path: git sparse-checkout set --no-cone <source_path>
├── git rev-parse HEAD → commit hash
└── Returns (temp_dir, source_path, commit)

compare_trees(source, dest, mirror, excludes) → Vec<PreviewChange>
├── collect_files(source) — walk with exclude pattern filtering
├── collect_files(dest) — walk with exclude pattern filtering
├── For each source file:
│   ├── Not in dest → PreviewChange { kind: "add", path }
│   └── Different from dest (size check, then byte compare) → PreviewChange { kind: "modify", path }
├── If mirror: dest files absent from source → PreviewChange { kind: "delete", path }
└── Sort changes by path

apply_sync(source, dest, mirror, excludes) → SyncResult
├── Create destination directories
├── For each source file:
│   ├── If new or different: copy (replace if target is a directory)
│   └── If identical: skip (no write)
├── If mirror: remove absent files, clean empty directories
├── Return { files_added, files_modified, files_deleted }
└── Handle secondary destinations:
    ├── copy mode: recursively copy primary → secondary
    └── symlink mode: create symlink secondary → primary (directory junction on Windows to avoid admin privilege requirement)
```

### File Comparison

- **Step 1:** Compare file sizes (fast, O(1))
- **Step 2:** If sizes match, byte-by-byte comparison with 8KB buffers (like reference)
- No hashing — avoids CPU overhead for large files
- `.git`, `node_modules`, `.DS_Store` always excluded (hardcoded)

### GitHub Releases Sync (release type)

```
sync_release(item) → SyncResult
├── Fetch releases: GET https://api.github.com/repos/{owner}/{repo}/releases
│   ├── Try git credential fill for auth token (no stored tokens)
│   ├── Unauthenticated fallback: 60 requests/hour (sufficient for manual sync)
│   └── Per-item proxy applies to HTTP requests
├── Apply releaseFilter:
│   ├── platforms: ["win", "linux", "macos"] — match asset name patterns
│   ├── formats: ["exe", "msi", "dmg", "zip", "tar.gz"] — match extensions
│   └── keepVersions: N — only sync latest N releases
├── For each matching release (up to keepVersions):
│   ├── For each matching asset:
│   │   ├── Download to dest/{release_tag}/{asset_name}
│   │   └── Verify checksum if provided in release (detect tampering)
│   └── Remove local releases beyond keepVersions
├── Preview: compare downloaded assets vs existing local files
└── Returns changes (add/modify/delete) like git sync
```

### Multi-destination Sync

An item can have multiple destinations:

| Mode | Behavior |
|------|----------|
| `direct` | Synced directly from source (primary destination) |
| `copy` | Copied from primary destination after sync |
| `symlink` | Symlinked to primary destination. On Windows, uses directory junctions (no admin privileges needed); on Unix, uses symlinks |

- Exactly one destination **must** be `direct` (the primary). All others must be `copy` or `symlink`. This is enforced by validation.
- If primary doesn't exist yet, create it first, then handle copies/symlinks.
- On move: primary destination moves; copies are re-created, symlinks updated.

### Error Classification

| Category | Detection Signals |
|----------|-------------------|
| `network` | Connection timeout, DNS failure, "Could not resolve host", "Connection refused" |
| `auth` | HTTP 401/403, "Authentication failed", "not authorized" |
| `not_found` | HTTP 404, "Repository not found", "remote: Repository unavailable" |
| `git_error` | Other git command failures (non-zero exit, non-auth/non-network) |
| `api_rate_limit` | HTTP 403 with `X-RateLimit-Remaining: 0` header |
| `unknown` | Unclassified errors |

### Proxy Priority

1. Per-item proxy (highest)
2. Global default proxy (settings)
3. `.gitconfig` proxy (OS-level, used by git automatically)
4. No proxy

---

## 4. API Design

### REST API (all under `/api/`)

**Config Management:**
```
GET    /api/config                    → full config (roots, groups, items, destinations, schedules, settings)
PUT    /api/config                    → replace full config
POST   /api/config/import             → import JSON (body: JSON string)
GET    /api/config/export             → download JSON file
```

**Root Directories & Folder Groups:**
```
POST   /api/roots                     → { path } → { id, path }
DELETE /api/roots/:id                  → cascade delete groups, items, destinations
POST   /api/groups                     → { rootId, path }
DELETE /api/groups                     → { rootId, path } (body, cascade delete)
```

**Sync Items:**
```
POST   /api/items                     → { urls[], rootId, folderGroup, customName? } → created items[]
GET    /api/items                     → ?rootId=&folderGroup=&recursive=true
GET    /api/items/:id
PATCH  /api/items/:id                  → partial update (name, mirror, proxy, excludes, releaseFilter)
DELETE /api/items/:id
POST   /api/items/:id/move             → { rootId, folderGroup, moveFiles }
```

**Destinations:**
```
POST   /api/items/:id/destinations    → { rootId, folderGroup, name, mode }
PATCH  /api/items/:id/destinations/:destId
DELETE /api/items/:id/destinations/:destId
```

**Sync Operations:**
```
POST   /api/sync/preview              → { itemIds[] } → [{ itemId, commit, changes[] }]
POST   /api/sync/execute              → { itemIds[] } → [{ itemId, status, result }]
POST   /api/releases/list             → { owner, repo } → [{ tag, assets[] }]
```

**Scheduling:**
```
GET    /api/schedules                 → all schedules
PUT    /api/items/:id/schedule        → { enabled, interval }
POST   /api/scheduler/pause           → pause all
POST   /api/scheduler/resume           → resume all
```

**Run Logs:**
```
GET    /api/logs                      → ?itemId=&status=&operation=&startDate=&endDate=&sortBy=&sortOrder=&page=&pageSize=
DELETE /api/logs                      → ?before=ISO8601 or ?keepLast=N
```

**Settings:**
```
GET    /api/settings
PUT    /api/settings                  → partial update. Note: `llm_api_key` is write-only — accepted in PUT body but never returned in GET response (returns empty string or omitted)
POST   /api/settings/llm/test         → test LLM connection
```

**File System (web-compatible folder browser):**
```
GET    /api/fs/browse?path=           → { path, entries: [{ name, isDir }] }
POST   /api/fs/validate?path=         → { exists, isDir, isReadable }
```

### Error Response Format

```json
{
  "error": "无法获取 GitHub 来源：Repository not found",
  "category": "not_found"
}
```

HTTP status codes: 400 (bad request), 404 (not found), 409 (conflict), 500 (internal), 502 (upstream/git error).

### Folder Picker for Web

The reference uses `rfd` (native dialog) via Tauri. For web-first, native dialogs are unavailable. Instead:

- `GET /api/fs/browse?path=D:\` returns a directory listing
- Frontend renders a directory navigation modal (click through folders, "Select" confirms)
- Falls back to manual path text input
- Desktop mode (Phase 5) uses `rfd` natively via Tauri

---

## 5. Frontend Architecture

### State Management

- **No Redux** — the app is simple enough for React hooks + Context
- `ConfigContext` provides config state + `update()`, `persist()` helpers
- Local `useState` for UI state (selection, dialogs, drag state)
- `fetch()` API for all HTTP calls — zero HTTP library dependency
- Optimistic updates: update UI immediately, rollback on API error

### Component Structure

See Section 1 project structure for the full file tree.

Key components:

| Component | Responsibility |
|-----------|----------------|
| `App.tsx` | Root: view routing (main/logs/settings), theme, context providers |
| `Sidebar.tsx` | Folder tree, root management, theme toggle |
| `FolderTree.tsx` | Recursive tree with drag-drop targets |
| `ItemList.tsx` | Sync items in current scope, status display |
| `DetailPanel.tsx` | Selected item: edit name, mirror, proxy, schedule, destinations |
| `LogViewer.tsx` | Run logs table: filter, sort, paginate |
| `SettingsPanel.tsx` | Global settings + LLM config |
| `FolderPickerModal.tsx` | Web folder browser using `/api/fs/browse` |

### Drag-and-Drop

Same HTML5 native DnD as reference:

- `draggable` item rows set `dataTransfer` with item ID
- Drop targets on tree nodes call `POST /api/items/:id/move`
- Auto-scroll sidebar when dragging near edges
- Visual highlight on valid drop targets

### Theme

- CSS `data-theme` attribute on root element (like reference)
- Light and dark CSS variables
- System preference detection via `prefers-color-scheme` media query
- Theme persisted in settings table

---

## 6. Scheduling System

```
Scheduler (tokio task in server process)
├── On startup: load all enabled schedules from SQLite
├── For each scheduled item:
│   ├── Spawn tokio task: sleep until next_run
│   ├── On wake: execute sync (same code path as manual)
│   ├── Update last_run, compute next_run in SQLite
│   └── Re-spawn for next cycle
├── Manual sync priority: if item is already syncing, skip scheduled run
├── Global pause/resume: flag in settings table
└── Interval options: manual | hourly | daily | weekly | cron expression
```

- Scheduler runs in the Axum server process as a background tokio task
- Each scheduled item spawns its own tokio task that sleeps until `next_run`
- On wake, it calls the same `sync_item` function used by manual sync
- If a manual sync is already running for that item, the scheduled run is skipped
- Global pause stops all scheduled syncs but does not affect manual syncs
- `next_run` is computed from `interval` and `last_run`

---

## 7. Run Logging

Every sync operation (preview, sync, scheduled, release) creates a `run_logs` entry:

| Field | Description |
|-------|-------------|
| `start_time` | ISO 8601 timestamp |
| `end_time` | ISO 8601 timestamp |
| `duration_ms` | Duration in milliseconds |
| `status` | `success` or `failed` |
| `commit` | Git commit hash (for repo/directory types) |
| `files_added` | Number of files added |
| `files_modified` | Number of files modified |
| `files_deleted` | Number of files deleted |
| `error_message` | Error detail (if failed) |
| `error_category` | Classified error type |

### Retention

- Configurable: keep last N days OR last N entries
- Cleanup runs on startup and after each sync
- Default: 30 days

### Querying

- Filter by: `item_id`, `status`, `operation`, date range, `error_category`
- Sort by: `time`, `duration`, item name, `status`
- Pagination: `page` + `pageSize` params

---

## 8. LLM Smart Agent (Phase 4)

### Pre-sync Analysis

When LLM is enabled, after generating the preview but before showing the confirmation:

1. Collect the preview changes (file additions, modifications, deletions)
2. Send to LLM with a structured prompt asking to identify:
   - Mass file deletion (potential "project closure" / wipe)
   - License file changes
   - Suspicious binary file additions in source-only repos
   - Release artifact removal or checksum changes
3. LLM returns `{ concerns: [{ severity: "warning"|"critical", message: "..." }] }`
4. Display concerns in the preview modal alongside file changes
5. User must acknowledge concerns before confirming sync

### Safety Checks (no LLM required)

Some checks can be done without LLM:

- **Mass deletion detection:** If >50% of files are marked for deletion, flag as warning
- **Repo availability:** Check if `git clone` succeeds — if not, classify error
- **Release artifact changes:** Compare downloaded asset checksums with previous

### LLM Configuration

- Stored in settings table (local only)
- API key is **never** included in config export
- Provider: OpenAI or Anthropic (configurable API base)
- LLM is fully optional — the tool works identically without it

---

## 9. Phased Implementation Plan

### Phase 1: Core Sync Engine (MVP)

**Goal:** Parity with reference project, cross-platform, web-first

- Cargo workspace setup (`core` + `server` crates)
- Core sync engine: `prepare_source`, `compare_trees`, `apply_sync` (ported from reference)
- SQLite database + schema migrations (using `sqlx` migrations)
- Config model (schemaVersion 4): validation, import/export, v3 migration
- Axum HTTP server: config, items, sync, filesystem endpoints
- React frontend: Sidebar, FolderTree, ItemList, DetailPanel, core modals
- Folder picker (web-compatible, server-side directory browser)
- Light/dark theme
- Single binary with embedded frontend (`rust-embed`)
- CLI: `repomirror serve [--port 8080]` → starts server, opens browser

**Deliverable:** Working web app that can sync GitHub repos and subdirectories with preview-then-confirm.

### Phase 2: Extended Sync

**Goal:** Releases, multi-destination, exclusions, per-repo settings

- GitHub Releases sync (API fetch, download, filter by platform/format/keepVersions)
- Multi-destination (copy/symlink modes, destination CRUD)
- Exclude patterns (glob filtering during collect_files)
- Per-item proxy override
- Release filter UI modal
- Destination management UI in DetailPanel

**Deliverable:** Full sync capability including releases and multi-destination.

### Phase 3: Operations

**Goal:** Scheduling, logging, full settings

- tokio scheduler (per-item interval, pause/resume, next_run computation)
- Run logging (SQLite log table, log entry creation on every sync)
- Log viewer page (filter, sort, paginate, error category display)
- Log retention policies (cleanup on startup and after sync)
- Global settings page (git path, proxy, storage strategy, port, auto-start, log retention)
- Settings page UI

**Deliverable:** Automated sync with full operational visibility.

### Phase 4: Intelligence

**Goal:** LLM-assisted safety checks

- LLM integration (pre-sync change analysis via HTTP API)
- Mass deletion detection, license change detection
- Release artifact tampering detection
- Repo archival/deletion detection
- LLM settings UI (provider, API base, model, test connection)
- Concerns display in preview modal

**Deliverable:** Smart safety checks before sync confirmation.

### Phase 5: Desktop App

**Goal:** Native desktop experience

- `desktop` crate (Tauri 2 wrapper around `server` crate)
- Native folder picker (`rfd` via Tauri)
- System tray icon (start/stop server, quick sync)
- Auto-start with OS
- Auto-update mechanism

**Deliverable:** Native desktop app with zero sync-logic rewrite.

### Phase 6: Browser Extension

**Goal:** Quick actions from GitHub pages

- Chrome/Firefox extension
- Quick-add from GitHub page (detect repo URL, send to server)
- Pause/enable sync per repo from extension popup
- Multiple backend instances support
- Default instance selection

**Deliverable:** Browser extension for quick GitHub repo management.

---

## 10. Key Constraints & Non-Goals

### Constraints

- **No stored credentials:** Uses OS git credentials and credential helpers. Never stores tokens, passwords, or API keys in exported config.
- **Low memory:** Target 15-25MB RSS. Rust + Axum + SQLite achieves this. No Electron, no Node.js runtime.
- **Cross-platform:** Windows, Linux, macOS. Path handling uses `std::path::Path` for platform-correct separators. Symlinks use platform-appropriate mechanisms (symlinks on Unix, junctions on Windows).
- **System git:** Calls the system `git` executable. Does not bundle git. Configurable git path in settings.

### Non-Goals (for Phase 1)

- No background daemon — the server runs when the user starts it
- No automatic update checking (Phase 5)
- No OAuth or GitHub login flow
- No git push or bidirectional sync — this is a mirror tool, not a git client
- No diff viewer — preview shows file-level changes (add/modify/delete), not line-level diffs
