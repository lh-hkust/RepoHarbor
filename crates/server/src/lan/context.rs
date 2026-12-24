//! The process-wide LAN context.
//!
//! The LAN runtime, the session invalidator and the two LAN stores are
//! injected through this one singleton instead of `AppState`. Nothing in
//! `state.rs` changes, and the existing call sites of `AppState::new` are not
//! touched.
//!
//! Because [`get`] can return `None` at any call site, every consumer has to
//! handle "not installed" and treat it like "sealed": the owner endpoints
//! answer `503 lan_unavailable` and the LAN runtime never starts. This is
//! the fail-closed rule of D9, and it is what keeps the local control plane
//! on `8427` working with or without LAN access.
//!
//! Who does what:
//!
//! - Task T2.3 implements [`LanRuntime`] in `lan/runtime.rs` and calls
//!   [`install`] once in `main.rs`, before the outer loop and before any
//!   control-plane request can arrive.
//! - Task T2.2 implements [`SessionInvalidator`] on the session store.
//! - Task T2.4 serves the owner endpoints in `lan/owner.rs` and the LAN
//!   hooks in the settings handlers; it calls [`LanContext::seal`] from the
//!   factory-reset hook.
//!
//! The signatures in this file are final. The later tasks consume them as
//! they are.

use std::fmt;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::lan::config::LanConfigStore;
use crate::lan::state_store::{LanStateStore, SessionInvalidator};

/// Longest time [`LanRuntime::stop`] may spend draining connections before
/// it closes the rest.
///
/// An old process has to release port `8428` before a `restart` spawns its
/// successor (D11), so draining never runs longer than this.
pub const STOP_DRAIN_LIMIT: std::time::Duration = std::time::Duration::from_secs(2);

/// Why the LAN runtime could not start or stop.
///
/// A failed [`LanRuntime::start`] fails closed: the listener stays off, the
/// local control plane is not affected, `enabled` keeps its stored value,
/// and the reason is reported through [`LanRuntimeStatus::last_error`].
#[derive(Debug)]
pub enum LanRuntimeError {
    /// The listener could not be bound to the configured address and port.
    /// A port that is already in use lands here and is never resolved by
    /// moving to another port (INV-LAN-03); so does an address that no
    /// longer exists on this machine, which is how the "bind address is a
    /// local address" rule is enforced.
    Bind(std::io::Error),
    /// The server certificate cannot serve the configured authority: the
    /// material is missing, invalid or expired, or its SAN does not cover
    /// the authority. The string carries the reason.
    Tls(String),
    /// The LAN configuration violates a rule. The string carries the rule.
    InvalidConfig(String),
    /// The runtime could not complete the operation for a reason of its
    /// own. The string describes it.
    Internal(String),
}

impl LanRuntimeError {
    /// The stable snake_case code of this error, for logs and for the owner
    /// panel, which maps it to an HTTP status.
    ///
    /// `port_in_use` is reported only when the bind failed because the port
    /// is taken (INV-LAN-03). Every other bind failure, an address that no
    /// longer exists included, is `bind_failed`. The certificate codes are
    /// not told apart here: `cert_unusable` is the only one this method
    /// reports, and task T2.3 records the finer one — `cert_missing`,
    /// `cert_expired` or `cert_san_mismatch` — in
    /// [`LanRuntimeStatus::last_error`].
    pub fn code(&self) -> &'static str {
        match self {
            Self::Bind(error) if error.kind() == std::io::ErrorKind::AddrInUse => "port_in_use",
            Self::Bind(_) => "bind_failed",
            Self::Tls(_) => "cert_unusable",
            Self::InvalidConfig(_) => "invalid_lan_config",
            Self::Internal(_) => "internal",
        }
    }
}

impl fmt::Display for LanRuntimeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Bind(error) => write!(f, "failed to bind the LAN listener: {error}"),
            Self::Tls(reason) => write!(f, "LAN server certificate unusable: {reason}"),
            Self::InvalidConfig(reason) => write!(f, "invalid LAN configuration: {reason}"),
            Self::Internal(reason) => write!(f, "LAN runtime failure: {reason}"),
        }
    }
}

impl std::error::Error for LanRuntimeError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Bind(error) => Some(error),
            Self::Tls(_) | Self::InvalidConfig(_) | Self::Internal(_) => None,
        }
    }
}

/// What [`LanRuntime::status`] reports about the listener.
///
/// The owner panel builds `GET /api/lan/status` from this together with the
/// stored configuration.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct LanRuntimeStatus {
    /// Whether the listener is accepting connections right now.
    pub listening: bool,

    /// The address and port the listener is bound to while it listens. It is
    /// the wildcard address when every interface is bound. `None` while
    /// nothing listens.
    pub listen_addr: Option<SocketAddr>,

    /// Error code of the most recent failed [`LanRuntime::start`], for
    /// example `port_in_use` or `cert_expired`. `None` until a start fails,
    /// and again after the next successful start.
    pub last_error: Option<String>,

    /// When `last_error` was recorded.
    pub last_error_at: Option<DateTime<Utc>>,
}

/// Starts and stops the LAN listener.
///
/// Both operations are idempotent: starting a running listener and stopping
/// a stopped one both succeed and change nothing.
///
/// Task T2.3 provides the production implementation in `lan/runtime.rs`.
/// Tests install a context with any implementation they need, so the trait
/// is object-safe and takes nothing but `&self`.
#[async_trait]
pub trait LanRuntime: Send + Sync {
    /// Starts the listener as the stored configuration says.
    ///
    /// Every condition that would make LAN access unsafe or impossible is a
    /// failure: the port is in use, the certificate is missing, expired or
    /// does not cover the authority, or the configuration is illegal. On a
    /// failure the runtime records the reason in
    /// [`LanRuntimeStatus::last_error`], stays stopped and returns the
    /// error. The local control plane is never affected.
    async fn start(&self) -> Result<(), LanRuntimeError>;

    /// Stops the listener and closes every connection.
    ///
    /// The implementation stops accepting, asks the open connections to
    /// finish, waits at most [`STOP_DRAIN_LIMIT`] and then closes whatever
    /// is left. A stop therefore always returns, within about two seconds.
    ///
    /// Stopping does not invalidate any session. The caller decides, by
    /// trigger: a host pause, disabling LAN access and a factory reset
    /// invalidate all sessions first, while a `restart` and a normal exit
    /// keep them for the next process.
    async fn stop(&self) -> Result<(), LanRuntimeError>;

    /// The current state of the listener.
    fn status(&self) -> LanRuntimeStatus;
}

/// Everything the LAN feature needs in one process.
///
/// A context is built with [`LanContext::new`] and published with
/// [`install`]; consumers get it with [`get`]. The fields are public so that
/// the later tasks can use them directly:
///
/// - [`store`](LanContext::store) holds the pairing and session records,
///   defined by task T2.2.
/// - [`config`](LanContext::config) reads and writes `lan-config.json`.
/// - [`runtime`](LanContext::runtime) starts and stops the listener
///   (implemented by task T2.3).
/// - [`invalidator`](LanContext::invalidator) invalidates every session
///   (implemented by task T2.2).
pub struct LanContext {
    /// The LAN state store, `<data_dir>/lan-state.json`.
    pub store: LanStateStore,

    /// The LAN configuration store, `<data_dir>/lan-config.json`.
    pub config: LanConfigStore,

    /// Invalidates every LAN session.
    pub invalidator: Arc<dyn SessionInvalidator>,

    /// Starts and stops the LAN listener.
    pub runtime: Arc<dyn LanRuntime>,

    /// The data directory that holds the LAN configuration, state and
    /// certificate material.
    pub data_dir: PathBuf,

    /// The LAN listener port at installation: a snapshot of the port in the
    /// configuration the context was built from. It does not change
    /// afterwards. While the listener runs, `runtime.status().listen_addr`
    /// is the authority on the port that is actually bound, and
    /// `config.load()` on the port in the stored configuration. It is never
    /// the port of the local control plane.
    pub listen_port: u16,

    /// Set once by [`seal`](LanContext::seal) and never cleared.
    sealed: AtomicBool,
}

impl fmt::Debug for LanContext {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // The two trait objects are named by their role only: no
        // implementation detail of theirs belongs in a log line.
        f.debug_struct("LanContext")
            .field("data_dir", &self.data_dir)
            .field("listen_port", &self.listen_port)
            .field("sealed", &self.is_sealed())
            .field("config_path", &self.config.path())
            .field("state_path", &self.store.path())
            .finish_non_exhaustive()
    }
}

impl LanContext {
    /// Builds a context for `data_dir`.
    ///
    /// `listen_port` is the port the configuration gives the LAN listener
    /// after validation. `invalidator` and `runtime` are the implementations
    /// of the two traits; both have to exist when the context is built,
    /// which is why the installation happens only after tasks T2.2 and T2.3
    /// have produced theirs.
    pub fn new(
        data_dir: PathBuf,
        listen_port: u16,
        invalidator: Arc<dyn SessionInvalidator>,
        runtime: Arc<dyn LanRuntime>,
    ) -> Self {
        Self {
            store: LanStateStore::new(data_dir.clone()),
            config: LanConfigStore::new(data_dir.clone()),
            invalidator,
            runtime,
            data_dir,
            listen_port,
            sealed: AtomicBool::new(false),
        }
    }

    /// Seals the context, permanently.
    ///
    /// After a seal every owner endpoint, read-only ones included, answers
    /// `503 lan_unavailable`, and the LAN runtime must not start. Task T2.4
    /// calls this from the factory-reset hook before it removes the LAN
    /// material.
    ///
    /// There is no way to unseal. A sealed process stays sealed until it
    /// exits; only a new process starts unsealed.
    pub fn seal(&self) {
        self.sealed.store(true, Ordering::Release);
    }

    /// Whether [`seal`](LanContext::seal) was called on this context.
    pub fn is_sealed(&self) -> bool {
        self.sealed.load(Ordering::Acquire)
    }
}

/// Why a context could not be installed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContextError {
    /// A context is already installed in this process. The installed
    /// context is unchanged; the one passed to [`install`] is dropped.
    AlreadyInstalled,
}

impl fmt::Display for ContextError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::AlreadyInstalled => write!(f, "LAN context is already installed"),
        }
    }
}

impl std::error::Error for ContextError {}

static LAN_CONTEXT: OnceLock<LanContext> = OnceLock::new();

/// Publishes `context` as the LAN context of this process.
///
/// Succeeds at most once per process. A second call fails with
/// [`ContextError::AlreadyInstalled`] and leaves the first context in place,
/// so a context can never be replaced behind the back of code that already
/// uses it.
///
/// Task T2.3 makes this call in `main.rs`, before the outer loop and before
/// any control-plane request can arrive. A failure to install means no LAN
/// access in this process and nothing else: `8427` is not affected.
pub fn install(context: LanContext) -> Result<(), ContextError> {
    LAN_CONTEXT
        .set(context)
        .map_err(|_| ContextError::AlreadyInstalled)
}

/// The LAN context of this process, or `None` when none is installed.
///
/// `None` is a normal outcome and has to be handled like a sealed context:
/// the owner endpoints answer `503 lan_unavailable` and the LAN runtime does
/// not start.
pub fn get() -> Option<&'static LanContext> {
    LAN_CONTEXT.get()
}
