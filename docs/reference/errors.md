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

If exceptions exist, the preview task settles as `awaiting_confirmation` (the exception summary is stored on its `error_message`/`error_category`) instead of `success`, and the details are pushed via the `task_completed` SSE event. The user can review them and decide whether to proceed with execution.

`MassDeletion` is the safety red line beyond the preview: any full sync — scheduled, manual execute or retry — that would apply a mass deletion is parked as `awaiting_confirmation` with `error_category: "mass_deletion"` (nothing is applied, an error-level notification reports the counts) and only a run explicitly confirmed with `force` (`POST /api/sync/execute` with `force: true`) applies it. The guard applies only to mirror items — deletions propagate to the dock only in mirror mode, so non-mirror items are not checked — and while the decision is open the scheduler pauses the item: the first parked row is the single decision point until it is confirmed (`force`) or cancelled.

## 409 Conflict Scenarios

- Initiating a sync on an item that is already syncing: `{ "error": "Sync in progress", "category": "conflict" }`
- Initiating a sync during a dock migration: `{ "error": "Dock migration in progress", "category": "conflict" }`
