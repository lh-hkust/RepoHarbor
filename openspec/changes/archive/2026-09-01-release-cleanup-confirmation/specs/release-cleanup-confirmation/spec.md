# release-cleanup-confirmation Specification

## Purpose

在 Release 同步执行前提供文件级预览，让用户看到哪些文件将被下载、哪些将被删除，确认后才执行。大批量删除需二次确认。遵循 RepoHarbor 的"预览→确认→执行"安全哲学。

## ADDED Requirements

### Requirement: Release sync preview

The system SHALL provide a preview endpoint that computes the file-level diff between remote releases and local files without downloading or deleting anything.

#### Scenario: Preview returns files to download and delete
- **WHEN** a preview is requested for a release sync item
- **AND** the item has existing local files
- **AND** the remote releases have changed (new assets added, old assets beyond keep_versions)
- **THEN** the preview result contains `to_download` with file path, size, and status
- **AND** the preview result contains `to_delete` with file path, size, and status
- **AND** the preview result contains `unchanged` as a list of unchanged files
- **AND** the preview result contains `total_download_count`, `total_delete_count`, `total_unchanged_count`
- **AND** the preview result contains `total_download_size` and `total_delete_size`

#### Scenario: Preview with no local files (first sync)
- **WHEN** a preview is requested for a release sync item
- **AND** the local dest_dir is empty
- **THEN** `to_delete` is empty
- **AND** all filtered remote assets appear in `to_download`

#### Scenario: Preview with no changes
- **WHEN** a preview is requested for a release sync item
- **AND** the local files match the filtered remote assets exactly (same name and size)
- **THEN** `to_download` is empty
- **AND** `to_delete` is empty
- **AND** `total_unchanged_count` equals the total file count

#### Scenario: Preview excludes manifest file from delete list
- **WHEN** a preview is requested for a release sync item
- **AND** the local dest_dir contains `.repoharbor-manifest.json`
- **THEN** `.repoharbor-manifest.json` does NOT appear in `to_delete`
- **AND** the manifest file is excluded from the diff (matching `clean_old_releases` behavior)

#### Scenario: Preview detects size mismatch as re-download
- **WHEN** a preview is requested for a release sync item
- **AND** a local file exists with the same name as a remote asset
- **AND** the local file size differs from the API-reported asset size
- **THEN** the file appears in `to_download` (will be re-downloaded)
- **AND** the file does NOT appear in `unchanged`

#### Scenario: Preview with checksum_protection shows upper-bound notice
- **WHEN** a preview is requested for a release sync item
- **AND** `checksum_protection` is enabled
- **THEN** `checksum_protection_enabled` is `true` in the preview result
- **AND** the frontend displays a notice that the delete list is an upper bound
- **AND** actual deletions may be fewer due to SHA256 verification in `clean_old_releases`

### Requirement: Secondary confirmation for large batch deletion

The system SHALL flag the preview as requiring secondary confirmation when the deletion exceeds a threshold.

#### Scenario: Secondary confirmation required for >50 files
- **WHEN** the preview result has `to_delete.len() > 50`
- **THEN** `requires_secondary_confirmation` is `true`

#### Scenario: Secondary confirmation required for >1GB total delete size
- **WHEN** the preview result has `total_delete_size > 1_073_741_824` (1GB)
- **THEN** `requires_secondary_confirmation` is `true`

#### Scenario: No secondary confirmation for small batches
- **WHEN** the preview result has `to_delete.len() <= 50`
- **AND** `total_delete_size <= 1_073_741_824`
- **THEN** `requires_secondary_confirmation` is `false`

### Requirement: Preview caching

The system SHALL cache the preview result with a 30-minute TTL, and the execute endpoint SHALL accept a `preview_id` to reference the cached preview.

#### Scenario: Preview result cached
- **WHEN** a preview task completes
- **THEN** the result is stored in `preview_cache` with a unique `preview_id`
- **AND** the cache entry expires after 30 minutes

#### Scenario: Execute with valid preview_id
- **WHEN** the sync endpoint is called with a `preview_id`
- **AND** the preview cache entry exists and has not expired
- **THEN** the system proceeds with the sync

#### Scenario: Execute with expired or missing preview_id
- **WHEN** the sync endpoint is called with a `preview_id`
- **AND** the preview cache entry does not exist or has expired
- **THEN** the system proceeds with the sync without the cached preview (graceful degradation)

#### Scenario: Execute without preview_id
- **WHEN** the sync endpoint is called without a `preview_id`
- **THEN** the system proceeds with the sync directly (backward compatibility)

### Requirement: Scheduled sync skips preview

The system SHALL NOT require preview/confirmation for scheduled (automatic) release syncs.

#### Scenario: Scheduled sync executes directly
- **WHEN** a scheduled sync triggers a release sync
- **THEN** the sync executes without preview or confirmation
- **AND** `scheduled_checksum_action` setting still applies if checksum mismatches are detected

### Requirement: Frontend preview modal

The system SHALL present a preview modal before executing a manual release sync, showing file lists and requiring user confirmation.

#### Scenario: User triggers manual release sync
- **WHEN** the user clicks "Sync Now" on a release-type sync item
- **THEN** the system submits a preview task
- **AND** waits for the preview result via SSE
- **AND** displays a modal with files to download (name, size) and files to delete (name, size)
- **AND** the confirm button is disabled until the user acknowledges

#### Scenario: Secondary confirmation UI
- **WHEN** the preview result has `requires_secondary_confirmation = true`
- **THEN** the modal displays a warning banner
- **AND** the confirm button is disabled until the user checks a "I understand" checkbox
- **AND** the user must click confirm twice (or check the checkbox then confirm)

#### Scenario: User cancels preview
- **WHEN** the user clicks "Cancel" on the preview modal
- **THEN** no sync is executed
- **AND** the cached preview expires after 30 minutes

### Requirement: Preview does not modify files

The preview operation SHALL NOT download, delete, or modify any local files.

#### Scenario: Preview is read-only
- **WHEN** a preview task is executed
- **THEN** no files are downloaded
- **AND** no files are deleted
- **AND** no files are modified
- **AND** the manifest is not updated

### Requirement: Checksum action re-sync bypasses preview

The system SHALL NOT show a preview modal when the user is re-syncing after a checksum mismatch decision.

#### Scenario: handleChecksumAction skips preview
- **WHEN** the user selects a checksum action (overwrite/keep_existing/skip_mismatched) in the checksum mismatch modal
- **THEN** the system calls the sync endpoint directly without preview
- **AND** no preview modal is shown
- **AND** the user's chosen action is passed as the `checksum_action` parameter

### Requirement: Preview failure graceful degradation

The system SHALL handle preview task failures gracefully and allow the user to proceed with direct sync.

#### Scenario: Preview task fails
- **WHEN** a preview task fails (GitHub API rate limit, network error)
- **THEN** the SSE error event is sent to the frontend
- **AND** the frontend displays an error toast
- **AND** the frontend offers a "Sync directly" option to bypass the preview
