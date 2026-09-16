# Basic Usage

This tutorial walks you through the complete workflow from creating a dock to syncing a repository.

## Step 1: Create a Dock

Click **+ Dock** in the toolbar. Enter a name, root path (e.g., `D:\mirrors`), and naming strategy (default: `{owner}/{repo}`).

The naming strategy determines the subfolder structure under the dock's root path.

## Step 2: Add a Repository

Select a dock in the left panel, then click **+ Repository**. Paste a GitHub URL (e.g., `https://github.com/octocat/Hello-World`).

The repository will be parsed (owner/repo) and added to the selected dock. A default sync item is created automatically.

## Step 3: Sync

Select a repository in the middle panel and view its sync items in the right panel. Click **Sync Now** to trigger a sync:

1. RepoHarbor fetches the source (git clone/pull to cache).
2. Compares source and target file trees.
3. If no anomalies are detected, sync proceeds automatically.
4. If anomalies are detected (mass deletion, license type change), sync pauses and a notification appears.

## Step 4: Mirror Mode (Optional)

Enable mirror mode by updating the sync item via API (`PATCH /api/sync-items/:id` with `mirror: true`).

In mirror mode, files that no longer exist in the source are **deleted** from the target.

> ⚠️ Mirror mode deletes files in the target that don't exist in the source. Use with caution.

## Step 5: GitHub Releases (Optional)

Create a Release-type sync item (`POST /api/sync-items` with `item_type: "release"`) to download GitHub Release assets.

Configure asset filtering via API (`PATCH /api/sync-items/:id` with `release_filter`).

See the [Release Sync Guide](../how-to/sync-releases.md) for details.

## Step 6: Settings

Click **Settings** in the toolbar to open the four-tab settings page:

- **General:** Default proxy, cache TTL, pause timeout, git executable path.
- **Docks:** Create, edit, and delete docks.
- **Appearance:** Theme, UI language, font size.
- **Advanced:** LLM configuration, import/export.

See [Settings Reference](../reference/settings.md) for details.

## UI Features

### Setup Wizard

When you first open RepoHarbor, a 4-step wizard appears automatically: Welcome → Select storage path → Create dock → Get started. The wizard only triggers when the database is empty.

### Drag & Drop Repositories

In the repository list, drag a repository row onto a dock in the sidebar to batch-move all sync items for that repository to the target dock. See [Move Sync Items](../how-to/move-sync-item.md) for details.

### Task History

The sync task panel supports:
- Filter by status, error category, date range
- Sort by start time, status, repository name
- Pagination
- Duration column (`finished_at − started_at`)
- Error category badges

### Log Cleanup

Log cleanup uses a dual strategy:
- Auto-cleanup by retention days (default: 30 days)
- Auto-cleanup by retention count (default: 1000 entries)

Can be triggered manually via UI or API:

```
POST /api/logs/cleanup
```

### Interactive Area Management

- Drawer background click to close
- ESC key closes all popups and drawers
- Outside click closes popup menus
