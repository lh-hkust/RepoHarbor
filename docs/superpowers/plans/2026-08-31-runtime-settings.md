---
change: runtime-settings
design-doc: docs/superpowers/specs/2026-08-29-runtime-settings-design.md
base-ref: 9bb8986c79678da84bcf0a0daa2bbcb761e114fe
archived-with: 2026-08-31-runtime-settings
---

# Runtime Settings 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 RepoHarbor 新增运行时设置能力，包括监听端口配置与重启、开机自启切换、数据路径设置与迁移。

**Architecture:** 后端通过 SQLite key-value 存储新设置项（`listen_port`、`auto_start`），通过 `winreg` crate 操作 Windows 注册表实现开机自启，通过位置追踪文件（`repoharbor-location.json`）实现数据路径迁移。前端在"程序"标签页新增"运行时设置"区域，包含端口输入、自启开关、数据路径选择，修改后通过倒计时 + 重启 API + 轮询重连的流程完成配置变更。

**Tech Stack:** Rust (axum, sqlx, winreg), TypeScript (React), SQLite

## Global Constraints

- 端口优先级：CLI `--port` > `settings.listen_port` > 8080
- 注册表路径：`HKCU\Software\Microsoft\Windows\CurrentVersion\Run\RepoHarbor`
- 位置追踪文件路径：`default_data_dir()/repoharbor-location.json`
- 配置导出 `schemaVersion` 不变（仍为 4）
- `winreg` 依赖版本：0.52，仅 Windows 平台
- 非 Windows 平台自启功能为空实现（返回 `Ok(())` / `false`）
- 倒计时时长：5 秒
- 轮询重连最大尝试次数：30 次（每秒 1 次）

archived-with: 2026-08-31-runtime-settings
---

### Task 1: Settings 结构体新增字段

**Files:**
- Modify: `crates/core/src/models.rs:177-210` (Settings struct + Default impl)
- Modify: `crates/core/src/config.rs:15-28` (ConfigSettings struct)
- Modify: `crates/core/src/config.rs:176-188` (config_to_settings function)
- Modify: `crates/core/src/db/sqlite.rs:509-519` (export_config ConfigSettings construction)
- Test: `crates/core/src/models.rs` (inline test module)

**Interfaces:**
- Produces: `Settings.listen_port: Option<u16>`, `Settings.auto_start: Option<bool>` — 后续 Task 3、5 依赖这些字段
- Produces: `ConfigSettings.listen_port: Option<u16>`, `ConfigSettings.auto_start: Option<bool>` — 配置导入/导出依赖

- [x] **Step 1: Write the failing test**

在 `crates/core/src/models.rs` 末尾（`Default` impl 之后、`NewSyncItem` 之前）添加测试模块：

```rust
#[cfg(test)]
mod settings_tests {
    use super::*;

    #[test]
    fn test_settings_default_has_new_fields() {
        let s = Settings::default();
        assert_eq!(s.listen_port, None);
        assert_eq!(s.auto_start, None);
    }

    #[test]
    fn test_settings_with_new_fields() {
        let s = Settings {
            listen_port: Some(9090),
            auto_start: Some(true),
            ..Settings::default()
        };
        assert_eq!(s.listen_port, Some(9090));
        assert_eq!(s.auto_start, Some(true));
    }
}
```

- [x] **Step 2: Run test to verify it fails**

Run: `cargo test -p repoharbor-core settings_tests -- --nocapture`
Expected: COMPILE ERROR — `Settings` has no field named `listen_port` / `auto_start`

- [x] **Step 3: Add fields to Settings struct**

在 `crates/core/src/models.rs:177-190`，在 `scheduled_checksum_action` 字段后、闭合 `}` 前添加两个字段：

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    pub default_proxy: Option<String>, pub cache_ttl_days: u32,
    pub db_path: Option<String>, pub pause_timeout_hours: u32,
    pub git_path: Option<String>, pub theme: Option<String>,
    pub llm_api_key: Option<String>, pub llm_model: Option<String>,
    pub llm_endpoint: Option<String>, pub llm_api_format: Option<String>,
    pub language: Option<String>, pub font_size: Option<String>,
    #[serde(default = "default_log_retention_days")]
    pub log_retention_days: u32,
    #[serde(default = "default_log_retention_count")]
    pub log_retention_count: u32,
    pub wizard_completed: Option<String>,
    pub scheduled_checksum_action: Option<String>,
    pub listen_port: Option<u16>,
    pub auto_start: Option<bool>,
}
```

- [x] **Step 4: Update Default impl**

在 `crates/core/src/models.rs:195-210`，在 `scheduled_checksum_action` 行后添加：

```rust
impl Default for Settings {
    fn default() -> Self {
        Self {
            default_proxy: None, cache_ttl_days: 7,
            db_path: None, pause_timeout_hours: 24,
            git_path: None, theme: None,
            llm_api_key: None, llm_model: None,
            llm_endpoint: None, llm_api_format: None,
            language: None, font_size: None,
            log_retention_days: 30,
            log_retention_count: 1000,
            wizard_completed: None,
            scheduled_checksum_action: Some("skip_mismatched".to_string()),
            listen_port: None,
            auto_start: None,
        }
    }
}
```

- [x] **Step 5: Update ConfigSettings in config.rs**

在 `crates/core/src/config.rs:15-28`，在 `wizard_completed` 字段后添加：

```rust
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ConfigSettings {
    #[serde(rename = "defaultProxy")] pub default_proxy: Option<String>,
    #[serde(rename = "cacheTtlDays", default = "default_cache_ttl")] pub cache_ttl_days: u32,
    #[serde(rename = "dbPath")] pub db_path: Option<String>,
    #[serde(rename = "pauseTimeoutHours", default = "default_pause_timeout")] pub pause_timeout_hours: u32,
    #[serde(rename = "gitPath")] pub git_path: Option<String>,
    pub theme: Option<String>,
    pub language: Option<String>,
    #[serde(rename = "fontSize")] pub font_size: Option<String>,
    #[serde(rename = "logRetentionDays", default = "default_log_retention_days")] pub log_retention_days: u32,
    #[serde(rename = "logRetentionCount", default = "default_log_retention_count")] pub log_retention_count: u32,
    #[serde(rename = "wizardCompleted")] pub wizard_completed: Option<String>,
    #[serde(rename = "listenPort")] pub listen_port: Option<u16>,
    #[serde(rename = "autoStart")] pub auto_start: Option<bool>,
}
```

- [x] **Step 6: Update config_to_settings in config.rs**

在 `crates/core/src/config.rs:176-188`，在 `scheduled_checksum_action` 行后添加：

```rust
pub fn config_to_settings(config: &Config) -> Settings {
    Settings {
        default_proxy: config.settings.default_proxy.clone(),
        cache_ttl_days: config.settings.cache_ttl_days,
        db_path: config.settings.db_path.clone(),
        pause_timeout_hours: config.settings.pause_timeout_hours,
        git_path: config.settings.git_path.clone(), theme: config.settings.theme.clone(),
        llm_api_key: config.llm.api_key.clone(), llm_model: config.llm.model.clone(),
        llm_endpoint: config.llm.endpoint.clone(), llm_api_format: config.llm.api_format.clone(),
        language: config.settings.language.clone(), font_size: config.settings.font_size.clone(),
        log_retention_days: config.settings.log_retention_days, log_retention_count: config.settings.log_retention_count, wizard_completed: config.settings.wizard_completed.clone(),
        scheduled_checksum_action: Some("skip_mismatched".to_string()),
        listen_port: config.settings.listen_port,
        auto_start: config.settings.auto_start,
    }
}
```

- [x] **Step 7: Update export_config in sqlite.rs**

在 `crates/core/src/db/sqlite.rs:509-519`，在 `wizard_completed` 行后添加新字段到 `ConfigSettings` 构造中：

```rust
            settings: crate::config::ConfigSettings {
                default_proxy: all_settings.get("default_proxy").cloned(), cache_ttl_days: cache_ttl,
                db_path: all_settings.get("db_path").cloned(), pause_timeout_hours: pause_timeout,
                git_path: all_settings.get("git_path").cloned(), theme: all_settings.get("theme").cloned(),
                language: all_settings.get("language").cloned(), font_size: all_settings.get("font_size").cloned(),
                log_retention_days: all_settings.get("log_retention_days").and_then(|v| v.parse().ok()).unwrap_or(30),
                log_retention_count: all_settings.get("log_retention_count").and_then(|v| v.parse().ok()).unwrap_or(1000),
                wizard_completed: all_settings.get("wizard_completed").cloned(),
                listen_port: all_settings.get("listen_port").and_then(|v| v.parse().ok()),
                auto_start: all_settings.get("auto_start").map(|v| v == "true"),
            },
```

- [x] **Step 8: Run test to verify it passes**

Run: `cargo test -p repoharbor-core settings_tests -- --nocapture`
Expected: PASS — 2 tests pass

- [x] **Step 9: Commit**

```bash
git add crates/core/src/models.rs crates/core/src/config.rs crates/core/src/db/sqlite.rs
git commit -m "feat: add listen_port and auto_start fields to Settings struct"
```

archived-with: 2026-08-31-runtime-settings
---

### Task 2: 开机自启模块

**Files:**
- Modify: `crates/server/Cargo.toml:30-31` (add winreg dependency)
- Create: `crates/server/src/autostart.rs`
- Modify: `crates/server/src/lib.rs:1-5` (register module)
- Test: `crates/server/src/autostart.rs` (inline test module)

**Interfaces:**
- Produces: `autostart::enable_autostart(exe_path: &str) -> Result<(), Box<dyn Error>>`
- Produces: `autostart::disable_autostart() -> Result<(), Box<dyn Error>>`
- Produces: `autostart::is_autostart_enabled() -> bool`
- Task 5 依赖这些函数

- [x] **Step 1: Add winreg dependency**

在 `crates/server/Cargo.toml` 末尾添加 target-specific 依赖：

```toml
[target.'cfg(windows)'.dependencies]
winreg = "0.52"
```

- [x] **Step 2: Create autostart module**

创建 `crates/server/src/autostart.rs`：

```rust
#[cfg(target_os = "windows")]
pub fn enable_autostart(exe_path: &str) -> Result<(), Box<dyn std::error::Error>> {
    use winreg::enums::*;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let run = hkcu.open_subkey_with_flags(
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        KEY_SET_VALUE,
    )?;
    run.set_value("RepoHarbor", &exe_path)?;
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn disable_autostart() -> Result<(), Box<dyn std::error::Error>> {
    use winreg::enums::*;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let run = hkcu.open_subkey_with_flags(
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        KEY_SET_VALUE,
    )?;
    let _ = run.delete_value("RepoHarbor");
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn is_autostart_enabled() -> bool {
    use winreg::enums::*;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let run = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run");
    run.and_then(|k| k.get_value::<String, _>("RepoHarbor")).is_ok()
}

#[cfg(not(target_os = "windows"))]
pub fn enable_autostart(_: &str) -> Result<(), Box<dyn std::error::Error>> { Ok(()) }
#[cfg(not(target_os = "windows"))]
pub fn disable_autostart() -> Result<(), Box<dyn std::error::Error>> { Ok(()) }
#[cfg(not(target_os = "windows"))]
pub fn is_autostart_enabled() -> bool { false }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(target_os = "windows")]
    fn test_autostart_roundtrip() {
        let exe = std::env::current_exe().unwrap();
        let exe_path = exe.to_string_lossy().to_string();

        disable_autostart().unwrap();
        assert!(!is_autostart_enabled());

        enable_autostart(&exe_path).unwrap();
        assert!(is_autostart_enabled());

        disable_autostart().unwrap();
        assert!(!is_autostart_enabled());
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn test_autostart_idempotent() {
        let exe = std::env::current_exe().unwrap();
        let exe_path = exe.to_string_lossy().to_string();

        enable_autostart(&exe_path).unwrap();
        enable_autostart(&exe_path).unwrap();
        assert!(is_autostart_enabled());

        disable_autostart().unwrap();
        disable_autostart().unwrap();
        assert!(!is_autostart_enabled());
    }

    #[test]
    #[cfg(not(target_os = "windows"))]
    fn test_autostart_stubs() {
        assert!(!is_autostart_enabled());
        assert!(enable_autostart("").is_ok());
        assert!(disable_autostart().is_ok());
    }
}
```

- [x] **Step 3: Register module in lib.rs**

在 `crates/server/src/lib.rs` 添加 `autostart` 模块声明：

```rust
pub mod state;
pub mod routes;
pub mod embed;
pub mod scheduler_loop;
pub mod tray;
pub mod autostart;
```

- [x] **Step 4: Run test to verify it passes**

Run: `cargo test -p repoharbor-server autostart -- --nocapture`
Expected: PASS (Windows: 2 tests; non-Windows: 1 test)

- [x] **Step 5: Commit**

```bash
git add crates/server/Cargo.toml crates/server/src/autostart.rs crates/server/src/lib.rs
git commit -m "feat: add autostart module with Windows registry support"
```

archived-with: 2026-08-31-runtime-settings
---

### Task 3: AppState 适配与端口读取

**Files:**
- Modify: `crates/server/src/state.rs:1-70` (add shutdown_flag, read new fields, modify new())
- Modify: `crates/server/src/main.rs:1-128` (port priority, inject shutdown_flag, resolve_port)
- Test: `crates/server/src/main.rs` (inline test module)

**Interfaces:**
- Consumes: `Settings.listen_port` from Task 1
- Produces: `AppState.shutdown_flag: Arc<AtomicBool>` — Task 5 restart handler 依赖
- Produces: `AppState::new(shutdown_flag: Arc<AtomicBool>)` — main.rs 调用
- Produces: `resolve_port(cli: Option<u16>, settings: Option<u16>) -> u16` — 端口解析逻辑

- [x] **Step 1: Write the failing test**

在 `crates/server/src/main.rs` 末尾添加测试模块：

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_port_none_none() {
        assert_eq!(resolve_port(None, None), 8080);
    }

    #[test]
    fn test_resolve_port_zero() {
        assert_eq!(resolve_port(Some(0), None), 8080);
        assert_eq!(resolve_port(None, Some(0)), 8080);
    }

    #[test]
    fn test_resolve_port_cli_overrides_settings() {
        assert_eq!(resolve_port(Some(9090), Some(8080)), 9090);
    }

    #[test]
    fn test_resolve_port_settings_only() {
        assert_eq!(resolve_port(None, Some(9090)), 9090);
    }

    #[test]
    fn test_resolve_port_max_port() {
        assert_eq!(resolve_port(None, Some(65535)), 65535);
    }
}
```

- [x] **Step 2: Run test to verify it fails**

Run: `cargo test -p repoharbor-server tests::test_resolve -- --nocapture`
Expected: COMPILE ERROR — `resolve_port` not found

- [x] **Step 3: Add resolve_port function to main.rs**

在 `crates/server/src/main.rs` 的 `main()` 函数之前添加：

```rust
fn resolve_port(cli_port: Option<u16>, settings_port: Option<u16>) -> u16 {
    cli_port
        .or(settings_port)
        .filter(|&p| p > 0)
        .unwrap_or(8080)
}
```

- [x] **Step 4: Run test to verify it passes**

Run: `cargo test -p repoharbor-server tests::test_resolve -- --nocapture`
Expected: PASS — 5 tests pass

- [x] **Step 5: Modify AppState — add shutdown_flag field**

在 `crates/server/src/state.rs:1-2`，添加导入：

```rust
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use uuid::Uuid;
use repoharbor_core::db::SqliteRepository;
use repoharbor_core::models::{CachedPreview, Settings};
use repoharbor_core::repository::DatabaseRepository;
use repoharbor_core::task_manager::{InMemoryTaskManager, TaskManager};
use repoharbor_core::paths;
```

在 `crates/server/src/state.rs:11-19`，在 `dock_migration_locks` 字段后添加 `shutdown_flag`：

```rust
pub struct AppState {
    pub db: Arc<dyn DatabaseRepository>,
    pub preview_cache: Arc<Mutex<HashMap<Uuid, CachedPreview>>>,
    pub settings: Arc<RwLock<Settings>>,
    pub cache_dir: std::path::PathBuf,
    pub scheduler_enabled: Arc<RwLock<bool>>,
    pub task_manager: Arc<dyn TaskManager>,
    pub dock_migration_locks: Arc<std::sync::Mutex<HashSet<String>>>,
    pub shutdown_flag: Arc<AtomicBool>,
}
```

- [x] **Step 6: Modify AppState::new() — accept shutdown_flag and read new fields**

将 `crates/server/src/state.rs:22-69` 的 `AppState::new()` 修改为：

```rust
impl AppState {
    pub async fn new(shutdown_flag: Arc<AtomicBool>) -> Result<Self, Box<dyn std::error::Error>> {
        let tmp_settings = Settings::default();
        let db_path = paths::resolve_db_path(&tmp_settings);
        if let Some(parent) = db_path.parent() { std::fs::create_dir_all(parent)?; }
        let db = SqliteRepository::new(db_path.to_str().unwrap()).await?;
        let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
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
        let cache_dir = paths::resolve_cache_dir(&settings);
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

- [x] **Step 7: Modify main.rs — port priority and shutdown_flag injection**

将 `crates/server/src/main.rs:9-22` 修改为：

```rust
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env()
            .add_directive("repoharbor_server=debug".parse()?)
            .add_directive("tower_http=debug".parse()?))
        .init();

    let cli_port: Option<u16> = std::env::args().position(|a| a == "--port")
        .and_then(|i| std::env::args().nth(i + 1))
        .and_then(|s| s.parse().ok());

    let shutdown_flag = Arc::new(AtomicBool::new(false));
    let state = Arc::new(AppState::new(shutdown_flag.clone()).await?);

    let port = resolve_port(cli_port, state.settings.read().unwrap().listen_port);
```

- [x] **Step 8: Run full test suite to verify compilation**

Run: `cargo test -p repoharbor-server -- --nocapture`
Expected: PASS — all tests pass

- [x] **Step 9: Commit**

```bash
git add crates/server/src/state.rs crates/server/src/main.rs
git commit -m "feat: add shutdown_flag to AppState and port priority resolution"
```

archived-with: 2026-08-31-runtime-settings
---

### Task 4: 数据路径迁移 — 位置追踪文件

**Files:**
- Modify: `crates/core/src/paths.rs:1-12` (add LocationFile struct and functions)
- Modify: `crates/server/src/state.rs:22-69` (migration logic in AppState::new())
- Test: `crates/core/src/paths.rs` (inline test module)

**Interfaces:**
- Consumes: `paths::default_data_dir()`, `paths::copy_dir_recursive()` from existing code
- Produces: `paths::read_location_file_from(dir: &Path) -> LocationFile`
- Produces: `paths::write_location_file_to(dir: &Path, db_path: Option<&str>) -> Result<(), io::Error>`
- Produces: `paths::read_location_file() -> LocationFile` (convenience wrapper)
- Produces: `paths::write_location_file(db_path: Option<&str>) -> Result<(), io::Error>` (convenience wrapper)
- Produces: `paths::migrate_data(current_dir: &Path, target_dir: &Path) -> Result<(), Box<dyn Error>>`
- Task 5 不直接依赖此 Task，但 AppState::new() 的迁移逻辑在重启后生效

- [x] **Step 1: Write the failing test**

在 `crates/core/src/paths.rs` 的 `#[cfg(test)]` 模块中添加测试：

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

- [x] **Step 2: Run test to verify it fails**

Run: `cargo test -p repoharbor-core test_location_file -- --nocapture`
Expected: COMPILE ERROR — `read_location_file_from` not found

- [x] **Step 3: Add LocationFile struct and functions to paths.rs**

在 `crates/core/src/paths.rs` 的 `default_data_dir()` 函数之后添加：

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

- [x] **Step 4: Run test to verify it passes**

Run: `cargo test -p repoharbor-core test_location_file test_migrate_data -- --nocapture`
Expected: PASS — 6 tests pass

- [x] **Step 5: Modify AppState::new() — add migration logic**

将 `crates/server/src/state.rs` 的 `AppState::new()` 函数体替换为（在 Task 3 基础上增加迁移逻辑）：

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

- [x] **Step 6: Run compilation to verify**

Run: `cargo build -p repoharbor-server`
Expected: PASS — compiles without errors

- [x] **Step 7: Commit**

```bash
git add crates/core/src/paths.rs crates/server/src/state.rs
git commit -m "feat: add data path migration with location tracking file"
```

archived-with: 2026-08-31-runtime-settings
---

### Task 5: 设置 API 与重启端点

**Files:**
- Modify: `crates/server/src/routes/settings.rs:1-105` (add fields, autostart, restart handler)
- Modify: `crates/server/src/routes/mod.rs:37` (register restart route)

**Interfaces:**
- Consumes: `autostart::enable_autostart/disable_autostart/is_autostart_enabled` from Task 2
- Consumes: `AppState.shutdown_flag` from Task 3
- Produces: `POST /api/settings/restart` — 前端 Task 7 调用
- Produces: `SettingsResponse.listen_port`, `SettingsResponse.auto_start` — 前端 Task 6 依赖
- Produces: `UpdateSettingsBody.listen_port`, `UpdateSettingsBody.auto_start` — 前端 Task 7 依赖

- [x] **Step 1: Add new fields to SettingsResponse**

在 `crates/server/src/routes/settings.rs:8-20`，在 `scheduled_checksum_action` 字段后添加：

```rust
#[derive(Serialize)]
pub struct SettingsResponse {
    pub default_proxy: Option<String>, pub cache_ttl_days: u32,
    pub db_path: Option<String>, pub pause_timeout_hours: u32,
    pub git_path: Option<String>, pub theme: Option<String>,
    pub llm_api_key: String, pub llm_model: Option<String>,
    pub llm_endpoint: Option<String>, pub llm_api_format: Option<String>,
    pub language: Option<String>, pub font_size: Option<String>,
    pub log_retention_days: u32,
    pub log_retention_count: u32,
    pub wizard_completed: Option<String>,
    pub scheduled_checksum_action: Option<String>,
    pub listen_port: Option<u16>,
    pub auto_start: bool,
}
```

- [x] **Step 2: Add new fields to GET handler response**

在 `crates/server/src/routes/settings.rs:22-44`，在 `scheduled_checksum_action` 行后添加：

```rust
pub async fn get_settings(State(state): State<Arc<AppState>>) -> Result<Json<SettingsResponse>, ApiError> {
    let all = state.db.get_all().await?;
    let settings = state.settings.read().unwrap();
    let resolved_db_path = paths::resolve_db_path(&settings);
    Ok(Json(SettingsResponse {
        default_proxy: all.get("default_proxy").cloned(),
        cache_ttl_days: all.get("cache_ttl_days").and_then(|v| v.parse().ok()).unwrap_or(7),
        db_path: Some(resolved_db_path.to_string_lossy().to_string()),
        pause_timeout_hours: all.get("pause_timeout_hours").and_then(|v| v.parse().ok()).unwrap_or(24),
        git_path: all.get("git_path").cloned(),
        theme: all.get("theme").cloned(),
        llm_api_key: String::new(),
        llm_model: all.get("llm_model").cloned(),
        llm_endpoint: all.get("llm_endpoint").cloned(),
        llm_api_format: all.get("llm_api_format").cloned(),
        language: all.get("language").cloned(),
        font_size: all.get("font_size").cloned(),
        log_retention_days: all.get("log_retention_days").and_then(|v| v.parse().ok()).unwrap_or(30),
        log_retention_count: all.get("log_retention_count").and_then(|v| v.parse().ok()).unwrap_or(1000),
        wizard_completed: all.get("wizard_completed").cloned(),
        scheduled_checksum_action: all.get("scheduled_checksum_action").cloned().or_else(|| Some("skip_mismatched".to_string())),
        listen_port: all.get("listen_port").and_then(|v| v.parse().ok()),
        auto_start: crate::autostart::is_autostart_enabled(),
    }))
}
```

- [x] **Step 3: Add new fields to UpdateSettingsBody**

在 `crates/server/src/routes/settings.rs:46-64`，在 `scheduled_checksum_action` 字段后添加：

```rust
#[derive(Deserialize)]
pub struct UpdateSettingsBody {
    pub cache_ttl_days: Option<u32>,
    pub pause_timeout_hours: Option<u32>,
    pub theme: Option<String>,
    pub default_proxy: Option<String>,
    pub git_path: Option<String>,
    pub db_path: Option<String>,
    pub llm_api_key: Option<String>,
    pub llm_model: Option<String>,
    pub llm_endpoint: Option<String>,
    pub llm_api_format: Option<String>,
    pub language: Option<String>,
    pub font_size: Option<String>,
    pub log_retention_days: Option<u32>,
    pub log_retention_count: Option<u32>,
    pub wizard_completed: Option<String>,
    pub scheduled_checksum_action: Option<String>,
    pub listen_port: Option<u16>,
    pub auto_start: Option<bool>,
}
```

- [x] **Step 4: Add autostart and listen_port handling to PUT handler**

在 `crates/server/src/routes/settings.rs:66-104`，在 `scheduled_checksum_action` 的 `if let` 行后、`let all = state.db.get_all()` 行前添加：

```rust
pub async fn update_settings(State(state): State<Arc<AppState>>, Json(body): Json<UpdateSettingsBody>) -> Result<Json<serde_json::Value>, ApiError> {
    if let Some(v) = body.cache_ttl_days { state.db.set("cache_ttl_days", &v.to_string()).await?; }
    if let Some(v) = body.pause_timeout_hours { state.db.set("pause_timeout_hours", &v.to_string()).await?; }
    if let Some(v) = body.theme { state.db.set("theme", &v).await?; }
    if let Some(v) = body.default_proxy { state.db.set("default_proxy", &v).await?; }
    if let Some(v) = body.git_path { state.db.set("git_path", &v).await?; }
    if let Some(v) = body.db_path { state.db.set("db_path", &v).await?; }
    if let Some(v) = body.llm_api_key { state.db.set("llm_api_key", &v).await?; }
    if let Some(v) = body.llm_model { state.db.set("llm_model", &v).await?; }
    if let Some(v) = body.llm_endpoint { state.db.set("llm_endpoint", &v).await?; }
    if let Some(v) = body.llm_api_format { state.db.set("llm_api_format", &v).await?; }
    if let Some(v) = body.language { state.db.set("language", &v).await?; }
    if let Some(v) = body.font_size { state.db.set("font_size", &v).await?; }
    if let Some(v) = body.log_retention_days { state.db.set("log_retention_days", &v.to_string()).await?; }
    if let Some(v) = body.log_retention_count { state.db.set("log_retention_count", &v.to_string()).await?; }
    if let Some(v) = body.wizard_completed { state.db.set("wizard_completed", &v).await?; }
    if let Some(v) = body.scheduled_checksum_action { state.db.set("scheduled_checksum_action", &v).await?; }
    if let Some(v) = body.listen_port { state.db.set("listen_port", &v.to_string()).await?; }
    if let Some(v) = body.auto_start {
        state.db.set("auto_start", &v.to_string()).await?;
        if v {
            let exe = std::env::current_exe()
                .map_err(|e| ApiError::Internal(format!("Cannot determine exe path: {}", e)))?;
            crate::autostart::enable_autostart(&exe.to_string_lossy())
                .map_err(|e| ApiError::Internal(format!("Failed to enable autostart: {}", e)))?;
        } else {
            crate::autostart::disable_autostart()
                .map_err(|e| ApiError::Internal(format!("Failed to disable autostart: {}", e)))?;
        }
    }
    let all = state.db.get_all().await?;
    {
        let mut settings = state.settings.write().unwrap();
        settings.default_proxy = all.get("default_proxy").cloned();
        settings.cache_ttl_days = all.get("cache_ttl_days").and_then(|v| v.parse().ok()).unwrap_or(7);
        settings.db_path = all.get("db_path").cloned();
        settings.pause_timeout_hours = all.get("pause_timeout_hours").and_then(|v| v.parse().ok()).unwrap_or(24);
        settings.git_path = all.get("git_path").cloned();
        settings.theme = all.get("theme").cloned();
        settings.llm_api_key = all.get("llm_api_key").cloned();
        settings.llm_model = all.get("llm_model").cloned();
        settings.llm_endpoint = all.get("llm_endpoint").cloned();
        settings.llm_api_format = all.get("llm_api_format").cloned();
        settings.language = all.get("language").cloned();
        settings.font_size = all.get("font_size").cloned();
        settings.log_retention_days = all.get("log_retention_days").and_then(|v| v.parse().ok()).unwrap_or(30);
        settings.log_retention_count = all.get("log_retention_count").and_then(|v| v.parse().ok()).unwrap_or(1000);
        settings.wizard_completed = all.get("wizard_completed").cloned();
        settings.scheduled_checksum_action = all.get("scheduled_checksum_action").cloned()
            .or_else(|| Some("skip_mismatched".to_string()));
        settings.listen_port = all.get("listen_port").and_then(|v| v.parse().ok());
        settings.auto_start = all.get("auto_start").map(|v| v == "true");
    }
    Ok(Json(serde_json::json!({"status": "ok"})))
}
```

- [x] **Step 5: Add restart handler**

在 `crates/server/src/routes/settings.rs` 末尾添加：

```rust
pub async fn restart_server(State(state): State<Arc<AppState>>) -> Result<Json<serde_json::Value>, ApiError> {
    let exe = std::env::current_exe()
        .map_err(|e| ApiError::Internal(format!("Cannot determine exe path: {}", e)))?;
    std::process::Command::new(exe).spawn()
        .map_err(|e| ApiError::Internal(format!("Failed to spawn new process: {}", e)))?;
    state.shutdown_flag.store(true, std::sync::atomic::Ordering::SeqCst);
    Ok(Json(serde_json::json!({"status": "restarting"})))
}
```

- [x] **Step 6: Register restart route**

在 `crates/server/src/routes/mod.rs:37`，在 `/api/settings` 路由行后添加：

```rust
        .route("/api/settings", get(settings::get_settings).put(settings::update_settings))
        .route("/api/settings/restart", post(settings::restart_server))
```

- [x] **Step 7: Run compilation to verify**

Run: `cargo build -p repoharbor-server`
Expected: PASS — compiles without errors

- [x] **Step 8: Commit**

```bash
git add crates/server/src/routes/settings.rs crates/server/src/routes/mod.rs
git commit -m "feat: add restart API endpoint and autostart integration in settings API"
```

archived-with: 2026-08-31-runtime-settings
---

### Task 6: 前端类型与 API

**Files:**
- Modify: `frontend/src/domain.ts:79-89` (Settings interface)
- Modify: `frontend/src/api.ts:128-129` (add restartServer)
- Modify: `frontend/src/i18n.ts` (add runtime settings keys)

**Interfaces:**
- Produces: `Settings.listen_port: number | null`, `Settings.auto_start: boolean` — Task 7 UI 依赖
- Produces: `api.restartServer()` — Task 7 UI 依赖
- Produces: i18n keys `runtimeSettings`, `listenPort`, `autoStart`, `dataPath`, `saveAndRestart`, `restartingIn`, `reconnectHint` — Task 7 UI 依赖

- [x] **Step 1: Add new fields to Settings interface**

在 `frontend/src/domain.ts:79-89`，在 `scheduled_checksum_action` 字段后添加：

```typescript
export interface Settings {
  default_proxy: string | null; cache_ttl_days: number;
  db_path: string | null; pause_timeout_hours: number;
  git_path: string | null; theme: string | null;
  llm_api_key: string; llm_model: string | null;
  llm_endpoint: string | null; llm_api_format: string | null;
  language: string | null; font_size: string | null;
  log_retention_days: number; log_retention_count: number;
  wizard_completed: string | null;
  scheduled_checksum_action: string | null;
  listen_port: number | null;
  auto_start: boolean;
}
```

- [x] **Step 2: Add restartServer to api.ts**

在 `frontend/src/api.ts:128-129`，在 `updateSettings` 行后添加：

```typescript
  // Settings
  getSettings: () => req<Settings>('/settings'),
  updateSettings: (settings: any) => req('/settings', { method: 'PUT', body: JSON.stringify(settings) }),
  restartServer: () => req<{ status: string }>('/settings/restart', { method: 'POST' }),
```

- [x] **Step 3: Add i18n keys — English**

在 `frontend/src/i18n.ts` 的 `en` 对象中，在 `dockSnapshot` 行后（闭合 `},` 前）添加：

```typescript
    // Runtime settings
    runtimeSettings: 'Runtime Settings',
    listenPort: 'Listen Port',
    autoStart: 'Auto Start',
    dataPath: 'Data Path',
    saveAndRestart: 'Save & Restart',
    restartingIn: 'Restarting in {seconds}s...',
    reconnectHint: 'The service is restarting. You will be reconnected automatically.',
    reconnectFailed: 'Reconnect failed. Please refresh manually.',
    browse: 'Browse',
```

- [x] **Step 4: Add i18n keys — Chinese**

在 `frontend/src/i18n.ts` 的 `zh` 对象中，在 `dockSnapshot` 行后（闭合 `},` 前）添加：

```typescript
    // Runtime settings
    runtimeSettings: '运行时设置',
    listenPort: '监听端口',
    autoStart: '开机自启',
    dataPath: '数据路径',
    saveAndRestart: '保存并重启',
    restartingIn: '{seconds} 秒后重启...',
    reconnectHint: '服务正在重启，将自动重新连接。',
    reconnectFailed: '重连失败，请手动刷新。',
    browse: '浏览',
```

- [x] **Step 5: Verify TypeScript compilation**

Run: `cd frontend && npx tsc --noEmit`
Expected: PASS — no type errors

- [x] **Step 6: Commit**

```bash
git add frontend/src/domain.ts frontend/src/api.ts frontend/src/i18n.ts
git commit -m "feat: add listen_port and auto_start to frontend types and API"
```

archived-with: 2026-08-31-runtime-settings
---

### Task 7: 前端运行时设置 UI

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx:1-496` (add runtime settings section)

**Interfaces:**
- Consumes: `Settings.listen_port`, `Settings.auto_start` from Task 6
- Consumes: `api.restartServer()` from Task 6
- Consumes: i18n keys from Task 6

- [x] **Step 1: Add state variables for restart countdown**

在 `frontend/src/components/SettingsView.tsx:16-17`，在 `cleaningUp` state 之后添加：

```tsx
  const [cleaningUp, setCleaningUp] = useState(false);
  const [restartCountdown, setRestartCountdown] = useState<number | null>(null);
  const [showDataPathPicker, setShowDataPathPicker] = useState(false);
```

- [x] **Step 2: Add restart and polling helpers**

在 `frontend/src/components/SettingsView.tsx` 的 `handleSave` 函数之前添加：

```tsx
  const pollForRestart = (url: string) => {
    let attempts = 0;
    const interval = setInterval(async () => {
      attempts++;
      if (attempts > 30) {
        clearInterval(interval);
        setRestartCountdown(null);
        onToast({ message: t('reconnectFailed'), type: 'error' });
        return;
      }
      try {
        await fetch(`${url}/api/settings`);
        clearInterval(interval);
        window.location.href = url;
      } catch {
        // Still down, keep polling
      }
    }, 1000);
  };

  const startRestartFlow = async (newPort?: number) => {
    setRestartCountdown(5);
    const timer = setInterval(() => {
      setRestartCountdown(prev => {
        if (prev === null) return null;
        if (prev <= 1) {
          clearInterval(timer);
          api.restartServer().then(() => {
            const url = newPort ? `http://localhost:${newPort}` : window.location.origin;
            pollForRestart(url);
          }).catch(() => {
            const url = newPort ? `http://localhost:${newPort}` : window.location.origin;
            pollForRestart(url);
          });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const handlePortSaveAndRestart = async () => {
    if (!settings) return;
    const newPort = settings.listen_port || 8080;
    setSaving(true);
    try {
      await api.updateSettings({ listen_port: newPort });
      await startRestartFlow(newPort);
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
  };

  const handleAutoStartToggle = async () => {
    if (!settings) return;
    const newValue = !settings.auto_start;
    setSettings({ ...settings, auto_start: newValue });
    try {
      await api.updateSettings({ auto_start: newValue });
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      setSettings({ ...settings, auto_start: !newValue });
    }
  };

  const handleDataPathSaveAndRestart = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      await api.updateSettings({ db_path: settings.db_path || undefined });
      await startRestartFlow();
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
  };
```

- [x] **Step 3: Add runtime settings section to "程序" tab**

在 `frontend/src/components/SettingsView.tsx` 的 `tab === 'program'` 块内，在 "Clean Up Logs" 行之后、`<div className="form-actions">` 之前添加运行时设置区域：

```tsx
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 'var(--space-4)', marginTop: 'var(--space-4)' }}>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('runtimeSettings')}</h4>
                <div className="form-row">
                  <label className="form-label">{t('autoStart')}</label>
                  <label className="toggle-switch">
                    <input type="checkbox" checked={settings.auto_start} onChange={handleAutoStartToggle} />
                    <span className="toggle-slider" />
                  </label>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('listenPort')}</label>
                  <div className="flex-row" style={{ gap: 'var(--space-2)' }}>
                    <input className="input" type="number" min={1} max={65535} value={settings.listen_port ?? 8080} onChange={e => setSettings({ ...settings, listen_port: Number(e.target.value) })} style={{ width: '120px' }} />
                    <button className="btn btn-primary" onClick={handlePortSaveAndRestart} disabled={saving || restartCountdown !== null}>{saving ? t('saving') : t('saveAndRestart')}</button>
                  </div>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('dataPath')}</label>
                  <div className="flex-row" style={{ gap: 'var(--space-2)' }}>
                    <input className="input" value={settings.db_path || ''} onChange={e => setSettings({ ...settings, db_path: e.target.value })} placeholder="(default)" />
                    <button className="btn" onClick={() => setShowDataPathPicker(true)}>{t('browse')}</button>
                    <button className="btn btn-primary" onClick={handleDataPathSaveAndRestart} disabled={saving || restartCountdown !== null}>{saving ? t('saving') : t('saveAndRestart')}</button>
                  </div>
                </div>
              </div>
```

- [x] **Step 4: Add countdown overlay**

在 `frontend/src/components/SettingsView.tsx` 的 return JSX 中，在 `{showFolderPicker &&` 之前添加倒计时覆盖层：

```tsx
      {restartCountdown !== null && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0, 0, 0, 0.7)', display: 'flex',
          alignItems: 'center', justifyContent: 'center', zIndex: 9999,
        }}>
          <div style={{
            background: 'var(--surface-1)', padding: 'var(--space-6)',
            borderRadius: '8px', textAlign: 'center', maxWidth: '400px',
          }}>
            <p style={{ fontSize: 'var(--font-size-lg)', fontWeight: 600, marginBottom: 'var(--space-2)' }}>
              {t('restartingIn').replace('{seconds}', String(restartCountdown))}
            </p>
            <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--font-size-sm)' }}>
              {t('reconnectHint')}
            </p>
          </div>
        </div>
      )}
```

- [x] **Step 5: Add data path folder picker modal**

在 `frontend/src/components/SettingsView.tsx` 的 `{showFolderPicker &&` 块之后添加：

```tsx
      {showDataPathPicker && (
        <FolderPickerModal
          onSelect={(path) => { setSettings({ ...settings, db_path: path }); setShowDataPathPicker(false); }}
          onClose={() => setShowDataPathPicker(false)}
        />
      )}
```

- [x] **Step 6: Verify frontend builds**

Run: `cd frontend && npm run build`
Expected: PASS — builds without errors

- [x] **Step 7: Commit**

```bash
git add frontend/src/components/SettingsView.tsx
git commit -m "feat: add runtime settings UI with port, autostart, and data path controls"
```

archived-with: 2026-08-31-runtime-settings
---

### Task 8: 编译验证与测试

**Files:**
- No file changes — verification only

- [x] **Step 1: Run cargo build --release**

Run: `cargo build --release -p repoharbor-server`
Expected: PASS — compiles without errors

- [x] **Step 2: Run cargo test**

Run: `cargo test`
Expected: PASS — all tests pass (including new tests for port resolution, autostart, location file, migration)

- [x] **Step 3: Run frontend build**

Run: `cd frontend && npm run build`
Expected: PASS — builds without errors

- [x] **Step 4: Manual test — port modification** (deferred to verify phase)

1. Start the server
2. Open Settings → 程序 tab
3. Change listen port to 9090
4. Click "Save & Restart"
5. Verify 5-second countdown appears
6. Verify service restarts on port 9090
7. Verify frontend auto-reconnects to new port

- [x] **Step 5: Manual test — autostart toggle** (deferred to verify phase)

1. Open Settings → 程序 tab
2. Toggle "Auto Start" on
3. Verify registry key `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\RepoHarbor` exists
4. Toggle off
5. Verify registry key is removed

- [x] **Step 6: Manual test — data path migration** (deferred to verify phase)

1. Open Settings → 程序 tab
2. Change data path to a new directory
3. Click "Save & Restart"
4. Verify countdown appears
5. After restart, verify data files (repoharbor.db, cache/) are copied to new path
6. Verify `repoharbor-location.json` in default data dir points to new path

- [x] **Step 7: Commit any remaining changes** (no changes to commit — verification only)

```bash
git add -A
git commit -m "test: verify runtime settings compilation and tests pass"
```

