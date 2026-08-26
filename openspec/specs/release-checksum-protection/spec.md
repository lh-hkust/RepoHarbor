# release-checksum-protection Specification

## Purpose
TBD - created by archiving change release-checksum-protection. Update Purpose after archive.
## Requirements
### Requirement: Checksum mismatch detection
The system SHALL detect checksum mismatches during release sync preview by comparing the stored manifest checksum with the newly downloaded file's checksum.

#### Scenario: Mismatch detected during preview
- **WHEN** `checksum_protection` is enabled
- **AND** a release asset is downloaded during preview
- **AND** the manifest contains a previous checksum for the same asset path
- **AND** the new file's checksum differs from the stored checksum
- **THEN** the system records a `ChecksumMismatch` entry containing the asset path, old checksum, and new checksum

#### Scenario: No mismatch when checksum matches
- **WHEN** `checksum_protection` is enabled
- **AND** a release asset is downloaded during preview
- **AND** the manifest contains a previous checksum for the same asset path
- **AND** the new file's checksum matches the stored checksum
- **THEN** no `ChecksumMismatch` entry is recorded

#### Scenario: New asset has no mismatch
- **WHEN** a release asset is downloaded during preview
- **AND** the manifest does not contain a previous checksum for the asset path
- **THEN** no `ChecksumMismatch` entry is recorded

### Requirement: Mismatch information in preview result
The system SHALL include checksum mismatch information in the preview task completion result.

#### Scenario: Preview result contains mismatches
- **WHEN** a preview task completes with `checksum_protection` enabled
- **AND** one or more checksum mismatches were detected
- **THEN** the SSE `task_completed` event includes a `checksum_mismatches` array
- **AND** each entry contains `path`, `old_checksum`, and `new_checksum`

#### Scenario: Preview result with no mismatches
- **WHEN** a preview task completes with `checksum_protection` enabled
- **AND** no checksum mismatches were detected
- **THEN** the `checksum_mismatches` array is empty or absent

### Requirement: User decision for checksum action
The system SHALL require a user decision parameter during execute when checksum mismatches were detected during preview.

#### Scenario: Execute requires checksum_action when mismatches exist
- **WHEN** execute is called after a preview that detected checksum mismatches
- **AND** no `checksum_action` parameter is provided
- **THEN** the system returns `400 Bad Request` with message "checksum_action is required when mismatches were detected"

#### Scenario: Overwrite mismatched files
- **WHEN** execute is called with `checksum_action=overwrite`
- **AND** checksum mismatches were detected during preview
- **THEN** the system overwrites the local files with the new versions
- **AND** updates the manifest with the new checksums

#### Scenario: Keep existing files
- **WHEN** execute is called with `checksum_action=keep_existing`
- **AND** checksum mismatches were detected during preview
- **THEN** the system preserves the local files with the old checksums
- **AND** does not overwrite the mismatched files
- **AND** updates the manifest only for non-mismatched files

#### Scenario: Skip mismatched files
- **WHEN** execute is called with `checksum_action=skip_mismatched`
- **AND** checksum mismatches were detected during preview
- **THEN** the system skips downloading the mismatched files entirely
- **AND** retains the old files and old manifest entries
- **AND** adds skipped file paths to the retention keep set

#### Scenario: No mismatches, checksum_action not required
- **WHEN** execute is called after a preview that detected no checksum mismatches
- **THEN** the system proceeds normally regardless of `checksum_action`

### Requirement: Scheduled sync checksum handling
The system SHALL handle checksum mismatches in scheduled sync by using a default action and logging warnings.

#### Scenario: Scheduled sync with mismatch defaults to skip
- **WHEN** a scheduled sync detects checksum mismatches
- **AND** no `scheduled_checksum_action` setting is configured
- **THEN** the system uses `skip_mismatched` as the default action
- **AND** logs a warning for each mismatched file with path, old checksum, and new checksum
- **AND** adds the skipped file paths to the retention keep set

#### Scenario: Scheduled sync with custom action
- **WHEN** a scheduled sync detects checksum mismatches
- **AND** `scheduled_checksum_action` is set to `overwrite`
- **THEN** the system overwrites the mismatched files
- **AND** logs a warning for each overwritten file

#### Scenario: Skipped mismatch files protected from retention cleanup
- **WHEN** `checksum_action=skip_mismatched` is applied
- **AND** the retention policy would normally clean up files not in the current sync
- **THEN** the system preserves skipped mismatch files
- **AND** does not delete them during the retention cleanup step

### Requirement: Default checksum protection enabled
The system SHALL enable `checksum_protection` by default for new release sync items.

#### Scenario: New release item default
- **WHEN** a new release sync item is created
- **THEN** the `checksum_protection` field defaults to `true`

#### Scenario: Existing items unchanged
- **WHEN** an existing release sync item has `checksum_protection=false`
- **THEN** the system preserves the existing value without modification

