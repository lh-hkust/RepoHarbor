# Configuration JSON Schema (v4)

## Full Schema Example

```json
{
  "schemaVersion": 4,
  "settings": {
    "defaultProxy": "http://127.0.0.1:7890",
    "cacheTtlDays": 7,
    "dbPath": null,
    "pauseTimeoutHours": 24,
    "gitPath": null,
    "theme": "dark",
    "language": "en",
    "fontSize": "medium",
    "logRetentionDays": 30,
    "logRetentionCount": 1000,
    "logAutoCleanupInterval": 300,
    "wizardCompleted": null,
    "listenPort": null,
    "autoStart": null
  },
  "rootDirectories": [
    { "id": "root-1", "path": "D:/mirrors" }
  ],
  "folderGroups": [
    { "rootId": "root-1", "path": "github" }
  ],
  "items": [
    {
      "sourceUrl": "https://github.com/octocat/Hello-World",
      "repoUrl": "https://github.com/octocat/Hello-World",
      "branch": "main",
      "sourcePath": "",
      "type": "repo",
      "mirror": false,
      "proxy": null,
      "excludePatterns": [],
      "releaseFilter": null,
      "destinations": [
        {
          "rootId": "root-1",
          "folderGroup": "github",
          "destinationName": "octocat/Hello-World",
          "mode": "direct"
        }
      ],
      "schedule": { "cron": "0 2 * * *", "enabled": true }
    }
  ],
  "llm": {
    "model": "gpt-4o",
    "endpoint": "https://api.openai.com/v1",
    "apiFormat": "openai"
  }
}
```

## Field Descriptions

### Top-Level

| Field | Type | Description |
|-------|------|-------------|
| `schemaVersion` | number | Schema version, currently `4` (v3 is auto-migrated) |
| `settings` | object | Global settings (see below) |
| `rootDirectories` | array | Root directory definitions |
| `folderGroups` | array | Folder group definitions under root directories |
| `items` | array | Sync items (repos, directories, or releases) |
| `llm` | object | LLM configuration for security checks |

### settings

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `defaultProxy` | string \| null | null | HTTP proxy for Git operations |
| `cacheTtlDays` | number | 7 | Cache retention period in days |
| `dbPath` | string \| null | null | Custom SQLite database path |
| `pauseTimeoutHours` | number | 24 | Hours before a paused sync auto-expires |
| `gitPath` | string \| null | null | Custom git executable path |
| `theme` | string \| null | null | `light` or `dark` |
| `language` | string \| null | null | `en` or `zh` |
| `fontSize` | string \| null | null | `small` / `medium` / `large` |
| `logRetentionDays` | number | 30 | Auto-delete task records older than this many days |
| `logRetentionCount` | number | 1000 | Maximum number of task records to retain |
| `logAutoCleanupInterval` | number | 300 | Auto-cleanup interval in seconds |
| `wizardCompleted` | string \| null | null | Setup wizard completion timestamp |
| `listenPort` | number \| null | null | Server listen port (default: 8427) |
| `autoStart` | boolean \| null | null | Auto-start on system boot |

### rootDirectories

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Unique root directory ID |
| `path` | string | Absolute filesystem path |

### folderGroups

| Field | Type | Description |
|-------|------|-------------|
| `rootId` | string | Parent root directory ID |
| `path` | string | Subfolder path relative to root (no `.` or `..` segments) |

### items

| Field | Type | Description |
|-------|------|-------------|
| `sourceUrl` | string | Source URL (GitHub repo or tree/branch/path URL) |
| `repoUrl` | string | Base repository URL; on import the item is linked to the repository whose URL equals this value (exact match), so repository-scoped task history finds it |
| `branch` | string | Branch name (empty for release items) |
| `sourcePath` | string | Subdirectory path within the repo (empty for full repo) |
| `type` | string | `repo`, `directory`, or `release` |
| `mirror` | boolean | Whether to mirror as a bare clone |
| `proxy` | string \| null | Per-item proxy override |
| `excludePatterns` | string[] | Glob patterns to exclude |
| `releaseFilter` | object \| null | Release artifact filter |
| `destinations` | array | Destination definitions (see below) |
| `schedule` | object \| null | Cron schedule (see below) |

### items[].destinations

| Field | Type | Description |
|-------|------|-------------|
| `rootId` | string | Target root directory ID |
| `folderGroup` | string | Target folder group path |
| `destinationName` | string | Destination folder name |
| `mode` | string | `direct`, `copy`, or `symlink` |

### items[].schedule

| Field | Type | Description |
|-------|------|-------------|
| `cron` | string | Cron expression for scheduled sync |
| `enabled` | boolean | Whether the schedule is active |

### llm

| Field | Type | Description |
|-------|------|-------------|
| `apiKey` | string | API key (never exported, `skip_serializing`) |
| `model` | string \| null | LLM model identifier |
| `endpoint` | string \| null | LLM API endpoint URL |
| `apiFormat` | string \| null | API format (e.g., `openai`) |

## Validation Rules

- `schemaVersion` must be `3` or `4` (v2 is rejected)
- Directory items (`type: "directory"`) must have `/tree/` in `sourceUrl`
- Release items (`type: "release"`) must not have `branch` or `sourcePath`
- An item may have at most one `direct` destination
- Destination paths must be unique across all items
- Folder group paths must not contain `.` or `..` segments
- Destination `mode` must be one of: `direct`, `copy`, `symlink`

## v3 to v4 Migration

v3 configurations are automatically migrated to v4 on import:

- Each v3 item's single destination is wrapped in a `destinations` array
- `type` is inferred from `sourcePath` and URL structure
- `llm.apiKey` is always discarded
- Default values are applied for new fields (`logRetentionDays`, `logRetentionCount`, etc.)

## LAN Configuration (`lan-config.json`)

LAN access stores its configuration in a separate file, `<data_dir>/lan-config.json`. It is not part of the main configuration schema and is excluded from configuration export and backup. The file uses `#[serde(default)]`, so a missing file or missing fields default to a disabled LAN.

```json
{
  "enabled": false,
  "bind_address": null,
  "bind_all_interfaces": false,
  "bind_all_confirmed_at": null,
  "port": 8428,
  "tls": {
    "material_dir": "lan-tls",
    "cert_fingerprint_sha256": null,
    "generated_at": null,
    "not_after": null,
    "san": []
  },
  "pairing": {
    "invite_ttl_secs": 300,
    "pending_ttl_secs": 900,
    "max_concurrent_invites": 1
  },
  "session": {
    "absolute_ttl_secs": 604800,
    "renewal_allowed": false
  },
  "rate_limit": {
    "unauthenticated_per_minute_per_ip": 30,
    "pairing_redeem_per_minute_per_ip": 5,
    "pairing_status_per_minute_per_ip": 30,
    "global_per_minute": 120,
    "backoff_max_secs": 30
  }
}
```

### Validation rules

- `enabled` defaults to `false`. An explicit `true` persists across restarts.
- `bind_address` must be a non-loopback, non-link-local, non-multicast, non-unspecified IP literal without a zone id.
- `port` must be non-zero and must not equal `8427`.
- `bind_all_interfaces=true` requires `bind_all_confirmed_at` to be present.
- `tls.material_dir` must be `"lan-tls"` (the only supported value; a factory reset removes only `<data_dir>/lan-tls`).
- `rate_limit.global_per_minute` must be ≥ every per-IP limit.
- `rate_limit.backoff_max_secs` must be in the range 1–30.
- `session.renewal_allowed` must be `false`.

An invalid configuration fails closed: the LAN listener does not start, and the local host on port 8427 is unaffected.
