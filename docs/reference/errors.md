# Error Categories and Sync Exceptions

## Error Categories

| Category | HTTP Status | Description |
|----------|------------|-------------|
| `validation` | 400 | Invalid input or path |
| `not_found` | 404 | Resource not found |
| `forbidden` | 403 | Access forbidden |
| `conflict` | 409 | Conflict (e.g., duplicate target, sync in progress) |
| `auth` | 401 | Authentication failed |
| `network` | 502 | Git network error |
| `git_error` | 502 | Git operation failed |
| `api_rate_limit` | 429 | GitHub API rate limited |
| `quota` | 507 | Insufficient disk space |
| `server` | 500 | Internal server error |
| `database` | 500 | Database error |

## Sync Exceptions

When `detect_exceptions` identifies issues, the preview response includes an `exceptions` array:

| Type | Description |
|------|-------------|
| `MassDeletion` | Deletion ratio exceeds 50% of total file count |
| `LicenseTypeChange` | LICENSE file type changed (Warning or Critical severity) |
| `SourceUnavailable` | Source repository is unreachable |

If exceptions exist, the preview task completes with exception details, pushed via the `task_completed` SSE event. The user can review them and decide whether to proceed with execution.

## 409 Conflict Scenarios

- Initiating a sync on an item that is already syncing: `{ "error": "Sync in progress", "category": "conflict" }`
- Initiating a sync during a dock migration: `{ "error": "Dock migration in progress", "category": "conflict" }`
