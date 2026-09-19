#[cfg(target_os = "windows")]
pub fn enable_autostart(exe_path: &str) -> Result<(), Box<dyn std::error::Error>> {
    use winreg::enums::*;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let run = hkcu.open_subkey_with_flags(
        r"Software\Microsoft\Windows\CurrentVersion\Run",
        KEY_SET_VALUE | KEY_QUERY_VALUE,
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
        KEY_SET_VALUE | KEY_QUERY_VALUE,
    )?;
    if run.get_value::<String, _>("RepoHarbor").is_ok() {
        run.delete_value("RepoHarbor")?;
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn is_autostart_enabled() -> bool {
    use winreg::enums::*;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let run = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run");
    run.and_then(|k| k.get_value::<String, _>("RepoHarbor"))
        .is_ok()
}

#[cfg(not(target_os = "windows"))]
pub fn enable_autostart(_: &str) -> Result<(), Box<dyn std::error::Error>> {
    Ok(())
}
#[cfg(not(target_os = "windows"))]
pub fn disable_autostart() -> Result<(), Box<dyn std::error::Error>> {
    Ok(())
}
#[cfg(not(target_os = "windows"))]
pub fn is_autostart_enabled() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Mutex, OnceLock};

    static AUTOSTART_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

    fn lock() -> std::sync::MutexGuard<'static, ()> {
        AUTOSTART_LOCK
            .get_or_init(|| Mutex::new(()))
            .lock()
            .unwrap()
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn test_autostart_roundtrip() {
        let _g = lock();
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
        let _g = lock();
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
