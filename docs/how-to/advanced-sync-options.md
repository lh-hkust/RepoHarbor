# Advanced Sync Options

Configure exclude rules, local path overrides, and per-item proxy to finely control sync behavior.

## Glob Exclude Rules

Exclude files matching patterns to avoid syncing unnecessary files:

```
PATCH /api/sync-items/:id
Body: { "exclude_patterns": ["*.tmp", ".git/*", "node_modules"] }
```

Supported glob patterns:

| Pattern | Matches |
|------|------|
| `*.tmp` | All files with `.tmp` extension |
| `.git/*` | First-level files under the `.git` directory |
| `node_modules` | Any file or directory named `node_modules` |
| `**/test/**` | Contents of `test` directories at any level |

> Exclude rules take effect during the file comparison phase. Excluded files do not trigger deletions or additions.

## Local Path Override

Specify a custom target path for a sync item, bypassing the dock's naming strategy:

```
PATCH /api/sync-items/:id
Body: { "local_path_override": "D:/custom/path" }
```

- Once set, the sync item's files sync to the path specified by `local_path_override`
- Clear `local_path_override` (set to `null`) to restore using the dock's naming strategy
- Path overrides do not affect other sync items

## Per-Item HTTP Proxy

Configure a proxy for a single sync item without affecting others:

```
PATCH /api/sync-items/:id
Body: { "proxy": "http://127.0.0.1:7890" }
```

- When not set, the dock's `default_proxy` is used
- When the dock also doesn't set it, the global `default_proxy` is used
- Clear `proxy` (set to `null`) to fall back to dock/global proxy

## Proxy Priority

Proxy precedence during sync:

1. Sync item `proxy` (highest)
2. Dock `default_proxy`
3. Global `default_proxy` (lowest)

## Related Docs

- [API Reference](../reference/api.md) — Sync item update endpoints
- [Configuration Schema](../reference/config-schema.md) — `excludePatterns`, `localPathOverride` field descriptions
- [Troubleshooting](troubleshooting.md) — Proxy and network error troubleshooting
