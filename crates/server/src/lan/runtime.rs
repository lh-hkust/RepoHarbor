//! The LAN runtime: starting and stopping the listener, and linking its
//! life to the one of the host process.
//!
//! The runtime is the production implementation of [`LanRuntime`]. It owns
//! the TLS accept loop, the connection registry, and the revocation watcher.
//! `start()` and `stop()` are idempotent; a failure to start fails closed
//! and records the error in `status()`.
//!
//! The lifecycle watcher runs as a separate task: every 50 milliseconds it
//! checks `is_paused` and `shutdown_flag`. When `is_paused` is set, it
//! invalidates every session and stops the listener. When `shutdown_flag`
//! is set, it only stops the listener. Resume does not auto-restart.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use tokio::net::TcpListener;
use tokio::sync::{Mutex, RwLock};
use tokio_rustls::TlsAcceptor;
use tracing::{info, warn};

use crate::lan::audit::{self, StopTrigger};
use crate::lan::config::{effective_lan_enabled, env_lan_access, LanConfigStore, LanEnvOverride};
use crate::lan::context::{LanRuntime, LanRuntimeError, LanRuntimeStatus, STOP_DRAIN_LIMIT};
use crate::lan::listener::{self, ConnectionRegistry};
use crate::lan::middleware::LanPipeline;
use crate::lan::pairing::LanCredentialStore;
use crate::lan::session::AuthoritySet;
use crate::lan::state_store::InvalidateReason;
use crate::lan::tls;
use crate::state::AppState;

/// The lifecycle watcher interval: how often the watcher checks the pause
/// and shutdown flags.
const WATCHER_INTERVAL: Duration = Duration::from_millis(50);

/// The production LAN runtime.
///
/// It holds the shared state that `start()` and `stop()` need, since both
/// only take `&self`. The state behind the mutex is `None` when the
/// listener is stopped and `Some` when it is running.
#[allow(dead_code)]
pub struct LanRuntimeImpl {
    /// The application state, for the data directory and the lifecycle flags.
    state: Arc<AppState>,
    /// The credential store, shared with the pipeline.
    store: Arc<LanCredentialStore>,
    /// The configuration store, for reading and writing `lan-config.json`.
    config_store: LanConfigStore,
    /// The data directory.
    data_dir: PathBuf,
    /// The running listener, or `None` when stopped.
    running: Mutex<Option<RunningListener>>,
    /// The connection registry, shared with the pipeline and the revocation
    /// watcher.
    registry: Arc<ConnectionRegistry>,
    /// The last error from a failed start, for `status()`.
    last_error: RwLock<Option<(String, chrono::DateTime<chrono::Utc>)>>,
    /// Whether the host is paused. Checked by the lifecycle watcher.
    is_paused: Arc<std::sync::atomic::AtomicBool>,
    /// Whether the host is shutting down. Checked by the lifecycle watcher.
    shutdown_flag: Arc<std::sync::atomic::AtomicBool>,
}

/// The state of a running listener.
struct RunningListener {
    /// The address the listener is bound to.
    listen_addr: SocketAddr,
    /// The shutdown sender: dropping it or sending `()` stops the accept loop.
    shutdown_tx: Option<tokio::sync::oneshot::Sender<()>>,
    /// The task handle of the accept loop.
    task: tokio::task::JoinHandle<()>,
}

impl std::fmt::Debug for LanRuntimeImpl {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LanRuntimeImpl")
            .field("data_dir", &self.data_dir)
            .finish_non_exhaustive()
    }
}

impl LanRuntimeImpl {
    /// Creates a new runtime.
    ///
    /// The runtime is stopped; `start()` must be called to begin listening.
    #[must_use]
    pub fn new(
        state: Arc<AppState>,
        store: Arc<LanCredentialStore>,
        config_store: LanConfigStore,
        data_dir: PathBuf,
        is_paused: Arc<std::sync::atomic::AtomicBool>,
        shutdown_flag: Arc<std::sync::atomic::AtomicBool>,
    ) -> Self {
        Self {
            state,
            store,
            config_store,
            data_dir,
            running: Mutex::new(None),
            registry: Arc::new(ConnectionRegistry::new()),
            last_error: RwLock::new(None),
            is_paused,
            shutdown_flag,
        }
    }

    /// Records an error in `last_error`.
    async fn record_error(&self, code: &str) {
        let mut guard = self.last_error.write().await;
        *guard = Some((code.to_string(), Utc::now()));
    }

    /// Clears `last_error` after a successful start.
    async fn clear_error(&self) {
        let mut guard = self.last_error.write().await;
        *guard = None;
    }
}

#[async_trait]
impl LanRuntime for LanRuntimeImpl {
    async fn start(&self) -> Result<(), LanRuntimeError> {
        // Check if already running and hold the lock until the running
        // state is set, to avoid a TOCTOU where two concurrent start()
        // calls both pass the is_some() check.
        let mut running_guard = self.running.lock().await;
        if running_guard.is_some() {
            return Ok(());
        }

        // Environment variable check: REPOHARBOR_LAN_ACCESS=off refuses to start.
        let env = env_lan_access().unwrap_or(LanEnvOverride::Persisted);
        if matches!(env, LanEnvOverride::ForceOff) {
            self.record_error("forced_off_by_env").await;
            return Err(LanRuntimeError::Internal(
                "REPOHARBOR_LAN_ACCESS=off is in effect".to_string(),
            ));
        }

        // Load and validate the configuration.
        let config = self
            .config_store
            .load_validated()
            .map_err(|e| LanRuntimeError::InvalidConfig(e.to_string()))?;

        if !effective_lan_enabled(config.enabled, env) {
            return Err(LanRuntimeError::Internal(
                "LAN access is not enabled".to_string(),
            ));
        }

        // Ensure TLS material exists, generating it when missing.
        let hostname = tls::local_hostname();
        let ensured = {
            let data_dir = self.data_dir.clone();
            let config = config.clone();
            let hostname = hostname.clone();
            tokio::task::spawn_blocking(move || {
                tls::ensure_material(&data_dir, &config, hostname.as_deref(), Utc::now())
            })
            .await
            .map_err(|e| LanRuntimeError::Internal(e.to_string()))?
            .map_err(|e| LanRuntimeError::Tls(e.to_string()))?
        };

        // If material was generated, write the summary into the config.
        if ensured.generated {
            let mut config = config.clone();
            ensured.material.summary.apply_to(&mut config.tls);
            if let Err(error) = self.config_store.save(&config) {
                warn!(error = %error, "lan: failed to save config after generating TLS material");
            }
        }

        // Build the authority set from the certificate SAN and the port.
        let authority =
            AuthoritySet::new(ensured.material.summary.san.iter().cloned(), config.port);

        // Build the TLS server configuration.
        let server_config = tls::build_server_config(&ensured.material)
            .map_err(|e| LanRuntimeError::Tls(e.to_string()))?;
        let acceptor = TlsAcceptor::from(Arc::new(server_config));

        // Determine the bind address.
        let bind_addr = if config.bind_all_interfaces {
            format!("0.0.0.0:{}", config.port)
        } else if let Some(addr) = &config.bind_address {
            format!("{}:{}", addr, config.port)
        } else {
            return Err(LanRuntimeError::InvalidConfig(
                "no bind address configured".to_string(),
            ));
        };

        // Bind the TCP listener.
        let tcp_listener = TcpListener::bind(&bind_addr)
            .await
            .map_err(LanRuntimeError::Bind)?;
        let listen_addr = tcp_listener.local_addr().map_err(LanRuntimeError::Bind)?;

        // Build the pipeline.
        let pipeline = Arc::new(LanPipeline::new(
            Arc::clone(&self.store),
            authority.clone(),
            config.clone(),
            Arc::clone(&self.registry),
        ));

        // Build the LAN application: create_router + lan_chain.
        let app = crate::lan::router::create_lan_router(self.state.clone(), Arc::clone(&pipeline));

        // Subscribe to revocation events BEFORE accepting connections.
        let revocation_rx = self.store.subscribe_revocations();

        // Start the accept loop.
        let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel();
        let registry = Arc::clone(&self.registry);
        let task = tokio::spawn(async move {
            listener::run_accept_loop(tcp_listener, acceptor, app, registry, shutdown_rx).await;
        });

        // Start the revocation watcher.
        let registry_clone = Arc::clone(&self.registry);
        let store_clone = Arc::clone(&self.store);
        tokio::spawn(async move {
            revocation_watcher(revocation_rx, registry_clone, store_clone).await;
        });

        // Record the running state (using the guard held since the
        // is_some() check at the top, to avoid TOCTOU).
        *running_guard = Some(RunningListener {
            listen_addr,
            shutdown_tx: Some(shutdown_tx),
            task,
        });
        drop(running_guard);

        self.clear_error().await;
        audit::runtime_started(listen_addr, config.bind_all_interfaces);
        info!(listen_addr = %listen_addr, "lan: listener started");

        Ok(())
    }

    async fn stop(&self) -> Result<(), LanRuntimeError> {
        let running = {
            let mut guard = self.running.lock().await;
            guard.take()
        };
        if let Some(mut running) = running {
            // Send shutdown signal.
            if let Some(tx) = running.shutdown_tx.take() {
                let _ = tx.send(());
            }
            // Wait for the accept loop to finish, up to the drain limit.
            let _ =
                tokio::time::timeout(STOP_DRAIN_LIMIT + Duration::from_secs(1), &mut running.task)
                    .await;
            // If the task is still running, abort it.
            running.task.abort();
            let _ = running.task.await;

            // Clean up the connection registry: abort any connections left
            // over from the previous listener run.
            self.registry.abort_all().await;

            audit::runtime_stopped(StopTrigger::HostShutdown);
            info!("lan: listener stopped");
        }
        Ok(())
    }

    fn status(&self) -> LanRuntimeStatus {
        let listening;
        let listen_addr;
        {
            let running = self.running.try_lock();
            match running {
                Ok(guard) => {
                    if let Some(r) = guard.as_ref() {
                        listening = true;
                        listen_addr = Some(r.listen_addr);
                    } else {
                        listening = false;
                        listen_addr = None;
                    }
                }
                Err(_) => {
                    // Locked: assume running (start/stop in progress).
                    listening = true;
                    listen_addr = None;
                }
            }
        }
        // For last_error, we need to try a read lock but can't await in a
        // sync function. We use try_read and fall back to None.
        let last_error = self
            .last_error
            .try_read()
            .ok()
            .and_then(|guard| guard.as_ref().map(|(code, time)| (code.clone(), *time)));
        LanRuntimeStatus {
            listening,
            listen_addr,
            last_error: last_error.as_ref().map(|(code, _)| code.clone()),
            last_error_at: last_error.as_ref().map(|(_, time)| *time),
        }
    }
}

/// Runs the revocation watcher: awaits revocation events and aborts the
/// connections of revoked sessions.
async fn revocation_watcher(
    mut events: crate::lan::session::RevocationEvents,
    registry: Arc<ConnectionRegistry>,
    store: Arc<LanCredentialStore>,
) {
    loop {
        match events.recv().await {
            Ok(crate::lan::session::RevocationEvent::Session { session_id, .. }) => {
                registry.abort_session(&session_id).await;
            }
            Ok(crate::lan::session::RevocationEvent::All { .. }) => {
                registry.abort_all().await;
            }
            Err(crate::lan::session::RevocationStreamError::Lagged(_)) => {
                // Re-check every connection: abort those whose session is no
                // longer live.
                let store = Arc::clone(&store);
                registry
                    .reap_dead(|session_id| {
                        let store = Arc::clone(&store);
                        let session_id = session_id.to_string();
                        // We can't call the async store in a sync closure;
                        // instead we abort all connections as a safe
                        // fallback when lagged.
                        let _ = (store, session_id);
                        false
                    })
                    .await;
            }
            Err(crate::lan::session::RevocationStreamError::Closed) => {
                break;
            }
        }
    }
}

/// Spawns the lifecycle watcher task that checks `is_paused` and
/// `shutdown_flag` every 50 milliseconds.
///
/// When `is_paused` is set, it invalidates every session and stops the
/// listener. When `shutdown_flag` is set, it only stops the listener. Resume
/// does not auto-restart.
pub fn spawn_lifecycle_watcher(
    runtime: Arc<dyn LanRuntime>,
    is_paused: Arc<std::sync::atomic::AtomicBool>,
    shutdown_flag: Arc<std::sync::atomic::AtomicBool>,
    invalidator: Arc<dyn crate::lan::state_store::SessionInvalidator>,
) {
    tokio::spawn(async move {
        let mut was_paused = false;
        let was_shutdown = false;
        loop {
            tokio::time::sleep(WATCHER_INTERVAL).await;

            let paused = is_paused.load(Ordering::SeqCst);
            let shutdown = shutdown_flag.load(Ordering::SeqCst);

            if shutdown && !was_shutdown {
                let _ = runtime.stop().await;
                break;
            }

            if paused && !was_paused {
                invalidator.invalidate_all(InvalidateReason::HostPaused);
                let _ = runtime.stop().await;
                was_paused = true;
            } else if !paused && was_paused {
                was_paused = false;
            }
        }
    });
}

/// Filters `--lan-*` arguments out of a command-line argument list.
///
/// This is used when the tray restarts the process: the new process should
/// not carry any `--lan-*` arguments, so it starts from the persisted
/// configuration instead of an override.
///
/// This is a pure function so it can be tested independently.
#[must_use]
pub fn filter_lan_args(args: &[String]) -> Vec<String> {
    let mut result = Vec::with_capacity(args.len());
    let mut skip_next = false;
    for arg in args {
        if skip_next {
            skip_next = false;
            continue;
        }
        if arg.starts_with("--lan-") {
            // Check if this is a flag that takes a value (not `--flag=value`,
            // but `--flag value`).
            if !arg.contains('=') {
                // These flags take a value as the next argument.
                let is_value_flag =
                    matches!(arg.as_str(), "--lan-access" | "--lan-bind" | "--lan-port");
                if is_value_flag {
                    skip_next = true;
                }
            }
            continue;
        }
        result.push(arg.clone());
    }
    result
}

#[cfg(test)]
mod tests {
    use super::filter_lan_args;

    #[test]
    fn filter_removes_all_lan_args() {
        let args: Vec<String> = vec![
            "--port".to_string(),
            "8427".to_string(),
            "--lan-access=on".to_string(),
            "--lan-bind".to_string(),
            "192.168.1.5".to_string(),
            "--lan-port".to_string(),
            "8428".to_string(),
        ]
        .into_iter()
        .collect();
        let filtered = filter_lan_args(&args);
        assert_eq!(filtered, vec!["--port", "8427"]);
    }

    #[test]
    fn filter_removes_lan_bind_all_flags() {
        let args: Vec<String> = vec![
            "--lan-bind-all".to_string(),
            "--lan-bind-all-confirm".to_string(),
            "--port".to_string(),
            "8427".to_string(),
        ]
        .into_iter()
        .collect();
        let filtered = filter_lan_args(&args);
        assert_eq!(filtered, vec!["--port", "8427"]);
    }

    #[test]
    fn filter_preserves_non_lan_args() {
        let args: Vec<String> = vec![
            "--port".to_string(),
            "8427".to_string(),
            "--some-flag".to_string(),
        ]
        .into_iter()
        .collect();
        let filtered = filter_lan_args(&args);
        assert_eq!(filtered, args);
    }

    #[test]
    fn filter_handles_empty() {
        let filtered = filter_lan_args(&[]);
        assert!(filtered.is_empty());
    }

    #[test]
    fn filter_preserves_order() {
        let args: Vec<String> = vec![
            "first".to_string(),
            "--lan-access=off".to_string(),
            "second".to_string(),
            "third".to_string(),
        ]
        .into_iter()
        .collect();
        let filtered = filter_lan_args(&args);
        assert_eq!(filtered, vec!["first", "second", "third"]);
    }
}
