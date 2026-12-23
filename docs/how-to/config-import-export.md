# Configuration Import & Export

## Export Configuration

```bash
curl http://localhost:8427/api/config/export -o config.json
```

Or click **Export Configuration** in the settings page.

> 🔒 `llm_api_key` is always excluded from exports for security.

> 🔒 Platform accounts are not part of a configuration either. The accounts with their tokens, and the star and watch lists synced for them, are neither exported nor imported. A factory reset deletes every account together with its token and its lists; the backup it writes first (`factory-reset-backup-<timestamp>.json` in the data directory) does not contain them, so the accounts have to be added again afterwards.

## Import Configuration

```bash
curl -X POST http://localhost:8427/api/config/import \
  -H "Content-Type: application/json" \
  -d '{"json": "..."}'
```

Or click **Import Configuration** in the settings page and paste the JSON.

## v3 → v4 Migration

v3 configurations are automatically migrated to v4+:
- `rootId` / `folderGroup` / `destinationName` are mapped to docks via the root_directories → docks migration
- `llm.apiKey` is always discarded
- Release items export cleanly (no `branch` / `source_path`)

## Configuration Format

See [Configuration Schema Reference](../reference/config-schema.md) for details.
