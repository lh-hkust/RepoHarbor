use async_trait::async_trait;
use std::sync::Mutex;

#[async_trait]
pub trait AutostartManager: Send + Sync {
    async fn enable(&self, exe_path: &str) -> Result<(), Box<dyn std::error::Error + Send + Sync>>;
    async fn disable(&self) -> Result<(), Box<dyn std::error::Error + Send + Sync>>;
    async fn is_enabled(&self) -> bool;
}

#[cfg(target_os = "windows")]
pub struct RegistryAutostartManager;

#[cfg(target_os = "windows")]
#[async_trait]
impl AutostartManager for RegistryAutostartManager {
    async fn enable(&self, exe_path: &str) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        use winreg::enums::*;
        use winreg::RegKey;
        let path = std::path::Path::new(exe_path);
        if !path.exists() {
            return Err(format!("Executable path does not exist: {}", exe_path).into());
        }
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let run = hkcu.open_subkey_with_flags(
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            KEY_SET_VALUE | KEY_QUERY_VALUE,
        )?;
        run.set_value("RepoHarbor", &format!("\"{}\"", exe_path))?;
        Ok(())
    }

    async fn disable(&self) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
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

    async fn is_enabled(&self) -> bool {
        use winreg::enums::*;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let run = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run");
        run.and_then(|k| k.get_value::<String, _>("RepoHarbor"))
            .is_ok()
    }
}

#[cfg(not(target_os = "windows"))]
pub struct StubAutostartManager;

#[cfg(all(unix, not(target_os = "macos")))]
pub struct LinuxAutostartManager;

#[cfg(all(unix, not(target_os = "macos")))]
#[async_trait]
impl AutostartManager for LinuxAutostartManager {
    async fn enable(&self, exe_path: &str) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        let autostart_dir =
            std::path::Path::new(&dirs::data_dir().ok_or("Cannot determine data directory")?)
                .join(".config/autostart");

        if !autostart_dir.exists() {
            std::fs::create_dir_all(&autostart_dir)?;
        }

        let desktop_path = autostart_dir.join("repoharbor.desktop");
        let exe = std::path::Path::new(exe_path);
        if !exe.exists() {
            return Err(format!("Executable path does not exist: {}", exe_path).into());
        }

        let desktop_content = format!(
            "[Desktop Entry]\n\
Type=Application\n\
Name=RepoHarbor\n\
Exec={}\n\
Icon=repoharbor\n\
Terminal=false\n\
X-GNOME-Autostart-enabled=true\n",
            exe_path
        );

        std::fs::write(&desktop_path, desktop_content)?;
        tracing::info!(path = %desktop_path.display(), "autostart: created .desktop file");
        Ok(())
    }

    async fn disable(&self) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        let autostart_dir =
            std::path::Path::new(&dirs::data_dir().ok_or("Cannot determine data directory")?)
                .join(".config/autostart");
        let desktop_path = autostart_dir.join("repoharbor.desktop");
        if desktop_path.exists() {
            std::fs::remove_file(&desktop_path)?;
            tracing::info!("autostart: removed .desktop file");
        }
        Ok(())
    }

    async fn is_enabled(&self) -> bool {
        let autostart_dir = match dirs::data_dir() {
            Some(d) => std::path::Path::new(&d).join(".config/autostart"),
            None => return false,
        };
        autostart_dir.join("repoharbor.desktop").exists()
    }
}

#[cfg(target_os = "macos")]
pub struct StubAutostartManager;

#[cfg(target_os = "macos")]
#[async_trait]
impl AutostartManager for StubAutostartManager {
    async fn enable(
        &self,
        _exe_path: &str,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        tracing::warn!("autostart: enable requested but autostart is not supported on macOS");
        Ok(())
    }

    async fn disable(&self) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        tracing::warn!("autostart: disable requested but autostart is not supported on macOS");
        Ok(())
    }

    async fn is_enabled(&self) -> bool {
        false
    }
}

#[cfg(all(unix, not(target_os = "macos"), feature = "headless"))]
pub struct HeadlessLinuxAutostartManager;

#[cfg(all(unix, not(target_os = "macos"), feature = "headless"))]
#[async_trait]
impl AutostartManager for HeadlessLinuxAutostartManager {
    async fn enable(
        &self,
        _exe_path: &str,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        tracing::warn!(
            "autostart: enable requested but running in headless Linux environment, \
             autostart .desktop file cannot be created without a desktop session"
        );
        Ok(())
    }

    async fn disable(&self) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        tracing::warn!("autostart: disable requested but running in headless Linux environment");
        Ok(())
    }

    async fn is_enabled(&self) -> bool {
        false
    }
}

#[cfg(target_os = "windows")]
pub fn default_autostart_manager() -> std::sync::Arc<dyn AutostartManager> {
    std::sync::Arc::new(RegistryAutostartManager)
}

#[cfg(all(unix, not(target_os = "macos"), not(feature = "headless")))]
pub fn default_autostart_manager() -> std::sync::Arc<dyn AutostartManager> {
    std::sync::Arc::new(LinuxAutostartManager)
}

#[cfg(all(unix, not(target_os = "macos"), feature = "headless"))]
pub fn default_autostart_manager() -> std::sync::Arc<dyn AutostartManager> {
    std::sync::Arc::new(HeadlessLinuxAutostartManager)
}

#[cfg(target_os = "macos")]
pub fn default_autostart_manager() -> std::sync::Arc<dyn AutostartManager> {
    std::sync::Arc::new(StubAutostartManager)
}

#[derive(Clone, PartialEq, Debug)]
pub enum AutostartCall {
    Enable(String),
    Disable,
    IsEnabled,
}

#[derive(Default)]
pub struct MockAutostartManager {
    calls: Mutex<Vec<AutostartCall>>,
    fail_enable: std::sync::atomic::AtomicBool,
    fail_disable: std::sync::atomic::AtomicBool,
    enabled: std::sync::atomic::AtomicBool,
}

impl MockAutostartManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_fail_enable(&self, fail: bool) {
        self.fail_enable
            .store(fail, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn set_fail_disable(&self, fail: bool) {
        self.fail_disable
            .store(fail, std::sync::atomic::Ordering::SeqCst);
    }

    pub fn calls(&self) -> Vec<AutostartCall> {
        self.calls.lock().unwrap().clone()
    }

    pub fn call_count(&self) -> usize {
        self.calls.lock().unwrap().len()
    }
}

#[async_trait]
impl AutostartManager for MockAutostartManager {
    async fn enable(&self, exe_path: &str) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        self.calls
            .lock()
            .unwrap()
            .push(AutostartCall::Enable(exe_path.to_string()));
        if self.fail_enable.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("mock: enable failed".into());
        }
        self.enabled
            .store(true, std::sync::atomic::Ordering::SeqCst);
        Ok(())
    }

    async fn disable(&self) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        self.calls.lock().unwrap().push(AutostartCall::Disable);
        if self.fail_disable.load(std::sync::atomic::Ordering::SeqCst) {
            return Err("mock: disable failed".into());
        }
        self.enabled
            .store(false, std::sync::atomic::Ordering::SeqCst);
        Ok(())
    }

    async fn is_enabled(&self) -> bool {
        self.calls.lock().unwrap().push(AutostartCall::IsEnabled);
        self.enabled.load(std::sync::atomic::Ordering::SeqCst)
    }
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
        let mgr = RegistryAutostartManager;
        let exe = std::env::current_exe().unwrap();
        let exe_path = exe.to_string_lossy().to_string();

        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            mgr.disable().await.unwrap();
            assert!(!mgr.is_enabled().await);

            mgr.enable(&exe_path).await.unwrap();
            assert!(mgr.is_enabled().await);

            mgr.disable().await.unwrap();
            assert!(!mgr.is_enabled().await);
        });
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn test_autostart_idempotent() {
        let _g = lock();
        let mgr = RegistryAutostartManager;
        let exe = std::env::current_exe().unwrap();
        let exe_path = exe.to_string_lossy().to_string();

        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            mgr.enable(&exe_path).await.unwrap();
            mgr.enable(&exe_path).await.unwrap();
            assert!(mgr.is_enabled().await);

            mgr.disable().await.unwrap();
            mgr.disable().await.unwrap();
            assert!(!mgr.is_enabled().await);
        });
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn test_autostart_stubs() {
        let mgr = StubAutostartManager;
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            assert!(!mgr.is_enabled().await);
            assert!(mgr.enable("").await.is_ok());
            assert!(mgr.disable().await.is_ok());
        });
    }

    #[test]
    fn test_mock_tracks_calls() {
        let mgr = MockAutostartManager::new();
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            mgr.enable("/test/exe").await.unwrap();
            assert!(mgr.is_enabled().await);
            mgr.disable().await.unwrap();
            assert!(!mgr.is_enabled().await);
        });
        let calls = mgr.calls();
        assert_eq!(calls.len(), 4);
        assert!(matches!(&calls[0], AutostartCall::Enable(p) if p == "/test/exe"));
        assert!(matches!(calls[1], AutostartCall::IsEnabled));
        assert!(matches!(calls[2], AutostartCall::Disable));
        assert!(matches!(calls[3], AutostartCall::IsEnabled));
    }

    #[test]
    fn test_mock_failure_injection() {
        let mgr = MockAutostartManager::new();
        mgr.set_fail_enable(true);
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            assert!(mgr.enable("/test").await.is_err());
        });
        mgr.set_fail_enable(false);
        mgr.set_fail_disable(true);
        rt.block_on(async {
            assert!(mgr.disable().await.is_err());
        });
    }
}
