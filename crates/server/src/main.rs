#![cfg_attr(
    all(target_os = "windows", not(debug_assertions)),
    windows_subsystem = "windows"
)]

use repoharbor_server::tray::{self, TrayAction, TrayCommand};
use repoharbor_server::{routes, state::AppState};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;

fn resolve_port(cli_port: Option<u16>, settings_port: Option<u16>) -> u16 {
    cli_port
        .or_else(|| {
            std::env::var("REPOHARBOR_PORT")
                .ok()
                .and_then(|s| s.parse().ok())
        })
        .or(settings_port)
        .filter(|&p| p > 0)
        .unwrap_or(8427)
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    std::panic::set_hook(Box::new(|panic_info| {
        tracing::error!("PANIC: {}", panic_info);
    }));

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::from_default_env()
                .add_directive("repoharbor_server=debug".parse()?)
                .add_directive("tower_http=debug".parse()?),
        )
        .init();

    let cli_port: Option<u16> = std::env::args()
        .position(|a| a == "--port")
        .and_then(|i| std::env::args().nth(i + 1))
        .and_then(|s| s.parse().ok());

    let shutdown_flag = Arc::new(AtomicBool::new(false));
    let state = Arc::new(AppState::new(shutdown_flag.clone()).await?);
    let port = resolve_port(
        cli_port,
        state
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .listen_port,
    );

    repoharbor_server::scheduler_loop::cleanup_orphaned_tasks(&state).await;
    repoharbor_server::platform_fixup::fixup_platforms(&state).await;

    #[cfg(not(feature = "headless"))]
    let icon_dir = std::env::current_exe()?
        .parent()
        .ok_or("Cannot determine exe directory")?
        .to_path_buf();

    #[cfg(not(feature = "headless"))]
    let (tray_cmd_tx, mut tray_action_rx) = match tray::spawn_tray_thread(&icon_dir) {
        Ok(result) => result,
        Err(e) => {
            tracing::warn!("Failed to spawn tray icon: {}. Running without tray.", e);
            let (cmd_tx, _) = tokio::sync::mpsc::channel::<TrayCommand>(1);
            let (_, action_rx) = tokio::sync::mpsc::channel::<TrayAction>(1);
            (cmd_tx, action_rx)
        }
    };

    #[cfg(feature = "headless")]
    let (tray_cmd_tx, mut tray_action_rx) = {
        let (cmd_tx, _) = tokio::sync::mpsc::channel::<TrayCommand>(1);
        let (_, action_rx) = tokio::sync::mpsc::channel::<TrayAction>(1);
        (cmd_tx, action_rx)
    };

    #[cfg(not(feature = "headless"))]
    {
        let shutdown_clone = shutdown_flag.clone();
        tokio::spawn(async move {
            while let Some(action) = tray_action_rx.recv().await {
                match action {
                    TrayAction::OpenBrowser => {
                        let url = format!("http://localhost:{}", port);
                        let _ = webbrowser::open(&url);
                    }
                    TrayAction::Stop => {
                        shutdown_clone.store(true, Ordering::SeqCst);
                    }
                    TrayAction::Restart => {
                        shutdown_clone.store(true, Ordering::SeqCst);
                        if let Ok(exe) = std::env::current_exe() {
                            let _ = std::process::Command::new(exe).spawn();
                        }
                    }
                }
            }
        });
    }

    let shutdown_clone2 = shutdown_flag.clone();
    tokio::spawn(async move {
        let _ = tokio::signal::ctrl_c().await;
        shutdown_clone2.store(true, Ordering::SeqCst);
    });

    let sched_state = state.clone();
    let sched_shutdown = shutdown_flag.clone();
    let sched_tray_tx = tray_cmd_tx.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        loop {
            interval.tick().await;
            if sched_shutdown.load(Ordering::SeqCst) {
                break;
            }
            repoharbor_server::scheduler_loop::scheduler_tick(&sched_state).await;
            #[cfg(not(feature = "headless"))]
            {
                let running = sched_state.task_manager.running_count().await;
                let status = if running > 0 {
                    tray::ServiceStatus::Syncing
                } else {
                    tray::ServiceStatus::Idle
                };
                let _ = sched_tray_tx.send(TrayCommand::UpdateStatus(status)).await;
            }
        }
    });

    let snapshot_state = state.clone();
    let snapshot_shutdown = shutdown_flag.clone();
    tokio::spawn(async move {
        repoharbor_server::snapshot::spawn_snapshot_task(snapshot_state, snapshot_shutdown).await;
    });

    let stats_cache_state = state.clone();
    let stats_cache_shutdown = shutdown_flag.clone();
    tokio::spawn(async move {
        repoharbor_server::snapshot::spawn_stats_cache_task(
            stats_cache_state,
            stats_cache_shutdown,
        )
        .await;
    });

    let cors = CorsLayer::new()
        .allow_methods([
            axum::http::Method::GET,
            axum::http::Method::POST,
            axum::http::Method::PUT,
            axum::http::Method::DELETE,
            axum::http::Method::PATCH,
        ])
        .allow_headers(tower_http::cors::Any)
        .allow_origin(AllowOrigin::predicate(|origin, _| {
            if let Ok(s) = origin.to_str() {
                s.starts_with("http://localhost") || s.starts_with("http://127.0.0.1")
            } else {
                false
            }
        }));

    let app = routes::create_router(state.clone())
        .layer(cors)
        .layer(TraceLayer::new_for_http());
    let bind_addr = std::env::var("REPOHARBOR_BIND").unwrap_or_else(|_| "127.0.0.1".to_string());
    let addr = format!("{}:{}", bind_addr, port);
    tracing::info!("listening on {}", addr);
    let listener = {
        let mut last_err: Option<std::io::Error> = None;
        let mut listener: Option<tokio::net::TcpListener> = None;
        for attempt in 0..3 {
            match tokio::net::TcpListener::bind(&addr).await {
                Ok(l) => {
                    listener = Some(l);
                    break;
                }
                Err(e) => {
                    tracing::warn!("Attempt {} to bind {} — {}", attempt + 1, addr, e);
                    last_err = Some(e);
                    if attempt < 2 {
                        tokio::time::sleep(Duration::from_secs(1)).await;
                    }
                }
            }
        }
        listener.ok_or_else(|| Box::new(last_err.unwrap()) as Box<dyn std::error::Error>)?
    };

    #[cfg(not(feature = "headless"))]
    {
        let url = format!("http://localhost:{}", port);
        let _ = webbrowser::open(&url);
    }

    #[cfg(not(feature = "headless"))]
    {
        axum::serve(listener, app)
            .with_graceful_shutdown(tray::shutdown_signal(shutdown_flag.clone()))
            .await?;
    }

    #[cfg(feature = "headless")]
    {
        let shutdown_flag_headless = shutdown_flag.clone();
        axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = tokio::signal::ctrl_c().await;
                shutdown_flag_headless.store(true, Ordering::SeqCst);
            })
            .await?;
    }

    let task_mgr = state.task_manager.clone();
    let _ = tokio::time::timeout(Duration::from_secs(30), async {
        while task_mgr.running_count().await > 0 {
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    })
    .await;

    #[cfg(not(feature = "headless"))]
    let _ = tray_cmd_tx.send(TrayCommand::Shutdown).await;
    tokio::time::sleep(Duration::from_millis(500)).await;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    static ENV_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn test_resolve_port_none_none() {
        let _lock = ENV_LOCK.lock().unwrap();
        std::env::remove_var("REPOHARBOR_PORT");
        assert_eq!(resolve_port(None, None), 8427);
    }

    #[test]
    fn test_resolve_port_zero() {
        let _lock = ENV_LOCK.lock().unwrap();
        std::env::remove_var("REPOHARBOR_PORT");
        assert_eq!(resolve_port(Some(0), None), 8427);
        assert_eq!(resolve_port(None, Some(0)), 8427);
    }

    #[test]
    fn test_resolve_port_cli_overrides_settings() {
        let _lock = ENV_LOCK.lock().unwrap();
        std::env::remove_var("REPOHARBOR_PORT");
        assert_eq!(resolve_port(Some(9090), Some(8427)), 9090);
    }

    #[test]
    fn test_resolve_port_settings_only() {
        let _lock = ENV_LOCK.lock().unwrap();
        std::env::remove_var("REPOHARBOR_PORT");
        assert_eq!(resolve_port(None, Some(9090)), 9090);
    }

    #[test]
    fn test_resolve_port_max_port() {
        let _lock = ENV_LOCK.lock().unwrap();
        std::env::remove_var("REPOHARBOR_PORT");
        assert_eq!(resolve_port(None, Some(65535)), 65535);
    }

    #[test]
    fn test_resolve_port_env_var() {
        let _lock = ENV_LOCK.lock().unwrap();
        std::env::set_var("REPOHARBOR_PORT", "9090");
        assert_eq!(resolve_port(None, None), 9090);
        assert_eq!(resolve_port(Some(8080), None), 8080);
        assert_eq!(resolve_port(None, Some(8080)), 9090);
        std::env::remove_var("REPOHARBOR_PORT");
    }
}
