# Spec: Disk Space Guard

## Requirements

### REQ-DISK-01: Threshold from Settings
The disk space threshold MUST be sourced from `AppSettings.disk_space_threshold_gb`.

### REQ-DISK-02: Zero Fallback
When `disk_space_threshold_gb` is `0`, the threshold MUST fall back to `1` GB.

### REQ-DISK-03: API Failure Fallback
If the disk space API call fails, the system MUST log a warning and skip the check (continue with sync). Disk space monitoring MUST NOT block sync execution.

### REQ-DISK-04: Check Location
The disk space check MUST remain at the current location in `execute_sync_phases` (before the sync starts).

## Test Cases

- Threshold `0` → falls back to `1` GB
- Threshold `5` → checks against `5` GB
- API failure → logs warning, continues sync
