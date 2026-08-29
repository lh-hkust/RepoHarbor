### Task 4: Modify main.rs for Full Integration

**Files:**
- Modify: `crates/server/src/main.rs` (currently 37 lines, full rewrite)

**Interfaces:**
- Consumes: `spawn_tray_thread()`, `TrayCommand`, `TrayAction`, `ServiceStatus`, `shutdown_signal()` from Tasks 2-3
- Produces: Modified `main()` with tray, graceful shutdown, and task wait

- [ ] **Step 1: Rewrite main.rs**

Replace the entire content of `crates/server/src/main.rs`:

```rust
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use repoharbor_server::tray::{self, TrayAction, TrayCommand};
use repoharbor_server::{state::AppState, routes};
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env()
            .add_directive("repoharbor_server=debug".parse()?)
            .add_directive("tower_http=debug".parse()?))
        .init();

    let port: u16 = std::env::args().position(|a| a == "--port")
        .and_then(|i| std::env::args().nth(i + 1))
        .and_then(|s| s.parse().ok()).unwrap_or(8080);

    let state = Arc::new(AppState::new().await?);
    let shutdown_flag = Arc::new(AtomicBool::new(false));

    repoharbor_server::scheduler_loop::cleanup_orphaned_tasks(&state).await;

    let icon_dir = std::env::current_exe()?
        .parent()
        .ok_or("Cannot determine exe directory")?
        .to_path_buf();

    let (tray_cmd_tx, mut tray_action_rx) = match tray::spawn_tray_thread(&icon_dir) {
        Ok(result) => result,
        Err(e) => {
            tracing::warn!("Failed to spawn tray icon: {}. Running without tray.", e);
            let (cmd_tx, _) = tokio::sync::mpsc::channel::<TrayCommand>(1);
            let (_, action_rx) = tokio::sync::mpsc::channel::<TrayAction>(1);
            (cmd_tx, action_rx)
        }
    };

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
                    let _ = std::process::Command::new(
                        std::env::current_exe().unwrap()
                    ).spawn();
                }
            }
        }
    });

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
            let running = sched_state.task_manager.running_count().await;
            let status = if running > 0 {
                tray::ServiceStatus::Syncing
            } else {
                tray::ServiceStatus::Idle
            };
            let _ = sched_tray_tx.send(TrayCommand::UpdateStatus(status)).await;
        }
    });

    let app = routes::create_router(state.clone())
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http());
    let addr = format!("0.0.0.0:{}", port);
    tracing::info!("listening on {}", addr);
    let listener = tokio::net::TcpListener::bind(&addr).await?;

    axum::serve(listener, app)
        .with_graceful_shutdown(tray::shutdown_signal(shutdown_flag.clone()))
        .await?;

    let task_mgr = state.task_manager.clone();
    let _ = tokio::time::timeout(
        Duration::from_secs(30),
        async {
            while task_mgr.running_count().await > 0 {
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        },
    ).await;

    let _ = tray_cmd_tx.send(TrayCommand::Shutdown).await;
    tokio::time::sleep(Duration::from_millis(500)).await;

    Ok(())
}
```

- [ ] **Step 2: Verify compilation**

Run: `cargo check -p repoharbor-server`
Expected: PASS (no errors)

- [ ] **Step 3: Run all tests**

Run: `cargo test`
Expected: All tests pass (174+ tests)

- [ ] **Step 4: Release build**

Run: `cargo build --release -p repoharbor-server`
Expected: PASS (produces `target/release/repoharbor-server.exe`)

- [ ] **Step 5: Commit**

```bash
git add crates/server/src/main.rs
git commit -m "feat: integrate tray icon, graceful shutdown, and task wait in main"
```
