## MODIFIED Requirements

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