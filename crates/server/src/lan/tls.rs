//! TLS material for the LAN listener: a private CA, the server certificate,
//! the fingerprint the owner checks out of band, and the SAN coverage that
//! fails closed.
//!
//! # Layout
//!
//! Everything lives in `<data_dir>/lan-tls`, which [`material_dir`] resolves
//! through [`LanTlsConfig::material_dir`]. The directory is fixed: a factory
//! reset removes exactly this one, so nothing here reads or writes any other.
//!
//! | File | Content | Access |
//! |---|---|---|
//! | [`CA_CERT_FILE`] | the certificate of the private CA | owner |
//! | [`CA_KEY_FILE`] | the private key of the CA | owner only |
//! | [`SERVER_CERT_FILE`] | the server certificate | owner |
//! | [`SERVER_KEY_FILE`] | the private key of the server certificate | owner only |
//!
//! The CA is never the CA of the operating system and is never installed into
//! it: devices trust it through the download of the local control plane, and
//! the owner compares the SHA-256 fingerprint of the server certificate out
//! of band.
//!
//! # Missing material versus invalid material
//!
//! The two are told apart, because the owner recovers from them differently:
//!
//! - **Missing**: a file of the serving set ([`CA_CERT_FILE`],
//!   [`SERVER_CERT_FILE`], [`SERVER_KEY_FILE`]) does not exist. Every loader
//!   and every check fails closed with `cert_missing`; [`ensure_material`] is
//!   the only path that generates the material, and only in this case.
//! - **Invalid**: the files exist but cannot be used. They do not parse, the
//!   certificate is expired or not yet valid, the SAN does not cover the
//!   authority, the private key belongs to another certificate, or the CA did
//!   not sign it. Nothing replaces them automatically: the codes
//!   `cert_expired`, `cert_san_mismatch` and `cert_invalid` tell the owner to
//!   resign through [`resign_material`].
//!
//! # Who writes the configuration
//!
//! Nothing in this module reads or writes `lan-config.json`. Every function
//! that issues or rotates the certificate returns a [`TlsMaterialSummary`]
//! with all the values the caller has to record in `tls.*` of the
//! configuration: the fingerprint, `generated_at`, `not_after` and the SAN
//! list. The caller (the owner endpoints of task T2.4 or the start-up path of
//! task T2.3) writes them in one read-modify-write sequence under the
//! process-wide lock that task T2.4 keeps;
//! [`TlsMaterialSummary::apply_to`] fills the [`LanTlsConfig`] for it.
//!
//! # What a load checks
//!
//! Loading validates the material against the authority the listener is
//! about to serve: one address, or the SAN snapshot recorded in the
//! configuration when every interface is bound. Loading never enumerates the
//! network interfaces of this machine. Only an issuance
//! ([`ensure_material`], [`generate_material`] and [`resign_material`]) enumerates
//! them through [`enumerate_local_addresses`], to write a new snapshot.
//!
//! # Private keys
//!
//! An issuance writes a private key once, and from that moment on the file is
//! readable by its owner only, as far as the platform and the build allow it
//! (see [`key_protection`]). A private key is never logged, never returned in
//! a summary and never put into the configuration.

use std::collections::BTreeSet;
use std::fmt;
use std::io::Write;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use chrono::{DateTime, Duration, NaiveDate, NaiveTime, Utc};
use rcgen::{
    BasicConstraints, CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose, IsCa,
    KeyPair, KeyUsagePurpose, SanType,
};
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, UnixTime};
use sha2::{Digest, Sha256};

use crate::lan::config::{
    parse_bind_address, LanBindTarget, LanConfig, LanSanEntry, LanSanEntryType, LanTlsConfig,
};
use crate::lan::state_store::{InvalidateReason, SessionInvalidator};

/// File of the CA certificate inside the material directory.
pub const CA_CERT_FILE: &str = "ca.pem";

/// File of the CA private key inside the material directory.
pub const CA_KEY_FILE: &str = "ca-key.pem";

/// File of the server certificate inside the material directory.
pub const SERVER_CERT_FILE: &str = "server.pem";

/// File of the server private key inside the material directory.
pub const SERVER_KEY_FILE: &str = "server-key.pem";

/// Validity of the CA, counted from `not_before`: ten years.
pub const CA_VALIDITY_DAYS: i64 = 365 * 10;

/// Validity of the server certificate, counted from `not_before`: at most
/// 397 days, the limit the public registries apply since 2020.
pub const SERVER_CERT_VALIDITY_DAYS: i64 = 397;

/// How many seconds before the issuance an issued certificate starts to be
/// valid. A device whose clock runs a little behind this machine can still
/// connect right after the certificate was issued.
pub const NOT_BEFORE_BACKDATE_SECS: i64 = 5 * 60;

/// The only protocol the LAN listener announces through ALPN.
///
/// axum 0.7 serves HTTP/1.1 only. Announcing `h2` would make a browser
/// negotiate HTTP/2 and then fail, so this list never grows (INV-LAN-04).
pub const ALPN_HTTP_1_1: &[u8] = b"http/1.1";

/// Common name of the CA certificate.
const CA_COMMON_NAME: &str = "RepoHarbor LAN CA";

/// Common name of the server certificate. The subject is non-empty on
/// purpose, so the SAN extension is not critical.
const SERVER_COMMON_NAME: &str = "RepoHarbor LAN";

/// Mode of a private key file on POSIX: readable and writable by its owner
/// only.
#[cfg(unix)]
const OWNER_ONLY_FILE_MODE: u32 = 0o600;

/// Mode of the material directory on POSIX: accessible by its owner only.
#[cfg(unix)]
const OWNER_ONLY_DIR_MODE: u32 = 0o700;

/// Object identifier of the subject alternative name extension, 2.5.29.17.
const OID_SUBJECT_ALT_NAME: &[u8] = &[0x55, 0x1D, 0x11];

/// Object identifier of the basic constraints extension, 2.5.29.19.
const OID_BASIC_CONSTRAINTS: &[u8] = &[0x55, 0x1D, 0x13];

/// Separates temporary file names of concurrent issuances in this process.
static TEMP_FILE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// Serializes the issuances of this process, so two of them can never
/// interleave their writes into the material directory.
static MATERIAL_LOCK: Mutex<()> = Mutex::new(());
// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Why the LAN TLS material could not be issued, loaded or used.
///
/// Every variant means the same to a caller: fail closed. The LAN listener
/// stays off, `8427` is not affected, and [`code`](Self::code) is the
/// snake_case code the owner panel maps to an HTTP status and task T2.3
/// records in `last_error`.
#[derive(Debug)]
pub enum TlsMaterialError {
    /// A file of the material does not exist. The enable path may generate
    /// it with [`ensure_material`]; every other caller fails closed.
    Missing {
        /// The file that was looked for.
        file: &'static str,
    },
    /// A certificate is expired or not yet valid at the time of the check.
    Expired {
        /// Which certificate is outside its validity period.
        certificate: &'static str,
        /// Start of the validity period.
        not_before: DateTime<Utc>,
        /// End of the validity period.
        not_after: DateTime<Utc>,
    },
    /// The SAN of the server certificate does not cover the authority the
    /// listener is about to serve. The owner has to resign the certificate.
    SanMismatch {
        /// The addresses and host names the SAN does not carry.
        missing: Vec<String>,
    },
    /// The material exists but cannot be used: it does not parse, the CA did
    /// not sign the server certificate, the private key belongs to another
    /// certificate, or a certificate is not the kind it has to be. Nothing
    /// replaces it; the owner resigns.
    Invalid {
        /// What is wrong, for logs and the owner panel.
        reason: String,
    },
    /// The LAN configuration does not say where the listener binds, or it
    /// breaks a rule, so no authority can be derived from it.
    InvalidConfig {
        /// The rule of the configuration contract that is violated.
        reason: String,
    },
    /// A file of the material could not be read, for a reason other than
    /// its absence.
    Io {
        /// What was being done.
        operation: &'static str,
        /// The error.
        error: std::io::Error,
    },
    /// New material could not be written: a key could not be generated, or a
    /// file could not be written. A generation that fails leaves the
    /// material missing, which is why the code is `cert_missing`. A
    /// resignation that fails put the previous material back, or names the
    /// file it could not put back in `reason`.
    Generation {
        /// What went wrong.
        reason: String,
    },
    /// The material is already complete where this call requires it to be
    /// absent. Only [`resign_material`] replaces complete material.
    AlreadyExists,
    /// An operation of this module failed for a reason of its own.
    Internal {
        /// What went wrong.
        reason: String,
    },
}

impl TlsMaterialError {
    /// The stable snake_case code of this error.
    ///
    /// `cert_missing`, `cert_expired`, `cert_san_mismatch` and
    /// `invalid_lan_config` are the codes of §4.13 of the LAN access design.
    /// `cert_invalid` was added with this module: it says that the material
    /// exists but cannot be used — a file is corrupt, the private key does
    /// not belong to the certificate, the CA is not a CA, the server
    /// certificate was not issued by the CA in the material, and the like —
    /// and the control plane maps it to `409`. A failure of the file system
    /// is `internal`.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Missing { .. } => "cert_missing",
            Self::Expired { .. } => "cert_expired",
            Self::SanMismatch { .. } => "cert_san_mismatch",
            Self::Invalid { .. } => "cert_invalid",
            Self::InvalidConfig { .. } => "invalid_lan_config",
            Self::Generation { .. } => "cert_missing",
            Self::Io { .. } | Self::AlreadyExists | Self::Internal { .. } => "internal",
        }
    }

    /// Whether the owner fixes this by resigning the certificate.
    pub fn needs_resign(&self) -> bool {
        matches!(
            self,
            Self::Expired { .. } | Self::SanMismatch { .. } | Self::Invalid { .. }
        )
    }
}

impl fmt::Display for TlsMaterialError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing { file } => write!(f, "LAN TLS material is missing: {file}"),
            Self::Expired {
                certificate,
                not_before,
                not_after,
            } => write!(
                f,
                "{certificate} is not valid now (valid from {not_before} to {not_after}); \
                 resign the certificate"
            ),
            Self::SanMismatch { missing } => write!(
                f,
                "LAN server certificate does not cover {}; resign the certificate",
                missing.join(", ")
            ),
            Self::Invalid { reason } => write!(f, "LAN TLS material is unusable: {reason}"),
            Self::InvalidConfig { reason } => write!(f, "invalid LAN configuration: {reason}"),
            Self::Io { operation, error } => write!(f, "failed to {operation}: {error}"),
            Self::Generation { reason } => {
                write!(f, "failed to generate LAN TLS material: {reason}")
            }
            Self::AlreadyExists => write!(
                f,
                "LAN TLS material is already complete; resign the certificate to replace it"
            ),
            Self::Internal { reason } => write!(f, "LAN TLS material failure: {reason}"),
        }
    }
}

impl std::error::Error for TlsMaterialError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io { error, .. } => Some(error),
            _ => None,
        }
    }
}

/// Builds the `Invalid` error for the file `file`.
fn invalid(file: &str, reason: impl fmt::Display) -> TlsMaterialError {
    TlsMaterialError::Invalid {
        reason: format!("{file}: {reason}"),
    }
}

/// Builds the `Generation` error.
fn generation(reason: impl fmt::Display) -> TlsMaterialError {
    TlsMaterialError::Generation {
        reason: reason.to_string(),
    }
}

// ---------------------------------------------------------------------------
// Summaries and authorities
// ---------------------------------------------------------------------------

/// What an issuance recorded, for `tls.*` in `lan-config.json`.
///
/// The private keys are deliberately absent: the values here are the only
/// ones the configuration holds. [`Self::apply_to`] copies them into a
/// [`LanTlsConfig`] without touching `material_dir` and without writing any
/// file; the caller persists the configuration under its lock.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TlsMaterialSummary {
    /// SHA-256 of the CA certificate, in the format of
    /// `openssl x509 -fingerprint -sha256`.
    pub ca_fingerprint_sha256: String,

    /// SHA-256 of the server certificate: the value the owner compares out
    /// of band. Same format as [`Self::ca_fingerprint_sha256`].
    pub cert_fingerprint_sha256: String,

    /// When the server certificate was issued. The stored `tls.generated_at`.
    pub generated_at: DateTime<Utc>,

    /// When the server certificate starts to be valid.
    pub not_before: DateTime<Utc>,

    /// When the server certificate stops to be valid. The stored
    /// `tls.not_after`; the owner resigns before it.
    pub not_after: DateTime<Utc>,

    /// The addresses and host names the server certificate carries, as they
    /// were issued: the issuing snapshot. The stored `tls.san`.
    pub san: Vec<LanSanEntry>,
}

impl TlsMaterialSummary {
    /// Copies the recorded facts into the `tls` part of a configuration.
    ///
    /// `material_dir` is left alone. The caller decides when the
    /// configuration is saved.
    pub fn apply_to(&self, tls: &mut LanTlsConfig) {
        tls.cert_fingerprint_sha256 = Some(self.cert_fingerprint_sha256.clone());
        tls.generated_at = Some(self.generated_at);
        tls.not_after = Some(self.not_after);
        tls.san = self.san.clone();
    }
}

/// What an issuance covers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IssueTarget {
    /// The listener binds one address: the SAN carries that address, and the
    /// host name when there is one.
    Address(IpAddr),
    /// The listener binds every interface: the SAN carries every usable
    /// address of this machine at the moment of the issuance, and the host
    /// name when there is one.
    AllInterfaces,
}

impl IssueTarget {
    /// The issuance target of a stored configuration.
    ///
    /// A disabled configuration without a bind target yields
    /// `invalid_lan_config`, as does a configuration that breaks a rule.
    pub fn from_config(config: &LanConfig) -> Result<Self, TlsMaterialError> {
        expect_authority(config, |target| match target {
            LanBindTarget::Address(address) => Self::Address(address),
            LanBindTarget::AllInterfaces => Self::AllInterfaces,
        })
    }
}

/// What the SAN of the server certificate has to cover when it is loaded.
///
/// This is the authority the listener is about to serve. It comes from the
/// stored configuration and never from the network interfaces: with every
/// interface bound, the addresses are the snapshot recorded in `tls.san` when
/// the certificate was issued, not the addresses this machine has now. An
/// address that appeared later is not an authority; the request pipeline of
/// task T2.3 refuses it with `403`, and only a resignation adds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExpectedAuthority {
    /// One bound address: the SAN has to carry it as an IP entry.
    Address(IpAddr),
    /// Every interface is bound: the SAN has to carry every entry of the
    /// recorded snapshot.
    Snapshot(Vec<LanSanEntry>),
}

impl ExpectedAuthority {
    /// The authority a stored configuration expects the certificate to
    /// cover.
    ///
    /// A disabled configuration without a bind target yields
    /// `invalid_lan_config`, as does a configuration that breaks a rule —
    /// and one that binds every interface while `tls.san` is still empty:
    /// before the first issuance there is no snapshot, and an empty one
    /// would pass every coverage check. The certificate has to be issued
    /// (or resigned) first, which [`ensure_material`] and
    /// [`resign_material`] do without an authority.
    pub fn from_config(config: &LanConfig) -> Result<Self, TlsMaterialError> {
        let invalid = |reason: String| TlsMaterialError::InvalidConfig { reason };
        match config
            .bind_target()
            .map_err(|error| invalid(error.to_string()))?
        {
            LanBindTarget::Address(address) => Ok(Self::Address(address)),
            LanBindTarget::AllInterfaces if config.tls.san.is_empty() => Err(empty_snapshot()),
            LanBindTarget::AllInterfaces => Ok(Self::Snapshot(config.tls.san.clone())),
        }
    }
}

/// The error for an authority snapshot without entries.
fn empty_snapshot() -> TlsMaterialError {
    TlsMaterialError::InvalidConfig {
        reason: "tls.san is empty: the certificate has to be issued, or resigned, for every \
                 interface before it can be checked"
            .to_string(),
    }
}

/// Runs `map` on the bind target of `config`, after the rules were checked.
fn expect_authority<T>(
    config: &LanConfig,
    map: impl FnOnce(LanBindTarget) -> T,
) -> Result<T, TlsMaterialError> {
    config
        .bind_target()
        .map(map)
        .map_err(|error| TlsMaterialError::InvalidConfig {
            reason: error.to_string(),
        })
}

/// The entries of the expected authority that `san` does not carry. The
/// result is empty when the SAN covers the authority.
fn uncovered_authority(expected: &ExpectedAuthority, san: &[LanSanEntry]) -> Vec<String> {
    match expected {
        ExpectedAuthority::Address(address) => {
            let entry = LanSanEntry {
                kind: LanSanEntryType::Ip,
                value: address.to_string(),
            };
            if san_covers_entry(san, &entry) {
                Vec::new()
            } else {
                vec![entry.value]
            }
        }
        ExpectedAuthority::Snapshot(entries) => entries
            .iter()
            .filter(|entry| !san_covers_entry(san, entry))
            .map(|entry| entry.value.clone())
            .collect(),
    }
}

/// Whether `san` carries `entry`, compared by kind and by value.
///
/// Values compare the way a client compares them at the handshake: IP
/// literals compare as addresses, so two spellings of one address match, and
/// host names compare without regard to case.
fn san_covers_entry(san: &[LanSanEntry], entry: &LanSanEntry) -> bool {
    san.iter().any(|candidate| {
        candidate.kind == entry.kind
            && match entry.kind {
                LanSanEntryType::Ip => same_address(&candidate.value, &entry.value),
                LanSanEntryType::Dns => candidate.value.eq_ignore_ascii_case(&entry.value),
            }
    })
}

/// Whether two strings name the same IP address.
fn same_address(left: &str, right: &str) -> bool {
    match (left.parse::<IpAddr>(), right.parse::<IpAddr>()) {
        (Ok(left), Ok(right)) => left == right,
        _ => false,
    }
}
// ---------------------------------------------------------------------------
// Private key protection
// ---------------------------------------------------------------------------

/// How this build keeps a private key file readable by its owner only.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyProtection {
    /// POSIX: the file has mode `0600`, and the material directory `0700`.
    PosixOwnerMode,
    /// Windows with the `windows-sys` dependency: the file has a protected
    /// access list with one entry, full access for the current user, and the
    /// material directory has the same list with inheritance.
    WindowsOwnerAcl,
    /// The headless build on Windows, which has no `windows-sys` dependency.
    /// Nothing tightens the files: both private keys keep the access list
    /// they inherit from `<data_dir>/lan-tls`, which is the one the data
    /// directory passes down — normally the access list of the user account
    /// the server runs as. The material is still correct and complete; only
    /// the explicit restriction is missing. The owner panel reports this
    /// through [`key_protection`], and a deployment that needs the
    /// restriction builds with the default features.
    InheritedFromDataDir,
}

/// How this build restricts the private key files: see [`KeyProtection`].
/// The headless build on Windows reports [`KeyProtection::InheritedFromDataDir`]:
/// its key files rely on the access list inherited from the data directory,
/// because without the `windows-sys` dependency nothing replaces that list.
pub fn key_protection() -> KeyProtection {
    #[cfg(unix)]
    {
        KeyProtection::PosixOwnerMode
    }
    #[cfg(all(windows, feature = "windows-sys"))]
    {
        KeyProtection::WindowsOwnerAcl
    }
    #[cfg(not(any(unix, all(windows, feature = "windows-sys"))))]
    {
        KeyProtection::InheritedFromDataDir
    }
}

/// Whether the private key at `path` is readable by its owner only, as far
/// as this build can tell.
///
/// `Ok(true)` means the file is restricted the way [`key_protection`]
/// describes; `Ok(false)` means other accounts can read it, and the LAN
/// listener logs a warning. `Err` means the build cannot tell: the headless
/// build on Windows has no API to read the access list and answers
/// `Unsupported`. The function does not change the file.
pub fn key_file_is_restricted(path: &Path) -> std::io::Result<bool> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(path)?.permissions().mode();
        Ok(mode & 0o077 == 0)
    }
    #[cfg(all(windows, feature = "windows-sys"))]
    {
        windows_acl::is_restricted_to_owner(path)
    }
    #[cfg(not(any(unix, all(windows, feature = "windows-sys"))))]
    {
        let _ = path;
        Err(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            "this build has no API to read the access list of a file",
        ))
    }
}

/// Makes `path` accessible to its owner only. `inheritable` is for the
/// material directory: its access list is then passed down to the files
/// created inside it.
///
/// POSIX sets the mode, Windows with `windows-sys` sets a protected access
/// list. The headless build on Windows has no `windows-sys` and does nothing:
/// the path keeps the access list it inherits from the data directory, the
/// documented degradation of [`KeyProtection::InheritedFromDataDir`].
fn restrict_to_owner(path: &Path, inheritable: bool) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = if inheritable {
            OWNER_ONLY_DIR_MODE
        } else {
            OWNER_ONLY_FILE_MODE
        };
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
    }
    #[cfg(all(windows, feature = "windows-sys"))]
    {
        windows_acl::restrict_to_owner(path, inheritable)
    }
    #[cfg(not(any(unix, all(windows, feature = "windows-sys"))))]
    {
        // Headless build on Windows: the file keeps the access list it
        // inherits from the data directory (see `KeyProtection`).
        let _ = (path, inheritable);
        Ok(())
    }
}

/// Access lists of the LAN TLS files on Windows, through `windows-sys`.
///
/// The functions take raw pointers into buffers that this module owns, and
/// every buffer outlives the call it is used in.
#[cfg(all(windows, feature = "windows-sys"))]
mod windows_acl {
    use std::ffi::c_void;
    use std::io;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, ERROR_SUCCESS, HANDLE};
    use windows_sys::Win32::Security::Authorization::{
        GetNamedSecurityInfoW, SetNamedSecurityInfoW, SE_FILE_OBJECT,
    };
    use windows_sys::Win32::Security::{
        AddAccessAllowedAceEx, EqualSid, GetAce, GetLengthSid, GetTokenInformation, InitializeAcl,
        IsValidSid, TokenUser, ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, ACL_REVISION,
        CONTAINER_INHERIT_ACE, DACL_SECURITY_INFORMATION, OBJECT_INHERIT_ACE,
        PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, TOKEN_QUERY, TOKEN_USER,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    /// `FILE_ALL_ACCESS`: everything the owner may do with the object. Spelled
    /// out because the named constant lives in a `windows-sys` feature this
    /// crate does not enable.
    const OWNER_ALL_ACCESS: u32 = 0x001F_01FF;

    /// `ACCESS_ALLOWED_ACE_TYPE`: the type of an entry that grants access.
    /// Spelled out for the same reason.
    const ACCESS_ALLOWED_ACE_TYPE: u8 = 0x00;

    /// The user account this process runs as.
    struct CurrentUser {
        /// The token information the SID points into.
        _token_information: Vec<u64>,
        /// The SID of the user, into `_token_information`.
        sid: PSID,
    }

    impl CurrentUser {
        /// Reads the user of the process token.
        fn read() -> io::Result<Self> {
            let mut token: HANDLE = std::ptr::null_mut();
            // SAFETY: `token` is a valid location for the handle to be written.
            if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
                return Err(io::Error::last_os_error());
            }
            // The handle is closed on every path below.
            let user = Self::from_token(token);
            // SAFETY: the handle was returned by `OpenProcessToken`.
            unsafe { CloseHandle(token) };
            user
        }

        /// Reads the user out of an open token.
        fn from_token(token: HANDLE) -> io::Result<Self> {
            let mut length: u32 = 0;
            // SAFETY: the buffer is empty, so the call only measures it.
            unsafe { GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut length) };
            if length == 0 {
                return Err(io::Error::last_os_error());
            }
            // A `TOKEN_USER` starts with a pointer: the buffer is aligned for one.
            let mut information = vec![0u64; (length as usize).div_ceil(size_of::<u64>())];
            // SAFETY: the buffer holds `length` bytes of writable memory.
            let read = unsafe {
                GetTokenInformation(
                    token,
                    TokenUser,
                    information.as_mut_ptr().cast::<c_void>(),
                    length,
                    &mut length,
                )
            };
            if read == 0 {
                return Err(io::Error::last_os_error());
            }
            // SAFETY: the call succeeded and filled the buffer with a `TOKEN_USER`.
            let sid = unsafe { (*information.as_ptr().cast::<TOKEN_USER>()).User.Sid };
            // SAFETY: `sid` is either null or the SID the API wrote.
            if sid.is_null() || unsafe { IsValidSid(sid) } == 0 {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "the process token carries no valid user SID",
                ));
            }
            Ok(Self {
                _token_information: information,
                sid,
            })
        }
    }

    /// An access list with one entry: full access for the user, passed down
    /// to child objects when `inheritable` is set. The list lives in a buffer
    /// aligned for its first element.
    fn owner_only_acl(user: &CurrentUser, inheritable: bool) -> io::Result<Vec<u32>> {
        // SAFETY: the SID comes from a valid `TOKEN_USER`.
        let sid_len = unsafe { GetLengthSid(user.sid) } as usize;
        // The ACL header, one ACE header, the access mask and the SID bytes.
        let bytes = size_of::<ACL>() + size_of::<ACE_HEADER>() + size_of::<u32>() + sid_len;
        let mut buffer = vec![0u32; bytes.div_ceil(size_of::<u32>())];
        let acl = buffer.as_mut_ptr().cast::<ACL>();
        // SAFETY: the buffer is aligned for an `ACL` and has the size passed.
        if unsafe { InitializeAcl(acl, bytes as u32, ACL_REVISION) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let flags = if inheritable {
            OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE
        } else {
            0
        };
        // SAFETY: the ACL is initialized, the SID is valid, and the buffer has room for the entry.
        if unsafe { AddAccessAllowedAceEx(acl, ACL_REVISION, flags, OWNER_ALL_ACCESS, user.sid) }
            == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(buffer)
    }

    /// Replaces the access list of `path` with one that grants everything to
    /// the current user and nothing to anybody else, and stops the object
    /// from inheriting entries.
    pub(super) fn restrict_to_owner(path: &Path, inheritable: bool) -> io::Result<()> {
        let user = CurrentUser::read()?;
        let acl = owner_only_acl(&user, inheritable)?;
        let name: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        // SAFETY: `name` is a NUL-terminated path and the ACL is initialized; the
        // owner, group and SACL pointers are absent on purpose.
        let status = unsafe {
            SetNamedSecurityInfoW(
                name.as_ptr(),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                acl.as_ptr().cast::<ACL>(),
                std::ptr::null_mut(),
            )
        };
        if status != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        Ok(())
    }

    /// Whether the access list of `path` grants everything to the current
    /// user and nothing to anybody else: one entry, and it is theirs.
    ///
    /// The entry may be set on the file itself or inherited from the
    /// material directory; both are enforced as they are. The private keys
    /// get their own protected entry when they are written.
    pub(super) fn is_restricted_to_owner(path: &Path) -> io::Result<bool> {
        let user = CurrentUser::read()?;
        let name: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut dacl: *mut ACL = std::ptr::null_mut();
        let mut descriptor: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        // SAFETY: `name` is a NUL-terminated path and the out-pointers are valid.
        let status = unsafe {
            GetNamedSecurityInfoW(
                name.as_ptr(),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut dacl,
                std::ptr::null_mut(),
                &mut descriptor,
            )
        };
        if status != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(status as i32));
        }
        // The descriptor is freed whatever the inspection finds.
        let verdict = inspect_dacl(&user, dacl);
        // SAFETY: the descriptor was allocated by `GetNamedSecurityInfoW`.
        unsafe { LocalFree(descriptor.cast()) };
        verdict
    }

    /// Inspects the access list `dacl` of `descriptor`.
    fn inspect_dacl(user: &CurrentUser, dacl: *mut ACL) -> io::Result<bool> {
        if dacl.is_null() {
            return Ok(false);
        }
        // SAFETY: `dacl` points into the descriptor, which is still allocated.
        if unsafe { (*dacl).AceCount } != 1 {
            return Ok(false);
        }
        let mut ace: *mut c_void = std::ptr::null_mut();
        // SAFETY: the ACL has one entry (checked above) and `ace` is a valid location.
        if unsafe { GetAce(dacl, 0, &mut ace) } == 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: `GetAce` returned a pointer to an access-allowed ACE of the ACL.
        let ace = unsafe { &*ace.cast::<ACCESS_ALLOWED_ACE>() };
        let sid = std::ptr::addr_of!(ace.SidStart).cast::<c_void>().cast_mut();
        // SAFETY: both SIDs are valid; the ACE one because the API read the ACL.
        Ok(
            ace.Header.AceType == ACCESS_ALLOWED_ACE_TYPE
                && unsafe { EqualSid(sid, user.sid) } != 0,
        )
    }
}
// ---------------------------------------------------------------------------
// Crypto provider, fingerprints and certificates
// ---------------------------------------------------------------------------

/// Builds the crypto provider behind every TLS configuration of LAN access.
///
/// `rustls::crypto::ring::default_provider` is deprecated since rustls
/// 0.23.48 because ring has no post-quantum algorithms, and it is the only
/// public constructor of that provider. LAN access deliberately keeps ring
/// to avoid `aws-lc-sys`, so the deprecation is accepted for this one call.
///
/// This is the only place that accepts it. Every other caller passes the
/// provider explicitly through
/// [`rustls::ServerConfig::builder_with_provider`], and nothing installs a
/// default provider for the whole process.
#[allow(deprecated)]
pub(crate) fn ring_crypto_provider() -> rustls::crypto::CryptoProvider {
    rustls::crypto::ring::default_provider()
}

/// SHA-256 of a DER certificate, printed the way
/// `openssl x509 -noout -fingerprint -sha256` prints it: upper-case
/// hexadecimal, with the bytes separated by colons.
pub fn fingerprint_sha256(der: &[u8]) -> String {
    use std::fmt::Write as _;

    let digest = Sha256::digest(der);
    let mut text = String::with_capacity(digest.len() * 3);
    for (index, byte) in digest.iter().enumerate() {
        if index > 0 {
            text.push(':');
        }
        // Writing into a `String` cannot fail.
        let _ = write!(text, "{byte:02X}");
    }
    text
}

/// The fields of a certificate that LAN access reads back.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CertificateFacts {
    /// Start of the validity period.
    pub not_before: DateTime<Utc>,

    /// End of the validity period.
    pub not_after: DateTime<Utc>,

    /// The subject alternative names: IP addresses as `Ip` entries and host
    /// names as `Dns` entries. Other name forms are not authorities and are
    /// left out.
    pub san: Vec<LanSanEntry>,

    /// Whether the certificate may sign other certificates.
    pub is_ca: bool,
}

/// Reads the fields of a DER certificate that LAN access needs.
///
/// The reader is strict: it accepts definite lengths in their minimal form
/// and stops at the first element it does not expect.
pub fn certificate_facts(der: &[u8]) -> Result<CertificateFacts, TlsMaterialError> {
    parse_certificate(der).map_err(|reason| TlsMaterialError::Invalid {
        reason: format!("the data is not a valid X.509 certificate: {reason}"),
    })
}

/// The one certificate a PEM text holds.
fn single_certificate(
    pem: &str,
    file: &'static str,
) -> Result<CertificateDer<'static>, TlsMaterialError> {
    let mut blocks = CertificateDer::pem_slice_iter(pem.as_bytes());
    let certificate = match blocks.next() {
        Some(Ok(certificate)) => certificate,
        Some(Err(error)) => return Err(invalid(file, format!("is not valid PEM: {error}"))),
        None => return Err(invalid(file, "holds no CERTIFICATE block")),
    };
    if blocks.next().is_some() {
        return Err(invalid(file, "holds more than one certificate"));
    }
    Ok(certificate)
}

/// The one private key a PEM text holds.
fn single_private_key(
    pem: &str,
    file: &'static str,
) -> Result<PrivateKeyDer<'static>, TlsMaterialError> {
    let mut blocks = PrivateKeyDer::pem_slice_iter(pem.as_bytes());
    let key = match blocks.next() {
        Some(Ok(key)) => key,
        Some(Err(error)) => return Err(invalid(file, format!("is not valid PEM: {error}"))),
        None => return Err(invalid(file, "holds no private key block")),
    };
    if blocks.next().is_some() {
        return Err(invalid(file, "holds more than one private key"));
    }
    Ok(key)
}

/// A point in time as rustls sees it.
fn unix_time(instant: DateTime<Utc>) -> UnixTime {
    UnixTime::since_unix_epoch(std::time::Duration::from_secs(
        instant.timestamp().max(0) as u64
    ))
}

/// The DER tags of the elements LAN access reads from a certificate.
mod tags {
    pub const BOOLEAN: u8 = 0x01;
    pub const INTEGER: u8 = 0x02;
    pub const BIT_STRING: u8 = 0x03;
    pub const OCTET_STRING: u8 = 0x04;
    pub const OBJECT_IDENTIFIER: u8 = 0x06;
    pub const SEQUENCE: u8 = 0x30;
    pub const UTC_TIME: u8 = 0x17;
    pub const GENERALIZED_TIME: u8 = 0x18;
    /// `[0] EXPLICIT`: the version of a `TBSCertificate`.
    pub const VERSION: u8 = 0xA0;
    /// `[1]` and `[2]`: the optional unique identifiers of a `TBSCertificate`.
    pub const UNIQUE_IDENTIFIER_1: u8 = 0x81;
    pub const UNIQUE_IDENTIFIER_2: u8 = 0x82;
    /// `[3] EXPLICIT`: the extensions of a `TBSCertificate`.
    pub const EXTENSIONS: u8 = 0xA3;
    /// `dNSName`: a host name in the subject alternative name.
    pub const GENERAL_NAME_DNS: u8 = 0x82;
    /// `iPAddress`: an IP address in the subject alternative name.
    pub const GENERAL_NAME_IP: u8 = 0x87;
}

/// A cursor over the elements of one DER structure.
struct DerReader<'a> {
    /// The bytes that were not read yet.
    remaining: &'a [u8],
}

impl<'a> DerReader<'a> {
    fn new(input: &'a [u8]) -> Self {
        Self { remaining: input }
    }

    /// Whether every element was read.
    fn finished(&self) -> bool {
        self.remaining.is_empty()
    }

    /// The tag of the next element, without reading it.
    fn peek_tag(&self) -> Result<u8, String> {
        self.remaining
            .first()
            .copied()
            .ok_or_else(|| "the input ends before an element".to_string())
    }

    /// Reads the next element and returns its tag and content.
    fn take(&mut self) -> Result<(u8, &'a [u8]), String> {
        let tag = self.peek_tag()?;
        if tag & 0x1F == 0x1F {
            return Err("a multi-byte tag is not expected here".to_string());
        }
        let (&first, after_first) = self.remaining[1..]
            .split_first()
            .ok_or_else(|| "the length of an element is missing".to_string())?;
        let (length, after_length) = if first < 0x80 {
            (first as usize, after_first)
        } else if first == 0x80 {
            return Err("an indefinite length is not DER".to_string());
        } else {
            let count = (first & 0x7F) as usize;
            if count > 4 {
                return Err("the length of an element is too long".to_string());
            }
            let (bytes, rest) = after_first
                .split_at_checked(count)
                .ok_or_else(|| "the length of an element is truncated".to_string())?;
            // DER spells a length with as few bytes as possible: no leading
            // zero byte, and a single byte never below the short form.
            if bytes[0] == 0 || (count == 1 && bytes[0] < 0x80) {
                return Err("the length of an element is not minimal".to_string());
            }
            let length = bytes
                .iter()
                .fold(0usize, |value, &byte| (value << 8) | byte as usize);
            (length, rest)
        };
        let (content, after_content) = after_length
            .split_at_checked(length)
            .ok_or_else(|| "an element is longer than its input".to_string())?;
        self.remaining = after_content;
        Ok((tag, content))
    }

    /// Reads the next element and returns its content; the tag has to match.
    fn expect(&mut self, tag: u8) -> Result<&'a [u8], String> {
        let (found, content) = self.take()?;
        if found != tag {
            return Err(format!(
                "expected the element with tag {tag:#04x}, found {found:#04x}"
            ));
        }
        Ok(content)
    }

    /// Reads a SEQUENCE and returns a cursor over its content.
    fn sequence(&mut self) -> Result<DerReader<'a>, String> {
        Ok(DerReader::new(self.expect(tags::SEQUENCE)?))
    }

    /// Reads an element with tag `tag` that this module does not interpret
    /// further, and checks that its content is well-formed DER.
    fn nested(&mut self, tag: u8) -> Result<(), String> {
        check_nested(self.expect(tag)?, 0)
    }
}

/// Checks that `content` holds nothing but complete DER elements, nested
/// the way their tags say.
///
/// This is applied to the fields LAN access does not interpret — names,
/// algorithm identifiers, public keys — so that a tampered length anywhere
/// in them is caught: a child that no longer fits its parent leaves bytes
/// over or asks for bytes that are not there.
fn check_nested(content: &[u8], depth: usize) -> Result<(), String> {
    const MAX_DEPTH: usize = 16;

    if depth > MAX_DEPTH {
        return Err("the certificate nests its elements deeper than allowed".to_string());
    }
    let mut reader = DerReader::new(content);
    while !reader.finished() {
        let (tag, inner) = reader.take()?;
        // A constructed element holds nested elements by definition.
        if tag & 0x20 != 0 {
            check_nested(inner, depth + 1)?;
        }
    }
    Ok(())
}

/// Reads the one SEQUENCE that makes up all of `content`: an extension
/// value, or the list inside the explicit extensions element. Data beside
/// the SEQUENCE is an error.
fn whole_sequence(content: &[u8]) -> Result<DerReader<'_>, String> {
    let mut outer = DerReader::new(content);
    let sequence = outer.sequence()?;
    if !outer.finished() {
        return Err("an element holds data after its SEQUENCE".to_string());
    }
    Ok(sequence)
}

/// What the extensions of a certificate said so far.
#[derive(Default)]
struct ExtensionFacts {
    /// Whether the basic constraints extension was seen.
    seen_basic_constraints: bool,

    /// Whether the subject alternative name extension was seen.
    seen_subject_alt_name: bool,

    /// Whether the certificate may sign other certificates.
    is_ca: bool,

    /// The subject alternative names.
    san: Vec<LanSanEntry>,
}

/// Reads the fields of a DER certificate. The error describes the first
/// element that does not fit.
///
/// The reader consumes the whole input: after the `TBSCertificate` exactly
/// the signature algorithm and the signature follow, nothing trails the
/// certificate, and an extension LAN access reads may appear once.
fn parse_certificate(der: &[u8]) -> Result<CertificateFacts, String> {
    // Certificate ::= SEQUENCE { TBSCertificate, signatureAlgorithm, signatureValue }.
    let mut input = DerReader::new(der);
    let mut certificate = input.sequence()?;
    let mut tbs = certificate.sequence()?;

    // The version is `[0] EXPLICIT` and optional in DER.
    if tbs.peek_tag()? == tags::VERSION {
        check_nested(tbs.take()?.1, 0)?;
    }
    let serial = tbs.expect(tags::INTEGER)?; // serialNumber
    if serial.is_empty() || serial.iter().all(|&byte| byte == 0) {
        return Err("the serial number is not positive".to_string());
    }
    tbs.nested(tags::SEQUENCE)?; // signature
    tbs.nested(tags::SEQUENCE)?; // issuer
    let (not_before, not_after) = read_validity(&mut tbs)?;
    tbs.nested(tags::SEQUENCE)?; // subject
    tbs.nested(tags::SEQUENCE)?; // subjectPublicKeyInfo

    let mut facts = ExtensionFacts::default();
    let mut seen_extensions = false;
    while !tbs.finished() {
        let (tag, content) = tbs.take()?;
        match tag {
            tags::UNIQUE_IDENTIFIER_1 | tags::UNIQUE_IDENTIFIER_2 => {}
            tags::EXTENSIONS if !seen_extensions => {
                seen_extensions = true;
                let mut extensions = whole_sequence(content)?;
                while !extensions.finished() {
                    read_extension(&mut extensions, &mut facts)?;
                }
            }
            tags::EXTENSIONS => {
                return Err("the TBSCertificate holds two extension lists".to_string())
            }
            other => {
                return Err(format!(
                    "unexpected element with tag {other:#04x} in the TBSCertificate"
                ))
            }
        }
    }

    // What follows the TBSCertificate is fixed: the signature algorithm and
    // the signature, and nothing else inside the certificate or after it.
    certificate.nested(tags::SEQUENCE)?; // signatureAlgorithm
    if certificate.expect(tags::BIT_STRING)?.is_empty() {
        return Err("the signature is empty".to_string());
    } // signatureValue
    if !certificate.finished() {
        return Err("the certificate holds an element after the signature".to_string());
    }
    if !input.finished() {
        return Err("the input holds data after the certificate".to_string());
    }

    Ok(CertificateFacts {
        not_before,
        not_after,
        san: facts.san,
        is_ca: facts.is_ca,
    })
}

/// Reads one extension and keeps the two LAN access needs. An extension
/// LAN access reads may appear once: a second one with the same meaning
/// would leave which one counts undecided.
fn read_extension(
    extensions: &mut DerReader<'_>,
    facts: &mut ExtensionFacts,
) -> Result<(), String> {
    let mut extension = extensions.sequence()?;
    let identifier = extension.expect(tags::OBJECT_IDENTIFIER)?;
    // `critical` is a BOOLEAN that defaults to false.
    if !extension.finished() && extension.peek_tag()? == tags::BOOLEAN {
        extension.take()?;
    }
    let value = extension.expect(tags::OCTET_STRING)?;
    if !extension.finished() {
        return Err("an Extension holds an element after its value".to_string());
    }
    if identifier == OID_SUBJECT_ALT_NAME {
        if facts.seen_subject_alt_name {
            return Err("two subject alternative name extensions".to_string());
        }
        facts.san = read_general_names(value)?;
        facts.seen_subject_alt_name = true;
    } else if identifier == OID_BASIC_CONSTRAINTS {
        if facts.seen_basic_constraints {
            return Err("two basic constraints extensions".to_string());
        }
        facts.is_ca = read_basic_constraints(value)?;
        facts.seen_basic_constraints = true;
    }
    Ok(())
}

/// Reads the validity: two times, `notBefore` then `notAfter`.
fn read_validity(tbs: &mut DerReader<'_>) -> Result<(DateTime<Utc>, DateTime<Utc>), String> {
    let mut validity = tbs.sequence()?;
    let not_before = read_time(&mut validity)?;
    let not_after = read_time(&mut validity)?;
    if !validity.finished() {
        return Err("the validity holds more than two times".to_string());
    }
    Ok((not_before, not_after))
}

/// Reads a `Time`: a `UTCTime` or a `GeneralizedTime` in DER form, with
/// seconds and without fractions.
fn read_time(validity: &mut DerReader<'_>) -> Result<DateTime<Utc>, String> {
    let (tag, content) = validity.take()?;
    let text =
        std::str::from_utf8(content).map_err(|_| "a validity time is not ASCII".to_string())?;
    let digits = text
        .strip_suffix('Z')
        .ok_or_else(|| "a validity time does not end in Z".to_string())?;
    if !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("a validity time holds a character that is not a digit".to_string());
    }
    // DER uses `UTCTime` below 2050, with a two-digit year, and a
    // `GeneralizedTime` from 2050 on.
    let (year, rest) = match (tag, digits.len()) {
        (tags::UTC_TIME, 12) => {
            let year: i32 = digits[0..2]
                .parse()
                .map_err(|_| "the year of a validity time is out of range".to_string())?;
            (
                if year < 50 { 2000 + year } else { 1900 + year },
                &digits[2..],
            )
        }
        (tags::GENERALIZED_TIME, 14) => {
            let year: i32 = digits[0..4]
                .parse()
                .map_err(|_| "the year of a validity time is out of range".to_string())?;
            (year, &digits[4..])
        }
        _ => return Err("a validity time is neither a UTCTime nor a GeneralizedTime".to_string()),
    };
    let pairs: Result<Vec<u32>, _> = rest
        .as_bytes()
        .chunks_exact(2)
        .map(|pair| {
            std::str::from_utf8(pair)
                .expect("digits are ASCII")
                .parse::<u32>()
        })
        .collect();
    let pairs =
        pairs.map_err(|_| "a validity time holds a number that is out of range".to_string())?;
    let [month, day, hour, minute, second] = <[u32; 5]>::try_from(pairs)
        .map_err(|_| "a validity time does not hold six numbers".to_string())?;
    let date = NaiveDate::from_ymd_opt(year, month, day)
        .ok_or_else(|| "a validity time holds an impossible date".to_string())?;
    let time = NaiveTime::from_hms_opt(hour, minute, second)
        .ok_or_else(|| "a validity time holds an impossible time".to_string())?;
    Ok(date.and_time(time).and_utc())
}

/// Reads the general names of a subject alternative name extension.
fn read_general_names(value: &[u8]) -> Result<Vec<LanSanEntry>, String> {
    let mut names = whole_sequence(value)?;
    let mut entries = Vec::new();
    while !names.finished() {
        let (tag, content) = names.take()?;
        match tag {
            tags::GENERAL_NAME_DNS => {
                let value = String::from_utf8(content.to_vec())
                    .map_err(|_| "a dNSName is not ASCII".to_string())?;
                entries.push(LanSanEntry {
                    kind: LanSanEntryType::Dns,
                    value,
                });
            }
            tags::GENERAL_NAME_IP => {
                let address = match content.len() {
                    4 => IpAddr::V4(Ipv4Addr::from(
                        <[u8; 4]>::try_from(content).expect("four bytes were checked"),
                    )),
                    16 => IpAddr::V6(Ipv6Addr::from(
                        <[u8; 16]>::try_from(content).expect("sixteen bytes were checked"),
                    )),
                    _ => return Err("an iPAddress is neither 4 nor 16 bytes long".to_string()),
                };
                entries.push(LanSanEntry {
                    kind: LanSanEntryType::Ip,
                    value: address.to_string(),
                });
            }
            // The other name forms (email, URI, directory name, ...) are not
            // authorities and are skipped.
            _ => {}
        }
    }
    Ok(entries)
}

/// Reads a basic constraints extension: whether the certificate is a CA.
/// The extension is `SEQUENCE { cA BOOLEAN DEFAULT FALSE, pathLenConstraint
/// INTEGER OPTIONAL }`, so at most an INTEGER may follow the flag.
fn read_basic_constraints(value: &[u8]) -> Result<bool, String> {
    let mut constraints = whole_sequence(value)?;
    let is_ca = if constraints.peek_tag()? == tags::BOOLEAN {
        let (_, content) = constraints.take()?;
        content == [0xFF]
    } else {
        false
    };
    if !constraints.finished() && constraints.peek_tag()? == tags::INTEGER {
        constraints.take()?;
    }
    if !constraints.finished() {
        return Err("the basic constraints hold an unexpected element".to_string());
    }
    Ok(is_ca)
}
// ---------------------------------------------------------------------------
// Addresses and host names
// ---------------------------------------------------------------------------

/// The CA an issuance signs with.
struct SigningCa {
    /// The CA certificate, DER.
    der: CertificateDer<'static>,
    /// The CA certificate, PEM with LF line ends.
    pem: String,
    /// The private key of the CA.
    key: KeyPair,
}

/// Every address of this machine that the LAN listener may bind: not
/// loopback, link-local, multicast, unspecified or broadcast, sorted and
/// without duplicates.
///
/// Only an issuance calls this: the addresses are the SAN snapshot of the
/// moment. A load never calls it, see [`ExpectedAuthority`].
///
/// When the interfaces cannot be read, the result is empty and the reason
/// is logged: the caller then fails because there is nothing to put into the
/// SAN, instead of issuing a certificate for no address.
pub fn enumerate_local_addresses() -> Vec<IpAddr> {
    let interfaces = match if_addrs::get_if_addrs() {
        Ok(interfaces) => interfaces,
        Err(error) => {
            tracing::warn!(
                error = %error,
                "lan: failed to list the network interfaces of this machine"
            );
            return Vec::new();
        }
    };
    let addresses: BTreeSet<IpAddr> = interfaces
        .iter()
        .filter_map(|interface| parse_bind_address(&interface.ip().to_string()).ok())
        .collect();
    addresses.into_iter().collect()
}

/// The host name of this machine as a DNS SAN carries it, when the machine
/// has one that can be used.
pub fn local_hostname() -> Option<String> {
    sysinfo::System::host_name().and_then(|name| normalize_hostname(&name))
}

/// Turns a host name into the form the DNS SAN and the authority set use:
/// trimmed, without a trailing dot and in lower case.
///
/// `None` when the name cannot be a host name at all: empty, longer than 253
/// characters, an IP literal, or with a label that is empty, longer than 63
/// characters or holds a character other than a letter, a digit, a hyphen or
/// an underscore (Windows computer names may contain one). An issuance that
/// gets `None` leaves the DNS SAN out; it does not fail.
pub fn normalize_hostname(raw: &str) -> Option<String> {
    let name = raw.trim().trim_end_matches('.').to_ascii_lowercase();
    let usable = !name.is_empty()
        && name.len() <= 253
        && IpAddr::from_str(&name).is_err()
        && name.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && label
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        });
    usable.then_some(name)
}

/// The SAN of an issuance: every address of the target as an `Ip` entry,
/// sorted, and the host name as a `Dns` entry when there is a usable one.
fn issue_san(
    target: &IssueTarget,
    hostname: Option<&str>,
) -> Result<Vec<LanSanEntry>, TlsMaterialError> {
    let addresses: BTreeSet<IpAddr> = match target {
        IssueTarget::Address(address) => BTreeSet::from([*address]),
        IssueTarget::AllInterfaces => enumerate_local_addresses().into_iter().collect(),
    };
    if addresses.is_empty() {
        return Err(generation(
            "no address of this machine can be bound, so the SAN would be empty",
        ));
    }
    let mut san: Vec<LanSanEntry> = addresses
        .iter()
        .map(|address| LanSanEntry {
            kind: LanSanEntryType::Ip,
            value: address.to_string(),
        })
        .collect();
    if let Some(name) = hostname.and_then(normalize_hostname) {
        san.push(LanSanEntry {
            kind: LanSanEntryType::Dns,
            value: name,
        });
    }
    Ok(san)
}

/// One SAN entry in the form rcgen signs it.
fn san_type(entry: &LanSanEntry) -> Result<SanType, TlsMaterialError> {
    match entry.kind {
        LanSanEntryType::Ip => {
            let address = IpAddr::from_str(&entry.value)
                .map_err(|_| generation(format!("{} is not an IP address", entry.value)))?;
            Ok(SanType::IpAddress(address))
        }
        LanSanEntryType::Dns => {
            let name = entry
                .value
                .clone()
                .try_into()
                .map_err(|_| generation(format!("{:?} cannot be a host name", entry.value)))?;
            Ok(SanType::DnsName(name))
        }
    }
}

// ---------------------------------------------------------------------------
// Issuing
// ---------------------------------------------------------------------------

/// Generates an ECDSA P-256 key, the key type of every certificate LAN access
/// issues.
fn new_key() -> Result<KeyPair, TlsMaterialError> {
    KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256)
        .map_err(|error| generation(format!("failed to generate a private key: {error}")))
}

/// A distinguished name with just a common name.
fn distinguished_name(common_name: &str) -> DistinguishedName {
    let mut name = DistinguishedName::new();
    name.push(DnType::CommonName, common_name);
    name
}

/// Sets the validity of `params`: from `now` less the backdate, for `days`.
///
/// The backdate keeps the validity within `days`, because the length is
/// counted from `not_before`, and lets devices with a slow clock connect.
fn set_validity(
    params: &mut CertificateParams,
    now: DateTime<Utc>,
    days: i64,
) -> Result<(), TlsMaterialError> {
    let not_before = now - Duration::seconds(NOT_BEFORE_BACKDATE_SECS);
    let not_after = not_before + Duration::days(days);
    // rcgen dates and chrono dates meet in `SystemTime`.
    params.not_before = std::time::SystemTime::from(not_before).into();
    params.not_after = std::time::SystemTime::from(not_after).into();
    Ok(())
}

/// PEM text with LF line ends on every platform. rcgen writes CRLF on
/// Windows; LF is what every other file in the data directory uses.
fn pem_line_ends(pem: String) -> String {
    pem.replace("\r\n", "\n")
}

/// A new private CA: valid for ten years, allowed to sign certificates.
fn new_ca(now: DateTime<Utc>) -> Result<SigningCa, TlsMaterialError> {
    let key = new_key()?;
    let mut params = CertificateParams::default();
    set_validity(&mut params, now, CA_VALIDITY_DAYS)?;
    params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    params.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign];
    params.distinguished_name = distinguished_name(CA_COMMON_NAME);
    let certificate = params
        .self_signed(&key)
        .map_err(|error| generation(format!("failed to create the CA certificate: {error}")))?;
    Ok(SigningCa {
        der: certificate.der().clone(),
        pem: pem_line_ends(certificate.pem()),
        key,
    })
}

/// A new server certificate signed by `ca`, with a new private key.
fn new_server_certificate(
    ca: &SigningCa,
    san: &[LanSanEntry],
    now: DateTime<Utc>,
) -> Result<(rcgen::Certificate, KeyPair), TlsMaterialError> {
    let key = new_key()?;
    let issuer = rcgen::Issuer::from_ca_cert_der(&ca.der, &ca.key)
        .map_err(|error| invalid(CA_CERT_FILE, format!("cannot be used to sign: {error}")))?;
    let mut params = CertificateParams::default();
    set_validity(&mut params, now, SERVER_CERT_VALIDITY_DAYS)?;
    params.subject_alt_names = san.iter().map(san_type).collect::<Result<Vec<_>, _>>()?;
    params.distinguished_name = distinguished_name(SERVER_COMMON_NAME);
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    params.use_authority_key_identifier_extension = true;
    let certificate = params
        .signed_by(&key, &issuer)
        .map_err(|error| generation(format!("failed to create the server certificate: {error}")))?;
    Ok((certificate, key))
}

/// Issues the material into `dir`: the CA `ca`, or a new one when `ca` is
/// `None`, and a server certificate for `target` with a new private key.
///
/// Everything is built and validated in memory before the first file is
/// written, so a CA that cannot sign never replaces working material.
fn issue(
    dir: &Path,
    ca: Option<SigningCa>,
    target: &IssueTarget,
    hostname: Option<&str>,
    now: DateTime<Utc>,
) -> Result<LoadedMaterial, TlsMaterialError> {
    let san = issue_san(target, hostname)?;
    let ca = match ca {
        Some(ca) => ca,
        None => new_ca(now)?,
    };
    let (certificate, key) = new_server_certificate(&ca, &san, now)?;
    let server_pem = pem_line_ends(certificate.pem());
    let key_pem = pem_line_ends(key.serialize_pem());
    let ca_key_pem = pem_line_ends(ca.key.serialize_pem());

    // Validate exactly what is about to be written.
    let material = LoadedMaterial::validate(
        single_certificate(&ca.pem, CA_CERT_FILE)?,
        single_certificate(&server_pem, SERVER_CERT_FILE)?,
        single_private_key(&key_pem, SERVER_KEY_FILE)?,
        &ExpectedAuthority::Snapshot(san),
        now,
    )?;

    write_material(
        dir,
        &[
            (CA_CERT_FILE, ca.pem.clone(), false),
            (CA_KEY_FILE, ca_key_pem, true),
            (SERVER_CERT_FILE, server_pem, false),
            (SERVER_KEY_FILE, key_pem, true),
        ],
    )?;

    let LoadedMaterial {
        ca,
        cert_chain,
        private_key,
        mut summary,
    } = material;
    summary.generated_at = now;
    Ok(LoadedMaterial {
        ca,
        cert_chain,
        private_key,
        summary,
    })
}

/// Creates the material directory, accessible to its owner only.
fn prepare_material_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    restrict_to_owner(dir, true)
}

/// Writes the material files as one replacement.
///
/// Every file that is about to be replaced is read first; a read that fails
/// stops before anything is written. When a write fails half-way, the files
/// replaced before it are put back with their previous content, so a failed
/// issuance does not leave a new certificate next to an old private key. If
/// putting a file back fails too, the error says so: the material is then
/// inconsistent, the next load fails closed, and a resignation repairs it.
fn write_material(
    dir: &Path,
    files: &[(&'static str, String, bool)],
) -> Result<(), TlsMaterialError> {
    prepare_material_dir(dir).map_err(|error| {
        generation(format!("failed to prepare the material directory: {error}"))
    })?;
    remove_stale_temp_files(dir);

    let mut previous = Vec::with_capacity(files.len());
    for (file, _, secret) in files {
        let content = read_material_file(dir, file).map_err(|error| {
            generation(format!(
                "failed to read {file} before replacing it: {error}"
            ))
        })?;
        previous.push(PreviousFile {
            file,
            content,
            secret: *secret,
        });
    }

    for (index, (file, content, secret)) in files.iter().enumerate() {
        if let Err(error) = write_restricted(&dir.join(file), content, *secret) {
            let outcome = match restore_previous(dir, &previous[..index]) {
                Ok(()) => "the previous material was put back".to_string(),
                Err(file) => format!(
                    "putting {file} back failed; resign the certificate to repair the material"
                ),
            };
            return Err(generation(format!(
                "failed to write {file}: {error}; {outcome}"
            )));
        }
    }
    Ok(())
}

/// What a material file held before an issuance replaced it.
struct PreviousFile {
    file: &'static str,
    /// The content, or `None` when the file did not exist.
    content: Option<String>,
    secret: bool,
}

/// Puts the files that were replaced back, the latest replacement first. A
/// file that did not exist before is removed again. The error names the
/// first file that could not be put back.
fn restore_previous(dir: &Path, replaced: &[PreviousFile]) -> Result<(), &'static str> {
    for previous in replaced.iter().rev() {
        let path = dir.join(previous.file);
        let restored = match &previous.content {
            Some(content) => write_restricted(&path, content, previous.secret),
            None => std::fs::remove_file(&path).or_else(|error| {
                if error.kind() == std::io::ErrorKind::NotFound {
                    Ok(())
                } else {
                    Err(error)
                }
            }),
        };
        if let Err(error) = restored {
            tracing::warn!(
                file = %previous.file,
                error = %error,
                "lan: failed to put a LAN TLS file back after a failed write"
            );
            return Err(previous.file);
        }
    }
    Ok(())
}

/// Removes the temporary files a write left behind — a process that crashed
/// or was killed while writing never removed its own. They may hold a copy
/// of a private key.
///
/// A temporary file of this module is called `.<file>.tmp-<pid>-<sequence>`.
/// Every file of that shape in the directory is removed, whichever process
/// wrote it. A file that cannot be removed is logged and left alone: the
/// new material is written regardless.
fn remove_stale_temp_files(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if !is_temporary_file_name(name) {
            continue;
        }
        if let Err(error) = std::fs::remove_file(entry.path()) {
            if error.kind() != std::io::ErrorKind::NotFound {
                tracing::warn!(
                    error = %error,
                    "lan: failed to remove a temporary file left behind in the LAN TLS directory"
                );
            }
        }
    }
}

/// Whether `name` is shaped like a temporary file of this module: a dot, a
/// file name, `.tmp-`, a process id and a sequence number.
fn is_temporary_file_name(name: &str) -> bool {
    let Some((file, suffix)) = name
        .strip_prefix('.')
        .and_then(|name| name.split_once(".tmp-"))
    else {
        return false;
    };
    !file.is_empty()
        && suffix.split_once('-').is_some_and(|(pid, sequence)| {
            !pid.is_empty()
                && !sequence.is_empty()
                && pid
                    .bytes()
                    .chain(sequence.bytes())
                    .all(|byte| byte.is_ascii_digit())
        })
}

/// Writes `content` to `path` through a temporary file in the same directory
/// and a rename, so a reader sees either the old file or the new one.
///
/// The temporary file is restricted from the moment it exists:
///
/// - POSIX: it is created with mode `0600`, and the exact mode is set again
///   before the rename because the umask may have narrowed it.
/// - Windows with `windows-sys`: a private key (`secret`) gets a protected
///   access list for the current user before the rename; the material
///   directory, restricted right before, passes its list down to the others.
/// - The headless build on Windows has no `windows-sys` and tightens nothing:
///   the files keep the access list inherited from the data directory. This
///   is the documented degradation of [`KeyProtection::InheritedFromDataDir`].
///
/// A failure removes the temporary file and leaves `path` as it was. A
/// temporary file name that is taken already — a write that crashed left it
/// behind — is skipped for the next sequence number.
fn write_restricted(path: &Path, content: &str, secret: bool) -> std::io::Result<()> {
    let file_name = path
        .file_name()
        .ok_or_else(|| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "the path has no file name",
            )
        })?
        .to_string_lossy()
        .into_owned();
    let directory = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));

    let mut attempt = 0;
    loop {
        attempt += 1;
        let sequence = TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let temp_path = directory.join(format!(
            ".{file_name}.tmp-{}-{sequence}",
            std::process::id()
        ));
        match write_temporary(&temp_path, path, content, secret) {
            Ok(()) => return Ok(()),
            Err(error)
                if error.kind() == std::io::ErrorKind::AlreadyExists
                    && attempt < TEMP_FILE_ATTEMPTS =>
            {
                continue;
            }
            Err(error) => {
                if let Err(cleanup_error) = std::fs::remove_file(&temp_path) {
                    if cleanup_error.kind() != std::io::ErrorKind::NotFound {
                        tracing::warn!(
                            error = %cleanup_error,
                            "lan: failed to remove a temporary LAN TLS file after a failed write"
                        );
                    }
                }
                return Err(error);
            }
        }
    }
}

/// How many names a write tries before it reports a taken temporary file.
const TEMP_FILE_ATTEMPTS: u32 = 8;

/// Writes `content` to `temp_path`, restricts the file and renames it onto
/// `path`.
fn write_temporary(
    temp_path: &Path,
    path: &Path,
    content: &str,
    secret: bool,
) -> std::io::Result<()> {
    // Only Windows with `windows-sys` tells a private key from a certificate.
    #[cfg(not(all(windows, feature = "windows-sys")))]
    let _ = secret;

    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(OWNER_ONLY_FILE_MODE);
    }
    let mut file = options.open(temp_path)?;
    let written = file
        .write_all(content.as_bytes())
        .and_then(|()| file.sync_all());
    drop(file);
    written?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(
            temp_path,
            std::fs::Permissions::from_mode(OWNER_ONLY_FILE_MODE),
        )?;
    }
    #[cfg(all(windows, feature = "windows-sys"))]
    if secret {
        windows_acl::restrict_to_owner(temp_path, false)?;
    }
    std::fs::rename(temp_path, path)
}

/// Takes the lock that serializes the issuances of this process.
///
/// The lock guards nothing but the order of the writes, so a thread that
/// panicked while it held it leaves nothing inconsistent behind: the lock
/// is taken over instead of failing every later issuance.
fn material_lock() -> MutexGuard<'static, ()> {
    MATERIAL_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

/// The directory of the material for `data_dir`: `<data_dir>/lan-tls`.
///
/// The path comes from [`LanTlsConfig::material_dir`], the one place that
/// knows the name of the directory. Nothing here joins another one.
pub fn material_dir(data_dir: &Path) -> PathBuf {
    LanTlsConfig::default().material_dir(data_dir)
}

/// The material as the LAN listener uses it.
///
/// The private key is a field of this struct and of nothing else: it is in
/// neither the `Debug` output nor the summary nor any log line.
pub struct LoadedMaterial {
    /// The CA certificate. Devices trust it, and the control plane offers it
    /// for download.
    pub ca: CertificateDer<'static>,

    /// The chain the listener sends: the server certificate.
    pub cert_chain: Vec<CertificateDer<'static>>,

    /// The private key of the server certificate.
    pub private_key: PrivateKeyDer<'static>,

    /// What the certificates record.
    pub summary: TlsMaterialSummary,
}

impl fmt::Debug for LoadedMaterial {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // The private key is left out on purpose: it is a secret.
        f.debug_struct("LoadedMaterial")
            .field("cert_chain_len", &self.cert_chain.len())
            .field("summary", &self.summary)
            .field("private_key", &"[secret key elided]")
            .finish()
    }
}

impl LoadedMaterial {
    /// Validates the material for `authority` at `now`, without touching the
    /// file system.
    ///
    /// The checks run in the order that gives the owner the most useful
    /// code. Both certificates have to parse and to be the right kind (a CA
    /// and a server certificate); both have to be valid at `now`
    /// (`cert_expired`); the CA has to have signed the server certificate;
    /// the SAN has to cover the authority (`cert_san_mismatch`); and the
    /// private key has to belong to the server certificate.
    pub fn validate(
        ca: CertificateDer<'static>,
        server_certificate: CertificateDer<'static>,
        private_key: PrivateKeyDer<'static>,
        authority: &ExpectedAuthority,
        now: DateTime<Utc>,
    ) -> Result<Self, TlsMaterialError> {
        let provider = ring_crypto_provider();

        let ca_facts = parse_certificate(&ca).map_err(|reason| invalid(CA_CERT_FILE, reason))?;
        if !ca_facts.is_ca {
            return Err(invalid(CA_CERT_FILE, "is not a CA certificate"));
        }
        check_validity(&ca_facts, "LAN CA certificate", now)?;

        let cert_facts = parse_certificate(&server_certificate)
            .map_err(|reason| invalid(SERVER_CERT_FILE, reason))?;
        if cert_facts.is_ca {
            return Err(invalid(
                SERVER_CERT_FILE,
                "is a CA certificate, not a server certificate",
            ));
        }
        check_validity(&cert_facts, "LAN server certificate", now)?;

        check_chain(&ca, &server_certificate, now, &provider)?;
        // An empty snapshot would pass the coverage check below without
        // checking anything: there is nothing to compare the SAN with.
        if matches!(authority, ExpectedAuthority::Snapshot(entries) if entries.is_empty()) {
            return Err(empty_snapshot());
        }
        let missing = uncovered_authority(authority, &cert_facts.san);
        if !missing.is_empty() {
            return Err(TlsMaterialError::SanMismatch { missing });
        }
        check_private_key(&server_certificate, &private_key, &provider)?;

        Ok(Self {
            summary: TlsMaterialSummary {
                ca_fingerprint_sha256: fingerprint_sha256(&ca),
                cert_fingerprint_sha256: fingerprint_sha256(&server_certificate),
                // An issuance replaces this; a load takes the file time.
                generated_at: cert_facts.not_before,
                not_before: cert_facts.not_before,
                not_after: cert_facts.not_after,
                san: cert_facts.san,
            },
            ca,
            cert_chain: vec![server_certificate],
            private_key,
        })
    }
}

/// Fails with `cert_expired` when `now` is outside the validity of a
/// certificate: `not_before <= now < not_after` has to hold.
fn check_validity(
    facts: &CertificateFacts,
    certificate: &'static str,
    now: DateTime<Utc>,
) -> Result<(), TlsMaterialError> {
    if facts.not_before <= now && now < facts.not_after {
        Ok(())
    } else {
        Err(TlsMaterialError::Expired {
            certificate,
            not_before: facts.not_before,
            not_after: facts.not_after,
        })
    }
}

/// Checks that the CA signed the server certificate and that the server
/// certificate is usable as one, with the verification rustls applies to a
/// chain a client receives.
fn check_chain(
    ca: &CertificateDer<'_>,
    server_certificate: &CertificateDer<'_>,
    now: DateTime<Utc>,
    provider: &rustls::crypto::CryptoProvider,
) -> Result<(), TlsMaterialError> {
    let mut roots = rustls::RootCertStore::empty();
    roots.add(ca.clone()).map_err(|error| {
        invalid(
            CA_CERT_FILE,
            format!("cannot be used as a trust anchor: {error}"),
        )
    })?;
    let parsed = rustls::server::ParsedCertificate::try_from(server_certificate)
        .map_err(|error| invalid(SERVER_CERT_FILE, format!("cannot be parsed: {error}")))?;
    rustls::client::verify_server_cert_signed_by_trust_anchor(
        &parsed,
        &roots,
        &[],
        unix_time(now),
        provider.signature_verification_algorithms.all,
    )
    .map_err(|error| {
        invalid(
            SERVER_CERT_FILE,
            format!("is not a usable server certificate issued by {CA_CERT_FILE}: {error}"),
        )
    })
}

/// Checks that the private key is the one of the server certificate.
fn check_private_key(
    server_certificate: &CertificateDer<'static>,
    private_key: &PrivateKeyDer<'_>,
    provider: &rustls::crypto::CryptoProvider,
) -> Result<(), TlsMaterialError> {
    rustls::sign::CertifiedKey::from_der(
        vec![server_certificate.clone()],
        private_key.clone_key(),
        provider,
    )
    .map(drop)
    .map_err(|error| match error {
        rustls::Error::InconsistentKeys(_) => {
            invalid(SERVER_KEY_FILE, "does not belong to the server certificate")
        }
        other => invalid(
            SERVER_KEY_FILE,
            format!("cannot be used as a private key: {other}"),
        ),
    })
}

/// Reads a file of the material, or fails with `cert_missing`.
fn required_file(dir: &Path, file: &'static str) -> Result<String, TlsMaterialError> {
    read_material_file(dir, file)?.ok_or(TlsMaterialError::Missing { file })
}

/// Loads the material of `data_dir` and validates it for `authority` at
/// `now`.
///
/// Missing material fails with `cert_missing`; only [`ensure_material`]
/// generates it. Material that exists and fails a check is reported with its
/// code and is never replaced.
pub fn load_material(
    data_dir: &Path,
    authority: &ExpectedAuthority,
    now: DateTime<Utc>,
) -> Result<LoadedMaterial, TlsMaterialError> {
    let dir = material_dir(data_dir);
    let mut material = LoadedMaterial::validate(
        single_certificate(&required_file(&dir, CA_CERT_FILE)?, CA_CERT_FILE)?,
        single_certificate(&required_file(&dir, SERVER_CERT_FILE)?, SERVER_CERT_FILE)?,
        single_private_key(&required_file(&dir, SERVER_KEY_FILE)?, SERVER_KEY_FILE)?,
        authority,
        now,
    )?;

    // A certificate does not say when it was issued. The modification time
    // of the certificate file is the closest record of it.
    if let Ok(modified) =
        std::fs::metadata(dir.join(SERVER_CERT_FILE)).and_then(|metadata| metadata.modified())
    {
        material.summary.generated_at = DateTime::<Utc>::from(modified);
    }

    // A key that another account can read is reported, not refused: the
    // material is correct; only the protection of the file is not what an
    // issuance sets up.
    for file in [SERVER_KEY_FILE, CA_KEY_FILE] {
        let path = dir.join(file);
        if matches!(key_file_is_restricted(&path), Ok(false)) {
            tracing::warn!(
                file = %file,
                "lan: found the LAN TLS private key readable by other accounts"
            );
        }
    }

    Ok(material)
}

/// Whether each file the listener serves from exists.
#[derive(Debug, Clone, Copy)]
struct Presence {
    ca: bool,
    server_cert: bool,
    server_key: bool,
}

impl Presence {
    /// Looks at the material directory.
    fn probe(dir: &Path) -> Result<Self, TlsMaterialError> {
        let exists = |file: &'static str| -> Result<bool, TlsMaterialError> {
            Ok(read_material_file(dir, file)?.is_some())
        };
        Ok(Self {
            ca: exists(CA_CERT_FILE)?,
            server_cert: exists(SERVER_CERT_FILE)?,
            server_key: exists(SERVER_KEY_FILE)?,
        })
    }

    /// Whether the three files the listener serves from exist.
    fn serving(&self) -> bool {
        self.ca && self.server_cert && self.server_key
    }
}

/// Reads `file` of the material directory `dir`. `None` when it does not
/// exist; any other failure is an error.
fn read_material_file(dir: &Path, file: &'static str) -> Result<Option<String>, TlsMaterialError> {
    match std::fs::read_to_string(dir.join(file)) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(TlsMaterialError::Io {
            operation: "read the LAN TLS material",
            error,
        }),
    }
}

// ---------------------------------------------------------------------------
// Generating, ensuring and resigning
// ---------------------------------------------------------------------------

/// What [`ensure_material`] returns.
#[derive(Debug)]
pub struct EnsuredMaterial {
    /// The material, generated or loaded, validated for the authority.
    pub material: LoadedMaterial,

    /// Whether this call generated the material. The caller records the
    /// summary of `material` in the configuration when it did.
    pub generated: bool,
}

/// Logs an issuance. Only public facts: never a private key.
fn log_issued(message: &'static str, summary: &TlsMaterialSummary) {
    tracing::info!(
        fingerprint = %summary.cert_fingerprint_sha256,
        ca_fingerprint = %summary.ca_fingerprint_sha256,
        san_count = %summary.san.len(),
        not_after = %summary.not_after.to_rfc3339(),
        "{message}"
    );
}

/// What [`issue_with_existing_ca`] did with the CA.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CaUse {
    /// The CA on disk signed the new certificate.
    Reused,
    /// A new CA was created, because there was none or it could not sign.
    Created,
}

impl CaUse {
    /// The log message of an issuance, by what happened to the CA.
    fn log_message(self) -> &'static str {
        match self {
            Self::Reused => "lan: issued the LAN server certificate with the existing CA",
            Self::Created => "lan: generated the LAN CA and the server certificate",
        }
    }
}

/// Makes sure there is material to serve: issues it when it is missing and
/// validates it when it exists.
///
/// This is the call of the enable path (the owner panel, and the start-up
/// that restores LAN access). `config` is the configuration the listener is
/// about to serve — the one on disk, or the one an enable is about to
/// persist — and it has to pass its rules ([`LanConfig::validate`]).
///
/// A partial material counts as missing: the server certificate and its
/// private key are issued again, while the CA is kept when it is intact, so
/// that paired devices keep their trust in it. Material that can be served,
/// and fails a check, is reported with its code (`cert_expired`,
/// `cert_san_mismatch`, `cert_invalid`) and is left alone: the owner
/// resigns with [`resign_material`].
///
/// While the material is missing, `tls.san` may still be empty because
/// nothing was issued yet, so no authority can be derived from it. The
/// material is then issued for [`IssueTarget::from_config`] alone; the
/// authority of [`ExpectedAuthority::from_config`] is needed only to
/// validate material that exists. The network interfaces are enumerated only
/// when material has to be issued.
///
/// A caller that gets `generated == true` writes the summary into `tls.*`
/// of the configuration under its lock; see the module documentation.
pub fn ensure_material(
    data_dir: &Path,
    config: &LanConfig,
    hostname: Option<&str>,
    now: DateTime<Utc>,
) -> Result<EnsuredMaterial, TlsMaterialError> {
    let _guard = material_lock();
    let dir = material_dir(data_dir);
    if Presence::probe(&dir)?.serving() {
        let authority = ExpectedAuthority::from_config(config)?;
        return Ok(EnsuredMaterial {
            material: load_material(data_dir, &authority, now)?,
            generated: false,
        });
    }
    let target = IssueTarget::from_config(config)?;
    let (material, ca) = issue_with_existing_ca(&dir, &target, hostname, now)?;
    log_issued(ca.log_message(), &material.summary);
    Ok(EnsuredMaterial {
        material,
        generated: true,
    })
}

/// Generates a new CA and the server certificate for `target`, with new
/// private keys. [`ensure_material`] is the call that keeps an intact CA.
///
/// Refuses with [`TlsMaterialError::AlreadyExists`] when the serving set is
/// already complete: material that exists is only replaced through
/// [`resign_material`]. `hostname` is the host name of this machine as a
/// DNS SAN, from [`local_hostname`]; `None` leaves the DNS SAN out.
///
/// A write that fails half-way puts back every file it had replaced;
/// when that fails too, the error names the file it could not put back and
/// the material needs a resignation.
pub fn generate_material(
    data_dir: &Path,
    target: &IssueTarget,
    hostname: Option<&str>,
    now: DateTime<Utc>,
) -> Result<TlsMaterialSummary, TlsMaterialError> {
    let _guard = material_lock();
    let dir = material_dir(data_dir);
    if Presence::probe(&dir)?.serving() {
        return Err(TlsMaterialError::AlreadyExists);
    }
    let material = issue(&dir, None, target, hostname, now)?;
    log_issued(CaUse::Created.log_message(), &material.summary);
    Ok(material.summary)
}

/// Issues a server certificate, signing it with the CA on disk when that
/// can still sign and creating a new CA otherwise.
///
/// Keeping the CA keeps the trust the paired devices placed in it: a lost
/// server certificate, or a write that failed half-way, does not change the
/// CA the devices know.
fn issue_with_existing_ca(
    dir: &Path,
    target: &IssueTarget,
    hostname: Option<&str>,
    now: DateTime<Utc>,
) -> Result<(LoadedMaterial, CaUse), TlsMaterialError> {
    let existing = load_signing_ca(dir);
    let reusing = existing.is_some();
    match issue(dir, existing, target, hostname, now) {
        Ok(material) => Ok((material, CaUse::Reused)),
        // The CA on disk could not issue a valid certificate, an expired CA
        // for one. Issuing is the path that replaces material, so the CA is
        // created anew.
        Err(error @ (TlsMaterialError::Invalid { .. } | TlsMaterialError::Expired { .. }))
            if reusing =>
        {
            let material = issue(dir, None, target, hostname, now)?;
            tracing::warn!(
                error = %error,
                "lan: created a new CA because the existing one could not issue the server certificate"
            );
            Ok((material, CaUse::Created))
        }
        Err(error) => Err(error),
    }
}

/// Resigns the server certificate: a new certificate with a new private key
/// for `target`, after which every session is invalidated through
/// `invalidator` with
/// [`InvalidateReason::ServerCertificateRotated`](crate::lan::state_store::InvalidateReason::ServerCertificateRotated).
///
/// This is the only path that replaces material that can be served, and the
/// owner asks for it (`POST /api/lan/cert/resign`). The CA is reused when
/// both of its files exist and it can still sign; otherwise a new CA is
/// created together with the certificate. The sessions are invalidated only
/// after the new material is on disk.
///
/// A write that fails half-way puts back every file it had replaced, so the
/// previous material is served on and no session is invalidated. When
/// putting a file back fails too, the error names that file: the material is
/// then inconsistent, the next load fails closed, and another resignation
/// repairs it.
pub fn resign_material(
    data_dir: &Path,
    target: &IssueTarget,
    hostname: Option<&str>,
    now: DateTime<Utc>,
    invalidator: &dyn SessionInvalidator,
) -> Result<TlsMaterialSummary, TlsMaterialError> {
    let _guard = material_lock();
    let dir = material_dir(data_dir);
    let (material, ca) = issue_with_existing_ca(&dir, target, hostname, now)?;

    invalidator.invalidate_all(InvalidateReason::ServerCertificateRotated);
    log_issued(ca.log_message(), &material.summary);
    Ok(material.summary)
}

/// The CA an issuance should reuse: both CA files exist, and the
/// certificate is a CA that the key parses with. `None` asks for a new CA.
fn load_signing_ca(dir: &Path) -> Option<SigningCa> {
    let certificate_pem = read_material_file(dir, CA_CERT_FILE).ok()??;
    let key_pem = read_material_file(dir, CA_KEY_FILE).ok()??;
    let der = single_certificate(&certificate_pem, CA_CERT_FILE).ok()?;
    if !certificate_facts(&der).is_ok_and(|facts| facts.is_ca) {
        return None;
    }
    let key = KeyPair::from_pem(&key_pem).ok()?;
    Some(SigningCa {
        der,
        pem: pem_line_ends(certificate_pem),
        key,
    })
}

// ---------------------------------------------------------------------------
// Control plane reads and the server configuration
// ---------------------------------------------------------------------------

/// The CA certificate as PEM, for the download the owner panel offers.
///
/// The certificate is checked to be one; the text is what the material
/// holds. Missing material fails with `cert_missing`.
pub fn export_ca_pem(data_dir: &Path) -> Result<String, TlsMaterialError> {
    let dir = material_dir(data_dir);
    let pem = required_file(&dir, CA_CERT_FILE)?;
    single_certificate(&pem, CA_CERT_FILE)?;
    Ok(pem)
}

/// The SHA-256 fingerprint of the server certificate, in the format of
/// `openssl x509 -noout -fingerprint -sha256`, for the owner to compare it
/// out of band.
///
/// Only the control plane exposes this value. Missing material fails with
/// `cert_missing`; material that does not parse fails with `cert_invalid`.
pub fn server_certificate_fingerprint(data_dir: &Path) -> Result<String, TlsMaterialError> {
    let dir = material_dir(data_dir);
    let pem = required_file(&dir, SERVER_CERT_FILE)?;
    Ok(fingerprint_sha256(&single_certificate(
        &pem,
        SERVER_CERT_FILE,
    )?))
}

/// A ticket producer that issues nothing, so that no connection resumes an
/// earlier one.
#[derive(Debug)]
struct NoTickets;

impl rustls::server::ProducesTickets for NoTickets {
    fn enabled(&self) -> bool {
        false
    }

    fn lifetime(&self) -> u32 {
        0
    }

    fn encrypt(&self, _plain: &[u8]) -> Option<Vec<u8>> {
        None
    }

    fn decrypt(&self, _cipher: &[u8]) -> Option<Vec<u8>> {
        None
    }
}

/// Builds the TLS configuration of the LAN listener from validated material.
///
/// The crypto provider is the ring one, passed explicitly through
/// [`rustls::ServerConfig::builder_with_provider`]; nothing here relies on a
/// default provider installed for the process. The configuration:
///
/// - announces `http/1.1` and nothing else through ALPN ([`ALPN_HTTP_1_1`]);
/// - never resumes a session: no session is stored, no ticket is issued and
///   no TLS 1.3 ticket is sent. A certificate rotation therefore reaches
///   every connection, and no client can skip the handshake;
/// - accepts no early data: [`rustls::ServerConfig::max_early_data_size`]
///   is `0`, so 0-RTT is off, and the server speaks only after the handshake
///   is complete (`send_half_rtt_data` is `false`);
/// - asks for no client certificate: devices authenticate with their session
///   cookie, never with TLS.
///
/// Every failure is `cert_invalid`: the key does not belong to the
/// certificate, or rustls cannot load either.
pub fn build_server_config(
    material: &LoadedMaterial,
) -> Result<rustls::ServerConfig, TlsMaterialError> {
    let mut config = rustls::ServerConfig::builder_with_provider(Arc::new(ring_crypto_provider()))
        .with_safe_default_protocol_versions()
        .map_err(|error| TlsMaterialError::Internal {
            reason: format!("the ring provider supports no default protocol version: {error}"),
        })?
        .with_no_client_auth()
        .with_single_cert(
            material.cert_chain.clone(),
            material.private_key.clone_key(),
        )
        .map_err(|error| match error {
            rustls::Error::InconsistentKeys(_) => {
                invalid(SERVER_KEY_FILE, "does not belong to the server certificate")
            }
            other => invalid(
                SERVER_CERT_FILE,
                format!("cannot be loaded as a server certificate: {other}"),
            ),
        })?;
    config.alpn_protocols = vec![ALPN_HTTP_1_1.to_vec()];
    config.session_storage = Arc::new(rustls::server::NoServerSessionStorage {});
    config.ticketer = Arc::new(NoTickets);
    config.send_tls13_tickets = 0;
    config.max_early_data_size = 0;
    config.send_half_rtt_data = false;
    Ok(config)
}
