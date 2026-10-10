use crate::tray::ServiceStatus;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayLang {
    En,
    Zh,
}

pub struct TrayMessages {
    pub open_browser: &'static str,
    pub open_desktop: &'static str,
    pub pause: &'static str,
    pub resume: &'static str,
    pub pausing: &'static str,
    pub resuming: &'static str,
    pub settings: &'static str,
    pub restart: &'static str,
    pub quit: &'static str,
    pub autostart: &'static str,
    pub status_idle: &'static str,
    pub status_syncing: &'static str,
    pub status_pausing: &'static str,
    pub status_paused: &'static str,
    pub status_resuming: &'static str,
    pub status_error: &'static str,
    pub status_prefix: &'static str,
}

impl TrayMessages {
    pub fn for_language(lang: TrayLang) -> Self {
        match lang {
            TrayLang::En => Self::english(),
            TrayLang::Zh => Self::chinese(),
        }
    }

    fn english() -> Self {
        Self {
            open_browser: "Open RepoHarbor",
            open_desktop: "Open Desktop",
            pause: "Pause Service",
            resume: "Resume Service",
            pausing: "Pausing...",
            resuming: "Resuming...",
            settings: "Runtime Settings",
            restart: "Restart Service",
            quit: "Quit",
            autostart: "Auto-start on boot",
            status_idle: "Running",
            status_syncing: "Syncing",
            status_pausing: "Pausing",
            status_paused: "Paused",
            status_resuming: "Resuming",
            status_error: "Error",
            status_prefix: "Status",
        }
    }

    fn chinese() -> Self {
        Self {
            open_browser: "打开 RepoHarbor",
            open_desktop: "打开桌面版",
            pause: "暂停服务",
            resume: "恢复服务",
            pausing: "暂停中...",
            resuming: "恢复中...",
            settings: "运行时参数设置",
            restart: "重启服务",
            quit: "退出程序",
            autostart: "开机自启",
            status_idle: "运行中",
            status_syncing: "同步中",
            status_pausing: "暂停中",
            status_paused: "已暂停",
            status_resuming: "恢复中",
            status_error: "错误",
            status_prefix: "状态",
        }
    }

    pub fn status_text(&self, status: ServiceStatus) -> &'static str {
        match status {
            ServiceStatus::Idle => self.status_idle,
            ServiceStatus::Syncing => self.status_syncing,
            ServiceStatus::Pausing => self.status_pausing,
            ServiceStatus::Paused => self.status_paused,
            ServiceStatus::Resuming => self.status_resuming,
            ServiceStatus::Error => self.status_error,
        }
    }

    pub fn status_line(&self, status: ServiceStatus, port: u16) -> String {
        format!(
            "{}: {} — localhost:{}",
            self.status_prefix,
            self.status_text(status),
            port
        )
    }

    pub fn tooltip(&self, status: ServiceStatus, port: u16) -> String {
        format!(
            "RepoHarbor — {} — localhost:{}",
            self.status_text(status),
            port
        )
    }

    pub fn pause_resume_text(&self, status: ServiceStatus) -> (&'static str, bool) {
        match status {
            ServiceStatus::Paused => (self.resume, true),
            ServiceStatus::Idle | ServiceStatus::Syncing => (self.pause, true),
            ServiceStatus::Pausing => (self.pausing, false),
            ServiceStatus::Resuming => (self.resuming, false),
            ServiceStatus::Error => (self.pause, false),
        }
    }
}

#[cfg(target_os = "windows")]
pub fn detect_system_language() -> TrayLang {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    extern "system" {
        fn GetUserDefaultLocaleName(lpLocaleName: *mut u16, cchLocaleName: i32) -> i32;
    }

    let mut buf = [0u16; 85];
    unsafe {
        let len = GetUserDefaultLocaleName(buf.as_mut_ptr(), buf.len() as i32);
        if len > 0 {
            let locale = OsString::from_wide(&buf[..len as usize])
                .to_string_lossy()
                .to_lowercase();
            if locale.starts_with("zh") {
                return TrayLang::Zh;
            }
        }
    }
    TrayLang::En
}

#[cfg(not(target_os = "windows"))]
pub fn detect_system_language() -> TrayLang {
    TrayLang::En
}

pub fn resolve_language(lang_str: &str) -> TrayLang {
    match lang_str {
        "zh" => TrayLang::Zh,
        "en" => TrayLang::En,
        _ => detect_system_language(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_english_messages() {
        let msgs = TrayMessages::for_language(TrayLang::En);
        assert_eq!(msgs.open_browser, "Open RepoHarbor");
        assert_eq!(msgs.status_text(ServiceStatus::Idle), "Running");
        assert_eq!(msgs.status_text(ServiceStatus::Syncing), "Syncing");
        assert_eq!(msgs.status_text(ServiceStatus::Error), "Error");
    }

    #[test]
    fn test_chinese_messages() {
        let msgs = TrayMessages::for_language(TrayLang::Zh);
        assert_eq!(msgs.open_browser, "打开 RepoHarbor");
        assert_eq!(msgs.status_text(ServiceStatus::Idle), "运行中");
        assert_eq!(msgs.status_text(ServiceStatus::Syncing), "同步中");
    }

    #[test]
    fn test_status_line_format() {
        let msgs = TrayMessages::for_language(TrayLang::En);
        let line = msgs.status_line(ServiceStatus::Idle, 8427);
        assert!(line.contains("Running"));
        assert!(line.contains("8427"));
    }

    #[test]
    fn test_tooltip_format() {
        let msgs = TrayMessages::for_language(TrayLang::En);
        let tip = msgs.tooltip(ServiceStatus::Syncing, 8427);
        assert!(tip.contains("RepoHarbor"));
        assert!(tip.contains("Syncing"));
        assert!(tip.contains("8427"));
    }

    #[test]
    fn test_pause_resume_text() {
        let msgs = TrayMessages::for_language(TrayLang::En);
        let (text, enabled) = msgs.pause_resume_text(ServiceStatus::Paused);
        assert_eq!(text, "Resume Service");
        assert!(enabled);

        let (text, enabled) = msgs.pause_resume_text(ServiceStatus::Idle);
        assert_eq!(text, "Pause Service");
        assert!(enabled);

        let (text, enabled) = msgs.pause_resume_text(ServiceStatus::Pausing);
        assert_eq!(text, "Pausing...");
        assert!(!enabled);
    }

    #[test]
    fn test_resolve_language() {
        assert_eq!(resolve_language("en"), TrayLang::En);
        assert_eq!(resolve_language("zh"), TrayLang::Zh);
    }
}
