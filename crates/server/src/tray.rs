use std::path::{Path, PathBuf};

#[derive(Debug)]
pub enum TrayCommand {
    UpdateStatus(ServiceStatus),
    UpdateTooltip(String),
    UpdatePort(u16),
    Shutdown,
}

#[derive(Debug)]
pub enum TrayAction {
    OpenBrowser,
    OpenDesktop,
    Pause,
    Resume,
    Settings,
    Restart,
    Quit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServiceStatus {
    Idle,
    Syncing,
    Pausing,
    Paused,
    Resuming,
    Error,
}

pub fn status_to_icon_path(status: ServiceStatus, icon_dir: &Path) -> PathBuf {
    let filename = match status {
        ServiceStatus::Idle => "repoharbor.ico",
        ServiceStatus::Syncing | ServiceStatus::Pausing | ServiceStatus::Resuming => {
            "repoharbor-syncing.ico"
        }
        ServiceStatus::Paused => "repoharbor-paused.ico",
        ServiceStatus::Error => "repoharbor-error.ico",
    };
    icon_dir.join(filename)
}

#[cfg(not(feature = "headless"))]
pub fn load_icon(path: &Path) -> Result<tray_icon::Icon, Box<dyn std::error::Error>> {
    let img = image::open(path)?;
    let rgba = img.to_rgba8();
    let (width, height) = (rgba.width(), rgba.height());
    let icon = tray_icon::Icon::from_rgba(rgba.into_raw(), width, height)?;
    Ok(icon)
}

pub async fn shutdown_signal(flag: std::sync::Arc<std::sync::atomic::AtomicBool>) {
    use std::sync::atomic::Ordering;
    loop {
        if flag.load(Ordering::SeqCst) {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
}

#[cfg(not(feature = "headless"))]
use std::time::Duration;
#[cfg(not(feature = "headless"))]
use tokio::sync::mpsc;
#[cfg(not(feature = "headless"))]
use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
#[cfg(not(feature = "headless"))]
use tray_icon::TrayIconBuilder;
#[cfg(not(feature = "headless"))]
use windows_sys::Win32::UI::WindowsAndMessaging::*;

#[cfg(not(feature = "headless"))]
fn status_to_tooltip(status: ServiceStatus, port: u16) -> String {
    let status_text = match status {
        ServiceStatus::Idle => "运行中",
        ServiceStatus::Syncing => "同步中",
        ServiceStatus::Pausing => "暂停中",
        ServiceStatus::Paused => "已暂停",
        ServiceStatus::Resuming => "恢复中",
        ServiceStatus::Error => "错误",
    };
    format!("RepoHarbor — {} — localhost:{}", status_text, port)
}

#[cfg(not(feature = "headless"))]
fn status_to_status_line(status: ServiceStatus, port: u16) -> String {
    let status_text = match status {
        ServiceStatus::Idle => "运行中",
        ServiceStatus::Syncing => "同步中",
        ServiceStatus::Pausing => "暂停中",
        ServiceStatus::Paused => "已暂停",
        ServiceStatus::Resuming => "恢复中",
        ServiceStatus::Error => "错误",
    };
    format!("状态: {} — localhost:{}", status_text, port)
}

#[cfg(not(feature = "headless"))]
fn status_to_pause_resume_text(status: ServiceStatus) -> (&'static str, bool) {
    match status {
        ServiceStatus::Paused => ("恢复服务", true),
        ServiceStatus::Idle | ServiceStatus::Syncing => ("暂停服务", true),
        ServiceStatus::Pausing => ("暂停中...", false),
        ServiceStatus::Resuming => ("恢复中...", false),
        ServiceStatus::Error => ("暂停服务", false),
    }
}

#[cfg(not(feature = "headless"))]
#[cfg(target_os = "windows")]
pub fn spawn_tray_thread(
    icon_dir: &Path,
    initial_port: u16,
) -> Result<(mpsc::Sender<TrayCommand>, mpsc::Receiver<TrayAction>), Box<dyn std::error::Error>> {
    let (cmd_tx, mut cmd_rx) = mpsc::channel::<TrayCommand>(8);
    let (action_tx, action_rx) = mpsc::channel::<TrayAction>(8);

    let idle_icon = load_icon(&icon_dir.join("repoharbor.ico"))?;
    let icon_dir = icon_dir.to_path_buf();

    std::thread::spawn(move || {
        let menu = Menu::new();

        let status_item = MenuItem::new(
            status_to_status_line(ServiceStatus::Idle, initial_port),
            false,
            None,
        );
        let open_item = MenuItem::new("打开 RepoHarbor", true, None);
        let open_desktop_item = MenuItem::new("打开桌面版", false, None);
        let pause_resume_item = MenuItem::new("暂停服务", true, None);
        let settings_item = MenuItem::new("运行时参数设置", true, None);
        let restart_item = MenuItem::new("重启服务", true, None);
        let quit_item = MenuItem::new("退出程序", true, None);

        let _ = menu.append(&status_item);
        let _ = menu.append(&PredefinedMenuItem::separator());
        let _ = menu.append(&open_item);
        let _ = menu.append(&open_desktop_item);
        let _ = menu.append(&PredefinedMenuItem::separator());
        let _ = menu.append(&pause_resume_item);
        let _ = menu.append(&PredefinedMenuItem::separator());
        let _ = menu.append(&settings_item);
        let _ = menu.append(&PredefinedMenuItem::separator());
        let _ = menu.append(&restart_item);
        let _ = menu.append(&quit_item);

        let open_id = open_item.id().clone();
        let open_desktop_id = open_desktop_item.id().clone();
        let pause_resume_id = pause_resume_item.id().clone();
        let settings_id = settings_item.id().clone();
        let restart_id = restart_item.id().clone();
        let quit_id = quit_item.id().clone();

        let initial_tooltip = status_to_tooltip(ServiceStatus::Idle, initial_port);
        let tray = match TrayIconBuilder::new()
            .with_menu(Box::new(menu))
            .with_tooltip(&initial_tooltip)
            .with_icon(idle_icon)
            .build()
        {
            Ok(t) => t,
            Err(e) => {
                tracing::error!(error = %e, "tray: failed to create tray icon");
                return;
            }
        };

        let mut current_status = ServiceStatus::Idle;
        let mut current_port = initial_port;

        let mut msg: MSG = unsafe { std::mem::zeroed() };
        let event_receiver = MenuEvent::receiver();

        loop {
            while unsafe { PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) } != 0 {
                if msg.message == WM_ENDSESSION && msg.wParam != 0 {
                    let _ = action_tx.try_send(TrayAction::Quit);
                    continue;
                }
                unsafe {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }

            if let Ok(event) = event_receiver.try_recv() {
                if event.id == open_id {
                    let _ = action_tx.try_send(TrayAction::OpenBrowser);
                } else if event.id == open_desktop_id {
                    let _ = action_tx.try_send(TrayAction::OpenDesktop);
                } else if event.id == pause_resume_id {
                    let action = if current_status == ServiceStatus::Paused {
                        TrayAction::Resume
                    } else {
                        TrayAction::Pause
                    };
                    let _ = action_tx.try_send(action);
                } else if event.id == settings_id {
                    let _ = action_tx.try_send(TrayAction::Settings);
                } else if event.id == restart_id {
                    let _ = action_tx.try_send(TrayAction::Restart);
                } else if event.id == quit_id {
                    let _ = action_tx.try_send(TrayAction::Quit);
                }
            }

            if let Ok(cmd) = cmd_rx.try_recv() {
                match cmd {
                    TrayCommand::UpdateStatus(status) => {
                        let icon_path = status_to_icon_path(status, &icon_dir);
                        if let Ok(icon) = load_icon(&icon_path) {
                            let _ = tray.set_icon(Some(icon));
                        }

                        let (pause_text, pause_enabled) = status_to_pause_resume_text(status);
                        pause_resume_item.set_text(pause_text);
                        pause_resume_item.set_enabled(pause_enabled);

                        let settings_enabled =
                            !matches!(status, ServiceStatus::Pausing | ServiceStatus::Paused);
                        settings_item.set_enabled(settings_enabled);

                        status_item.set_text(status_to_status_line(status, current_port));
                        let _ = tray.set_tooltip(Some(&status_to_tooltip(status, current_port)));

                        current_status = status;
                    }
                    TrayCommand::UpdateTooltip(text) => {
                        let _ = tray.set_tooltip(Some(&text));
                    }
                    TrayCommand::UpdatePort(port) => {
                        current_port = port;
                        status_item.set_text(status_to_status_line(current_status, port));
                        let _ = tray.set_tooltip(Some(&status_to_tooltip(current_status, port)));
                    }
                    TrayCommand::Shutdown => break,
                }
            }

            std::thread::sleep(Duration::from_millis(10));
        }
    });

    Ok((cmd_tx, action_rx))
}

#[cfg(not(feature = "headless"))]
#[cfg(not(target_os = "windows"))]
pub fn spawn_tray_thread(
    _icon_dir: &Path,
    _initial_port: u16,
) -> Result<(mpsc::Sender<TrayCommand>, mpsc::Receiver<TrayAction>), Box<dyn std::error::Error>> {
    let (cmd_tx, _) = mpsc::channel::<TrayCommand>(1);
    let (_, action_rx) = mpsc::channel::<TrayAction>(1);
    Ok((cmd_tx, action_rx))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    #[test]
    fn test_status_to_icon_path_idle() {
        let dir = PathBuf::from("C:\\app");
        let path = status_to_icon_path(ServiceStatus::Idle, &dir);
        assert_eq!(path, PathBuf::from("C:\\app\\repoharbor.ico"));
    }

    #[test]
    fn test_status_to_icon_path_syncing() {
        let dir = PathBuf::from("C:\\app");
        let path = status_to_icon_path(ServiceStatus::Syncing, &dir);
        assert_eq!(path, PathBuf::from("C:\\app\\repoharbor-syncing.ico"));
    }

    #[test]
    fn test_status_to_icon_path_error() {
        let dir = PathBuf::from("C:\\app");
        let path = status_to_icon_path(ServiceStatus::Error, &dir);
        assert_eq!(path, PathBuf::from("C:\\app\\repoharbor-error.ico"));
    }

    #[test]
    fn test_status_to_icon_path_pausing() {
        let dir = PathBuf::from("C:\\app");
        let path = status_to_icon_path(ServiceStatus::Pausing, &dir);
        assert_eq!(path, PathBuf::from("C:\\app\\repoharbor-syncing.ico"));
    }

    #[test]
    fn test_status_to_icon_path_paused() {
        let dir = PathBuf::from("C:\\app");
        let path = status_to_icon_path(ServiceStatus::Paused, &dir);
        assert_eq!(path, PathBuf::from("C:\\app\\repoharbor-paused.ico"));
    }

    #[test]
    fn test_status_to_icon_path_resuming() {
        let dir = PathBuf::from("C:\\app");
        let path = status_to_icon_path(ServiceStatus::Resuming, &dir);
        assert_eq!(path, PathBuf::from("C:\\app\\repoharbor-syncing.ico"));
    }

    #[tokio::test]
    async fn test_shutdown_signal_resolves_when_flag_set() {
        let flag = Arc::new(AtomicBool::new(false));
        let flag_clone = flag.clone();

        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            flag_clone.store(true, Ordering::SeqCst);
        });

        let result = tokio::time::timeout(Duration::from_secs(2), shutdown_signal(flag)).await;

        assert!(result.is_ok());
    }
}
