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

- [ ] **Step 1: Add winreg dependency**

在 `crates/server/Cargo.toml` 末尾添加 target-specific 依赖：

```toml
[target.'cfg(windows)'.dependencies]
winreg = "0.52"
```

- [ ] **Step 2: Create autostart module**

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

- [ ] **Step 3: Register module in lib.rs**

在 `crates/server/src/lib.rs` 添加 `autostart` 模块声明：

```rust
pub mod autostart;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cargo test -p repoharbor-server autostart -- --nocapture`
Expected: PASS (Windows: 2 tests; non-Windows: 1 test)

- [ ] **Step 5: Commit**

```bash
git add crates/server/Cargo.toml crates/server/src/autostart.rs crates/server/src/lib.rs
git commit -m "feat: add autostart module with Windows registry support"
```
