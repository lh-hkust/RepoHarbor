# Task 4 Report: Config Model — Struct, Validation, Migration

## Status: DONE

## Summary
Implemented the config module with JSON configuration model (schemaVersion 4), v3→v4 migration, validation, and conversion to Settings. Followed TDD: wrote tests first (RED), then implementation (GREEN).

## Files Changed
- **Created:** `crates/core/src/config.rs` (194 lines) — Config struct, ConfigSettings, ConfigItem, ConfigDestination, ConfigSchedule, ConfigLlm, ConfigError, parse_config_json(), migrate_v3_to_v4(), validate_config(), config_to_settings()
- **Created:** `crates/core/tests/config_test.rs` (68 lines) — 7 tests covering v4 parsing, v2 rejection, v3 migration, v3 directory type detection, invalid URL validation, multiple direct destinations, API key non-serialization

## TDD Process
1. **RED:** Wrote `config_test.rs` first. Ran `cargo test -p repomirror-core --test config_test` — failed with 7 compilation errors (function not found).
2. **GREEN:** Wrote `config.rs` implementation. First run: 6/7 tests passed, 1 failed (`test_v3_migration`).
3. **Fix:** The v3 migration was setting `branch: "main"` as default for repo-level items, but v4 validation requires branch to be empty when sourceUrl has no `/tree/`. Fixed by clearing branch for repo-level items in migration: `branch: if has_tree { ... } else { String::new() }`.
4. **Verify:** All 32 tests pass (7 config + 13 error + 12 license). Clean build, no warnings.

## Deviation from Brief
- Removed `use crate::error::DbError;` import (unused, as noted in brief).
- Fixed v3 migration: branch is now cleared to empty string for repo-level items (no `/tree/` in URL) to pass v4 validation. The brief's code used `unwrap_or("main")` unconditionally, which caused validation failure.
- Also refined `item_type` detection: `if source_path.is_empty() && !has_tree` instead of just `if source_path.is_empty()`, to correctly handle directory items where source_path might be empty but URL contains `/tree/`.

## Test Results
- `cargo test -p repomirror-core --test config_test`: 7/7 pass
- `cargo test -p repomirror-core`: 32/32 pass (config_test + error_test + license_test)
- `cargo build -p repomirror-core`: clean, no warnings

## Risk Signals
- **Data/schema migration:** Yes — v3→v4 migration logic (`migrate_v3_to_v4`)
- **Security-sensitive surface:** Yes — API key handling (`skip_serializing` on `ConfigLlm.api_key` to prevent leakage in exports)
- **Public API contract change:** Yes — new public types: `Config`, `ConfigSettings`, `ConfigItem`, `ConfigDestination`, `ConfigSchedule`, `ConfigLlm`, `ConfigRootDirectory`, `ConfigFolderGroup`, `ConfigError`; new public functions: `parse_config_json()`, `migrate_v3_to_v4()`, `validate_config()`, `config_to_settings()`
- Cross-module changes: No
- Concurrency/lock/shared mutable state: No
- Single-task diff > 200 lines: Yes (238 insertions)
