diff --git a/crates/server/Cargo.toml b/crates/server/Cargo.toml
index 4ce2906..cc2a723 100644
--- a/crates/server/Cargo.toml
+++ b/crates/server/Cargo.toml
@@ -25,10 +25,13 @@ cron = { workspace = true }
 async-stream = "0.3"
 tokio-stream = "0.1"
 tray-icon = "0.24"
 webbrowser = "1"
 image = { version = "0.25.5", default-features = false, features = ["ico", "png", "bmp"] }
 windows-sys = { version = "0.61", features = ["Win32_Foundation", "Win32_UI_WindowsAndMessaging"] }
 
 [dev-dependencies]
 tempfile = { workspace = true }
 reqwest = { version = "0.12", features = ["json"] }
+
+[target.'cfg(windows)'.dependencies]
+winreg = "0.52"
diff --git a/crates/server/src/autostart.rs b/crates/server/src/autostart.rs
new file mode 100644
index 0000000..717fae1
--- /dev/null
+++ b/crates/server/src/autostart.rs
@@ -0,0 +1,85 @@
+#[cfg(target_os = "windows")]
+pub fn enable_autostart(exe_path: &str) -> Result<(), Box<dyn std::error::Error>> {
+    use winreg::enums::*;
+    use winreg::RegKey;
+    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
+    let run = hkcu.open_subkey_with_flags(
+        r"Software\Microsoft\Windows\CurrentVersion\Run",
+        KEY_SET_VALUE,
+    )?;
+    run.set_value("RepoHarbor", &exe_path)?;
+    Ok(())
+}
+
+#[cfg(target_os = "windows")]
+pub fn disable_autostart() -> Result<(), Box<dyn std::error::Error>> {
+    use winreg::enums::*;
+    use winreg::RegKey;
+    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
+    let run = hkcu.open_subkey_with_flags(
+        r"Software\Microsoft\Windows\CurrentVersion\Run",
+        KEY_SET_VALUE,
+    )?;
+    let _ = run.delete_value("RepoHarbor");
+    Ok(())
+}
+
+#[cfg(target_os = "windows")]
+pub fn is_autostart_enabled() -> bool {
+    use winreg::enums::*;
+    use winreg::RegKey;
+    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
+    let run = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run");
+    run.and_then(|k| k.get_value::<String, _>("RepoHarbor")).is_ok()
+}
+
+#[cfg(not(target_os = "windows"))]
+pub fn enable_autostart(_: &str) -> Result<(), Box<dyn std::error::Error>> { Ok(()) }
+#[cfg(not(target_os = "windows"))]
+pub fn disable_autostart() -> Result<(), Box<dyn std::error::Error>> { Ok(()) }
+#[cfg(not(target_os = "windows"))]
+pub fn is_autostart_enabled() -> bool { false }
+
+#[cfg(test)]
+mod tests {
+    use super::*;
+
+    #[test]
+    #[cfg(target_os = "windows")]
+    fn test_autostart_roundtrip() {
+        let exe = std::env::current_exe().unwrap();
+        let exe_path = exe.to_string_lossy().to_string();
+
+        disable_autostart().unwrap();
+        assert!(!is_autostart_enabled());
+
+        enable_autostart(&exe_path).unwrap();
+        assert!(is_autostart_enabled());
+
+        disable_autostart().unwrap();
+        assert!(!is_autostart_enabled());
+    }
+
+    #[test]
+    #[cfg(target_os = "windows")]
+    fn test_autostart_idempotent() {
+        let exe = std::env::current_exe().unwrap();
+        let exe_path = exe.to_string_lossy().to_string();
+
+        enable_autostart(&exe_path).unwrap();
+        enable_autostart(&exe_path).unwrap();
+        assert!(is_autostart_enabled());
+
+        disable_autostart().unwrap();
+        disable_autostart().unwrap();
+        assert!(!is_autostart_enabled());
+    }
+
+    #[test]
+    #[cfg(not(target_os = "windows"))]
+    fn test_autostart_stubs() {
+        assert!(!is_autostart_enabled());
+        assert!(enable_autostart("").is_ok());
+        assert!(disable_autostart().is_ok());
+    }
+}
diff --git a/crates/server/src/lib.rs b/crates/server/src/lib.rs
index 11f4c83..a2d898e 100644
--- a/crates/server/src/lib.rs
+++ b/crates/server/src/lib.rs
@@ -1,5 +1,6 @@
 pub mod state;
 pub mod routes;
 pub mod embed;
 pub mod scheduler_loop;
 pub mod tray;
+pub mod autostart;
