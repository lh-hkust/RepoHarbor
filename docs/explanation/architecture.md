# Architecture

## Tech Stack

- **Backend:** Rust (Axum web server, SQLite via sqlx, system git CLI)
- **Frontend:** React 18, TypeScript, Vite
- **Architecture:** 4-crate Cargo workspace (`core` / `server` / `desktop` / `scripts`) + shared frontend
- **Memory:** Target 15-25MB RSS
- **Platforms:** Windows, Linux, macOS

## Project Structure

```
crates/
  core/       Sync engine, git operations, configuration, database, scheduling, logging
  server/     Axum HTTP server, embedded frontend, API routes
  desktop/    Tauri 2 wrapper (Phase 5)
  scripts/    Release build scripts
frontend/     React UI (shared by server and desktop)
docs/         Documentation
```

## Design Principles

### Low Memory Priority

Target 15-25MB RSS. Uses the system `git` rather than an embedded Git library to avoid additional memory overhead.

### No Credential Storage

Directly uses the operating system's `git` and existing login state, without storing any accounts or tokens.

### Preview Before Confirm

All sync operations follow a "preview → confirm → execute" flow to prevent accidental data loss.

## Dependency Injection Architecture

RepoHarbor uses **trait-based dependency injection** throughout the backend. All major subsystems are abstracted as traits and wired in `AppState` (`crates/server/src/state.rs`).

### DI Pattern

- **15 traits** defined in `crates/core/src/` (10 repository traits + 5 service traits)
- All injected via `Arc<dyn Trait>` or `Box<dyn Trait>`
- Central wiring point: `AppState::new()` in `state.rs`
- Test doubles: `MockPlatform`, `CountingSettingsRepo`, `FailingBatchSetRepo`, `MockAutostartManager`

| Trait | Purpose | Implementations |
|-------|---------|-----------------|
| `GitPlatform` | Git platform API (releases, branches, auth) | GitHubPlatform, GitLabPlatform, MockPlatform |
| `GitBackend` | Git CLI operations (clone, sparse-checkout) | CliGitBackend |
| `TaskManager` | Task lifecycle (submit, cancel, status) | InMemoryTaskManager |
| `LoadMonitor` | System load monitoring | NoopLoadMonitor, SysinfoLoadMonitor |
| `AutostartManager` | OS autostart | RegistryAutostartManager (Win), StubAutostartManager (other) |
| `*Repository` (10) | Database CRUD for domain entities | SeaORM implementations |

### PlatformRegistry Pattern

`PlatformRegistry` (`crates/core/src/platform/mod.rs`) provides dynamic platform registration. New platforms (e.g., Bitbucket) are added by implementing `GitPlatform` and registering in `AppState::new()` — no changes to task manager or release sync logic needed.

### EventBroadcaster Pub/Sub

`EventBroadcaster` (`crates/server/src/event_broadcaster.rs`) provides a lightweight pub/sub event system. Subscribers (WebhookDispatcher, NotificationPersistence, SSE stream) subscribe via `broadcaster.subscribe()`. New event consumers can be added without modifying existing code.

### Conditional Compilation

| Mechanism | Purpose |
|-----------|---------|
| `#[cfg(feature = "headless")]` | Disable tray/GUI for headless server mode |
| `#[cfg(target_os = "windows")]` | Windows-specific autostart, process priority, single-instance |
| `#[cfg(target_family = "unix")]` | Unix file permissions |

### Planned: Feature Flag Architecture

A runtime feature flag system is planned (see [product decisions summary](../analysis/product-decisions-summary.md#74-architecture-adjustment-plan)). The approach combines:

1. **Trait conditional registration** — `AppState::new()` checks feature flags and conditionally registers trait implementations (e.g., skip `SnapshotCollector` when storage stats disabled)
2. **Module-level flags** — `Settings` struct gains `Option<bool>` fields for each Level 2 feature
3. **Frontend lazy loading** — `React.lazy()` + route-level gating for disabled features

This reuses the existing DI infrastructure — no plugin system or dynamic loading needed.
