<div align="center">

# ⚓ RepoHarbor

### Mirror GitHub repos, subdirectories & release assets to local folder trees

**GitHub is the ocean of repositories. RepoHarbor is your local harbor.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.6.0-green.svg)](CHANGELOG.md)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey.svg)](#)
[![Memory](https://img.shields.io/badge/memory-15--25MB%20RSS-orange.svg)](#)

**v1.6.0** · MIT License · Rust (Axum) + React + TypeScript

🏗️ Dock-based organization · 🔄 Mirror mode · ⏰ Scheduled sync · 🛡️ Anomaly detection
💾 15-25MB RSS · 🌐 EN/ZH bilingual · 🧪 596 + 266 tests passing

[中文文档](README.zh-CN.md)

</div>

---

RepoHarbor is a cross-platform, low-memory tool for mirroring GitHub repositories, repository subdirectories, and GitHub Releases artifacts into local folder trees.

It uses the operating system's existing `git` executable and credentials — it stores no accounts or tokens.

## Why "RepoHarbor"?

GitHub is the ocean of repositories. RepoHarbor is your local harbor where they dock — with **docks** for grouping, **cargo inspection** for preview-before-sync, **customs check** for LLM safety analysis, and **tides** for scheduled sync.

→ See [Design Philosophy](docs/explanation/design-philosophy.md) for the full metaphor table.

## Features

- **Dock-based organization** — independent root paths and naming strategies
- **Repository management** — add by URL, deduplicated, shareable across docks
- **Repository list** — 5-column table with aggregated info (platform badge, name, owner, sync item count, dock names, aggregated status, size), hover action buttons (sync/stop, pause/resume, delete), click hot zones (repo name → drawer, status → popover, size → popover), delete confirmation modal with impact preview
- **Three-column UI** — dock list | repository list | sync item panel
- **Mirror mode** — make destination an exact copy of source
- **GitHub Releases sync** — download assets with platform/format filtering
- **Sync scheduler** — per-item frequency with dock-level toggle
- **Exception detection** — mass deletion, license change, source unavailable
- **Config import/export** — v3 auto-migration, secure key exclusion
- **Multi-language UI** — English and Chinese
- **First-use guided tour** — a 6-step onboarding tour on the dashboard walks new users through docks, repositories, sync items and task history; it appears automatically only once (when a new feature or an important update lands) and can be replayed or turned off in Settings → General
- **Low memory** — target 15-25MB RSS
- **Storage statistics dashboard** — view storage usage across all docks, including file counts, total sizes, and cache usage
- **Disk space protection** — checks available disk space before sync operations

→ See [Basic Usage](docs/tutorials/basic-usage.md) for the full feature walkthrough.

## Safety

Synchronizing never starts without a preview. Mirror mode may remove files absent from source; disabling mirror mode preserves local extras. `.git`, `.DS_Store`, and `node_modules` are never modified. RepoHarbor never deletes unrelated local files.

→ See [Mirror Mode](docs/how-to/mirror-mode.md) for safety mechanisms.

## Quick Start

1. Download from [Releases](../../releases) (or [build from source](docs/contributing/build-from-source.md))
2. Run the executable
3. Open `http://localhost:8427`

### Windows Installer

The Windows setup wizard (`*-setup.exe`) provides:

- **Per-user installation** — no UAC prompt, installs to `%LOCALAPPDATA%\Programs\RepoHarbor`
- **Path memory** — upgrades automatically reuse the previous install path
- **Auto mode detection** — automatically detects new vs. upgrade installation
- **Port conflict check** — warns if port 8427 is in use before installing
- **Post-install options** — "Run RepoHarbor" and "View README" checkboxes

→ See [Getting Started](docs/tutorials/getting-started.md) for detailed installation.

## Built With

Rust (Axum) + React + TypeScript — [Architecture](docs/explanation/architecture.md)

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
- [Import Repositories from an Account](docs/how-to/import-repos-from-account.md) — import starred and watched lists into a dock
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