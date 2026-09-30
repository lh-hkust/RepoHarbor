# Design Philosophy

## Why the Name RepoHarbor?

GitHub is an ocean of repositories; RepoHarbor is your local harbor.

## Metaphor System

| Metaphor | Function |
|----------|----------|
| **Harbor** | Local storage — repositories sail from the GitHub ocean and dock at your harbor |
| **Docks** | Group-level harbors — each dock has its own root path and naming strategy |
| **Cargo inspection** | Preview confirmation — before each sync, file-level changes are displayed for review before writing |
| **Harbor log** | Run log — each sync operation records status, file counts, and failure categories |
| **Customs check** | LLM intelligent agent — optional pre-sync analysis to detect mass deletions, protocol changes, and suspicious artifacts |
| **Tides** | Scheduling — repositories sync at your configured rhythm, like tides arriving on time |

## Design Principles

1. **Safety first:** All sync operations require preview confirmation; mirror mode has built-in protections
2. **No credentials:** Uses the system's existing Git authentication, stores no tokens
3. **Low resource:** Target 15-25MB memory, suitable for long-running background operation
4. **Cross-platform:** Full support for Windows, Linux, and macOS
5. **Optional features:** Non-core features can be disabled at runtime to reduce resource consumption — see [Feature Classification](#feature-classification) below

## Feature Classification

RepoHarbor classifies all features into four levels. New features must be classified using the [Feature Admission Checklist](../contributing/contributing.md#feature-flag-development-guidelines).

| Level | Control | Examples |
|-------|---------|----------|
| **Level 0: Core Infrastructure** | Always-on, not configurable | SQLite, Axum server, AppState DI container, GitBackend, settings persistence, logging |
| **Level 1: Core Features** | Always compiled, UI hideable, runtime non-disableable | Dock/Repo/SyncItem model, git sync engine, preview-confirm flow, scheduler, PlatformRegistry, EventBroadcaster, SSE |
| **Level 2: Optional Features** | Runtime toggleable, clear resource savings when off | Storage stats dashboard, notification system, auto-start, version check, CSV export |
| **Level 3: Enhancements** | Build-time optional, UI hideable | Theme switching, font size, DockBar, keyboard shortcuts, i18n |

### Resource Budget

Total RSS target: 15-25MB (hard limit 30MB).

| Budget | Allocation |
|--------|-----------|
| Level 0 | ~8MB (SQLite + Axum + SeaORM + tracing) |
| Level 1 | ~10MB (sync engine + scheduler + events + embedded frontend) |
| Level 2 | ~5MB (tray + webhook + snapshot + stats) |
| Level 3 | ~2MB (theme + i18n + UX details) |

Any new feature that would push Level 2+3 beyond 7MB **must** be Level 2 (runtime disableable).

### The Harbor Boundary

> RepoHarbor is a harbor, not a port city.

A harbor provides: berths (Dock), cargo handling (Sync), cargo inspection (Preview), tidal scheduling (Scheduler), harbor logs (SyncTask). A harbor does not provide: city government (user management), commercial districts (analytics dashboards — optional), lighthouses (browser extensions — separate product).

See the [full VOC analysis](../internal/analysis/2026-09-30-modular-features-voc-analysis.md) for the detailed feature classification rationale.

## Port Number: 8427

RepoHarbor uses port **8427** as its default port. This was chosen because:

1. **Mnemonic**: "8427" spells "HARB" on a phone keypad — matching "Harbor" in the project name
2. **Conflict avoidance**: Port 8080 (the common default) conflicts with Harbor container registry and many other development tools
3. **Non-privileged**: Port 8427 is above 1024, so no root/admin privileges needed

### Port Resolution Priority

The server resolves the listen port in this order (highest priority first):

1. CLI flag: `--port <PORT>`
2. Environment variable: `REPOHARBOR_PORT=<PORT>`
3. Settings file: `settings.listen_port`
4. Default: `8427`

This allows multiple test sessions to run in parallel by specifying different ports via CLI or environment variable.
