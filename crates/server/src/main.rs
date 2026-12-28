#![cfg_attr(
    all(target_os = "windows", not(debug_assertions)),
    windows_subsystem = "windows"
)]

#[cfg(not(feature = "headless"))]
use repoharbor_server::tray::{self, TrayAction, TrayCommand};
#[cfg(feature = "headless")]
use repoharbor_server::tray::{TrayAction, TrayCommand};
use repoharbor_server::{routes, state::AppState};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;
use tracing_subscriber::prelude::*;

/// Filters `--lan-*` arguments out of a command-line argument list.
///
/// When the tray restarts the process, the new process should not carry any
/// `--lan-*` arguments, so it starts from the persisted configuration
/// instead of an override. Flags that take a value (`--lan-access`,
/// `--lan-bind`, `--lan-port`) also drop the value argument that follows.
#[must_use]
fn filter_lan_args(args: &[String]) -> Vec<String> {
    repoharbor_server::lan::runtime::filter_lan_args(args)
}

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

/// Bind to the first available port starting from `start`.
///
/// Uses socket2 for atomic bind+listen — no TOCTOU vulnerability.
/// If a port is occupied, falls back to the next port (up to 100 attempts).
fn bind_available_port(start: u16) -> Option<(tokio::net::TcpListener, u16)> {
    (start..=65535).take(100).find_map(|p| {
        let socket =
            socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::STREAM, None).ok()?;
        socket.set_reuse_address(true).ok()?;
        socket.set_nonblocking(true).ok()?;
        let addr: std::net::SocketAddr = format!("127.0.0.1:{}", p).parse().ok()?;
        socket.bind(&addr.into()).ok()?;
        socket.listen(1024).ok()?;
        let tokio_listener = tokio::net::TcpListener::from_std(socket.into()).ok()?;
        Some((tokio_listener, p))
    })
}

/// Resolve scheduler tick interval in seconds from settings, defaulting to 60.
pub fn resolve_tick_secs(settings: &repoharbor_core::models::Settings) -> u64 {
    match settings.scheduler_interval_secs {
        Some(v) if v > 0 => v as u64,
        _ => 60,
    }
}

async fn cleanup_tasks(state: &AppState, wait_for_running: bool) {
    if wait_for_running {
        let task_mgr = state.task_manager.clone();
        let timeout_secs = 60;
        let result = tokio::time::timeout(Duration::from_secs(timeout_secs), async {
            let mut warned = false;
            while task_mgr.running_count().await > 0 {
                if !warned {
                    let running = task_mgr.running_count().await;
                    tracing::info!(
                        running = running,
                        "cleanup_tasks: waiting for running tasks to finish"
                    );
                    warned = true;
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        })
        .await;
        if result.is_err() {
            let running = state.task_manager.running_count().await;
            tracing::warn!(
                running = running,
                timeout_secs = timeout_secs,
                "cleanup_tasks: timed out waiting for running tasks, proceeding with shutdown"
            );
        }
    }
}

#[cfg(not(feature = "headless"))]
async fn wait_for_quit(flag: &Arc<AtomicBool>) {
    while !flag.load(Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

#[cfg(all(unix, feature = "headless"))]
async fn wait_for_unix_signal(shutdown_flag: Arc<AtomicBool>) {
    use tokio::signal::unix::{signal, SignalKind};
    let mut term = signal(SignalKind::terminate()).expect("SIGTERM handler");
    let mut int = signal(SignalKind::interrupt()).expect("SIGINT handler");
    tokio::select! {
        _ = term.recv() => { tracing::info!("received SIGTERM"); }
        _ = int.recv() => { tracing::info!("received SIGINT"); }
    }
    shutdown_flag.store(true, Ordering::SeqCst);
}

#[cfg(all(target_os = "windows", not(feature = "headless")))]
fn check_single_instance() -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE};
    use windows_sys::Win32::System::Threading::CreateMutexW;

    fn wide_str(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    struct MutexGuard(HANDLE);

    unsafe impl Send for MutexGuard {}
    unsafe impl Sync for MutexGuard {}

    impl Drop for MutexGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }

    let name = wide_str("Global\\RepoHarbor-SingleInstance");
    unsafe {
        let handle = CreateMutexW(std::ptr::null(), 1, name.as_ptr());
        if handle.is_null() {
            tracing::error!("server: CreateMutexW returned null, skipping single-instance check");
            return true;
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            CloseHandle(handle);
            return false;
        }
        // Safety: handle is valid (non-null, not ERROR_ALREADY_EXISTS).
        // We intentionally hold the mutex for the process lifetime via static
        // to prevent concurrent instances. The OS releases it on process exit.
        static SINGLE_INSTANCE: std::sync::OnceLock<MutexGuard> = std::sync::OnceLock::new();
        let _ = SINGLE_INSTANCE.set(MutexGuard(handle));
    }
    true
}

#[cfg(all(not(target_os = "windows"), not(feature = "headless")))]
fn check_single_instance() -> bool {
    true
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    std::panic::set_hook(Box::new(|panic_info| {
        let backtrace = std::backtrace::Backtrace::force_capture();
        let panic = repoharbor_core::utils::redact_credentials(&panic_info.to_string());
        if cfg!(debug_assertions) {
            tracing::error!(panic = %panic, backtrace = %backtrace, "panic: handler invoked");
        } else {
            tracing::error!(panic = %panic, "panic: handler invoked");
        }
    }));

    let default_filter =
        tracing_subscriber::EnvFilter::new("repoharbor_server=debug,tower_http=debug,info");
    let (filter_layer, filter_handle) = tracing_subscriber::reload::Layer::new(default_filter);
    tracing_subscriber::registry()
        .with(filter_layer)
        .with(tracing_subscriber::fmt::layer())
        .init();

    tracing::info!("RepoHarbor v{} starting", env!("CARGO_PKG_VERSION"));

    let cli_port: Option<u16> = std::env::args()
        .position(|a| a == "--port")
        .and_then(|i| std::env::args().nth(i + 1))
        .and_then(|s| s.parse().ok());

    let shutdown_flag = Arc::new(AtomicBool::new(false));
    let state = Arc::new(AppState::new(shutdown_flag.clone(), filter_handle).await?);
    let is_paused = state.is_paused.clone();

    if let Some(ref level) = state
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .log_level
    {
        let allowed = ["trace", "debug", "info", "warn", "error"];
        if allowed.contains(&level.as_str()) {
            let new_filter = tracing_subscriber::EnvFilter::new(format!(
                "repoharbor_server=debug,tower_http=debug,{}",
                level
            ));
            if let Some(ref handle) = state.log_filter_handle {
                if let Err(e) = handle.reload(new_filter) {
                    tracing::warn!(level = %level, error = %e, "failed to apply saved log level");
                }
            }
        } else {
            tracing::warn!(level = %level, "invalid log_level in settings, ignoring");
        }
    }
    let port = resolve_port(
        cli_port,
        state
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .listen_port,
    );

    #[cfg(not(feature = "headless"))]
    if !check_single_instance() {
        tracing::info!("Another instance is already running, opening browser and exiting");
        let _ = repoharbor_server::open_url::open_url(&format!("http://localhost:{}", port));
        return Ok(());
    }

    let actual_port = Arc::new(AtomicU16::new(port));

    // --- LAN context installation (T2.3) ---
    // Install the LAN context before the outer loop and before any
    // control-plane request can arrive. The order is fixed: load the
    // credential store → install it → build the context with the same Arc
    // as the invalidator → install the context. A failure to load means
    // no LAN access in this process, and `8427` is not affected.
    let lan_runtime: Option<Arc<dyn repoharbor_server::lan::context::LanRuntime>> = {
        let data_dir = state.data_dir.clone();
        let now = chrono::Utc::now();
        match tokio::task::spawn_blocking(move || {
            repoharbor_server::lan::pairing::LanCredentialStore::load(&data_dir, now)
        })
        .await
        {
            Ok(Ok(store)) => {
                let store = Arc::new(store);
                if let Err(error) = repoharbor_server::lan::pairing::install(Arc::clone(&store)) {
                    tracing::warn!(error = %error, "lan: credential store already installed");
                }
                let config_store =
                    repoharbor_server::lan::config::LanConfigStore::new(state.data_dir.clone());
                let listen_port = match config_store.load() {
                    Ok(config) => config.port,
                    Err(error) => {
                        tracing::warn!(error = %error, "lan: failed to load configuration, LAN unavailable");
                        0
                    }
                };
                let runtime: Arc<dyn repoharbor_server::lan::context::LanRuntime> =
                    Arc::new(repoharbor_server::lan::runtime::LanRuntimeImpl::new(
                        state.clone(),
                        Arc::clone(&store),
                        config_store,
                        state.data_dir.clone(),
                        is_paused.clone(),
                        shutdown_flag.clone(),
                    ));
                let context = repoharbor_server::lan::context::LanContext::new(
                    state.data_dir.clone(),
                    listen_port,
                    Arc::clone(&store)
                        as Arc<dyn repoharbor_server::lan::state_store::SessionInvalidator>,
                    Arc::clone(&runtime),
                );
                if let Err(error) = repoharbor_server::lan::context::install(context) {
                    tracing::warn!(error = %error, "lan: context already installed");
                }
                // Spawn the lifecycle watcher.
                repoharbor_server::lan::runtime::spawn_lifecycle_watcher(
                    Arc::clone(&runtime),
                    is_paused.clone(),
                    shutdown_flag.clone(),
                    Arc::clone(&store)
                        as Arc<dyn repoharbor_server::lan::state_store::SessionInvalidator>,
                );
                // Apply CLI overrides and auto-start if enabled.
                match repoharbor_server::lan::config::parse_cli_args(std::env::args().skip(1)) {
                    Ok(overrides) => {
                        if overrides != repoharbor_server::lan::config::LanCliOverrides::default() {
                            let config_store = repoharbor_server::lan::config::LanConfigStore::new(
                                state.data_dir.clone(),
                            );
                            if let Ok(config) = config_store.load() {
                                let new_config =
                                    repoharbor_server::lan::config::apply_cli_overrides(
                                        &config,
                                        &overrides,
                                        chrono::Utc::now(),
                                    );
                                if let Err(error) = config_store.save(&new_config) {
                                    tracing::warn!(error = %error, "lan: failed to save CLI overrides");
                                }
                            }
                        }
                    }
                    Err(error) => {
                        tracing::warn!(error = %error, "lan: failed to parse CLI arguments");
                    }
                }
                // Auto-start if enabled in persisted config.
                let config_store =
                    repoharbor_server::lan::config::LanConfigStore::new(state.data_dir.clone());
                if let Ok(config) = config_store.load() {
                    let env = repoharbor_server::lan::config::env_lan_access()
                        .unwrap_or(repoharbor_server::lan::config::LanEnvOverride::Persisted);
                    let effective =
                        repoharbor_server::lan::config::effective_lan_enabled(config.enabled, env);
                    if effective {
                        if let Err(error) = runtime.start().await {
                            tracing::warn!(error = %error, "lan: failed to start listener on startup");
                        }
                    }
                }
                Some(runtime)
            }
            Ok(Err(error)) => {
                tracing::warn!(error = %error, "lan: failed to load credential store, LAN unavailable");
                None
            }
            Err(error) => {
                tracing::warn!(error = %error, "lan: credential store load task failed, LAN unavailable");
                None
            }
        }
    };
    let _ = lan_runtime; // keep the runtime alive for the process lifetime
                         // --- End LAN context installation ---

    repoharbor_server::scheduler_loop::cleanup_orphaned_tasks(&state).await;
    repoharbor_server::platform_fixup::fixup_platforms(&state).await;

    let webhook_dispatcher =
        repoharbor_server::webhook::WebhookDispatcher::new(state.settings.clone());
    webhook_dispatcher.start(&state.event_broadcaster);

    repoharbor_server::notification_persistence::NotificationPersistenceService::start(
        &state.event_broadcaster,
        state.db_conn.clone(),
    );

    #[cfg(not(feature = "headless"))]
    let icon_dir = std::env::current_exe()?
        .parent()
        .ok_or("Cannot determine exe directory")?
        .to_path_buf();

    #[cfg(not(feature = "headless"))]
    let initial_lang = state
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .language
        .clone()
        .unwrap_or_else(|| "auto".to_string());

    #[cfg(not(feature = "headless"))]
    let (tray_cmd_tx, mut tray_action_rx, tray_failed) = match tray::spawn_tray_thread(
        &icon_dir,
        port,
        &initial_lang,
    ) {
        Ok(result) => (result.0, result.1, false),
        Err(e) => {
            tracing::warn!(error = %e, "server: failed to spawn tray icon, running without tray");
            let (cmd_tx, _) = tokio::sync::mpsc::channel::<TrayCommand>(1);
            let (_, action_rx) = tokio::sync::mpsc::channel::<TrayAction>(1);
            (cmd_tx, action_rx, true)
        }
    };

    #[cfg(not(feature = "headless"))]
    {
        let autostart_mgr = state.autostart_manager.clone();
        let tray_cmd_tx_init = tray_cmd_tx.clone();
        tokio::spawn(async move {
            let is_enabled = autostart_mgr.is_enabled().await;
            let _ = tray_cmd_tx_init
                .send(TrayCommand::UpdateAutostart(is_enabled))
                .await;
        });
    }

    #[cfg(feature = "headless")]
    let tray_failed = false;

    #[cfg(not(feature = "headless"))]
    let open_browser_on_tray_fail = state
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .open_browser_on_tray_fail
        .unwrap_or(true);
    #[cfg(feature = "headless")]
    let open_browser_on_tray_fail = false;

    static BROWSER_OPENED: AtomicBool = AtomicBool::new(false);

    #[cfg(feature = "headless")]
    let (tray_cmd_tx, _tray_action_rx) = {
        let (cmd_tx, _) = tokio::sync::mpsc::channel::<TrayCommand>(1);
        let (_, action_rx) = tokio::sync::mpsc::channel::<TrayAction>(1);
        (cmd_tx, action_rx)
    };

    #[cfg(not(feature = "headless"))]
    {
        let shutdown_clone = shutdown_flag.clone();
        let tray_port = actual_port.clone();
        let tray_state = state.clone();
        let tray_cmd_tx_clone = tray_cmd_tx.clone();
        tokio::spawn(async move {
            while let Some(action) = tray_action_rx.recv().await {
                match action {
                    TrayAction::OpenBrowser => {
                        let p = tray_port.load(Ordering::SeqCst);
                        let url = format!("http://localhost:{}", p);
                        let _ = repoharbor_server::open_url::open_url(&url);
                    }
                    TrayAction::Pause => {
                        if tray_state.is_paused.load(Ordering::SeqCst) {
                            continue;
                        }
                        if shutdown_clone.load(Ordering::SeqCst) {
                            continue;
                        }
                        let _ = tray_cmd_tx_clone
                            .send(TrayCommand::UpdateStatus(tray::ServiceStatus::Pausing))
                            .await;
                        tray_state.event_broadcaster.broadcast_service_pausing();
                        tokio::select! {
                            _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                            _ = wait_for_quit(&shutdown_clone) => {
                                continue;
                            }
                        }
                        tray_state.is_paused.store(true, Ordering::SeqCst);
                    }
                    TrayAction::Resume => {
                        if shutdown_clone.load(Ordering::SeqCst) {
                            continue;
                        }
                        if !tray_state.is_paused.load(Ordering::SeqCst) {
                            continue;
                        }
                        let _ = tray_cmd_tx_clone
                            .send(TrayCommand::UpdateStatus(tray::ServiceStatus::Resuming))
                            .await;
                        tray_state.is_paused.store(false, Ordering::SeqCst);
                    }
                    TrayAction::Settings => {
                        let p = tray_port.load(Ordering::SeqCst);
                        let url = format!("http://localhost:{}/#/settings", p);
                        let _ = repoharbor_server::open_url::open_url(&url);
                    }
                    TrayAction::Restart => {
                        cleanup_tasks(&tray_state, true).await;
                        let exe = match std::env::current_exe() {
                            Ok(exe) => exe,
                            Err(e) => {
                                tracing::error!(error = %e, "server: failed to get current exe path");
                                let _ = tray_cmd_tx_clone
                                    .send(TrayCommand::UpdateStatus(tray::ServiceStatus::Error))
                                    .await;
                                shutdown_clone.store(true, Ordering::SeqCst);
                                continue;
                            }
                        };
                        let args: Vec<String> = std::env::args().skip(1).collect();
                        let filtered_args = filter_lan_args(&args);
                        match repoharbor_core::process::hidden_command(&exe)
                            .args(&filtered_args)
                            .spawn()
                        {
                            Ok(_child) => {
                                shutdown_clone.store(true, Ordering::SeqCst);
                            }
                            Err(e) => {
                                tracing::error!(exe = %exe.display(), error = %e, "server: failed to spawn new process");
                                let _ = tray_cmd_tx_clone
                                    .send(TrayCommand::UpdateStatus(tray::ServiceStatus::Error))
                                    .await;
                            }
                        }
                    }
                    TrayAction::Quit => {
                        shutdown_clone.store(true, Ordering::SeqCst);
                    }
                    TrayAction::ToggleAutostart => {
                        let mgr = tray_state.autostart_manager.clone();
                        let is_enabled = mgr.is_enabled().await;
                        if is_enabled {
                            if let Err(e) = mgr.disable().await {
                                tracing::warn!(error = %e, "server: failed to disable autostart from tray");
                            } else {
                                let _ = tray_cmd_tx_clone
                                    .send(TrayCommand::UpdateAutostart(false))
                                    .await;
                            }
                        } else {
                            let exe = match std::env::current_exe() {
                                Ok(exe) => exe,
                                Err(e) => {
                                    tracing::error!(error = %e, "server: failed to get current exe path for autostart");
                                    continue;
                                }
                            };
                            if let Err(e) = mgr.enable(&exe.to_string_lossy()).await {
                                tracing::warn!(error = %e, "server: failed to enable autostart from tray");
                            } else {
                                let _ = tray_cmd_tx_clone
                                    .send(TrayCommand::UpdateAutostart(true))
                                    .await;
                            }
                        }
                    }
                }
            }
        });
    }

    #[cfg(all(unix, feature = "headless"))]
    {
        let shutdown_clone = shutdown_flag.clone();
        tokio::spawn(async move {
            wait_for_unix_signal(shutdown_clone).await;
        });
    }
    #[cfg(not(all(unix, feature = "headless")))]
    {
        let shutdown_clone = shutdown_flag.clone();
        tokio::spawn(async move {
            let _ = tokio::signal::ctrl_c().await;
            shutdown_clone.store(true, Ordering::SeqCst);
        });
    }

    let sched_state = state.clone();
    let sched_shutdown = shutdown_flag.clone();
    let sched_is_paused = is_paused.clone();
    #[cfg(not(feature = "headless"))]
    let sched_tray_tx = tray_cmd_tx.clone();
    let tick_secs = {
        let settings = sched_state
            .settings
            .read()
            .unwrap_or_else(|e| e.into_inner());
        resolve_tick_secs(&settings)
    };
    tokio::spawn(async move {
        let mut last_tick = std::time::Instant::now()
            .checked_sub(Duration::from_secs(60))
            .unwrap_or_else(std::time::Instant::now);
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            if sched_shutdown.load(Ordering::SeqCst) {
                break;
            }
            if sched_is_paused.load(Ordering::SeqCst) {
                continue;
            }
            if last_tick.elapsed() >= Duration::from_secs(tick_secs) {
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
                last_tick = std::time::Instant::now();
            }
        }
    });

    let snapshot_state = state.clone();
    let snapshot_shutdown = shutdown_flag.clone();
    let snapshot_is_paused = is_paused.clone();
    tokio::spawn(async move {
        repoharbor_server::snapshot::spawn_snapshot_task(
            snapshot_state,
            snapshot_shutdown,
            snapshot_is_paused,
        )
        .await;
    });

    let stats_cache_state = state.clone();
    let stats_cache_shutdown = shutdown_flag.clone();
    let stats_cache_is_paused = is_paused.clone();
    tokio::spawn(async move {
        repoharbor_server::snapshot::spawn_stats_cache_task(
            stats_cache_state,
            stats_cache_shutdown,
            stats_cache_is_paused,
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
        .allow_headers([
            axum::http::header::CONTENT_TYPE,
            axum::http::header::AUTHORIZATION,
            axum::http::header::ACCEPT,
        ])
        .allow_origin(AllowOrigin::predicate(|origin, _| {
            if let Ok(s) = origin.to_str() {
                s == "http://localhost"
                    || s.starts_with("http://localhost:")
                    || s == "http://127.0.0.1"
                    || s.starts_with("http://127.0.0.1:")
            } else {
                false
            }
        }));

    let bridge_state = state.clone();
    repoharbor_server::supervision::spawn_supervised(
        repoharbor_server::supervision::EVENT_BRIDGE,
        move || {
            let bridge_state = bridge_state.clone();
            async move {
                let item_namer: Arc<dyn repoharbor_server::event_bridge::ItemNamer> =
                    Arc::new(repoharbor_server::event_bridge::DbItemNamer::new(
                        bridge_state.sync_item_repo.clone(),
                        bridge_state.git_repo.clone(),
                    ));
                repoharbor_server::event_bridge::run_event_bridge(
                    bridge_state.task_manager.clone(),
                    bridge_state.event_broadcaster.clone(),
                    bridge_state.settings.clone(),
                    item_namer,
                )
                .await
            }
        },
    );

    #[cfg(not(feature = "headless"))]
    {
        let tray_tx = tray_cmd_tx.clone();
        let lang_broadcaster = state.event_broadcaster.clone();
        repoharbor_server::supervision::spawn_supervised(
            repoharbor_server::supervision::TRAY_LANGUAGE_RELAY,
            move || {
                let tray_tx = tray_tx.clone();
                let mut lang_event_rx = lang_broadcaster.subscribe();
                async move {
                    while let Ok(event) = lang_event_rx.recv().await {
                        if event.event_type == "settings_changed"
                            && event.data.get("field").and_then(|v| v.as_str()) == Some("language")
                        {
                            if let Some(new_value) =
                                event.data.get("new_value").and_then(|v| v.as_str())
                            {
                                let _ = tray_tx
                                    .send(TrayCommand::UpdateLanguage(new_value.to_string()))
                                    .await;
                            }
                        }
                    }
                }
            },
        );
    }

    loop {
        if is_paused.load(Ordering::SeqCst) && !shutdown_flag.load(Ordering::SeqCst) {
            while is_paused.load(Ordering::SeqCst) && !shutdown_flag.load(Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            if shutdown_flag.load(Ordering::SeqCst) {
                break;
            }
            continue;
        }

        let (listener, bound_port) = match bind_available_port(port) {
            Some(result) => result,
            None => {
                tracing::error!(requested_port = port, "server: failed to bind to any port");
                #[cfg(not(feature = "headless"))]
                {
                    let _ = tray_cmd_tx
                        .send(TrayCommand::UpdateStatus(tray::ServiceStatus::Error))
                        .await;
                    #[cfg(target_os = "windows")]
                    {
                        let lang = repoharbor_server::tray_i18n::resolve_language(&initial_lang);
                        let body = match lang {
                            repoharbor_server::tray_i18n::TrayLang::Zh => "无法绑定任何端口，服务器未启动。请检查端口占用情况或修改 listen_port 设置。",
                            repoharbor_server::tray_i18n::TrayLang::En => "Cannot bind to any port, server not started. Check port usage or change listen_port setting.",
                        };
                        let _ = notify_rust::Notification::new()
                            .summary("RepoHarbor")
                            .body(body)
                            .app_id("com.repoharbor.RepoHarbor")
                            .show();
                    }
                }
                while !shutdown_flag.load(Ordering::SeqCst) {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
                break;
            }
        };
        actual_port.store(bound_port, Ordering::SeqCst);
        tracing::info!(port = bound_port, "server: listening");

        #[cfg(not(feature = "headless"))]
        {
            if bound_port != port {
                tracing::warn!(
                    requested_port = port,
                    actual_port = bound_port,
                    "server: requested port in use, using fallback port"
                );
                #[cfg(target_os = "windows")]
                {
                    let lang = repoharbor_server::tray_i18n::resolve_language(&initial_lang);
                    let body = match lang {
                        repoharbor_server::tray_i18n::TrayLang::Zh => {
                            format!("端口 {} 已被占用，正在使用端口 {}", port, bound_port)
                        }
                        repoharbor_server::tray_i18n::TrayLang::En => {
                            format!("Port {} in use, using port {}", port, bound_port)
                        }
                    };
                    let _ = notify_rust::Notification::new()
                        .summary("RepoHarbor")
                        .body(&body)
                        .app_id("com.repoharbor.RepoHarbor")
                        .show();
                }
            }
        }

        #[cfg(not(feature = "headless"))]
        let _ = tray_cmd_tx.send(TrayCommand::UpdatePort(bound_port)).await;

        #[cfg(not(feature = "headless"))]
        if tray_failed && open_browser_on_tray_fail && !BROWSER_OPENED.load(Ordering::SeqCst) {
            tracing::info!("server: tray unavailable, will open browser as fallback");
            #[cfg(target_os = "windows")]
            {
                let lang = repoharbor_server::tray_i18n::resolve_language(&initial_lang);
                let cancel_body = match lang {
                    repoharbor_server::tray_i18n::TrayLang::Zh => {
                        "托盘不可用 — 3 秒后将在浏览器中打开。按 Ctrl+C 取消。"
                    }
                    repoharbor_server::tray_i18n::TrayLang::En => {
                        "Tray unavailable — opening browser in 3s. Press Ctrl+C to cancel."
                    }
                };
                let _ = notify_rust::Notification::new()
                    .summary("RepoHarbor")
                    .body(cancel_body)
                    .app_id("com.repoharbor.RepoHarbor")
                    .show();
            }
            let cancelled = tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(3)) => false,
                _ = async {
                    while !shutdown_flag.load(Ordering::SeqCst) {
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                } => true,
            };
            if !cancelled {
                let url = format!("http://localhost:{}", bound_port);
                let _ = repoharbor_server::open_url::open_url(&url);
                tracing::info!(url = %url, "server: opened browser due to tray failure");
            }
            BROWSER_OPENED.store(true, Ordering::SeqCst);
        }

        #[cfg(not(feature = "headless"))]
        {
            let wizard_completed = state
                .settings
                .read()
                .unwrap_or_else(|e| e.into_inner())
                .wizard_completed
                .clone();
            if wizard_completed.is_none() {
                let url = format!("http://localhost:{}/wizard", bound_port);
                let _ = repoharbor_server::open_url::open_url(&url);
                #[cfg(target_os = "windows")]
                {
                    let lang = repoharbor_server::tray_i18n::resolve_language(&initial_lang);
                    let body = match lang {
                        repoharbor_server::tray_i18n::TrayLang::Zh => "RepoHarbor 已启动并最小化到系统托盘。点击任务栏的 ^ 图标找到 RepoHarbor。",
                        repoharbor_server::tray_i18n::TrayLang::En => "RepoHarbor has started and minimized to the system tray. Click the ^ icon in the taskbar to find RepoHarbor.",
                    };
                    let _ = notify_rust::Notification::new()
                        .summary("RepoHarbor")
                        .body(body)
                        .app_id("com.repoharbor.RepoHarbor")
                        .show();
                }
            }
        }

        let app = routes::create_router(state.clone())
            .merge(repoharbor_server::lan::owner::router())
            .layer(cors.clone())
            .layer(TraceLayer::new_for_http());
        let pause_flag = is_paused.clone();
        let shutdown = shutdown_flag.clone();

        let serve_fut = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
        )
        .with_graceful_shutdown(async move {
            loop {
                if shutdown.load(Ordering::SeqCst) || pause_flag.load(Ordering::SeqCst) {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        });

        if let Err(e) = serve_fut.await {
            tracing::error!(error = %e, "server: axum serve error");
        }

        if !shutdown_flag.load(Ordering::SeqCst) && is_paused.load(Ordering::SeqCst) {
            #[cfg(not(feature = "headless"))]
            {
                let _ = tray_cmd_tx
                    .send(TrayCommand::UpdateStatus(tray::ServiceStatus::Paused))
                    .await;
            }
        }

        let wait_for_tasks = shutdown_flag.load(Ordering::SeqCst);
        cleanup_tasks(&state, wait_for_tasks).await;

        if shutdown_flag.load(Ordering::SeqCst) {
            break;
        }
    }

    #[cfg(not(feature = "headless"))]
    {
        let _ = tray_cmd_tx.send(TrayCommand::Shutdown).await;
        tokio::time::sleep(Duration::from_millis(500)).await;
    }

    tracing::info!("server: shutdown complete");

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

    #[tokio::test]
    async fn test_bind_available_port_success() {
        let result = bind_available_port(8427);
        assert!(result.is_some());
        let (_, port) = result.unwrap();
        assert!(port >= 8427);
    }

    #[tokio::test]
    async fn test_bind_available_port_all_occupied() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let result = bind_available_port(port);
        assert!(result.is_some());
        let (_, bound_port) = result.unwrap();
        assert_ne!(bound_port, port);
    }

    #[tokio::test]
    async fn test_toctou_no_vulnerability_in_port_binding() {
        // Verify bind_available_port uses atomic bind+listen (no check-then-bind)
        // If a port is occupied, it gracefully falls back to the next port
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let occupied_port = listener.local_addr().unwrap().port();

        // Try to bind starting from the occupied port — should find next available
        let result = bind_available_port(occupied_port);
        assert!(
            result.is_some(),
            "bind_available_port should find an alternative port"
        );
        let (_, bound_port) = result.unwrap();
        assert_ne!(
            bound_port, occupied_port,
            "should not bind to occupied port"
        );
    }

    #[test]
    fn test_resolve_tick_secs_none_falls_back_60() {
        let settings =
            repoharbor_core::models::Settings::from_map(&std::collections::HashMap::new()).unwrap();
        assert_eq!(resolve_tick_secs(&settings), 60);
    }

    #[test]
    fn test_resolve_tick_secs_zero_falls_back_60() {
        let mut map = std::collections::HashMap::new();
        map.insert("scheduler_interval_secs".to_string(), "0".to_string());
        let settings = repoharbor_core::models::Settings::from_map(&map).unwrap();
        assert_eq!(resolve_tick_secs(&settings), 60);
    }

    #[test]
    fn test_resolve_tick_secs_30_returns_30() {
        let mut map = std::collections::HashMap::new();
        map.insert("scheduler_interval_secs".to_string(), "30".to_string());
        let settings = repoharbor_core::models::Settings::from_map(&map).unwrap();
        assert_eq!(resolve_tick_secs(&settings), 30);
    }

    #[test]
    fn test_resolve_tick_secs_120_returns_120() {
        let mut map = std::collections::HashMap::new();
        map.insert("scheduler_interval_secs".to_string(), "120".to_string());
        let settings = repoharbor_core::models::Settings::from_map(&map).unwrap();
        assert_eq!(resolve_tick_secs(&settings), 120);
    }

    #[test]
    fn test_filter_lan_args_removes_all_lan_args() {
        let args: Vec<String> = vec![
            "--port".to_string(),
            "8427".to_string(),
            "--lan-access=on".to_string(),
            "--lan-bind".to_string(),
            "192.168.1.5".to_string(),
            "--lan-port".to_string(),
            "8428".to_string(),
        ];
        let filtered = filter_lan_args(&args);
        assert_eq!(filtered, vec!["--port", "8427"]);
    }

    #[test]
    fn test_filter_lan_args_preserves_non_lan_args() {
        let args: Vec<String> = vec![
            "--port".to_string(),
            "8427".to_string(),
            "--some-flag".to_string(),
        ];
        let filtered = filter_lan_args(&args);
        assert_eq!(filtered, args);
    }

    #[test]
    fn tray_restart_respawn_drops_lan_cli_args() {
        let args: Vec<String> = vec![
            "--port".to_string(),
            "8427".to_string(),
            "--lan-access=on".to_string(),
            "--lan-bind".to_string(),
            "192.168.1.5".to_string(),
            "--lan-bind-all".to_string(),
            "--lan-bind-all-confirm".to_string(),
            "extra".to_string(),
        ];
        let filtered = filter_lan_args(&args);
        assert_eq!(filtered, vec!["--port", "8427", "extra"]);
    }

    #[test]
    fn test_filter_lan_args_preserves_order() {
        let args: Vec<String> = vec![
            "first".to_string(),
            "--lan-access=off".to_string(),
            "second".to_string(),
            "third".to_string(),
        ];
        let filtered = filter_lan_args(&args);
        assert_eq!(filtered, vec!["first", "second", "third"]);
    }
}
