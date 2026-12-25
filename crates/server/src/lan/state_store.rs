//! Atomic JSON persistence for the LAN feature, and the hook that
//! invalidates every LAN session.
//!
//! LAN state lives in `<data_dir>/lan-state.json`, outside the main database
//! and without a migration of that database, so a LAN failure can never stop
//! the process from serving `8427`. A write first goes to a temporary file in
//! the same directory and then replaces the target with a rename: a reader
//! sees either the previous content or the new one, never a half-written
//! file. A read that finds the file missing yields the type's default; a file
//! that exists but cannot be parsed is an error, and callers fail closed on
//! it (INV-LAN-31).
//!
//! The store is generic on purpose. The records kept in the file — invite
//! digests, `poll_token` hashes, pending approvals and session hashes — are
//! defined by task T2.2, which reads and writes them through this API. Task
//! T2.1 exercises certificate rotation against a fake [`SessionInvalidator`].
//!
//! No file written here holds plaintext credentials: the caller stores only
//! digests and hashes (INV-LAN-09), and nothing in this module ever logs file
//! contents.

use std::fmt;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::Serialize;

/// File name of the LAN state inside the data directory.
pub const LAN_STATE_FILE: &str = "lan-state.json";

/// Mode of a file replaced by [`atomic_write_json`]: readable and writable by
/// its owner only. Windows has no equivalent in `std`, so the file keeps the
/// directory's inherited ACL there (task T2.1 tightens the private key with
/// an explicit ACL).
#[cfg(unix)]
const FILE_MODE: u32 = 0o600;

/// Separates temporary file names of concurrent writers in this process.
static TEMP_FILE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// How many times a file operation is retried while it fails with an error
/// that names a transient lock. Antivirus software and the search indexer
/// of Windows open a freshly written file for a moment; an open or a
/// rename that hits that moment fails with a sharing violation or access
/// denied, and succeeds a few milliseconds later.
const LOCK_RETRIES: usize = 5;

/// How long to wait between the retries of a locked file operation.
const LOCK_RETRY_WAIT: Duration = Duration::from_millis(25);

/// Whether `error` names a transient lock on a file, held for a moment by
/// antivirus software or the search indexer.
///
/// Windows reports a lock as `ERROR_SHARING_VIOLATION` (32), which std
/// does not map to an [`ErrorKind`], or as `ERROR_ACCESS_DENIED` (5),
/// which maps to [`ErrorKind::PermissionDenied`]. Access denied is not
/// always a lock, but on these store paths it is: the file belongs to this
/// process and was written by it a moment ago.
fn is_transient_lock(error: &std::io::Error) -> bool {
    error.kind() == ErrorKind::PermissionDenied || error.raw_os_error() == Some(32)
}

/// Runs `op` and retries it while it fails with a transient lock error.
///
/// Every other error is returned at once. Retrying keeps the store correct
/// on a machine whose protection software looks at the state file at the
/// wrong moment, without hiding a real failure: the last error is returned
/// when the retries are exhausted.
fn retry_while_locked<T>(mut op: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    let mut attempt = 0;
    loop {
        match op() {
            Ok(value) => return Ok(value),
            Err(error) => {
                if attempt + 1 >= LOCK_RETRIES || !is_transient_lock(&error) {
                    return Err(error);
                }
                attempt += 1;
                std::thread::sleep(LOCK_RETRY_WAIT);
            }
        }
    }
}

/// Why a LAN state file could not be read or replaced.
///
/// Every variant means the same thing to a caller: fail closed, keep the LAN
/// listener off and leave `8427` alone. A missing file is not an error; it
/// reads as the default value.
#[derive(Debug)]
pub enum LanStateStoreError {
    /// The value could not be turned into JSON.
    Serialize(serde_json::Error),
    /// Creating, writing, syncing, renaming or tightening the file failed.
    Io(std::io::Error),
    /// The file exists but its content is not a valid value of the requested
    /// type. Callers must not fall back to a default: the content is
    /// unreadable, not empty.
    Corrupt(serde_json::Error),
    /// The target path has no file name, so no temporary sibling exists.
    InvalidPath(PathBuf),
}

impl fmt::Display for LanStateStoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Serialize(error) => write!(f, "failed to serialize LAN state: {error}"),
            Self::Io(error) => write!(f, "failed to read or replace LAN state file: {error}"),
            Self::Corrupt(error) => {
                write!(f, "LAN state file exists but cannot be parsed: {error}")
            }
            Self::InvalidPath(path) => {
                write!(f, "LAN state path has no file name: {}", path.display())
            }
        }
    }
}

impl std::error::Error for LanStateStoreError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Serialize(error) | Self::Corrupt(error) => Some(error),
            Self::Io(error) => Some(error),
            Self::InvalidPath(_) => None,
        }
    }
}

/// Replaces `path` with the pretty-printed JSON of `value`, atomically.
///
/// The content is serialized first, so an unserializable value never touches
/// the file system. The payload then goes to a hidden temporary file next to
/// `path`, is synced, and replaces `path` with a rename. On POSIX the target
/// ends up with mode `0600`.
///
/// An open or a rename that fails because antivirus software or the search
/// indexer holds a lock for a moment is retried briefly; the whole write is
/// small enough that the scan of it is over within the retries.
///
/// Any failure leaves `path` as it was and removes the temporary file; the
/// error is returned and the caller fails closed.
pub fn atomic_write_json<T: Serialize + ?Sized>(
    path: &Path,
    value: &T,
) -> Result<(), LanStateStoreError> {
    let mut payload = serde_json::to_string_pretty(value).map_err(LanStateStoreError::Serialize)?;
    payload.push('\n');

    let file_name = path
        .file_name()
        .ok_or_else(|| LanStateStoreError::InvalidPath(path.to_path_buf()))?;
    let directory = match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.to_path_buf(),
        _ => PathBuf::from("."),
    };
    let sequence = TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let temp_path = directory.join(format!(
        ".{}.tmp-{}-{sequence}",
        file_name.to_string_lossy(),
        std::process::id()
    ));

    let write = || -> std::io::Result<()> {
        std::fs::create_dir_all(&directory)?;
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(FILE_MODE);
        }
        // A protection tool may hold a lock on the moment the temporary
        // file appears or the rename lands; both are retried.
        let mut file = retry_while_locked(|| options.open(&temp_path))?;
        file.write_all(payload.as_bytes())?;
        file.sync_all()?;
        drop(file);
        // The temporary file is restricted from the moment it exists. This
        // restores the exact mode, which the umask may have narrowed further,
        // before the rename: a failure here leaves the target untouched.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&temp_path, std::fs::Permissions::from_mode(FILE_MODE))?;
        }
        retry_while_locked(|| std::fs::rename(&temp_path, path))
    };
    if let Err(error) = write() {
        if let Err(cleanup_error) = std::fs::remove_file(&temp_path) {
            if cleanup_error.kind() != ErrorKind::NotFound {
                tracing::warn!(
                    error = %cleanup_error,
                    "lan: failed to remove temporary state file after a failed write"
                );
            }
        }
        return Err(LanStateStoreError::Io(error));
    }
    Ok(())
}

/// Reads `path` and deserializes it as `T`.
///
/// A missing file yields `T::default()`, which is how a data directory that
/// has never held LAN state reads. Every other condition is an error:
/// unreadable file, invalid JSON, or JSON that does not fit `T`.
pub fn read_json_or_default<T: DeserializeOwned + Default>(
    path: &Path,
) -> Result<T, LanStateStoreError> {
    match retry_while_locked(|| std::fs::read_to_string(path)) {
        Ok(text) => serde_json::from_str(&text).map_err(LanStateStoreError::Corrupt),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(T::default()),
        Err(error) => Err(LanStateStoreError::Io(error)),
    }
}

/// Read and write access to `<data_dir>/lan-state.json`.
///
/// The store holds no state in memory: every [`LanStateStore::load`] reads
/// the file and every [`LanStateStore::save`] replaces it. A caller that
/// updates a record therefore has to serialize its own read-modify-write
/// sequence; two overlapping saves are each atomic, and the later rename
/// wins.
#[derive(Debug, Clone)]
pub struct LanStateStore {
    path: PathBuf,
}

impl LanStateStore {
    /// Creates a store for the LAN state file inside `data_dir`.
    ///
    /// Nothing is read or created until the first [`LanStateStore::load`] or
    /// [`LanStateStore::save`].
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        Self {
            path: data_dir.into().join(LAN_STATE_FILE),
        }
    }

    /// The file this store reads and writes.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Replaces the LAN state with `value`, atomically.
    ///
    /// Returns an error and leaves the previous content in place when the
    /// value cannot be serialized or the file cannot be replaced.
    pub fn save<T: Serialize + ?Sized>(&self, value: &T) -> Result<(), LanStateStoreError> {
        atomic_write_json(&self.path, value)
    }

    /// Reads the LAN state as `T`.
    ///
    /// A missing file yields `T::default()`. A file that exists but cannot be
    /// parsed as `T` is an error; the caller fails closed and must not treat
    /// it as empty state.
    pub fn load<T: DeserializeOwned + Default>(&self) -> Result<T, LanStateStoreError> {
        read_json_or_default(&self.path)
    }

    /// Deletes the LAN state file. A file that is already absent is not an
    /// error.
    ///
    /// The factory-reset hook of task T2.4 uses this to remove the pairing
    /// and session records together with the rest of the LAN material.
    pub fn remove(&self) -> Result<(), LanStateStoreError> {
        match retry_while_locked(|| std::fs::remove_file(&self.path)) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
            Err(error) => Err(LanStateStoreError::Io(error)),
        }
    }
}

/// Why every LAN session is invalidated.
///
/// These are the triggers of INV-LAN-17, and the only ones. A process start
/// and a `restart` are deliberately absent: sessions survive them until
/// their absolute expiry.
///
/// [`code`](InvalidateReason::code) is the stable snake_case name that audit
/// logs and the `stopped_by` field of `GET /api/lan/status` carry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum InvalidateReason {
    /// The authority set changed: the bind address or the port differs from
    /// the one the sessions were issued for.
    AuthorityChanged,
    /// The server certificate was rotated or reissued.
    ServerCertificateRotated,
    /// LAN access was disabled, by the owner or by `--lan-access=off`.
    LanDisabled,
    /// Factory reset was run.
    FactoryReset,
    /// The host was paused.
    HostPaused,
    /// The owner revoked all sessions.
    OwnerRevokeAll,
}

impl InvalidateReason {
    /// The stable snake_case name of this reason.
    pub fn code(self) -> &'static str {
        match self {
            Self::AuthorityChanged => "authority_changed",
            Self::ServerCertificateRotated => "server_certificate_rotated",
            Self::LanDisabled => "lan_disabled",
            Self::FactoryReset => "factory_reset",
            Self::HostPaused => "host_pause",
            Self::OwnerRevokeAll => "owner_revoke_all",
        }
    }
}

impl fmt::Display for InvalidateReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())
    }
}

/// Invalidates every LAN session of this process.
///
/// After [`invalidate_all`](SessionInvalidator::invalidate_all) returns, the
/// next request of every session is rejected with `401`, and the sessions
/// stay invalid across a restart because their hashes are gone from
/// `lan-state.json`.
///
/// Task T2.2 provides the production implementation, backed by the session
/// records in the LAN state store. Task T2.1 tests certificate rotation with
/// a fake implementation. The LAN runtime (task T2.3) reacts to the
/// invalidation by aborting the connections of the invalidated sessions.
pub trait SessionInvalidator: Send + Sync {
    /// Invalidates all sessions and records `reason` in the audit log.
    ///
    /// Implementations must not log invite codes, `poll_token` values,
    /// session tokens or any other secret while doing so.
    fn invalidate_all(&self, reason: InvalidateReason);
}
