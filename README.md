<div align="center">

<picture>
 <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
 <source media="(prefers-color-scheme: light)" srcset="docs/assets/logo-light.svg">
 <img alt="RepoHarbor anchor logo" src="docs/assets/logo-light.svg" height="120">
</picture>

# ⚓ RepoHarbor

## Mirror GitHub repos, subdirectories & release assets to local folder trees

**GitHub is the ocean of repositories. RepoHarbor is your local harbor.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.10.0-green.svg)](CHANGELOG.md)
[![Rust](https://img.shields.io/badge/Rust-1.97-orange.svg)](https://www.rust-lang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey.svg)](#system-requirements)
[![Memory](https://img.shields.io/badge/memory-15--25MB%20RSS-orange.svg)](#design-principles)

`Rust (Axum)` · `React + TypeScript` · `15-25MB RSS` · `Cross-platform`

**v1.10.0** · MIT License

🏗️ Dock-based organization · 🔄 Mirror mode · ⏰ Scheduled sync · 🛡️ Anomaly detection · 🌐 EN/ZH bilingual

[English](README.md) · [中文文档](README.zh-CN.md)

</div>

---

RepoHarbor is a cross-platform, low-memory tool for mirroring GitHub repositories, repository subdirectories, and GitHub Releases artifacts into local folder trees.

It uses the operating system's existing `git` executable and credentials — it stores **no accounts or tokens**.

## Why "RepoHarbor"?

GitHub is the ocean of repositories; RepoHarbor is your local harbor where they dock. The whole product is built on a maritime metaphor:

| Metaphor | What it means in RepoHarbor |
|---|---|
| 🏗️ **Docks** | Group-level harbors — each dock has its own root path and naming strategy |
| 📦 **Cargo inspection** | Preview confirmation — file-level changes are shown for review before every sync |
| 🛃 **Customs check** | Optional LLM pre-sync analysis to detect mass deletions, license changes, suspicious artifacts |
| 🌊 **Tides** | Scheduling — repositories sync at your configured rhythm, like tides arriving on time |
| 📜 **Harbor log** | Per-sync run log: status, file counts, failure categories |

→ See the full [Design Philosophy](docs/explanation/design-philosophy.md) and [Port 8427 rationale](docs/explanation/design-philosophy.md#port-number-8427).

## Features

### Core

- **Dock-based organization** — independent root paths and naming strategies per dock
- **Fleets** — nested, many-to-many repository groups that never move a file
- **Repository management** — add by URL, deduplicated, shareable across docks
- **Three-column UI** — dock list · repository list · sync item panel
- **Mirror mode** — make the destination an exact copy of the source
- **GitHub Releases sync** — download assets with platform/format filtering
- **Sync scheduler** — per-item frequency with dock-level toggle
- **Config import/export** — v3 auto-migration, secure key exclusion
- **Multi-language UI** — English and Chinese

### Safety & Insights

- **Exception detection** — mass deletion, license change, source unavailable
- **Storage statistics dashboard** — file counts, total sizes, cache usage across docks
- **Disk space protection** — checks available space before sync operations
- **First-use guided tour** — a 6-step onboarding tour, replayable from Settings → General

### Repository list

A 5-column table with aggregated info (platform badge, name, owner, sync item count, dock names, aggregated status, size), hover action buttons (sync/stop, pause/resume, delete), click hot zones (repo name → drawer, status → popover, size → popover), and a delete confirmation modal with impact preview.

→ See [Basic Usage](docs/tutorials/basic-usage.md) for the full feature walkthrough.

## Safety

Synchronizing never starts without a preview. Mirror mode may remove files absent from the source; disabling mirror mode preserves local extras. `.git`, `.DS_Store`, and `node_modules` are never modified. RepoHarbor never deletes unrelated local files.

→ See [Mirror Mode](docs/how-to/mirror-mode.md) for the safety mechanisms.

## Quick Start

### Option A — Download a release

1. Go to the [Releases page](../../releases) and download the artifact for your platform.
2. Run the executable (or extract the portable archive and run `start.bat` / `start.sh`).
3. Open <http://localhost:8427> in your browser.

### Option B — Build from source

```bash
# Prerequisites: Rust 1.97+ (incl. cargo), Node.js 22+ (incl. npm), git in PATH

# 1. Build the frontend (output to frontend/dist/)
cd frontend && npm ci && npm run build && cd ..

# 2. Build the server (frontend embedded via rust-embed)
cargo build --release -p repoharbor-server

# 3. Run (default port 8427)
cargo run --release -p repoharbor-server

# Or specify a custom port:
cargo run --release -p repoharbor-server -- --port 3000
```

### Option C — Run with Docker

```bash
docker compose up        # uses docker-compose.yml + Dockerfile
```

<details>
<summary><b>Windows installer details</b></summary>

The Windows setup wizard (`*-setup.exe`) provides:

- **Per-user installation** — no UAC prompt, installs to `%LOCALAPPDATA%\Programs\RepoHarbor`
- **Path memory** — upgrades automatically reuse the previous install path
- **Auto mode detection** — detects new vs. upgrade installation
- **Port conflict check** — warns if port 8427 is in use before installing
- **Post-install options** — "Run RepoHarbor" and "View README" checkboxes

</details>

### System Requirements

| Requirement | Details |
|---|---|
| **OS** | Windows 10+ (64-bit), Linux (x64/arm64), or macOS (x64/arm64) |
| **Git** | Installed and available in `PATH` |
| **Network** | Access to `github.com` |
| **Disk** | ~20MB for the app + space for mirrored repositories |

→ See [Getting Started](docs/tutorials/getting-started.md) for detailed installation.

## Architecture

```mermaid
graph LR
    subgraph Frontend["Frontend (embedded via rust-embed)"]
        UI["React 18 + TypeScript<br/>Vite"]
    end
    subgraph Backend["Rust (Axum)"]
        API["HTTP API + SSE"]
        Engine["Sync Engine"]
        Sched["Scheduler"]
        Git["Git CLI<br/>(system git)"]
        DB[("SQLite<br/>(sqlx)")]
    end
    GH[("GitHub")]

    UI <-->|localhost:8427| API
    API --> Engine
    Engine --> Sched
    Engine --> Git --> GH
    Engine --> DB
    Sched --> DB
```

- **Backend:** Rust (Axum web server, SQLite via sqlx, system `git` CLI) — 4-crate Cargo workspace (`core` / `server` / `scripts`)
- **Frontend:** React 18, TypeScript, Vite — embedded into the server binary via `rust-embed`
- **No credential storage:** uses the system's existing `git` and login state, stores no tokens
- **Low memory:** target 15-25MB RSS, suitable for long-running background operation

→ See [Architecture](docs/explanation/architecture.md) and [Domain Model](docs/explanation/domain-model.md) for details.

### Design Principles

1. **Safety first** — all sync operations require preview confirmation; mirror mode has built-in protections
2. **No credentials** — uses the system's existing Git authentication, stores no tokens
3. **Low resource** — target 15-25MB memory, suitable for long-running background operation
4. **Cross-platform** — full support for Windows, Linux, and macOS
5. **Optional features** — non-core features can be disabled at runtime — see [Feature Classification](docs/explanation/design-philosophy.md#feature-classification)

## Documentation

### Tutorials
| Guide | Covers |
|---|---|
| [Getting Started](docs/tutorials/getting-started.md) | Installation and system requirements |
| [Basic Usage](docs/tutorials/basic-usage.md) | Create docks, add repos, sync |

### How-to Guides
| Guide | Covers |
|---|---|
| [Sync Releases](docs/how-to/sync-releases.md) | GitHub Releases sync operations |
| [Mirror Mode](docs/how-to/mirror-mode.md) | Mirror mode configuration |
| [Configure Scheduler](docs/how-to/configure-scheduler.md) | Scheduled sync setup |
| [Config Import/Export](docs/how-to/config-import-export.md) | Configuration management |
| [Edit Dock](docs/how-to/edit-dock.md) | Dock editing with file migration |
| [Move Sync Item](docs/how-to/move-sync-item.md) | Move items between docks |
| [Import Repositories from an Account](docs/how-to/import-repos-from-account.md) | Import starred / watched lists |
| [Manage Fleets](docs/how-to/manage-collections.md) | Group repositories by topic without moving files |
| [Advanced Sync Options](docs/how-to/advanced-sync-options.md) | Exclude patterns, path override, proxy |
| [Troubleshooting](docs/how-to/troubleshooting.md) | Common issues and error reference |

### Reference
| Guide | Covers |
|---|---|
| [API Reference](docs/reference/api.md) | Complete REST API documentation |
| [Config Schema](docs/reference/config-schema.md) | JSON config format |
| [Settings](docs/reference/settings.md) | Settings table and data locations |
| [Errors](docs/reference/errors.md) | Error categories and sync exceptions |

### Explanation & Contributing
| Guide | Covers |
|---|---|
| [Architecture](docs/explanation/architecture.md) | Tech stack and project structure |
| [Domain Model](docs/explanation/domain-model.md) | Dock / GitRepository / SyncItem / SyncTask / Collection |
| [Design Philosophy](docs/explanation/design-philosophy.md) | Name origin, metaphors, feature classification |
| [Build from Source](docs/contributing/build-from-source.md) | Build, develop, test |
| [Contributing Guide](docs/contributing/contributing.md) | Git conventions and rules |

### Roadmap
- [Overview](docs/roadmap/overview.md) — completed features and future plans
- [Value Assessment](docs/roadmap/value-assessment.md) — scoring system
- [Changelog](CHANGELOG.md) — version history

## Contributing

Contributions are welcome! Please read the [Contributing Guide](docs/contributing/contributing.md) for Git conventions, branch management, and the pre-commit checklist.

Quick reference:

- Commit format: `<type>(<scope>): <subject>` (Conventional Commits)
- Pre-commit: `cargo fmt --check && cargo clippy -- -D warnings` (then `cargo test` before a PR)
- One-shot check: `./scripts/check.sh`

## Acknowledgements

RepoHarbor is developed by **[@lh-hkust](https://codehub-dg-g.huawei.com/l00511986)** with contributions from the community.

## License

[MIT](LICENSE) © lh-hkust
