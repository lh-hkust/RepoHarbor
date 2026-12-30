# API Reference

All endpoints are prefixed with `/api`. Responses are JSON. Errors return `{ "error": "...", "category": "..." }` with the corresponding HTTP status code.

## Health

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/health` | Health check — returns `{ "status": "ok" }` |

## Docks

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/docks` | List all docks |
| `POST` | `/api/docks` | Create a dock (body: `{ "name": "...", "root_path": "...", "naming_strategy": "{owner}/{repo}", "scheduler_enabled": true }`) |
| `GET` | `/api/docks/:id` | Get dock details |
| `PATCH` | `/api/docks/:id` | Update a dock (name, root_path, naming_strategy, default_proxy, default_sync_frequency, scheduler_enabled, move_files). Modifying root_path or naming_strategy triggers a file migration preview confirmation flow. Setting `scheduler_enabled: false` cancels any running sync tasks for that dock. |
| `DELETE` | `/api/docks/:id` | Delete a dock |
| `GET` | `/api/docks/:id/overlaps` | Check for path overlaps with other docks |
| `GET` | `/api/docks/:id/deletion-preview` | Preview the impact of deleting a dock |
| `POST` | `/api/docks/:id/edit-preview` | Preview dock edit changes (body: `{ "root_path": "...", "naming_strategy": "..." }`). Returns affected items' old/new paths, file counts, sizes, and truncation flags. |
| `POST` | `/api/docks/:id/recover` | Clear the `migration_failed` dead state so the dock can be edited, scheduled and deleted again. Only valid while `migration_state` is `migration_failed`: a migrating dock returns `409`, a dock in any other state returns `409` (nothing to recover), an unknown id returns `404`. Recovery keeps the stored path/naming configuration and the current file layout as-is and does **not** retry the failed migration; re-run the path change afterwards to move files again. |
| `POST` | `/api/docks/:id/repositories` | Add a repository to a dock (body: `{ "repo_id": "...", "create_default_sync_items": true, "default_branch": "develop" }`). When `create_default_sync_items` is true (the default) and the repository has no default sync item in this dock yet, one is created. Its branch is `default_branch` when that field holds a non-blank string, and `main` otherwise (the field absent, `null` or blank). The path-conflict check looks at a candidate item on the same branch. Without `default_branch` the behavior is unchanged. |
| `DELETE` | `/api/docks/:id/repositories/:repo_id` | Remove a repository from a dock |

## Collections (Fleets)

Collections (displayed as **Fleets** in the UI; the API resource name stays `collections`) are pure-metadata named containers that group repositories in a nested tree: a repository may belong to any number of collections, and none of these operations moves files, touches sync items or triggers a sync — a collection only marks a repository, it never relocates it. Memberships are batch-capped at 100 repository ids per request.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/collections` | Every collection, flattened, ordered by `parent_id` (root level first), then `position`, then `id`. Each entry: `{ "id", "parent_id" (null = root level), "name", "position", "created_at", "updated_at", "repo_count", "repo_count_recursive" }` — the direct and the recursive member counts of the fleet. An empty library answers `[]` |
| `GET` | `/api/collections/stats` | The fleet metrics of every collection over its recursive subtree, one entry per collection (see [Collection stats](#collection-stats)) |
| `POST` | `/api/collections` | Create a collection (body: `{ "name": "...", "parent_id": "...", "position": 2 }` — `parent_id` and `position` optional). The name must be 1..64 characters after trimming and unique among the siblings of its parent, ignoring case; the tree depth stays ≤ 10 (the root counting as 0). `position` inserts the fleet at that sibling slot (later siblings shift back); the default appends to the end. Returns 201 with the created `Collection`. Errors: 409 `collection_name_conflict`; 404 `collection_parent_not_found`; 400 `collection_depth_exceeded`; 400 for an invalid name |
| `PATCH` | `/api/collections/:id` | Rename, move and/or reorder in one update — every body field is optional: `name`, `parent_id`, `position`. An omitted field keeps its stored value; an explicit `"parent_id": null` moves the fleet to the root level; `"parent_id": "..."` moves it under that collection; `position` re-inserts at that sibling slot. Returns the updated `Collection`. Errors: 404 `collection_not_found` / `collection_parent_not_found`; 409 `collection_name_conflict`; 400 `collection_cycle` (the new parent is the fleet itself or one of its descendants) / `collection_depth_exceeded` / invalid name |
| `DELETE` | `/api/collections/:id` | Delete a collection: its children move up one level (appended after the deleted fleet's remaining siblings) and its memberships are released; repositories, sync items and files are untouched. Answers **204 with no body**. Errors: 404 `collection_not_found` |
| `POST` | `/api/collections/:id/repos` | Add repositories in a batch (body: `{ "repo_ids": ["..."] }`, at most 100; duplicates count once). Idempotent: repositories that are already members are skipped and reported. The whole batch is validated before anything is written, so a missing repository leaves no partial residue. Returns `{ "added": n, "skipped": n }`. Errors: 400 `collection_batch_limit`; 404 `collection_not_found` / `repo_not_found` |
| `DELETE` | `/api/collections/:id/repos` | Remove repositories in a batch (body: `{ "repo_ids": [...] }`, at most 100). Removing memberships never cascades into repositories, sync items or files; ids that are not members (or no longer exist) are harmlessly counted as 0. Returns `{ "removed": n }`. Errors: 400 `collection_batch_limit`; 404 `collection_not_found` |

See [Collection Error Codes](errors.md#collection-error-codes) for the machine-readable codes these endpoints answer with.

### Collection stats

`GET /api/collections/stats` aggregates one entry per collection over its recursive subtree:

- Fields: `{ "id", "repo_count", "repo_count_recursive", "total_size", "item_count", "status_breakdown", "last_sync_at" }`.
- `repo_count` counts the direct members, `repo_count_recursive` the members of the whole subtree; a repository in two sibling fleets counts once per fleet.
- `total_size` sums the members' `total_size`, `item_count` their sync item counts (both recursive).
- `status_breakdown` — `{ "success", "failed", "paused", "in_progress", "other" }`: each member repository lands in exactly one bucket, by priority `failed` (any sync item failed — also when it is paused afterwards) > `in_progress` (active tasks) > `paused` (all items paused) > `success` (all items succeeded) > `other` (not synced, partial, or no sync items).
- `last_sync_at` — the latest `last_synced_at` of the recursive members' sync items; `null` when none ever synced. An empty library answers `[]`.

Fleets are not part of the configuration export: neither the fleet tree and its memberships nor the three fleet settings ([`collection_removal_behavior`](settings.md#fleets), `collection_panel_visible`, `collection_filter_recursive`) are written to an exported configuration. An incremental import leaves fleets and these settings untouched. A full import rebuilds the repository table and with it clears every membership (`repo_collections`) while keeping the fleet tree (`collections`) itself, and resets the three fleet settings to their defaults.

## Repositories

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/repositories` | List all repositories (optional: `?dock_id=...`). Returns aggregate fields: `sync_item_count`, `dock_names`, `aggregated_status`, `has_dirty_items`. The fleet filter (see [Collections](#collections-fleets)): `?collection_id=...&include_descendants=true\|false` keeps the member repositories of that collection — the whole subtree by default, only the direct members with `include_descendants=false`. An unknown `collection_id` matches nothing (empty 200). The fleet filter AND-combines with `dock_id`, `size_*` and `sort_*`. Without `collection_id` the response is byte-for-byte the legacy one |
| `POST` | `/api/repositories` | Create a repository from a URL (body: `{ "url": "https://github.com/owner/repo" }`). Creating a new repository also links sync items whose `repo_url` exactly equals the new repository's url and whose `repo_id` is still NULL (import leftovers; best-effort, never fails the creation). A url that already exists returns the existing repository without relinking. |
| `GET` | `/api/repositories/:id` | Get repository details. The detail carries a `collections` array of the repository's direct fleets: `[{ "id": "...", "name": "..." }]` (always present, possibly empty; memberships are N:N) |
| `GET` | `/api/repositories/:id/delete-preview` | Preview the impact of deleting a repository. Returns sync_items, sync_tasks, dock_repository associations that will be cascade-deleted, plus a list of local files. The preview also carries `collection_count` — the number of the repository's direct fleet memberships that the deletion releases (INV-RC-3; always present, 0 included) |
| `DELETE` | `/api/repositories/:id` | Delete a repository. Cascade-deletes associated sync_items, sync_tasks, dock_repository records, and the repository itself. Optional `?delete_files=true` to also delete locally synced files |
| `GET` | `/api/repositories/:id/branches` | List branches for a repository. Returns `{ "branches": ["master", ...], "default_branch": null, "truncated": false, "error": false }`. `default_branch` may be null if the git library cannot determine it. `truncated` is true when the branch list exceeds 100 entries. `error` is true when branch listing fails (check server logs). |

## Sync Items

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/sync-items` | Create a sync item (body: `{ "repo_id", "dock_id", "item_type", "branch", "source_path", "sync_frequency" }`). `item_type` must be `source` or `release`. When `branch` is omitted or empty, the repository's default branch is used as fallback. When `sync_frequency` is omitted (or empty), the dock's `default_sync_frequency` is applied as fallback; an explicit `null` creates the item as manual (see [Sync Frequency](#sync-frequency)). |
| `GET` | `/api/sync-items` | List sync items (query: `?dock_id=&repo_id=&status=`). Response includes `last_commit_date` (repo-level `pushed_at`, null if unavailable) and `latest_release_date` (null if unavailable). |
| `GET` | `/api/sync-items/:id` | Get sync item details |
| `PATCH` | `/api/sync-items/:id` | Update a sync item (mirror, proxy, exclude_patterns, branch, release_filter, local_path_override, sync_frequency, paused). Sending `"sync_frequency": null` (or `""`) clears the schedule to manual; omitting the field leaves the stored value unchanged. |
| `DELETE` | `/api/sync-items/:id` | Delete a sync item |
| `GET` | `/api/sync-items/:id/deletion-preview` | Preview the impact of deleting a sync item |
| `POST` | `/api/sync-items/:id/move` | Move a sync item to another dock (body: `{ "target_dock_id", "move_files": bool }`) |
| `POST` | `/api/sync-items/:id/config-preview` | Preview configuration changes for a sync item |

### Sync Frequency

`sync_frequency` drives the scheduler. Accepted formats (case-sensitive, surrounding whitespace is trimmed):

- Named schedules: `hourly`, `daily`, `daily:HH:MM`, `weekly`, `weekly:D:HH:MM` — time-of-day and day-of-week are approximated as fixed intervals (1 day for `daily`, 7 days for `weekly`).
- Duration strings combining `d`/`h`/`m` units, minimum 1 minute: `1d`, `12h`, `30m`, `1h30m`.

Cron expressions are **not** supported.

Semantics:

- `null` means **manual**: the item is never submitted by the scheduler (an empty string is treated as manual too). Manual items still sync when triggered explicitly.
- Creation (`POST /api/sync-items`): an explicit non-empty request value wins; an explicit `"sync_frequency": null` selects manual directly, explicitly opting out of the dock default; omitting the field (or sending `""`) falls back to the dock's `default_sync_frequency`, and if the dock has none the item is manual. The resolved value is copied once at creation; later changes to the dock default do not affect existing items. An invalid dock default is ignored, and the item stays manual.
- Update (`PATCH /api/sync-items/:id`): an explicit `null` (or `""`) clears the frequency to manual — it does **not** re-apply the dock default; an absent `sync_frequency` field leaves the stored value unchanged.
- Invalid non-empty values are rejected with `400` (`Invalid sync_frequency value: ...`) on both create and update.
- A dock's `default_sync_frequency` is set via `POST`/`PATCH /api/docks` and follows the same accepted formats; an invalid non-empty value is rejected with `400` (`Invalid default_sync_frequency value: ...`) on both create and update. An explicit `null` (or an empty string) clears the default (= no default); omitting the field leaves the stored value unchanged.
- The scheduler additionally skips items that are paused, items whose dock has `scheduler_enabled: false`, and frequencies that fail to parse at scheduling time.

## Sync Tasks

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/sync-tasks` | List all sync tasks (optional: `?limit=20&offset=0` for pagination) |
| `GET` | `/api/sync-tasks?item_id=...` | List sync task history for a specific item |
| `GET` | `/api/sync-tasks?status=...&error_category=...&task_type=...&date_from=...&date_to=...&sort=...&page=...&per_page=...` | Filter/paginate task list. `task_type` accepts `sync` (tasks whose item is not a release item, including tasks without a runtime snapshot), `migrate` (release items), and defensively `source`/`release` (item_type vocabulary). Unknown values return an empty list, matching the status-filter behavior. The type is read from the task's `runtime_config_snapshot` (legacy `repo` snapshots count as `source`) |
| `POST` | `/api/logs/cleanup` | Delete old tasks according to retention policy |
| `GET` | `/api/logs/stats` | Get task log statistics (totals, by status, by failure category) |

Task status values: `pending`, `running`, `success`, `failed`, `cancelled`, `interrupted`, plus `awaiting_confirmation` (a decision point waiting for the user: a release sync finished with checksum conflicts — the conflict reason is stored on the task's `error_message`/`error_category: "checksum_mismatch"` — or a sync/preview hit the mass-deletion guard, recorded with `error_category: "mass_deletion"` and the deletion counts in `error_message`) and `partial` (a conflict resolved by keeping the local version of mismatched files). A guarded sync applies nothing while it parks: the files stay on disk, the item's `last_status` reports `awaiting_confirmation`, and an error-level notification is emitted. A later sync of the item that completes (including a forced confirmation) resolves its parked `awaiting_confirmation` tasks to their real outcome; `POST /api/tasks/:id/cancel` dismisses the decision point instead. Note: a release sync that ends with unresolved conflicts still emits the SSE `task_completed` event with status `success` plus a `checksum_mismatches` payload (this drives the conflict dialog); the persisted task status returned by `GET /api/sync-tasks` and `GET /api/tasks/:id/status` is the source of truth.

## Scheduler

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/scheduler/status` | Get scheduler status (enabled, scheduled item count, per-dock scheduling status) |
| `POST` | `/api/scheduler/toggle` | Enable/disable the scheduler (body: `{ "enabled": bool }`) |

## Sync Operations (Asynchronous)

Sync operations are asynchronous. Preview and execute return HTTP 202 with a task ID. Progress is pushed via SSE.

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/sync/preview` | Start a preview task (body: `{ "item_ids": ["..."] }`). Returns 202 with `[{ task_id, sync_item_id }]`. A preview that detected exceptions settles as `awaiting_confirmation` (with the exception summary on `error_message`/`error_category`) instead of `success`; its `task_completed` event still carries `preview_id`/`preview` and the exception detail on `error`. |
| `POST` | `/api/sync/execute` | Start an execution task from preview results (body: `{ "preview_id": "..." }`, optional `force: true` to apply a detected mass deletion, optional query: `?checksum_action=overwrite\|keep_existing\|skip_mismatched`). A run without `force` is stopped by the mass-deletion guard (more than half of the pending changes are deletions): the task parks as `awaiting_confirmation` with `error_category: "mass_deletion"`, nothing is applied, and an error-level notification reports the counts. `force: true` is the confirmation channel: only such a run applies the deletion and resolves the item's parked decision points. Returns 202 with `{ task_id, status }`. |
| `POST` | `/api/releases/sync` | Start a Release sync task (body: `{ "item_id": "...", "checksum_action": "overwrite\|keep_existing\|skip_mismatched" }`). Returns 202 with `{ task_id, status }`. |
| `POST` | `/api/tasks/:id/cancel` | Cancel a running task (returns 200 with `{ status: "cancel_requested" }`), or terminally cancel a persisted `awaiting_confirmation` task — a checksum conflict or mass-deletion guard decision point the user dismissed (returns 200 with `{ status: "cancelled" }`). Dismissing a mass-deletion park also clears the item's `awaiting_confirmation` state. Returns 404 if the task doesn't exist or is already in another terminal state. |
| `GET` | `/api/tasks/:id/status` | Get one task's status: running tasks report phase/progress; terminal tasks report the persisted status plus `error_message`/`error_category` so polling clients can explain the outcome. |
| `GET` | `/api/tasks/:id/events` | SSE event stream (`text/event-stream`). Pushes `phase_change` and `task_completed` events with a 30-second heartbeat. Returns 404 if the task doesn't exist. |
| `GET` | `/api/events/stream` | Global SSE event stream (`text/event-stream`). Pushes all task events across all tasks, including the events of a disk scan (see [Disk scan status and events](#disk-scan-status-and-events)). |

### Task Event Types (SSE)

- `phase_change`: `{ task_id, phase, current, total }` — progress update (e.g., `phase: "clone"`, `current: 0`, `total: 1`)
- `task_completed`: `{ task_id, status, duration_secs, checksum_mismatches, ... }` — final result (status: `success`/`failed`/`cancelled`). `checksum_mismatches` is `null` when there are no mismatches, or an array of `{ path, old_checksum, new_checksum }` when there are.

### Concurrency Control

A maximum of 4 concurrent tasks. Excess tasks are queued, with status `current_state: "queued"`.

### 409 Conflict

- Initiating a sync on an item that is already syncing returns 409 with `{ "error": "Sync in progress", "category": "conflict" }`.
- Initiating a sync during a dock migration returns 409 with `{ "error": "Dock migration in progress", "category": "conflict" }`.

## GitHub Releases

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/releases/list?owner=...&repo=...` | List recent releases from a GitHub repository |
| `POST` | `/api/releases/preview` | Preview Release sync changes (body: `{ "item_id": "..." }`). Returns 202 with `{ task_id, status }`. The SSE `task_completed` event includes a `preview` field with file-level diff (to download, to delete, unchanged). |
| `POST` | `/api/releases/sync` | Execute a Release sync (body: `{ "item_id": "...", "preview_id": "...", "checksum_action": "overwrite\|keep_existing\|skip_mismatched" }`). When `preview_id` is provided, uses cached preview data; otherwise syncs directly. Returns 202 with `{ task_id, status }`. |
| `POST` | `/api/releases/classify` | Classify assets by platform/architecture (body: `{ "owner": "...", "repo": "...", "proxy": "..." }`). Returns `{ "assets": [{ "name": "...", "os": "windows\|null", "arch": "x64\|null" }], "summary": { "platforms": [...], "architectures": [...] } }`. |

## Configuration

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/config` | Get full configuration (docks, repositories, items, settings) |
| `POST` | `/api/config/import` | Import configuration JSON (body: `{ "json": "..." }`) |
| `GET` | `/api/config/export` | Export configuration JSON (excludes `llm_api_key`) |

## Settings

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/settings` | Get all settings |
| `PUT` | `/api/settings` | Update settings |
| `POST` | `/api/settings/restart` | Restart the server to apply new settings |

## Filesystem

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/fs/browse?path=...` | Browse directory contents |
| `POST` | `/api/fs/validate?path=...` | Validate a path (exists, is_dir, is_readable) |
| `POST` | `/api/fs/mkdir` | Create a directory (body: `{ "path": "..." }`) |
| `GET` | `/api/fs/canonical?path=...` | Get the canonical path |
| `GET` | `/api/fs/system-browse?path=...` | Browse system directory contents (all drives/mounts) |
| `POST` | `/api/fs/system-validate?path=...` | Validate a system path |
| `POST` | `/api/fs/system-mkdir` | Create a system directory (body: `{ "path": "..." }`) |
| `GET` | `/api/fs/system-canonical?path=...` | Get the canonical system path |
| `POST` | `/api/fs/open` | Open a folder in the system file explorer (body: `{ "path": "..." }`) |

## Statistics

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/stats/storage` | Get storage statistics |
| `GET` | `/api/stats/storage-analysis` | Get detailed storage analysis |
| `GET` | `/api/stats/storage-overview` | Get storage overview summary |
| `POST` | `/api/stats/storage-snapshot` | Trigger a storage snapshot (disk scan). Returns 202 with `{ status, task_id }`; 409 with `error_code` `snapshot_in_progress` while a scan runs |
| `GET` | `/api/stats/storage-snapshot` | Get the state of the disk scan: idle, the running scan, or how the last one ended. Read from memory, never walks a directory |
| `GET` | `/api/stats/storage-trend` | Get storage trend over time |
| `GET` | `/api/stats/storage-by-platform` | Get storage breakdown by platform |
| `GET` | `/api/stats/storage-top-repos` | Get top repositories by storage usage (optional query: `?dock_id=&limit=&with_growth=`; `with_growth` adds a `growth` object to every row, see the field notes) |

### Statistics field notes

- `GET /api/stats/storage`: `docks[].dock_path_size.total_size` and `files_count`
  (and the top-level `dock_path_size` totals) come from the dock's most recent
  disk-scan snapshot; when a dock has no snapshot yet, the server walks the dock
  directory once for that request. `data_source` is `db` when taken from a
  snapshot and `fallback` when measured for the request. Sync tasks no longer
  update these numbers.
- `GET /api/stats/storage-overview`: `snapshot_taken_at` is a `string` or `null`
  in `YYYY-MM-DD HH:MM:SS` (UTC) format — the write time of the most recent
  completed disk-scan snapshot, `null` when no snapshot exists. `last_snapshot_at`
  keeps its meaning: the stats-cache collection time.
- `GET /api/stats/storage-overview`: `days_until_full` equals the free space of
  the disk reported by `disk_available_bytes` divided by the growth rate of the
  dock directories on that same disk over the last 30 days; it is `null` when
  the combined growth is not positive, the available space is zero, or fewer
  than three snapshot points exist.
- `GET /api/stats/storage-top-repos`: each row is one repository-and-dock
  combination, and `storage_size` is the summed `storage_size` of the
  combination's sync items, measured when they were last synced (a disk scan
  does not change it); the rows are ordered by `storage_size` descending. Query
  parameters: `dock_id` (optional, only that dock), `limit` (optional, default
  10, capped at 1000; anything but a positive integer returns `400`) and
  `with_growth` (optional, see the next points).
- `GET /api/stats/storage-top-repos`: `with_growth` accepts only `true` or
  `false` (default `false`); any other value returns `400` with
  `with_growth must be true or false` (`error_category` `validation`). Without
  `with_growth`, or with `with_growth=false`, the response is unchanged.
- `GET /api/stats/storage-top-repos?with_growth=true`: every row gains a
  `growth` object holding a `7d` and a `30d` window. A window is `null` when the
  combination has insufficient data; otherwise it is
  `{ "delta", "rate_pct", "from_date", "to_date", "calendar_days" }`:
  `delta` is the size on `to_date` minus the size on `from_date`, in bytes
  (negative when the combination shrank); `rate_pct` is
  `delta ÷ size on from_date × 100` and `null` when that size is 0;
  `from_date` and `to_date` are the two snapshot dates (`YYYY-MM-DD`);
  `calendar_days` is `to_date − from_date + 1`. The server keeps the
  `storage_size` order; ranking by growth is left to the client. Example
  response (`with_growth=true`; the first two rows bridged a weekend without
  snapshots, the third row appeared three days ago with a size of 0, the last
  row has insufficient data):

  ```json
  [
    {
      "repo_id": "6f1c…", "repo_name": "widget", "repo_owner": "acme",
      "dock_id": "d1", "dock_name": "RepoHarbor", "platform": "github",
      "storage_size": 524288000, "sync_items_count": 3, "source_count": 2, "release_count": 1,
      "growth": {
        "7d":  { "delta": 104857600, "rate_pct": 25.0,  "from_date": "2026-12-11", "to_date": "2026-12-18", "calendar_days": 8 },
        "30d": { "delta": 188743680, "rate_pct": 56.25, "from_date": "2026-11-19", "to_date": "2026-12-18", "calendar_days": 30 }
      }
    },
    {
      "repo_id": "a93b…", "repo_name": "legacy-app", "repo_owner": "acme",
      "dock_id": "d1", "dock_name": "RepoHarbor", "platform": "gitlab",
      "storage_size": 104857600, "sync_items_count": 1, "source_count": 1, "release_count": 0,
      "growth": {
        "7d":  { "delta": -26214400, "rate_pct": -20.0, "from_date": "2026-12-11", "to_date": "2026-12-18", "calendar_days": 8 },
        "30d": { "delta": 20971520,  "rate_pct": 25.0,  "from_date": "2026-11-19", "to_date": "2026-12-18", "calendar_days": 30 }
      }
    },
    {
      "repo_id": "c07d…", "repo_name": "new-service", "repo_owner": "acme",
      "dock_id": "d2", "dock_name": "Alpha", "platform": "github",
      "storage_size": 314572800, "sync_items_count": 2, "source_count": 2, "release_count": 0,
      "growth": {
        "7d":  { "delta": 314572800, "rate_pct": null, "from_date": "2026-12-16", "to_date": "2026-12-18", "calendar_days": 3 },
        "30d": { "delta": 314572800, "rate_pct": null, "from_date": "2026-12-16", "to_date": "2026-12-18", "calendar_days": 3 }
      }
    },
    {
      "repo_id": "5be2…", "repo_name": "tools", "repo_owner": "acme",
      "dock_id": "d2", "dock_name": "Alpha", "platform": "github",
      "storage_size": 10485760, "sync_items_count": 1, "source_count": 1, "release_count": 0,
      "growth": { "7d": null, "30d": null }
    }
  ]
  ```

- `GET /api/stats/storage-top-repos?with_growth=true`: how a window is
  computed. `D` is the latest snapshot date in the table and the end point is
  the combination's row on `D` (no row on `D`, or an empty table, makes both
  windows `null`). For a window of N days (7 or 30) the nominal start is
  `S = D − (N − 1)`; the baseline is the combination's row dated within
  `[S − 3, D − 1]` that lies closest to `S` (the earlier row wins a tie), and
  the window is `null` when no row falls in that range. The 3-day tolerance
  bridges weekends or holidays on which RepoHarbor did not run, which is why
  `calendar_days` can exceed N; a combination that first appeared inside the
  window starts from its earliest row, so its `calendar_days` is smaller than N.
- `GET /api/stats/storage-top-repos?with_growth=true`: data source and
  availability. A window compares two rows of the per-repository daily snapshot
  table (`repo_storage_snapshots`), which holds one row per
  repository-and-dock combination for every UTC day on which RepoHarbor runs
  (written by the statistics cache task every 30 minutes and by every disk
  snapshot, kept for 90 days). History is not backfilled: growth is available
  from the second day of snapshots, and until then both windows are `null` on
  every row. The current day's row keeps being refreshed, so a window ending
  today still changes during the day. When the table cannot be read, the
  endpoint still answers `200` with both windows `null` on every row and logs a
  warning.
- `GET /api/stats/storage-top-repos?with_growth=true`: known limitations. A
  repository that was renamed or transferred on its platform and re-added under
  the new URL gets a new `repo_id`, so it is treated as a new repository (the
  old combination shrinks away, the new one starts from 0); the two are not
  merged. Sync-item usage is measured at sync time: an item that is not synced
  keeps its last size, and files deleted outside RepoHarbor are not reflected,
  so a repository that actually shrank can show a `delta` of 0. Days without a
  snapshot are not reconstructed; the baseline is the closest row within the
  tolerance.

### Disk scan status and events

A disk scan runs in the background after `POST /api/stats/storage-snapshot`
and also after startup and at UTC midnight. Every scan reports under its
`task_id`: the one of the 202 response, or a new one for a scheduled scan.

`GET /api/stats/storage-snapshot` returns the scan from memory, so a page can
ask for it when it opens or when its event stream reconnects:

- `{ "state": "idle" }` when no scan ran since the service started.
- `state` is `waiting` (for the running sync tasks), `scanning` or `finalizing`
  (writing the snapshot rows) while a scan runs, and `phase` holds the same
  value. The other fields describe the scan: `task_id`, `started_at`
  (RFC 3339), `docks_total`, `docks_done`, `current_dock_id`,
  `current_dock_name`, `files_scanned`, `bytes_scanned`, `total_bytes_expected`
  (the sum of the docks' previous snapshot sizes, `null` when a dock has no
  snapshot yet), `current_path`, `errors`, `last_error`, `elapsed_secs`
  (without the waiting phase) and `outcome: null`.
- `state` is `completed` or `failed` once the scan ended. The fields are the
  same, `phase` keeps the phase the scan ended in, and `outcome` is the summary
  described below. The record of the last scan is kept until the next scan
  starts.

The global event stream carries the same scan as two event types:

- `operation_progress`: `{ task_id, dock_id, phase, current, total, message, scan }`.
  The outer fields keep their meaning: `phase` is `waiting`, `scanning` or
  `finalizing`; `dock_id` is the dock being measured or `""`; `current` and
  `total` count docks; `message` is `null`. The `scan` object is new and holds
  `{ dock_name, dock_index, files_scanned, bytes_scanned, total_bytes_expected, current_path, errors, last_error, elapsed_secs }`.
  A scan emits one event when it enters a phase and when it starts or finishes
  a dock, and at most four more per second while it measures a dock.
- `operation_completed`: `{ task_id, dock_id: "", success, summary }` once the
  scan ended. `summary` is `{ success, docks_total, docks_done, docks_failed, files_count, total_size, errors, last_error, duration_secs, error_code, error, warning }`.
  `error_code` is `list_docks_failed` (the dock list could not be read),
  `walk_failed` (a dock folder could not be measured, or could not be read at
  all — missing, not listable, on a disk that is not mounted) or `aborted`
  (the service stopped before the scan finished); when the scan task itself
  panics, `summary` holds only `error`. In the record of the status endpoint
  the same scan ends with `outcome.error_code` = `panicked`, because there the
  reason is kept even without the event. `warning` is set when the scan
  completed although entries could not be read, which means the sizes are
  understated.

`current_path` and `last_error` are relative to the dock folder and cut to 120
characters, so no path of the machine is published. The dock-level
`sync_progress` and `sync_completed` events of the item `snapshot`, and the
`sync_failed` of an aborted round, are unchanged.

## Platforms

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/platforms` | List all supported platforms and their status |
| `PUT` | `/api/platforms/:platform/enabled` | Enable/disable a platform (body: `{ "enabled": bool }`) |
| `GET` | `/api/platforms/:platform/token` | Get the token for a platform |
| `PUT` | `/api/platforms/:platform/token` | Set the token for a platform (body: `{ "token": "..." }`) |
| `DELETE` | `/api/platforms/:platform/token` | Delete the token for a platform |
| `GET` | `/api/platforms/:platform/quota` | Get API quota status for a platform |
| `POST` | `/api/platforms/:platform/verify` | Verify a platform token without storing it (body: `{ "token": "..." }` to verify a token before saving it, or `{}` to verify the already stored token). Returns `{ "valid": true, "login": "...", "display_name": "...", "avatar_url": "...", "profile_url": "..." }` on success. Error codes match the account routes (`account_invalid_token`, `account_insufficient_permissions`, `account_rate_limited`, `account_upstream_unavailable`, `account_timeout`, `account_platform_unsupported`) |
| `GET` | `/api/github/quota` | Get GitHub API quota status |

## Platform Accounts

A platform account is an identity on a Git hosting platform, added by pasting an access token or through GitHub's OAuth sign-in. The token is stored on the server and only ever appears in the body of `POST /api/platform-accounts`: **no response of these endpoints contains it**.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/platform-accounts/providers` | The platforms that have an account implementation. Returns `{ "platforms": ["github"] }` |
| `GET` | `/api/platform-accounts` | Every account with the sync state of each of its lists. Returns `PlatformAccount[]`; a list that was never synced has no entry |
| `POST` | `/api/platform-accounts` | Add an account (body: `{ "platform": "github", "token": "..." }`). The server asks the platform who the token belongs to, then whether the token may read the starred list and the watched list. The account is stored only when all three requests succeed; an account that already exists gets the new token and profile. Returns `PlatformAccount` |
| `POST` | `/api/platform-accounts/:id/verify` | Repeat the three checks of an add and refresh the profile and `last_verified_at` of the account. When the platform refuses, the stored token and profile stay as they are. Returns `PlatformAccount` |
| `DELETE` | `/api/platform-accounts/:id` | Delete an account together with the states and snapshots of its lists. Returns `{ "status": "ok" }`; `404` when the account does not exist |
| `POST` | `/api/platform-accounts/:id/lists/:kind/sync` | Read every page of the list `kind` (`starred` or `watched`) and replace its snapshot in one go. Returns `PlatformAccountListStatus`. At most 100 pages are read; `truncated` is `true` when the platform still announced a next page after page 100. The whole sync has a budget of 60 seconds. A page that fails, or a budget that runs out, fails the request with an error and leaves the previous snapshot untouched |
| `GET` | `/api/platform-accounts/:id/repos?list=starred&dock_id=&q=&only_actionable=&offset=0&limit=100` | One page of the snapshot of the list `kind`. `list` is required; `dock_id`, `q`, `only_actionable`, `offset` (default 0) and `limit` (default 100, at most 500) are optional. Returns `PlatformAccountRepoPage` |
| `GET` | `/api/platform-accounts/:id/avatar` | The avatar of an account, fetched from the platform by the server — through the global proxy setting, like every account request — so the browser never talks to the platform's image host itself. The platform's `Content-Type` and cache headers (`Cache-Control`, `ETag`, `Last-Modified`, `Expires`) are passed on, and the browser's `If-None-Match` / `If-Modified-Since` travel along, so a cached avatar may answer `304`. `404` when the account or its avatar does not exist; any other platform failure reads as one of the account failures |
| `POST` | `/api/platform-accounts/oauth/start` | Start GitHub's OAuth sign-in (body: `{ "method": "web" }` or `{ "method": "device" }`). `web` returns `{ "session_id": "...", "authorize_url": "https://github.com/login/oauth/authorize?..." }` — the page the browser is sent to, which GitHub sends back to this server's `/oauth/callback` (a page for the user, not an API); when the server does not serve the callback port, `web` returns `{ "fallback_to_device": true }` instead. `device` returns `{ "session_id": "...", "user_code": "WDJB-MJHT", "verification_uri": "https://github.com/login/device", "expires_in": 900, "interval": 5 }`. A session lives 15 minutes. An unsupported platform answers `400 account_platform_unsupported` |
| `POST` | `/api/platform-accounts/oauth/poll` | Ask where the session of a sign-in stands (body: `{ "session_id": "..." }`). Returns `{ "status": "pending" }` while the user has not finished, `{ "status": "success", "account": PlatformAccount }` once the login added the account — through the same pipeline as a pasted token, and with no token in the answer —, `{ "status": "expired" }` past the session's lifetime, `{ "status": "denied" }` when the user refused the authorization, or `{ "status": "error", "message": "..." }` when the login itself failed. The answer carries no polling `interval`: the client polls at the pace the start answered (the device flow's `interval`) — five seconds by default — and a `slow_down` the server heeded raises that pace only inside the session, out of the client's sight. `404` when the session does not exist |

### Platform account responses

- `PlatformAccount` — `{ id, platform, login, display_name, avatar_url, profile_url, account_type, created_at, updated_at, last_verified_at, lists }`. `lists` holds one `PlatformAccountListStatus` per list that was synced at least once. `account_type` is the kind of identity the account is, as the platform reports it (GitHub's `type` of `GET /user`): `user` (a personal login) or `organization`.
- `PlatformAccountListStatus` — `{ list_kind, synced_at, item_count, truncated }`. `synced_at` is `YYYY-MM-DD HH:MM:SS` in UTC.
- `PlatformAccountRepoPage` — `{ items, total, offset, limit, counts, synced_at, truncated }`.
  - `items` — the rows of the page: `{ remote_id, owner, repo, full_name, html_url, description, is_private, is_archived, is_fork, default_branch, listed_at, repo_id, in_dock, state }`. The repository fields come from the platform; `repo_id`, `in_dock` and `state` say where the local library holds the repository.
  - `state` — `new` (no local repository matches), `in_dock` (in the dock named by `dock_id`), `in_other_dock` (in another dock), `not_in_dock` (in the library, in no dock) or `in_library` (in the library; used when no `dock_id` was given). Owner and name are compared ignoring letter case. When several library rows match, the one in the requested dock is reported, otherwise the oldest.
  - `in_dock` — `true` or `false` when a `dock_id` was given, `null` otherwise.
  - `total` — the number of rows left after `q` and `only_actionable` were applied. `q` is matched against `full_name`, ignoring case. `only_actionable=true` keeps the rows in state `new` or `not_in_dock`; it is ignored without a `dock_id`.
  - `counts` — `{ new, in_dock, in_other_dock, not_in_dock }` over the whole list, unaffected by `q` and `only_actionable`. `null` without a `dock_id` and for a list that was never synced.
  - `synced_at`, `truncated` — the sync state of the list. A list that was never synced answers `200` with empty `items`, `total` `0`, `counts` and `synced_at` `null`, and `truncated` `false`.

Rows are ordered with those without `listed_at` (every watched repository) last, then by `listed_at` descending, then by `full_name`.

Adding, verifying, syncing and deleting accounts run one at a time: a request doing one of them waits up to 10 seconds for the one before it, and answers `409` with the `error_code` `account_busy` without doing anything when the wait runs out. A sync is synchronous and returns once its snapshot is written. Account requests go through the global proxy setting. Every request naming an account that does not exist answers `404` with the category `not_found`.

The failures that come from the platform carry an `error_code`, and so does the `409 account_busy` above. Requests the server rejects before the platform is involved do not: a missing or blank `token`, a body that is not a JSON object or cannot be parsed (400), a request without the JSON content type (415), a body over the request body limit (413) and a query parameter of the wrong shape (the framework's plain-text 400). See [Account Error Codes](errors.md#account-error-codes).

## Disk Usage & Dashboard

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/disk-usage` | Get disk usage information |
| `GET` | `/api/dashboard/summary` | Get dashboard summary (total repos, sync items, storage, recent activity) |

## Legacy API (Backward Compatibility)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/roots` | List root directories (legacy) |
| `POST` | `/api/roots` | Create a root directory (legacy) |
| `DELETE` | `/api/roots/:id` | Delete a root directory (legacy) |
| `POST` | `/api/groups` | Create a folder group (legacy) |
| `DELETE` | `/api/groups` | Delete a folder group (legacy) |
| `GET` | `/api/items/:id/destinations` | List destinations (legacy) |
| `POST` | `/api/items/:id/destinations` | Add a destination (legacy) |
| `PATCH` | `/api/items/:id/destinations/:destId` | Update a destination (legacy) |
| `DELETE` | `/api/items/:id/destinations/:destId` | Delete a destination (legacy) |

## LAN Access

LAN access adds a second HTTPS listener on port **8428** that serves the same API as the local host (`127.0.0.1:8427`), with the same permissions. It is **off by default** and must be explicitly enabled.

### Response headers

| Header | Scope | Description |
|--------|-------|-------------|
| `X-RepoHarbor-Lan: 1` | Every response from the LAN listener (8428) | Marks the response as coming from the LAN pipeline. The frontend uses it to distinguish a LAN 401 (redirect to pairing page) from a local 401. |

### Request headers

| Header | Where required | Description |
|--------|----------------|-------------|
| `X-RepoHarbor-Control: 1` | Every `/api/lan/*` request on 8427 | Mandatory custom header for the control plane. Forces a CORS preflight from cross-origin requests, which the loopback CORS policy blocks. |
| `X-Lan-Poll-Token: <token>` | `POST /lan/pairing/status` on 8428 | Carries the `poll_token` that the redeem response issued. May also be sent in the request body. Must **not** be put in the query string. |
| `X-CSRF-Token: <token>` | Every authenticated non-idempotent request on 8428 | The CSRF token, read from the `lan_csrf` cookie. Required for all state-changing operations. |

### Cookies

| Cookie | Attributes | Description |
|--------|------------|-------------|
| `lan_session` | `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, host-only | The session token. Issued when pairing is approved. Absolute expiry of 7 days, no renewal. |
| `lan_csrf` | `Secure`, `SameSite=Strict`, `Path=/`, host-only, **not** `HttpOnly` | The CSRF token. Issued together with `lan_session`. Read by the frontend to populate `X-CSRF-Token`. |

### Public pairing endpoints (8428, no session required)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/lan/pairing` | Serves the server-rendered pairing page (HTML with CSP). Does not reflect any user input. |
| `GET` | `/lan/assets/pairing.js` | Pairing page script. Only `pairing.js` and `pairing.css` are served under `/lan/assets/`. |
| `GET` | `/lan/assets/pairing.css` | Pairing page stylesheet. |
| `POST` | `/lan/pairing/redeem` | Redeem an invite code. Body: `{"invite":"<code>","device_name":"<name>"}`. Returns `202 {"state":"pending","poll_token":"..."}`. No session is issued. |
| `POST` | `/lan/pairing/status` | Poll the pairing state. Requires `X-Lan-Poll-Token` header (or body field). Returns `200 {"state":"pending"}` or `200 {"state":"approved"}` + `Set-Cookie: lan_session` + `Set-Cookie: lan_csrf`, or `200 {"state":"rejected"}`. |

All other paths on 8428 without a valid session return `401 {"error":"unauthenticated"}`.

### Control plane endpoints (8427, loopback only)

The control plane is registered on the local host (`127.0.0.1:8427`) and is **never reachable from the LAN listener (8428)**. Every `/api/lan/*` request must pass the **admission triple**:

1. `X-RepoHarbor-Control: 1` header present.
2. `Host` is a loopback literal (`127.0.0.1`, `localhost` or `[::1]`), and `Origin` (when present) is `http://127.0.0.1:<port>`, `http://localhost:<port>` or `http://[::1]:<port>` with matching port.
3. `Sec-Fetch-Site` is not `cross-site`.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/lan/settings` | Read the LAN configuration. |
| `PUT` | `/api/lan/settings` | Write the LAN configuration (bind address, port, pairing/session/rate-limit fields). Returns `400 invalid_lan_config` on validation failure. |
| `GET` | `/api/lan/status` | Running state: `enabled`, `listening`, `bind_address`, `bind_all_interfaces`, `port`, `stopped_by`, `last_error`, `last_error_at`, `san`, `cert_fingerprint_sha256`, `sessions_count`, `pending_count`. |
| `GET` | `/api/lan/interfaces` | Lists non-loopback, non-link-local unicast addresses of this machine. Each entry has `address`, `family` (`ipv4`/`ipv6`) and `in_san`. |
| `POST` | `/api/lan/enable` | Start the LAN listener. Generates certificate material if missing. Returns `409` on port conflict (`port_in_use`), certificate errors (`cert_expired`, `cert_san_mismatch`, `cert_invalid`), `forced_off_by_env` or `invite_limit_reached` is not applicable here. |
| `POST` | `/api/lan/disable` | Stop the LAN listener and invalidate all sessions. |
| `GET` | `/api/lan/cert/fingerprint` | Server certificate SHA-256 fingerprint (for out-of-band verification). |
| `GET` | `/api/lan/cert/ca` | Download the CA certificate (PEM). Requires the admission triple. |
| `POST` | `/api/lan/cert/resign` | Re-issue the CA and server certificate, invalidating all sessions. |
| `POST` | `/api/lan/invites` | Generate an invite code (at most 1 valid). Returns `409 invite_limit_reached` if one already exists. |
| `GET` | `/api/lan/invites` | List currently valid invites. |
| `DELETE` | `/api/lan/invites/:id` | Revoke an invite. |
| `GET` | `/api/lan/pending` | List pending pairing requests. Each entry has `id`, `device_name`, `peer_ip`, `requested_at`, `expires_at`, `invite_seq`, `state` (`pending`/`approved`/`rejected`), `decided_at` and optional `client` (browser, OS, mobile, language). |
| `POST` | `/api/lan/pending/:id/approve` | Approve a pending request. Does not create a session — the device must poll to collect its session. |
| `POST` | `/api/lan/pending/:id/reject` | Reject a pending request. |
| `POST` | `/api/lan/pending/:id/rename` | Rename a pending request. Body: `{"device_name":"<name>"}`. |
| `GET` | `/api/lan/sessions` | List active sessions. Each entry has `id`, `device_name`, `authority`, `issued_at`, `expires_at`, `last_seen_at` and optional `client`, `peer_ip`, `hostname`, `user_name`. |
| `DELETE` | `/api/lan/sessions/:id` | Revoke a single session. |
| `POST` | `/api/lan/sessions/:id/rename` | Rename a session. Body: `{"device_name":"<name>"}`. |
| `POST` | `/api/lan/sessions/revoke-all` | Revoke all sessions. |

When the LAN context is not installed or is sealed (after a factory reset), every `/api/lan/*` endpoint returns `503 {"error":"lan_unavailable"}`.

### `/api/fs/open` on LAN

The `/api/fs/open` endpoint, which opens a local folder, is available to authenticated LAN sessions. The source guard accepts requests that carry the `LanAuthenticated` extension marker (injected by the LAN pipeline after session authentication) and whose `Origin` matches the LAN authority. On loopback, the behavior is unchanged.
