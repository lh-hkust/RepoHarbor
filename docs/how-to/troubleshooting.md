# Troubleshooting & FAQ

## Error Categories

| Category | HTTP Status | Description | Troubleshooting |
|------|------------|------|---------|
| `validation` | 400 | Invalid input or path | Check request parameters and path format |
| `not_found` | 404 | Resource not found | Verify the ID is correct |
| `conflict` | 409 | Conflict | Wait for the in-progress sync to complete |
| `network` | 502 | Git network error | Check network connection and proxy settings |
| `auth` | 401 | Authentication failed | Check Git credentials (SSH keys or token) |
| `git_error` | 502 | Git operation failed | Check `cargo run` terminal output |
| `api_rate_limit` | 429 | GitHub API rate limit | Wait for the limit to reset or use a token |
| `database` | 500 | Database error | Check disk space and database file |

## Sync Anomalies

The following anomalies may be detected during sync:

| Type | Description | Action |
|------|------|---------|
| `MassDeletion` | Deletion ratio exceeds 50% of total files | Review the deletion list, then force sync or skip |
| `LicenseTypeChange` | LICENSE file type changed | Confirm whether the license change is expected |
| `SourceUnavailable` | Source repository unreachable | Check network and whether the repository exists |

If anomalies are present, the preview task completes with anomaly details, pushed via the `task_completed` SSE event. The user can review and decide whether to proceed.

## Common Issues

### Sync shows "Sync in progress" (409)

The same sync item cannot be synced concurrently. Wait for the current task to complete or cancel it via `POST /api/tasks/:id/cancel`.

### Private repositories won't sync

Ensure your local Git is already authenticated (SSH keys or credential helper). RepoHarbor does not store tokens.

### Scheduler not working

1. Check that `scheduler_enabled` is `true`
2. Check the dock-level `scheduler_enabled`
3. Check that the sync item's `sync_frequency` is set

### Release asset checksum mismatch

Choose how to handle:
- `overwrite` — Overwrite the local file
- `keep_existing` — Keep the local file
- `skip_mismatched` — Skip mismatched files (default)
