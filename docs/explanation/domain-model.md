# Domain Model

RepoHarbor uses a **dock**-based domain model (v2 redesign).

## Core Entities

### Dock

A local harbor with a root path and naming strategy. Repositories are organized into docks.

- **Root path:** The local storage root directory for the dock
- **Naming strategy:** Determines repository subfolder structure (e.g., `{owner}/{repo}`, `{type}/{owner}/{repo}`)

### GitRepository

A resolved GitHub repository (owner/repo) that can be shared across multiple docks.

- Added via URL, with automatic owner/repo resolution
- Repositories are deduplicated and can belong to multiple docks

### SyncItem

A sync configuration that links a repository to a dock, including:

- **Branch:** The Git branch to sync
- **Mirror mode:** Whether to delete files in the destination that no longer exist in the source
- **Proxy:** Per-item HTTP proxy
- **Exclude patterns:** Glob pattern exclusions
- **Release filter:** Release platform/format/version filtering
- **Local path override:** Custom destination path
- **Sync frequency:** Scheduled sync frequency
- **Paused:** Boolean flag controlling whether the scheduler skips this sync item. When paused, the item is not automatically scheduled, but can still be triggered manually

### SyncTask

A record of each sync operation run, including:

- File counts (added/updated/deleted)
- Status (success / failed / cancelled)
- Failure category
- Start/end times
- `dock_snapshot` (historical snapshot for dock edit migrations)

## Entity Relationships

```
Dock 1───* SyncItem *───1 GitRepository
  │              │
  │              └──* SyncTask
  └── scheduler_enabled
```

A dock contains multiple sync items, and a repository can be referenced by multiple docks. Each sync item produces multiple sync task records.
