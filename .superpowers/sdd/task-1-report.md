# Task 1 Report: Settings 结构体新增字段

## What I Implemented

Added two new fields to the `Settings` and `ConfigSettings` structs and updated all related construction/conversion sites:

1. **`crates/core/src/models.rs`**: Added `listen_port: Option<u16>` and `auto_start: Option<bool>` to the `Settings` struct definition and its `Default` impl (both default to `None`).
2. **`crates/core/src/config.rs`**: Added `listen_port` and `auto_start` to `ConfigSettings` with serde renames `listenPort` and `autoStart`. Updated `config_to_settings` to pass through these fields.
3. **`crates/core/src/db/sqlite.rs`**: Updated `export_config` to populate the new `ConfigSettings` fields from the SQLite key-value store (`listen_port` parsed as `u16`, `auto_start` compared to `"true"`).

## TDD Evidence

### RED — Test written first, verified failing

**Command:** `cargo test -p repoharbor-core settings_tests -- --nocapture`

**Result:** Compile error (expected). The test module was added before any production code changes.

Key failure output:
```
error[E0609]: no field `listen_port` on type `models::Settings`
error[E0609]: no field `auto_start` on type `models::Settings`
error[E0560]: struct `models::Settings` has no field named `listen_port`
error[E0560]: struct `models::Settings` has no field named `auto_start`
```

**Why expected:** The `Settings` struct did not yet have `listen_port` or `auto_start` fields. The test references them, so compilation fails — proving the test exercises the new functionality.

### GREEN — Minimal implementation, verified passing

**Command:** `cargo test -p repoharbor-core settings_tests -- --nocapture`

**Result:** 2 tests pass, 0 failures:
```
test models::settings_tests::test_settings_default_has_new_fields ... ok
test models::settings_tests::test_settings_with_new_fields ... ok
```

## Full Test Suite

**Command:** `cargo test`

**Result:** `repoharbor-core` tests all pass. However, `repoharbor-server` fails to compile due to `crates/server/src/state.rs:29-46` constructing `Settings` without the new fields (missing `listen_port` and `auto_start`).

**This file is outside the allowed scope** (task permits only 4 files in `crates/core/`). The `state.rs` file uses explicit field-by-field construction without `..Settings::default()`, so it needs updating in a subsequent task.

## Files Changed

- `crates/core/src/models.rs` — Added fields to `Settings` struct + `Default` impl + inline test module
- `crates/core/src/config.rs` — Added fields to `ConfigSettings` + updated `config_to_settings`
- `crates/core/src/db/sqlite.rs` — Updated `export_config` `ConfigSettings` construction

## Self-Review Findings

- **`state.rs` compile breakage:** `crates/server/src/state.rs:29` constructs `Settings` without `..Settings::default()`. This is a known cross-crate issue that must be fixed in a follow-up task. The task brief did not include this file in the allowed scope.
- **`auto_start` parsing in `sqlite.rs`:** Uses `v == "true"` which means any value other than the exact string `"true"` will be `false`. This matches the task brief's specification verbatim.
- All field types, serde renames, and default values match the task brief exactly.

## Risk Signal Self-Report

- **Cross-module / cross-subsystem coordinated change:** YES — `state.rs` in `repoharbor-server` breaks compilation because it constructs `Settings` directly. This file is outside the allowed scope for this task.
- **Security-sensitive surface:** No
- **Concurrency, locks, shared mutable state:** No
- **Data or schema migration:** No (new optional fields with `None` defaults; existing DB rows simply won't have these keys, which resolves to `None`)
- **Public API contract or external interface change:** YES — `Settings` and `ConfigSettings` are public structs; adding fields changes the struct layout. However, since both new fields are `Option<T>` with `None` defaults, existing serialized JSON remains compatible.
- **Single-task diff exceeds 200 lines:** No (33 insertions across 3 files)
