# Error Categories and Sync Exceptions

## Error Categories

| Category | HTTP Status | Description |
|----------|------------|-------------|
| `validation` | 400 | Invalid input or path |
| `not_found` | 404 | Resource not found |
| `auth` | 401, 403 | Authentication failed or access forbidden |
| `conflict` | 409 | Conflict (e.g., duplicate target, sync in progress, busy) |
| `network` | 502 | Network error reaching an upstream platform |
| `rate_limit` | 429 | API rate limited |
| `timeout` | 504 | Request timed out |
| `quota` | 507 | Insufficient disk space |
| `server` | 500, 502 | Internal server error or unexpected upstream response |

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

### Conflict Error Codes

Conflict (409) responses carry a machine-readable `error_code` naming the semantic cause, so clients can triage precisely instead of parsing the message. The field is optional (legacy conflicts may omit it); every other response field, including the message, is unchanged.

| Code | Meaning |
|-------|---------|
| `migration_failed` | The dock is in the terminal `migration_failed` state (edit/create/repo-add/move guard) — recover it first |
| `migrating` | The dock is currently migrating; retry once it settles |
| `migration_in_progress` | Another dock-migration request already holds the migration lock |
| `migration_state` | The dock's migration state blocks the operation (e.g. deleting a migrating or failed dock) |
| `not_migration_failed` | Recovery refused: the dock is not in the `migration_failed` state |
| `sync_running` | A sync task is active (item mid-sync, task manager refusal, or tasks in flight blocking edit/delete/cancel/cache-clear/reset) |
| `path_conflict` | Adding the repository would produce duplicate resolved paths across docks/items |
| `cross_dock` | The item's resolved path overlaps an item in another dock |
| `path_exists` | A file-placing move targets an existing path without explicit `overwrite` consent |
| `snapshot_in_progress` | A storage snapshot collection is already in flight |
| `server_shutting_down` | The server is shutting down — lifecycle actions (pause/resume) are refused |

### Account Error Codes

The platform account endpoints (see [Platform Accounts](api.md#platform-accounts)) name the failures that come from the platform with the same `error_code` field the conflicts use — before them, only 409 responses carried a code. The other fields of the error body — `error`, `error_category` and `status` — are the same as everywhere else.

Not every failure of these endpoints carries a code. A missing account answers `404` with the category `not_found`. Requests the server rejects before the platform is involved have no `error_code`: a missing or blank `token` in an add (400, category `validation`, with `field` and `reason`), a body that is not a JSON object or cannot be parsed (400), a request without the JSON content type (415), a body over the request body limit (413), and a query parameter of the wrong shape (400, the framework's plain-text answer).

| Code | HTTP | `error_category` | Meaning | `error` |
|------|------|------------------|---------|---------|
| `account_platform_unsupported` | 400 | `validation` | No account implementation exists for the platform named in the request | `Account support is not available for platform '{platform}'` |
| `account_invalid_list_kind` | 400 | `validation` | The list kind in the path or in the `list` query parameter is neither `starred` nor `watched` | `Invalid list kind '{kind}'` |
| `account_invalid_token` | 401 | `auth` | The platform rejected the access token | `The platform rejected the access token` |
| `account_insufficient_permissions` | 403 | `auth` | The token may not read the starred or the watched list | `The access token is missing required permissions` |
| `account_rate_limited` | 429 | `rate_limit` | The platform throttled the request | `API rate limit exceeded, resets at {rfc3339} (in {n} seconds)`; without a reset time `API rate limit exceeded, reset time unknown` |
| `account_upstream_unavailable` | 502 | `network` | The platform could not be reached, or answered with a server error | `Could not reach the platform` |
| `account_timeout` | 504 | `timeout` | A single request to the platform timed out, or the 60-second budget of a list sync ran out | `The platform did not respond in time` |
| `account_unexpected_response` | 502 | `server` | The platform answered with a status that matches none of the rows above | `Unexpected response from the platform (HTTP {status})` |
| `account_busy` | 409 | `conflict` | Another account operation — adding, verifying, syncing or deleting — was still running after this request had waited 10 seconds for it; nothing was done | `Another account operation is still running, please retry shortly` |

Example — the platform rejected the token of a stored account:

```json
{ "error": "The platform rejected the access token", "error_category": "auth", "status": 401, "error_code": "account_invalid_token" }
```

## Collection Error Codes

The fleet (collection) endpoints (see [Collections](api.md#collections-fleets)) name their failures with the same `error_code` field: three codes for 404, one for 409 and three for 400 (design §4.4). The handler pre-validates before the repository call, so the code is exact — the message is for humans only.

Not every failure of these endpoints carries a code: a name outside 1..64 characters after trimming answers 400 with the category `validation` and the `field`/`reason` pair `name` / `must be 1..64 characters after trimming, got {n}`, without an `error_code`; malformed bodies get the framework's plain rejections.

| Code | HTTP | `error_category` | Meaning | `error` |
|------|------|------------------|---------|---------|
| `collection_not_found` | 404 | `not_found` | The fleet named by the path does not exist | `Collection {id} not found` |
| `collection_parent_not_found` | 404 | `not_found` | A create or move names a parent fleet that does not exist | `Parent collection {id} not found` |
| `repo_not_found` | 404 | `not_found` | A batch membership change names a repository that does not exist; the whole batch is refused with no residue | `Repository {id} not found` |
| `collection_name_conflict` | 409 | `conflict` | A case-insensitive sibling name clash | `Collection name "{name}" already exists at this level` |
| `collection_cycle` | 400 | `validation` | The requested parent is the fleet itself or one of its descendants | `The new parent would create a cycle in the collection tree` |
| `collection_depth_exceeded` | 400 | `validation` | The change would push the tree past the depth limit of 10 (root = 0) | `Collection depth would exceed the maximum of 10 levels` |
| `collection_batch_limit` | 400 | `validation` | A batch membership change names more than 100 repository ids | `A batch membership change accepts at most 100 repository ids` |

Example — a sibling name clash on create:

```json
{ "error": "Collection name \"Firmware\" already exists at this level", "error_category": "conflict", "status": 409, "error_code": "collection_name_conflict" }
```

## LAN Access Error Codes

LAN access uses a closed set of error codes. Every error response has the body `{"error":"<code>"}` with the corresponding HTTP status code.

| Code | HTTP | Meaning |
|------|------|---------|
| `unauthenticated` | 401 | No valid session, or a session that is expired, revoked, or bound to another authority. Also returned on the LAN listener for any non-public path without a valid session. |
| `pairing_rejected` | 401 | An invite code is unknown, consumed, expired or revoked, or a `poll_token` is missing, invalid or already used. All share one body — the reason is never told apart. |
| `forbidden` | 403 | The control plane was reached over LAN, or a `Host`/`Origin`/`Sec-Fetch-Site`/CSRF check failed, or the control-plane admission triple was not satisfied. |
| `invalid_request` | 400 | The request body is malformed: an unknown field, a device name that is empty or too long, or an invite code that is not canonical base32. |
| `invalid_lan_config` | 400 | The LAN configuration violates a validation rule. The specific rule is not reported. |
| `not_found` | 404 | A control-plane resource does not exist: an invite, a pairing request or a session id that is unknown or already gone. |
| `lan_disabled` | 409 | A control-plane action was called while LAN access is off. |
| `lan_unavailable` | 503 | The LAN context is not installed or is sealed (as after a factory reset). Every `/api/lan/*` endpoint answers this. |
| `port_in_use` | 409 | The LAN port (default 8428) is taken. The listener never moves to another port. |
| `cert_missing` | 409 | The certificate material is missing and could not be generated. |
| `cert_expired` | 409 | The server certificate is expired or not yet valid. Reissue via `POST /api/lan/cert/resign`. |
| `cert_san_mismatch` | 409 | The binding address is not covered by the certificate SAN. Reissue via `POST /api/lan/cert/resign`. |
| `cert_invalid` | 409 | The certificate material exists but is unusable: files are corrupt, the private key does not match the certificate, the CA is not a CA, or the server certificate was not signed by the material's CA. Reissue via `POST /api/lan/cert/resign`. |
| `forced_off_by_env` | 409 | `REPOHARBOR_LAN_ACCESS=off` is in effect for this process. Remove the variable and restart to enable LAN. |
| `invite_limit_reached` | 409 | An invite is still valid, so no new one can be created. |
| `rate_limited` | 429 | A rate limit was hit. The response carries a `Retry-After` header. |
| `tls_material_dir_unsupported` | 400 | `tls.material_dir` is not `"lan-tls"`. Only the default directory is supported. |
