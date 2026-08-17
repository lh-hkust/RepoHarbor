# Task 4: Config Model — Struct, Validation, Migration

## Context
Config module provides the JSON configuration model (schemaVersion 4) with validation, v3→v4 migration, and conversion to Settings. This is the user-facing configuration format that gets imported/exported.

## Files
- Create: `crates/core/src/config.rs`
- Test: `crates/core/tests/config_test.rs`

## Interfaces
- Produces: `Config` struct (schemaVersion 4), `ConfigItem`, `ConfigDestination`, `ConfigSettings`, `ConfigLlm`, `ConfigError`
- Produces: `parse_config_json()`, `migrate_v3_to_v4()`, `validate_config()`, `config_to_settings()`

## TDD Instructions
1. RED: Write `crates/core/tests/config_test.rs` first. Run `cargo test -p repomirror-core --test config_test` — it should FAIL to compile (config.rs doesn't exist yet).
2. GREEN: Write `crates/core/src/config.rs` to make all tests pass.
3. Verify: `cargo test -p repomirror-core` — all tests pass (including existing error_test and license_test).

## Step 1: Write config.rs

Create `crates/core/src/config.rs` with the following code:

```rust
use serde::{Deserialize, Serialize};
use crate::error::DbError;
use crate::models::Settings;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    #[serde(rename = "schemaVersion")] pub schema_version: u32,
    pub settings: ConfigSettings,
    #[serde(rename = "rootDirectories")] pub root_directories: Vec<ConfigRootDirectory>,
    #[serde(rename = "folderGroups")] pub folder_groups: Vec<ConfigFolderGroup>,
    pub items: Vec<ConfigItem>,
    pub llm: ConfigLlm,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ConfigSettings {
    #[serde(rename = "defaultProxy")] pub default_proxy: Option<String>,
    #[serde(rename = "cacheTtlDays", default = "default_cache_ttl")] pub cache_ttl_days: u32,
    #[serde(rename = "dbPath")] pub db_path: Option<String>,
    #[serde(rename = "pauseTimeoutHours", default = "default_pause_timeout")] pub pause_timeout_hours: u32,
    #[serde(rename = "gitPath")] pub git_path: Option<String>,
    pub theme: Option<String>,
}
fn default_cache_ttl() -> u32 { 7 }
fn default_pause_timeout() -> u32 { 24 }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigRootDirectory { pub id: String, pub path: String }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigFolderGroup {
    #[serde(rename = "rootId")] pub root_id: String, pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigItem {
    #[serde(rename = "sourceUrl")] pub source_url: String,
    #[serde(rename = "repoUrl")] pub repo_url: String,
    pub branch: String,
    #[serde(rename = "sourcePath")] pub source_path: String,
    #[serde(rename = "type")] pub item_type: String,
    pub mirror: bool, pub proxy: Option<String>,
    #[serde(rename = "excludePatterns", default)] pub exclude_patterns: Vec<String>,
    pub destinations: Vec<ConfigDestination>,
    #[serde(default)] pub schedule: Option<ConfigSchedule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigDestination {
    #[serde(rename = "rootId")] pub root_id: String,
    #[serde(rename = "folderGroup")] pub folder_group: String,
    #[serde(rename = "destinationName")] pub destination_name: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigSchedule { pub cron: String, pub enabled: bool }

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ConfigLlm {
    #[serde(rename = "apiKey", skip_serializing)] pub api_key: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("invalid schemaVersion: {0}, only v3 and v4 are supported")] InvalidVersion(u32),
    #[error("validation failed: {0}")] Validation(String),
    #[error("JSON parse error: {0}")] Json(#[from] serde_json::Error),
}

pub fn parse_config_json(json_str: &str) -> Result<Config, ConfigError> {
    let value: serde_json::Value = serde_json::from_str(json_str)?;
    let version = value.get("schemaVersion").and_then(|v| v.as_u64())
        .ok_or_else(|| ConfigError::Validation("missing schemaVersion".to_string()))? as u32;
    match version {
        4 => { let config: Config = serde_json::from_value(value)?; validate_config(&config)?; Ok(config) }
        3 => { let config = migrate_v3_to_v4(value)?; validate_config(&config)?; Ok(config) }
        2 => Err(ConfigError::InvalidVersion(2)),
        v => Err(ConfigError::InvalidVersion(v)),
    }
}

pub fn migrate_v3_to_v4(value: serde_json::Value) -> Result<Config, ConfigError> {
    let v3_items = value.get("items").and_then(|v| v.as_array())
        .ok_or_else(|| ConfigError::Validation("missing items array".to_string()))?;
    let mut v4_items = Vec::new();
    for item in v3_items {
        let source_url = item.get("sourceUrl").and_then(|v| v.as_str()).unwrap_or("");
        let source_path = item.get("sourcePath").and_then(|v| v.as_str()).unwrap_or("");
        let item_type = if source_path.is_empty() { "repo" } else { "directory" };
        let destination = ConfigDestination {
            root_id: item.get("rootId").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            folder_group: item.get("folderGroup").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            destination_name: item.get("destinationName").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            mode: "direct".to_string(),
        };
        v4_items.push(ConfigItem {
            source_url: source_url.to_string(),
            repo_url: item.get("repoUrl").and_then(|v| v.as_str()).unwrap_or("").to_string(),
            branch: item.get("branch").and_then(|v| v.as_str()).unwrap_or("main").to_string(),
            source_path: source_path.to_string(), item_type: item_type.to_string(),
            mirror: item.get("mirror").and_then(|v| v.as_bool()).unwrap_or(false),
            proxy: item.get("proxy").and_then(|v| v.as_str()).map(String::from),
            exclude_patterns: vec![], destinations: vec![destination], schedule: None,
        });
    }
    let settings = ConfigSettings {
        default_proxy: value.get("settings").and_then(|s| s.get("defaultProxy"))
            .and_then(|v| v.as_str()).map(String::from),
        cache_ttl_days: 7, pause_timeout_hours: 24, git_path: None, theme: None,
        ..Default::default()
    };
    let root_directories = value.get("rootDirectories").and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|v| serde_json::from_value::<ConfigRootDirectory>(v.clone()).ok()).collect())
        .unwrap_or_default();
    let folder_groups = value.get("folderGroups").and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|v| serde_json::from_value::<ConfigFolderGroup>(v.clone()).ok()).collect())
        .unwrap_or_default();
    let llm = ConfigLlm {
        api_key: None,
        model: value.get("llm").and_then(|l| l.get("model")).and_then(|v| v.as_str()).map(String::from),
    };
    Ok(Config { schema_version: 4, settings, root_directories, folder_groups, items: v4_items, llm })
}

pub fn validate_config(config: &Config) -> Result<(), ConfigError> {
    let mut errors = Vec::new();
    for item in &config.items {
        if !item.source_url.starts_with("https://github.com/") {
            errors.push(format!("Invalid sourceUrl: {}", item.source_url));
        }
        let has_tree = item.source_url.contains("/tree/");
        if !has_tree && (!item.branch.is_empty() || !item.source_path.is_empty()) {
            errors.push(format!("Branch/sourcePath set but sourceUrl is repo-level: {}", item.source_url));
        }
        let direct_count = item.destinations.iter().filter(|d| d.mode == "direct").count();
        if direct_count > 1 { errors.push(format!("Item {} has multiple direct destinations", item.source_url)); }
        for dest in &item.destinations {
            if !["direct", "copy", "symlink"].contains(&dest.mode.as_str()) {
                errors.push(format!("Invalid destination mode: {}", dest.mode));
            }
        }
    }
    let mut dest_paths = std::collections::HashSet::new();
    for item in &config.items {
        for dest in &item.destinations {
            let path = format!("{}/{}/{}", dest.root_id, dest.folder_group, dest.destination_name);
            if !dest_paths.insert(path) { errors.push(format!("Duplicate destination: {}", dest.destination_name)); }
        }
    }
    for fg in &config.folder_groups {
        if fg.path.contains("/./") || fg.path.contains("/../") || fg.path.starts_with("./") || fg.path.starts_with("../") {
            errors.push(format!("Folder group path has . or .. : {}", fg.path));
        }
    }
    if errors.is_empty() { Ok(()) } else { Err(ConfigError::Validation(errors.join("; "))) }
}

pub fn config_to_settings(config: &Config) -> Settings {
    Settings {
        default_proxy: config.settings.default_proxy.clone(),
        cache_ttl_days: config.settings.cache_ttl_days,
        db_path: config.settings.db_path.clone(),
        pause_timeout_hours: config.settings.pause_timeout_hours,
        git_path: config.settings.git_path.clone(), theme: config.settings.theme.clone(),
        llm_api_key: config.llm.api_key.clone(), llm_model: config.llm.model.clone(),
    }
}
```

**Important:** The `config` module must be declared in `crates/core/src/lib.rs`. Check if it's already declared (it should be from Task 1 scaffolding). If the module declaration `pub mod config;` is already present, do not add it again.

**Note:** `config.rs` imports `use crate::error::DbError;` but may not use it directly. If the compiler warns about unused import, remove it. The plan includes it for potential future use.

**Note:** `config_to_settings()` returns a `Settings` struct. Check `crates/core/src/models.rs` for the exact field names of `Settings`. The plan assumes these fields: `default_proxy`, `cache_ttl_days`, `db_path`, `pause_timeout_hours`, `git_path`, `theme`, `llm_api_key`, `llm_model`. If the actual `Settings` struct has different field names, adjust accordingly.

## Step 2: Write failing tests

Create `crates/core/tests/config_test.rs`:

```rust
use repomirror_core::config::*;

fn valid_v4() -> &'static str {
    r#"{"schemaVersion":4,"settings":{"cacheTtlDays":7,"pauseTimeoutHours":24},
    "rootDirectories":[{"id":"r1","path":"D:/repos"}],
    "folderGroups":[{"rootId":"r1","path":"projects"}],
    "items":[{"sourceUrl":"https://github.com/user/repo","repoUrl":"https://github.com/user/repo",
    "branch":"","sourcePath":"","type":"repo","mirror":false,"excludePatterns":[],
    "destinations":[{"rootId":"r1","folderGroup":"projects","destinationName":"repo","mode":"direct"}],
    "schedule":null}],"llm":{"model":null}}"#
}

#[test] fn test_parse_v4() { let c = parse_config_json(valid_v4()).unwrap(); assert_eq!(c.schema_version, 4); }
#[test] fn test_v2_rejected() { assert!(parse_config_json(r#"{"schemaVersion":2}"#).is_err()); }
#[test] fn test_v3_migration() {
    let v3 = r#"{"schemaVersion":3,"rootDirectories":[{"id":"r1","path":"D:/repos"}],
    "folderGroups":[],"items":[{"sourceUrl":"https://github.com/user/repo","repoUrl":"https://github.com/user/repo",
    "branch":"main","sourcePath":"","rootId":"r1","folderGroup":"","destinationName":"repo","mirror":false}]}"#;
    let c = parse_config_json(v3).unwrap();
    assert_eq!(c.schema_version, 4);
    assert_eq!(c.items[0].item_type, "repo");
    assert_eq!(c.items[0].destinations[0].mode, "direct");
}
#[test] fn test_v3_directory_type() {
    let v3 = r#"{"schemaVersion":3,"rootDirectories":[{"id":"r1","path":"D:/repos"}],
    "folderGroups":[],"items":[{"sourceUrl":"https://github.com/user/repo/tree/main/src",
    "repoUrl":"https://github.com/user/repo","branch":"main","sourcePath":"src",
    "rootId":"r1","folderGroup":"","destinationName":"src","mirror":false}]}"#;
    let c = parse_config_json(v3).unwrap();
    assert_eq!(c.items[0].item_type, "directory");
}
#[test] fn test_invalid_url() {
    assert!(parse_config_json(r#"{"schemaVersion":4,"settings":{},"rootDirectories":[],
    "folderGroups":[],"items":[{"sourceUrl":"http://example.com","repoUrl":"","branch":"",
    "sourcePath":"","type":"repo","mirror":false,"excludePatterns":[],"destinations":[],"schedule":null}],
    "llm":{}}"#).is_err());
}
#[test] fn test_multiple_direct() {
    let bad = r#"{"schemaVersion":4,"settings":{},"rootDirectories":[{"id":"r1","path":"D:/r"}],
    "folderGroups":[],"items":[{"sourceUrl":"https://github.com/u/r","repoUrl":"https://github.com/u/r",
    "branch":"","sourcePath":"","type":"repo","mirror":false,"excludePatterns":[],
    "destinations":[{"rootId":"r1","folderGroup":"","destinationName":"a","mode":"direct"},
    {"rootId":"r1","folderGroup":"","destinationName":"b","mode":"direct"}],"schedule":null}],"llm":{}}"#;
    assert!(parse_config_json(bad).is_err());
}
#[test] fn test_api_key_not_serialized() {
    let c = parse_config_json(valid_v4()).unwrap();
    let json = serde_json::to_string(&c).unwrap();
    assert!(!json.contains("apiKey"));
}
```

## Step 3: Run tests

Run: `cargo test --package repomirror-core --test config_test`
Expected: All 7 tests PASS

Also run: `cargo test --package repomirror-core`
Expected: All tests pass (config_test + error_test + license_test)

## Step 4: Commit

```bash
git add crates/core/src/config.rs crates/core/tests/config_test.rs
git commit -m "feat: add config model with v3→v4 migration and validation"
```

## Risk Signals to Self-Report
After completing, report whether any of these apply:
- Cross-module changes (changes files outside of config.rs and config_test.rs)
- Security-sensitive surface (API keys, credentials, auth)
- Concurrency/lock/shared mutable state
- Data/schema migration
- Public API contract change (new public types/functions)
- Single-task diff > 200 lines

## Constraints
- Follow TDD: write tests first, see them fail, then implement
- Do not modify existing files unless necessary (lib.rs module declaration may already exist)
- Ensure `cargo build` and `cargo test -p repomirror-core` pass before committing
- Use `thiserror` for error types (already in workspace dependencies)
- Use `serde` for serialization (already in workspace dependencies)
- The `#[serde(deny_unknown_fields)]` on Config is important for strict validation
- `api_key` must have `skip_serializing` to prevent leaking in exports
