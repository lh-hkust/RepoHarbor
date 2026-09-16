# Editing Docks & File Migration

When a dock's `root_path` or `naming_strategy` needs to change, RepoHarbor provides a preview-confirmation flow to ensure safe file migration.

## Preview Edit Impact

Call the edit preview endpoint to see the impact of changes:

```
POST /api/docks/:id/edit-preview
Body: { "root_path": "...", "naming_strategy": "..." }
```

Returns a list of affected sync items, each with old path, new path, file count, and size. When exceeding 10,000 files, a `truncated: true` flag is returned.

## Execute Edit

After confirming the preview results, execute the actual edit:

```
PATCH /api/docks/:id
Body: { "root_path": "...", "naming_strategy": "...", "move_files": true }
```

- `move_files: true` — Migrate existing files to the new path
- `move_files: false` — Don't move files; files at the old path become orphaned

## Safety Mechanisms

| Mechanism | Description |
|------|------|
| Path overlap detection | Prevents unsafe migrations (rejects when new path conflicts with an existing dock) |
| Migration lock | Prevents sync tasks from starting during edits, returns 409 conflict |
| `dock_snapshot` | Sync tasks record the dock snapshot at edit time, ensuring historical traceability |
| `spawn_blocking` | File migration runs on a blocking thread pool, not blocking the async runtime |

## Edit via UI

In the **Settings > Docks** tab, edit a dock's `root_path` or `naming_strategy`. The UI automatically triggers the preview flow, shows affected items, and waits for confirmation.

## Caveats

- When editing `root_path`, ensure the target path is writable and has sufficient disk space
- Editing `naming_strategy` changes the subfolder structure for all sync items
- When migrating large repositories (>10K files), preview results are truncated, but migration still processes all files
- Setting `scheduler_enabled: false` cancels all running sync tasks under that dock
