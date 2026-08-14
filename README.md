# RepoHarbor

[中文文档](README.zh-CN.md)

RepoHarbor is a cross-platform, low-memory tool for mirroring GitHub repositories, repository subdirectories, and GitHub Releases artifacts into local folder trees.

It is built with a Rust core library (Axum web server) and a React frontend, designed for web-first deployment with a Tauri desktop wrapper planned for a later phase. It uses the operating system's existing `git` executable and credentials — it stores no accounts or tokens.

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

The name works in both English and Chinese (仓库港湾). The harbor master metaphor fits the tool's role: managing what comes in, organizing it, checking for dangers, and keeping a log of every arrival.

## Features

- Multiple user-selected root directories, displayed as one folder tree.
- Expandable path-based folder groups such as `tools/browser` beneath each root.
- GitHub repository, `tree/<branch>/<path>` directory, and GitHub Releases links.
- Batch source addition and optional custom destination names.
- Per-item mirror mode, with a file-by-file preview before every write.
- Manual single-item synchronization and scope-aware batch synchronization.
- Drag a sync item to another root directory or folder group, with an option to move its managed local destination too.
- Multi-destination sync: deliver one source to multiple local folders via copy or symlink.
- Config import/export, persistent light/dark appearance, and no account or token storage.
- Scheduled sync with per-item frequency (hourly, daily, weekly, or cron).
- Run logs with filtering, sorting, and failure classification.
- Optional LLM-assisted safety checks before sync confirmation.

RepoHarbor uses the system's existing `git` executable and credentials. Private repositories work when Git can already authenticate on the machine.

## Safety

Synchronizing never starts without a preview and confirmation. Mirror mode may remove files from a destination when they do not exist in the source; disabling mirror mode preserves local extra files.

`.git`, `.DS_Store`, and `node_modules` are never changed by synchronization. Deleting a root directory or folder group recursively removes its configuration. You may separately opt in to delete the affected managed destinations; RepoHarbor never deletes the root directory itself or unrelated local files inside it.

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
docs/         Architecture decisions and configuration contract
```

## License

MIT
