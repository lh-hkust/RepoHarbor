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

A sync item that links a repository to a dock, including:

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

### Collection (Fleet)

A pure-metadata named container that groups repositories by topic. Collections are displayed as **Fleets** in the UI — the code, the API and the database keep the neutral name `collections` — and relate to repositories many-to-many through a nested tree. A collection never decides where files live (that is a dock's job): no collection operation moves a file, changes a sync item or triggers a sync.

- **Tree:** `parent_id` (null = root level) and `position` give the nesting and the sibling order. The depth is limited to 10 levels, the root counting as 0, and sibling names are unique ignoring case.
- **Membership:** the `repo_collections` link table (`repo_id`, `collection_id`, `added_at`). A repository can be in any number of collections, and being in none is a normal state.
- **Deleting a collection:** its sub-fleets move up one level and its memberships are released; repositories, sync items and files are untouched.

### Naming: `collections` versus Fleet

| Where | Name |
|-------|------|
| UI, English | Fleet / Fleets |
| UI, Chinese | 船队 |
| Code, API, database | `Collection`, `/api/collections`, tables `collections` and `repo_collections` |

The display name is an i18n concern only; changing it would not touch a line of code, a URL or a table.

## Entity Relationships

```
Dock 1───* SyncItem *───1 GitRepository
  │              │              │
  │              └──* SyncTask  └──* repo_collections *───1 Collection (parent_id tree)
  └── scheduler_enabled
```

A dock contains multiple sync items, and a repository can be referenced by multiple docks. Each sync item produces multiple sync task records.

A collection relates to repositories directly and is fully decoupled from docks and sync items: the dock side decides where a repository's files are stored, the collection side only which repositories belong together. Two invariants keep the two apart:

- **Fleets never touch storage:** creating, renaming, moving or deleting a fleet, and adding or removing members, change neither a dock, nor a sync item, nor the file system, and never trigger a sync.
- **Removing never deletes:** removing a repository from a fleet only removes the membership; it never deletes the repository, its sync items or its local files. Deleting a repository is a separate, explicit operation.

*Buoys* — automatic, suggestion-style topic tags — are a planned concept of a later phase and not part of the model yet.
