# Logging Standard

This document defines the logging conventions for RepoHarbor. All code (Rust backend and TypeScript frontend) must follow these rules.

## Quick Rules

1. **Always use structured fields** — `tracing::warn!(error = %e, task_id = %task_id, "message")`, never `tracing::warn!("message: {}", e)`
2. **Lowercase, past-tense messages** — `"failed to update task status"`, not `"Failed to update task status"`
3. **Module prefix** — start every message with `module_name:` (e.g., `"scheduler: failed to list items"`)
4. **`error = %e` for errors** — always Display format in a structured field, never `{:?}` Debug or inline `{e}`
5. **Include entity IDs** — every error/warn in a task context must include `task_id` and/or `item_id` as structured fields
6. **No secrets in logs** — run through `redact_credentials()` before logging any URL or error that may contain credentials

## Log Levels

| Level | When to use |
|-------|-------------|
| `error!` | Operation failed, cannot recover, user action needed |
| `warn!` | Operation failed but was handled; degraded functionality |
| `info!` | Significant lifecycle events only (server start/stop, task start/complete, data migration) |
| `debug!` | Diagnostic info: scheduler ticks, task phase transitions, cache lookups |
| `trace!` | Fine-grained I/O: file reads, DB query params, HTTP request details |

## Structured Field Conventions

| Field | Format | Example |
|-------|--------|---------|
| `error` | `error = %e` | `error = %db_err` |
| `task_id` | `task_id = %task_id` | |
| `item_id` | `item_id = %item_id` | |
| `dock_id` | `dock_id = %dock_id` | |
| `path` | `path = %path.display()` | |
| `duration_secs` | `duration_secs = %secs` | |

- Never use bare field names without `%` or `?`
- Never use `err` or `e` as field names — always `error`
- For secondary/cleanup errors, use `error = %cleanup_err`

## Message Phrasing

- Lowercase first letter: `"failed to write manifest"` not `"Failed to write manifest"`
- Past tense for errors: `"failed to X"`, `"X failed"`
- Concise — let structured fields carry the data
- Do not repeat structured field values in the message text
- Module prefix: `snake_case:` — e.g., `"task_manager: failed to update status"`, `"snapshot: timed out"`

## Module Prefixes

| Module | Prefix |
|--------|--------|
| `task_manager.rs` | `task_manager:` |
| `scheduler_loop.rs` | `scheduler:` |
| `snapshot.rs` (snapshots) | `snapshot:` |
| `snapshot.rs` (stats cache) | `stats_cache:` |
| `scheduler_loop.rs` (orphan cleanup) | `orphan_cleanup:` |
| `releases.rs` | `releases:` |
| `git.rs` | `git:` |
| `sync.rs` | `sync:` |
| `paths.rs` | `paths:` |
| `task_events.rs` | `sse:` |
| `platform_fixup.rs` | `platform_fixup:` |
| `main.rs` | (no prefix for lifecycle logs, `panic:` for panics) |

## tokio::spawn Rules

- Every `tokio::spawn` that runs business logic must handle panics
- Pattern: wrap the spawned future or supervise the `JoinHandle`
- On panic: log `error!` with `task_id`/`item_id`, mark DB status as failed

## #[instrument] Rules

Add `#[tracing::instrument]` to key async functions that span multiple log-worthy operations:
- `submit_task`, `run_sync_worker`, `run_preview_worker`, `run_release_worker`
- `execute_sync_phases`, `execute_preview_phases`, `execute_release_phases`
- `collect_snapshot`, `collect_stats_cache`, `scheduler_tick`

Include entity IDs as instrument fields: `#[instrument(skip(self), task_id, item_id)]`

## Error Context Requirements

Every `error!` or `warn!` in a failure path must include:
1. **What operation was being attempted** (in the message)
2. **Which entity** (as structured fields: `task_id`, `item_id`, `dock_id`)
3. **What went wrong** (as `error = %e`)
4. **Relevant inputs** (URL, path, branch — as structured fields, redacted if sensitive)

## Sensitive Data

- Never log raw tokens, passwords, API keys, or secrets
- Run URLs through `redact_credentials()` before logging
- Avoid logging full file system paths that reveal user home directories
- Panic handler must filter through `redact_credentials()`

## Frontend Logging

- Use the `logger` utility (`frontend/src/utils/logger.ts`), not raw `console.*`
- `logger.error` for unexpected errors indicating bugs
- `logger.warn` for recoverable failures (localStorage, clipboard, date formatting)
- Logger respects build mode: no output in production unless explicitly enabled
- React Error Boundary wraps `<App />` to catch render errors
- Global `window.onerror` and `unhandledrejection` handlers installed

## Log Infrastructure

- `RUST_LOG` env var controls log level (documented in `.env.example`)
- Default: `repoharbor_server=info,tower_http=info` when `RUST_LOG` is unset
- User's `RUST_LOG` is always respected — no hardcoded overrides
- Panic hook captures backtrace
- Startup banner logs version, data directory, and effective log level

## LAN Access Logging

LAN access uses the `lan:` module prefix for all structured log entries.

### Module prefix

Every LAN log entry uses the `lan:` prefix, followed by a lowercase past-tense description:

```
lan: enabled lan listener
lan: revoked session
lan: rejected control plane request
```

### Secret fields

The following fields must **never** appear in logs:

- **Invite codes** — only the digest (SHA-256) is stored; the plaintext is never logged.
- **`poll_token`** — only the hash is stored; the plaintext is never logged.
- **Session tokens** — only the hash is stored; the plaintext is never logged.
- **CSRF tokens** — never logged.
- **Certificate private keys** — never logged, never exported.
- **Platform tokens** — never logged.
- **LLM API keys** — never logged.
- **URLs with credentials** — run through `redact_credentials()` before logging.

### Remote request audit

Remote non-idempotent requests on the LAN listener record:

- `session_id` — the session identifier (not a credential).
- `peer_ip` — the socket peer address.
- `method` — the HTTP method.
- `path` — the request path (sanitized: control characters stripped).

### Lifecycle and control-plane audit

Lifecycle events (generate invite, approve, reject, revoke, revoke-all, enable, disable, resign, SAN drift, certificate expiry rejection, runtime stop trigger) are logged at `info!` or `warn!` level. Control-plane write operations and refused requests are also logged. Refused requests log only the method and path category, never the `Origin` or other header values (beyond the fact of refusal).

### Sanitization

All remote-supplied strings are sanitized (control characters and `\r\n` stripped) before being written to logs to prevent log injection. Audit functions (`sanitize_log_text`, `sanitize_path`, `sanitize_url`) are provided by the `lan::audit` module and must be used by all LAN code paths.
