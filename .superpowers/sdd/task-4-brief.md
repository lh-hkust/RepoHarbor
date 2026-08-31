# Task 4 Brief: 数据路径迁移 — 位置追踪文件

## Context
- **Change:** runtime-settings
- **Branch:** feature/20260831/runtime-settings
- **Base commit:** d3b9dde
- **Plan:** docs/superpowers/plans/2026-08-31-runtime-settings.md (Task 4, lines 549-829)

## TDD Requirement
You MUST follow TDD: write failing tests first, run to verify they fail, then implement, then run to verify they pass.

## Files to Modify
1. `crates/core/src/paths.rs` — Add LocationFile struct and functions (after `default_data_dir()`, before `resolve_db_path()`)
2. `crates/server/src/state.rs` — Modify `AppState::new()` to add migration logic

## Current State of paths.rs
- Has `default_data_dir()`, `resolve_db_path()`, `resolve_cache_dir()`, `copy_dir_recursive()`, etc.
- Has `#[cfg(test)] mod tests` at line 137 with existing tests
- Uses `use std::path::{Path, PathBuf};` at line 1
- Uses `use crate::models::{Dock, GitRepository, Settings, SyncItem};` at line 2

## Current State of state.rs
- `AppState::new(shutdown_flag)` at line 24
- Currently uses `paths::resolve_db_path(&tmp_settings)` to get DB path
- Settings construction at lines 31-50 (includes listen_port and auto_start from Task 3)
- Returns `Self` at lines 64-73

## Implementation Steps

### Step 1: Write failing tests in paths.rs
Add these 6 tests to the existing `#[cfg(test)] mod tests` in `crates/core/src/paths.rs`:

```rust
    #[test]
    fn test_location_file_missing() {
        let tmp = std::env::temp_dir().join(format!("rh_loc_missing_{}", uuid::Uuid::new_v4()));
        let loc = read_location_file_from(&tmp);
        assert_eq!(loc.db_path, None);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_location_file_write_read() {
        let tmp = std::env::temp_dir().join(format!("rh_loc_wr_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        write_location_file_to(&tmp, Some("C:/custom/path")).unwrap();
        let loc = read_location_file_from(&tmp);
        assert_eq!(loc.db_path, Some("C:/custom/path".to_string()));
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_location_file_write_null() {
        let tmp = std::env::temp_dir().join(format!("rh_loc_null_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        write_location_file_to(&tmp, None).unwrap();
        let loc = read_location_file_from(&tmp);
        assert_eq!(loc.db_path, None);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_location_file_corrupt_json() {
        let tmp = std::env::temp_dir().join(format!("rh_loc_corrupt_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        std::fs::write(tmp.join("repoharbor-location.json"), "{corrupt").unwrap();
        let loc = read_location_file_from(&tmp);
        assert_eq!(loc.db_path, None);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_migrate_data_copies_files() {
        let tmp = std::env::temp_dir().join(format!("rh_migrate_{}", uuid::Uuid::new_v4()));
        let src = tmp.join("src");
        let dst = tmp.join("dst");
        std::fs::create_dir_all(src.join("cache")).unwrap();
        std::fs::write(src.join("repoharbor.db"), "dbdata").unwrap();
        std::fs::write(src.join("cache/file.txt"), "cachedata").unwrap();
        migrate_data(&src, &dst).unwrap();
        assert!(dst.join("repoharbor.db").exists());
        assert_eq!(std::fs::read_to_string(dst.join("repoharbor.db")).unwrap(), "dbdata");
        assert!(dst.join("cache/file.txt").exists());
        assert_eq!(std::fs::read_to_string(dst.join("cache/file.txt")).unwrap(), "cachedata");
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_migrate_data_skips_location_file() {
        let tmp = std::env::temp_dir().join(format!("rh_migrate_skip_{}", uuid::Uuid::new_v4()));
        let src = tmp.join("src");
        let dst = tmp.join("dst");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(src.join("repoharbor.db"), "dbdata").unwrap();
        write_location_file_to(&src, Some("old_path"));
        migrate_data(&src, &dst).unwrap();
        assert!(dst.join("repoharbor.db").exists());
        assert!(!dst.join("repoharbor-location.json").exists());
        std::fs::remove_dir_all(&tmp).ok();
    }
```

### Step 2: Run tests to verify they fail
Run: `cargo test -p repoharbor-core test_location_file test_migrate_data -- --nocapture`
Expected: COMPILE ERROR — functions not found

### Step 3: Add LocationFile struct and functions to paths.rs
Add after `default_data_dir()` function (after line 12, before `resolve_db_path`):

```rust
use serde::{Serialize, Deserialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocationFile {
    pub db_path: Option<String>,
}

pub fn read_location_file_from(dir: &Path) -> LocationFile {
    let path = dir.join("repoharbor-location.json");
    match std::fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_else(|e| {
            tracing::warn!("Failed to parse location file: {}. Using default path.", e);
            LocationFile { db_path: None }
        }),
        Err(_) => LocationFile { db_path: None },
    }
}

pub fn write_location_file_to(dir: &Path, db_path: Option<&str>) -> Result<(), std::io::Error> {
    let path = dir.join("repoharbor-location.json");
    let content = serde_json::to_string(&LocationFile { db_path: db_path.map(String::from) })?;
    std::fs::write(&path, content)?;
    Ok(())
}

pub fn read_location_file() -> LocationFile {
    read_location_file_from(&default_data_dir())
}

pub fn write_location_file(db_path: Option<&str>) -> Result<(), std::io::Error> {
    write_location_file_to(&default_data_dir(), db_path)
}

pub fn migrate_data(current_dir: &Path, target_dir: &Path) -> Result<(), Box<dyn std::error::Error>> {
    std::fs::create_dir_all(target_dir)?;
    let test_file = target_dir.join(".repoharbor_write_test");
    std::fs::write(&test_file, "test")?;
    std::fs::remove_file(&test_file)?;

    for entry in std::fs::read_dir(current_dir)? {
        let entry = entry?;
        let file_name = entry.file_name();
        if file_name == "repoharbor-location.json" {
            continue;
        }
        let src_path = entry.path();
        let dst_path = target_dir.join(&file_name);
        let meta = std::fs::symlink_metadata(&src_path)?;
        if meta.is_dir() {
            if dst_path.exists() {
                std::fs::remove_dir_all(&dst_path)?;
            }
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            if dst_path.exists() {
                std::fs::remove_file(&dst_path)?;
            }
            std::fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}
```

**IMPORTANT:** The `use serde::{Serialize, Deserialize};` import should be added at the top of the file with the other `use` statements, NOT inline. Check if `serde` and `serde_json` are already dependencies of `repoharbor-core` crate (they should be, as they're used in models.rs).

### Step 4: Run tests to verify they pass
Run: `cargo test -p repoharbor-core test_location_file test_migrate_data -- --nocapture`
Expected: PASS — 6 tests pass

### Step 5: Modify AppState::new() in state.rs
Replace the entire `AppState::new()` function body with the migration-aware version:

```rust
impl AppState {
    pub async fn new(shutdown_flag: Arc<AtomicBool>) -> Result<Self, Box<dyn std::error::Error>> {
        let location = paths::read_location_file();
        let current_data_dir: PathBuf = location.db_path
            .as_ref()
            .map(PathBuf::from)
            .unwrap_or_else(paths::default_data_dir);

        let db_file = current_data_dir.join("repoharbor.db");
        if let Some(parent) = db_file.parent() { std::fs::create_dir_all(parent)?; }
        let db = SqliteRepository::new(db_file.to_str().unwrap()).await?;
        let mut db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);

        let settings_map = db_arc.get_all().await?;
        let settings = Settings {
            default_proxy: settings_map.get("default_proxy").cloned(),
            cache_ttl_days: settings_map.get("cache_ttl_days").and_then(|v| v.parse().ok()).unwrap_or(7),
            db_path: settings_map.get("db_path").cloned(),
            pause_timeout_hours: settings_map.get("pause_timeout_hours").and_then(|v| v.parse().ok()).unwrap_or(24),
            git_path: settings_map.get("git_path").cloned(),
            theme: settings_map.get("theme").cloned(),
            llm_api_key: settings_map.get("llm_api_key").cloned(),
            llm_model: settings_map.get("llm_model").cloned(),
            llm_endpoint: settings_map.get("llm_endpoint").cloned(),
            llm_api_format: settings_map.get("llm_api_format").cloned(),
            language: settings_map.get("language").cloned(),
            font_size: settings_map.get("font_size").cloned(),
            log_retention_days: settings_map.get("log_retention_days").and_then(|v| v.parse().ok()).unwrap_or(30),
            log_retention_count: settings_map.get("log_retention_count").and_then(|v| v.parse().ok()).unwrap_or(1000),
            wizard_completed: settings_map.get("wizard_completed").cloned(),
            scheduled_checksum_action: settings_map.get("scheduled_checksum_action").cloned().or_else(|| Some("skip_mismatched".to_string())),
            listen_port: settings_map.get("listen_port").and_then(|v| v.parse().ok()),
            auto_start: settings_map.get("auto_start").map(|v| v == "true"),
        };

        let needs_migration = match (&settings.db_path, &location.db_path) {
            (Some(s), Some(l)) => s != l,
            (Some(_), None) => true,
            (None, Some(_)) => true,
            (None, None) => false,
        };

        let mut final_data_dir = current_data_dir.clone();

        if needs_migration {
            let target_dir: PathBuf = settings.db_path
                .as_ref()
                .map(PathBuf::from)
                .unwrap_or_else(paths::default_data_dir);

            match paths::migrate_data(&current_data_dir, &target_dir) {
                Ok(()) => {
                    tracing::info!("Data migrated from {} to {}", current_data_dir.display(), target_dir.display());
                    paths::write_location_file(settings.db_path.as_deref())?;
                    drop(db_arc);
                    let new_db_file = target_dir.join("repoharbor.db");
                    let new_db = SqliteRepository::new(new_db_file.to_str().unwrap()).await?;
                    db_arc = Arc::new(new_db);
                    final_data_dir = target_dir;
                }
                Err(e) => {
                    tracing::warn!("Data migration failed: {}. Continuing with old path.", e);
                    paths::write_location_file(location.db_path.as_deref())?;
                }
            }
        } else if location.db_path.is_none() {
            let _ = paths::write_location_file(None);
        }

        let cache_dir = final_data_dir.join("cache");
        std::fs::create_dir_all(&cache_dir)?;
        let preview_cache = Arc::new(Mutex::new(HashMap::new()));
        let settings_arc = Arc::new(RwLock::new(settings));
        let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
        let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
            db_arc.clone(),
            cache_dir.clone(),
            settings_arc.clone(),
            preview_cache.clone(),
            4,
            dock_migration_locks.clone(),
        ));
        Ok(Self {
            db: db_arc,
            preview_cache,
            settings: settings_arc,
            cache_dir,
            scheduler_enabled: Arc::new(RwLock::new(settings_map.get("scheduler_enabled").map(|v| v == "true").unwrap_or(true))),
            task_manager,
            dock_migration_locks,
            shutdown_flag,
        })
    }
}
```

**IMPORTANT:** You need to add `use std::path::PathBuf;` to the imports at the top of state.rs if not already present. Check existing imports.

### Step 6: Run compilation to verify
Run: `cargo build -p repoharbor-server`
Expected: PASS — compiles without errors

### Step 7: Commit
```bash
git add crates/core/src/paths.rs crates/server/src/state.rs
git commit -m "feat: add data path migration with location tracking file"
```

## Risk Signal Self-Report
After completing the task, self-report any risk signals:
- **Data migration**: Does this task involve data migration logic? (YES — this is the core migration task)
- **Cross-module**: Does this task modify files in multiple crates? (YES — core and server)
- **Concurrency/shared state**: Does this task modify shared mutable state? (Check if migration affects Arc<dyn DatabaseRepository>)
- **Public API change**: Does this task change any public API? (YES — new public functions in paths.rs)
- **Diff size**: Is the diff > 200 lines? (Report actual size)

## Constraints
- Do NOT modify any files other than `crates/core/src/paths.rs` and `crates/server/src/state.rs`
- Do NOT change the `Settings` struct or its fields
- Do NOT modify test files in `tests/` directory
- If `serde`/`serde_json` is not a dependency of `repoharbor-core`, check `crates/core/Cargo.toml` and report it (do NOT add it yourself)
- Use `tracing::warn!` and `tracing::info!` for logging (already used in the codebase)
