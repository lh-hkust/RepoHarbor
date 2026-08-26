# sync-execution Specification

## Purpose
TBD - created by archiving change async-task-manager. Update Purpose after archive.
## Requirements
### Requirement: Preview-Execute flow
The system SHALL execute sync in two steps: preview (clone + compare) and execute (apply), both returning asynchronously with HTTP 202 + task_id.

#### Scenario: Async preview
- **WHEN** client sends `POST /api/sync/preview` with item_ids
- **THEN** system returns `202 { task_id, status: "pending" }`
- **AND** system executes preview asynchronously, pushing progress via SSE
- **AND** on completion, SSE sends `task_completed` with `preview_id` and preview data

#### Scenario: Async execute
- **WHEN** client sends `POST /api/sync/execute` with preview_id
- **THEN** system returns `202 { task_id, status: "pending" }`
- **AND** system reuses the preview's cache directory (no re-clone)
- **AND** system pushes apply progress via SSE

#### Scenario: Preview cache lifetime
- **WHEN** a preview is generated
- **THEN** the preview cache entry expires after 30 minutes (extended from 5 minutes)
- **AND** execute consumes and deletes the cache entry

#### Scenario: Execute reuses preview cache
- **WHEN** execute is called after preview
- **THEN** system reuses the cache directory from preview instead of re-cloning
- **AND** the cache path is passed through the TaskHandle

### Requirement: Release sync flow
The system SHALL execute release sync asynchronously, returning HTTP 202 + task_id. When `checksum_protection` is enabled, the preview step SHALL detect checksum mismatches between stored manifest entries and newly downloaded files, and the execute step SHALL accept a `checksum_action` parameter to handle mismatches.

#### Scenario: Async release sync with mismatch detection
- **WHEN** client sends `POST /api/releases/sync` with item_id
- **THEN** system returns `202 { task_id, status: "pending" }`
- **AND** system executes release sync asynchronously with SSE progress
- **AND** if `checksum_protection` is enabled, system detects checksum mismatches during preview

#### Scenario: Execute with checksum action
- **WHEN** client sends `POST /api/sync/execute` with preview_id and `checksum_action`
- **THEN** system applies the specified action for mismatched files
- **AND** `overwrite` replaces local files and updates manifest
- **AND** `keep_existing` preserves local files, updates only non-mismatched manifest entries
- **AND** `skip_mismatched` skips mismatched files entirely, retains old manifest entries

### Requirement: Blocking I/O elimination
The system SHALL use `tokio::task::spawn_blocking()` for all git subprocess and file I/O operations.

#### Scenario: Git clone does not block runtime
- **WHEN** a worker executes `prepare_source()` which runs `git clone`
- **THEN** the git clone runs on a blocking thread pool, not the Tokio async runtime
- **AND** other async tasks (HTTP handlers, DB queries) continue to execute

### Requirement: Streaming file comparison
The system SHALL compare files using chunked streaming reads instead of loading entire files into memory.

#### Scenario: Large file comparison
- **WHEN** comparing two files larger than 64KB
- **THEN** system reads and compares 64KB chunks sequentially
- **AND** peak memory per comparison is 128KB (two chunks)

### Requirement: Streaming asset download
The system SHALL download release assets by streaming to file instead of loading entire asset into memory.

#### Scenario: Large asset download
- **WHEN** downloading a release asset larger than 64KB
- **THEN** system streams the response body to a file in 64KB chunks
- **AND** peak memory per download is 64KB

### Requirement: SQLite WAL mode
The system SHALL enable SQLite WAL journal mode for concurrent read access during writes.

#### Scenario: Concurrent read during write
- **WHEN** a sync task writes to the database while the scheduler reads items
- **THEN** the read operation does not block on the write lock
- **AND** both operations complete successfully

### Requirement: DB connection pool limit
The system SHALL configure the SQLite connection pool with `max_connections=4`.

#### Scenario: Pool size enforcement
- **WHEN** the server starts
- **THEN** the SqlitePool is configured with max_connections=4
- **AND** no more than 4 concurrent DB connections are opened

