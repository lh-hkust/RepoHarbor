# Syncing GitHub Releases

This guide covers how to download and manage GitHub Release assets.

## Create a Release Sync Item

Via API:

```bash
curl -X POST http://localhost:8427/api/sync-items \
  -H "Content-Type: application/json" \
  -d '{"repo_id": "...", "dock_id": "...", "item_type": "release"}'
```

## Configurable Sync Timeout

Each release sync item can specify a custom HTTP timeout (in seconds) for release asset downloads. This is useful for repositories with large assets that exceed the default timeout.

- **Default timeout:** 600 seconds (10 minutes)
- **Field:** `sync_timeout_seconds` (optional, nullable)
- **UI:** Enter timeout in minutes when creating or editing a release sync item. Leave empty to use the default.

Via API:

```bash
# Set a 30-minute timeout when creating
curl -X POST http://localhost:8427/api/sync-items \
  -H "Content-Type: application/json" \
  -d '{"repo_id": "...", "dock_id": "...", "item_type": "release", "sync_timeout_seconds": 1800}'

# Update timeout on an existing item
curl -X PATCH http://localhost:8427/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"sync_timeout_seconds": 3600}'

# Reset to default (null = use 600s default)
curl -X PATCH http://localhost:8427/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"sync_timeout_seconds": null}'
```

## Configure Asset Filtering

Update `release_filter` via API. Supported filters:
- **Platform filter:** win / linux / macos
- **Format filter:** exe / msi / dmg / zip / tar.gz / rpm / deb
- **Version retention:** Control how many versions to keep

```bash
curl -X PATCH http://localhost:8427/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"release_filter": {"platforms": ["win"], "formats": ["exe", "msi"]}}'
```

## Checksum Protection

Release assets have SHA256 checksum verification enabled:
- Detects file content changes between syncs
- Shows a decision modal on mismatch (overwrite / keep local / skip)
- `scheduled_checksum_action` setting controls default behavior for scheduled syncs (default: `skip_mismatched`)
- Per-release-filter `checksum_protection` toggle (default: enabled)

## Cleanup Confirmation

Two-phase sync flow (preview → confirm → execute):
- File-level diff shows files to download, delete, and unchanged
- Deleting >50 files or >1GB requires secondary confirmation
- Deletion list under checksum protection mode is an upper-bound estimate
- `.repoharbor-manifest.json` is excluded from deletion
- File size comparison detects content changes, avoiding redundant downloads
- Checksum mismatch re-sync bypasses the preview flow

## Related API

| Method | Path | Description |
|------|------|------|
| `GET` | `/api/releases/list?owner=...&repo=...` | List recent releases for a GitHub repository |
| `POST` | `/api/releases/preview` | Preview release sync changes |
| `POST` | `/api/releases/sync` | Execute release sync |
| `POST` | `/api/releases/classify` | Classify assets by platform/architecture |
