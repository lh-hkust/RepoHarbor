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

- [ ] **Step 1: Write the failing test**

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

- [ ] **Step 2: Run test to verify it fails**

Run: `cargo test -p repoharbor-core settings_tests -- --nocapture`
Expected: COMPILE ERROR — `Settings` has no field named `listen_port` / `auto_start`

- [ ] **Step 3: Add fields to Settings struct**

在 `crates/core/src/models.rs:177-190`，在 `scheduled_checksum_action` 字段后、闭合 `}` 前添加两个字段：

```rust
    pub listen_port: Option<u16>,
    pub auto_start: Option<bool>,
```

- [ ] **Step 4: Update Default impl**

在 `crates/core/src/models.rs:195-210`，在 `scheduled_checksum_action` 行后添加：

```rust
            listen_port: None,
            auto_start: None,
```

- [ ] **Step 5: Update ConfigSettings in config.rs**

在 `crates/core/src/config.rs:15-28`，在 `wizard_completed` 字段后添加：

```rust
    #[serde(rename = "listenPort")] pub listen_port: Option<u16>,
    #[serde(rename = "autoStart")] pub auto_start: Option<bool>,
```

- [ ] **Step 6: Update config_to_settings in config.rs**

在 `crates/core/src/config.rs:176-188`，在 `scheduled_checksum_action` 行后添加：

```rust
        listen_port: config.settings.listen_port,
        auto_start: config.settings.auto_start,
```

- [ ] **Step 7: Update export_config in sqlite.rs**

在 `crates/core/src/db/sqlite.rs:509-519`，在 `wizard_completed` 行后添加新字段到 `ConfigSettings` 构造中：

```rust
                listen_port: all_settings.get("listen_port").and_then(|v| v.parse().ok()),
                auto_start: all_settings.get("auto_start").map(|v| v == "true"),
```

- [ ] **Step 8: Run test to verify it passes**

Run: `cargo test -p repoharbor-core settings_tests -- --nocapture`
Expected: PASS — 2 tests pass

- [ ] **Step 9: Commit**

```bash
git add crates/core/src/models.rs crates/core/src/config.rs crates/core/src/db/sqlite.rs
git commit -m "feat: add listen_port and auto_start fields to Settings struct"
```
