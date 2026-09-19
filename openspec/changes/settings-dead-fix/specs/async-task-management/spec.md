# Spec: Async Task Management

## Requirements

### REQ-ASYNC-01: Cache TTL from Settings
Cache expiry MUST use `AppSettings.cache_ttl_days`. When `0`, cache never expires (preserves current behavior).

### REQ-ASYNC-02: Cache Expiry Check
`is_cache_expired(paused_at: DateTime<Utc>, ttl_days: u64, now: DateTime<Utc>) -> bool` MUST determine if a cache entry has expired.

### REQ-ASYNC-03: NULL paused_at Handling
When `paused_at` is missing or NULL, the cache entry MUST be treated as expired (cleaned up).

### REQ-ASYNC-04: Spawn Blocking for File I/O
Cache cleanup file I/O (removing stale cache directories) MUST be wrapped in `tokio::task::spawn_blocking` to avoid blocking the async runtime.

### REQ-ASYNC-05: Pause Timeout from Settings
Auto-resume of paused items MUST use `AppSettings.pause_timeout_hours`. When `0`, auto-resume is disabled.

### REQ-ASYNC-06: find_paused_before
`SyncItemRepository` trait MUST have `find_paused_before(hours: u32, now: DateTime<Utc>) -> Result<Vec<SyncItem>, DbError>`. When `hours` is `0`, returns an empty vec.

### REQ-ASYNC-07: Auto-Resume in Scheduler
The scheduler tick MUST call `find_paused_before` and resume items that have been paused longer than the timeout.

### REQ-ASYNC-08: ItemPatch Reuse
Auto-resume MUST use `ItemPatch` to clear the `paused` flag (set `paused: Some(false)`) via the existing `update()` method. The `ItemPatch` struct does not have a `status` field; clearing `paused` is sufficient to resume the item.

## API

```rust
pub fn is_cache_expired(paused_at: DateTime<Utc>, ttl_days: u64, now: DateTime<Utc>) -> bool;

async fn find_paused_before(&self, hours: u32, now: DateTime<Utc>) -> Result<Vec<SyncItem>, DbError>;
```

## Test Cases

- `is_cache_expired(paused_at, 7, now_within_7_days)` → `false`
- `is_cache_expired(paused_at, 7, now_after_7_days)` → `true`
- `is_cache_expired(paused_at, 0, now)` → `false` (never expires)
- `find_paused_before(0, now)` → `Ok([])` (disabled)
- `find_paused_before(24, now)` → `Ok(items paused >24h ago)`
