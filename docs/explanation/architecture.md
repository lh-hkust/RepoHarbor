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
