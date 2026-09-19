# Spec: Scheduler

## Requirements

### REQ-SCHED-01: Interval from Settings
The scheduler tick interval MUST be sourced from `AppSettings.scheduler_interval_secs`.

### REQ-SCHED-02: Zero Fallback
When `scheduler_interval_secs` is `0`, the scheduler MUST fall back to `60` seconds.

### REQ-SCHED-03: Restart Semantics
Changing `scheduler_interval_secs` requires a server restart. The new value takes effect on the next `tokio::time::interval` construction — it does NOT dynamically rescale the currently running interval.

### REQ-SCHED-04: Pure Function
The resolution logic MUST be encapsulated in a pure function `resolve_tick_secs(settings: &AppSettings) -> u64` that has no side effects and is independently unit-testable.

## API

```rust
pub fn resolve_tick_secs(settings: &AppSettings) -> u64;
```

## Test Cases

- `resolve_tick_secs(0)` → `60`
- `resolve_tick_secs(30)` → `30`
- `resolve_tick_secs(120)` → `120`
