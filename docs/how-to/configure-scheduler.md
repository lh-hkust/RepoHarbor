# Configuring the Scheduler

The background scheduler automatically syncs repositories at configured intervals.

## Global Toggle

Control via API or settings page:

```bash
# Check scheduler status
curl http://localhost:8427/api/scheduler/status

# Enable/disable
curl -X POST http://localhost:8427/api/scheduler/toggle \
  -H "Content-Type: application/json" \
  -d '{"enabled": true}'
```

## Per-Item Frequency

Set sync frequency for each sync item:
- Supported formats: `1d`, `12h`, `30m`, `1h30m`
- Minimum interval: 1 minute
- Polling cycle: 60 seconds

```bash
curl -X PATCH http://localhost:8427/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"sync_frequency": "1h30m"}'
```

## Dock-Level Toggle

Each dock can independently pause all scheduled syncs:

```bash
curl -X PATCH http://localhost:8427/api/docks/:id \
  -H "Content-Type: application/json" \
  -d '{"scheduler_enabled": false}'
```

Disabling a dock's scheduler cancels all running sync tasks under that dock.

## Settings

| Setting | Default | Description |
|--------|--------|------|
| `scheduler_enabled` | `true` | Global scheduler toggle |
| Dock `scheduler_enabled` | `true` | Dock-level toggle |
| Sync item `sync_frequency` | `null` | Per-item frequency (null means no auto-sync) |
