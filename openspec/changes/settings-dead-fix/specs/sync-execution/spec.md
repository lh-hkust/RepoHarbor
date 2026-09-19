# Spec: Sync Execution

## Requirements

### REQ-SYNC-01: Git Path from Settings
`GitCommand::new` MUST accept `Option<PathBuf>` for the git binary path. When `None`, fall back to `"git"` from PATH.

### REQ-SYNC-02: Max Concurrent from Settings
The `InMemoryTaskManager` concurrency limit MUST be sourced from `AppSettings.max_concurrent_syncs`. When `0`, fall back to `4`.

### REQ-SYNC-03: Sync Timeout
Git operations (`clone`, `fetch`, `pull`) MUST be wrapped in `tokio::time::timeout` using `AppSettings.sync_timeout_minutes`. When `0`, no timeout is applied.

### REQ-SYNC-04: Tokio Process Migration
`git.rs` MUST use `tokio::process::Command` instead of `std::process::Command`. On timeout, the child process MUST be killed via `child.kill().await`.

### REQ-SYNC-05: PrepareSourceParams
Git operations MUST use a `PrepareSourceParams` struct to avoid positional parameter proliferation.

### REQ-SYNC-06: Retryable Errors
`is_retryable_error(e: &SyncError) -> bool` MUST classify errors:
- Retryable: `Network(_)`, `ApiRateLimit { .. }`
- Not retryable: `Auth(_)`, `NotFound(_)`, `GitError(_)`, other

### REQ-SYNC-07: Backoff Strategy
`backoff_duration(attempt: u32) -> Duration` MUST use exponential backoff:
- Attempt 0: 0s (immediate)
- Attempt 1: 2s
- Attempt 2: 4s
- Attempt 3: 8s
- Formula: `Duration::from_secs(2u64.pow(attempt))`

### REQ-SYNC-08: Semaphore Re-acquisition
During retry backoff, the semaphore permit MUST be released before sleeping and re-acquired after. This prevents holding the concurrency slot during backoff. Implementation: `drop(_permit)` releases the permit before the sleep, and the next loop iteration re-acquires via `semaphore.acquire().await`.

### REQ-SYNC-09: Max Retries from Settings
`with_backoff_retry` calls MUST use `resolve_max_retries(&settings)` instead of hardcoded `3`. When `max_retry_attempts` is `0`, fall back to `3`.

### REQ-SYNC-10: Cache Cleanup on Retry
When a sync fails and is retried, stale cache files from the failed attempt MUST be cleaned up before the retry starts. Implementation: `prepare_source` handles cache cleanup internally — when called on retry, it checks cache validity and removes stale entries before proceeding.

## API

```rust
pub fn resolve_max_concurrent(max: usize) -> usize;
pub fn resolve_max_retries(settings: &AppSettings) -> u32;
pub fn is_retryable_error(e: &SyncError) -> bool;
pub fn backoff_duration(attempt: u32) -> Duration;
pub fn should_retry(e: &SyncError, attempt: u32, max_retries: u32) -> bool;
```

## Test Cases

- `resolve_max_concurrent(0)` → `4`
- `resolve_max_concurrent(8)` → `8`
- `resolve_max_retries(0)` → `3`
- `resolve_max_retries(5)` → `5`
- `is_retryable_error(Network(_))` → `true`
- `is_retryable_error(Auth(_))` → `false`
- `backoff_duration(0)` → `0s`
- `backoff_duration(1)` → `2s`
- `backoff_duration(2)` → `4s`
- `should_retry(Network(_), 0, 3)` → `true`
- `should_retry(Network(_), 3, 3)` → `false` (exhausted)
