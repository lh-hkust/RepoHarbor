# Moving Sync Items

Move sync items from one dock to another, with the option to migrate local files simultaneously.

## Move Modes

| Mode | Description | Use Case |
|------|------|----------|
| Move config only (`move_files: false`) | Only changes the sync item's dock; local files stay in place | Reorganizing dock structure when file location doesn't matter |
| Move config and files (`move_files: true`) | Changes dock ownership and migrates local files to the new dock path | Files need to follow the configuration to the new location |

## Execute a Move

```
POST /api/sync-items/:id/move
Body: { "target_dock_id": "...", "move_files": true }
```

Returns 200 on success. Returns 404 if the target dock doesn't exist.

## File Migration Details

- Cross-filesystem moves automatically fall back to copy + delete
- During migration, sync tasks for that sync item return 409 conflict
- After migration, files are located at the target dock's naming strategy path

## Move via UI

In the repository list, drag a repository row onto a target dock in the sidebar to batch-move all sync items for that repository. The drag operation is equivalent to executing a move with `move_files: true` for each sync item.

## Related Docs

- [Edit Dock](edit-dock.md) — Modify dock paths and naming strategies
- [Advanced Sync Options](advanced-sync-options.md) — Exclude rules, path overrides, proxy
