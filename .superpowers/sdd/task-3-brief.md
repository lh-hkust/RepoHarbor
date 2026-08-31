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

- [ ] **Step 1: Write the failing test**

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

- [ ] **Step 2: Run test to verify it fails**

Run: `cargo test -p repoharbor-server tests::test_resolve -- --nocapture`
Expected: COMPILE ERROR — `resolve_port` not found

- [ ] **Step 3: Add resolve_port function to main.rs**

在 `crates/server/src/main.rs` 的 `main()` 函数之前添加：

```rust
fn resolve_port(cli_port: Option<u16>, settings_port: Option<u16>) -> u16 {
    cli_port
        .or(settings_port)
        .filter(|&p| p > 0)
        .unwrap_or(8080)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cargo test -p repoharbor-server tests::test_resolve -- --nocapture`
Expected: PASS — 5 tests pass

- [ ] **Step 5: Modify AppState — add shutdown_flag field**

在 `crates/server/src/state.rs` 的 imports 中添加：
```rust
use std::sync::atomic::AtomicBool;
```

在 `AppState` struct 中，在 `dock_migration_locks` 字段后添加 `shutdown_flag`：
```rust
    pub shutdown_flag: Arc<AtomicBool>,
```

- [ ] **Step 6: Modify AppState::new() — accept shutdown_flag and read new fields**

修改 `AppState::new()` 签名为 `pub async fn new(shutdown_flag: Arc<AtomicBool>) -> Result<Self, Box<dyn std::error::Error>>`

在 Settings 构造中添加 `listen_port` 和 `auto_start` 字段（修复 Task 1 引入的编译错误）。

在 `Ok(Self { ... })` 中添加 `shutdown_flag` 字段。

- [ ] **Step 7: Modify main.rs — port priority and shutdown_flag injection**

修改 main() 函数：
1. 解析 CLI `--port` 参数
2. 创建 `shutdown_flag = Arc::new(AtomicBool::new(false))`
3. 调用 `AppState::new(shutdown_flag.clone())`
4. 使用 `resolve_port(cli_port, state.settings.read().unwrap().listen_port)` 确定端口

- [ ] **Step 8: Run full test suite to verify compilation**

Run: `cargo test -p repoharbor-server -- --nocapture`
Expected: PASS — all tests pass (including autostart tests from Task 2)

- [ ] **Step 9: Commit**

```bash
git add crates/server/src/state.rs crates/server/src/main.rs
git commit -m "feat: add shutdown_flag to AppState and port priority resolution"
```
