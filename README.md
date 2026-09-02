# RepoHarbor

[中文文档](README.zh-CN.md)

RepoHarbor is a cross-platform, low-memory tool for mirroring GitHub repositories, repository subdirectories, and GitHub Releases artifacts into local folder trees.

It uses the operating system's existing `git` executable and credentials — it stores no accounts or tokens.

## Why "RepoHarbor"?

GitHub is the ocean of repositories. RepoHarbor is your local harbor where they dock.

| Metaphor | Feature |
|----------|---------|
| **Harbor** | Local storage — repos dock at your harbor |
| **Docks** | Group-level harbors with independent paths |
| **Cargo inspection** | Preview-then-confirm sync |
| **Customs check** | LLM smart agent for pre-sync analysis |
| **Tides** | Scheduling — repos sync on a rhythm you set |

→ See [Design Philosophy](docs/explanation/design-philosophy.md) for the full metaphor table.

## Features

- **Dock-based organization** — multiple docks with independent root paths and naming strategies
- **Repository management** — add by URL; repos are deduplicated and shareable across docks
- **Three-column UI** — dock list | repository list | sync item panel with task history
- **Mirror mode** — file-by-file preview; optional mirror deletes files not in source
- **GitHub Releases sync** — download release assets with platform/format filtering
- **Sync scheduler** — per-item frequency, dock-level toggle, persistent state
- **Exception detection** — mass deletion, license change, source unavailable
- **Config import/export** — v3 auto-migrated to v4+; `llm_api_key` never exported
- **Multi-language UI** — English and Chinese with persistent preferences
- **Low memory** — target 15-25MB RSS

→ See [Basic Usage](docs/tutorials/basic-usage.md) for the full feature walkthrough.

## Quick Start

→ See [Getting Started](docs/tutorials/getting-started.md) for installation and first-run guide.

## Documentation

### Tutorials
- [Getting Started](docs/tutorials/getting-started.md) — installation and system requirements
- [Basic Usage](docs/tutorials/basic-usage.md) — create docks, add repos, sync

### How-to Guides
- [Sync Releases](docs/how-to/sync-releases.md) — GitHub Releases sync operations
- [Mirror Mode](docs/how-to/mirror-mode.md) — mirror mode configuration
- [Configure Scheduler](docs/how-to/configure-scheduler.md) — scheduled sync setup
- [Config Import/Export](docs/how-to/config-import-export.md) — configuration management
- [Edit Dock](docs/how-to/edit-dock.md) — dock editing with file migration
- [Move Sync Item](docs/how-to/move-sync-item.md) — move items between docks
- [Advanced Sync Options](docs/how-to/advanced-sync-options.md) — exclude patterns, path override, proxy
- [Troubleshooting](docs/how-to/troubleshooting.md) — common issues and error reference

### Reference
- [API Reference](docs/reference/api.md) — complete REST API documentation
- [Config Schema](docs/reference/config-schema.md) — JSON config format
- [Settings](docs/reference/settings.md) — settings table and data locations
- [Errors](docs/reference/errors.md) — error categories and sync exceptions

### Explanation
- [Architecture](docs/explanation/architecture.md) — tech stack and project structure
- [Domain Model](docs/explanation/domain-model.md) — Dock/GitRepository/SyncItem/SyncTask
- [Design Philosophy](docs/explanation/design-philosophy.md) — name origin and metaphors

### Contributing
- [Build from Source](docs/contributing/build-from-source.md) — build, develop, test
- [Contributing Guide](docs/contributing/contributing.md) — Git conventions and rules

### Roadmap
- [Overview](docs/roadmap/overview.md) — completed features and future plans
- [Value Assessment](docs/roadmap/value-assessment.md) — scoring system
- [Changelog](docs/roadmap/changelog.md) — completed optimization items

## License

MIT
