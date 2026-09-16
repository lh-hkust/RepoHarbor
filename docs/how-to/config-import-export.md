# Configuration Import & Export

## Export Configuration

```bash
curl http://localhost:8427/api/config/export -o config.json
```

Or click **Export Configuration** in the settings page.

> 🔒 `llm_api_key` is always excluded from exports for security.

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
