//! The request and response contracts of LAN access: the public pairing
//! endpoints, the owner endpoints of the local control plane and their error
//! codes.
//!
//! These types are the contract that the LAN pipeline (task T2.3), the owner
//! endpoints (task T2.4) and the frontend (task T3.1) share. They carry data
//! only: nothing here reads or writes state, authenticates a session or sets
//! a cookie. How a cookie is built and attached belongs to the pipeline.
//!
//! # JSON shape
//!
//! Every struct serializes to the JSON of the phase package (§4.13): field
//! names are `snake_case`, enums are `snake_case` strings and timestamps are
//! RFC 3339. Request types refuse unknown fields, so a misspelled key is a
//! `400 invalid_request` instead of a silently ignored value.
//!
//! # Error bodies
//!
//! Every error response has the same shape, `{"error":"<code>"}`, expressed
//! by [`LanErrorBody`]. The body is fixed: it never echoes a path, a header
//! or anything else a requester supplied. [`LanErrorCode`] is the closed set
//! of codes together with the HTTP status each one uses.
//!
//! # Secrets in responses
//!
//! One response carries a secret exactly once, when it is created:
//! [`CreateInviteResponse`] carries the invite code and the share link that
//! contains it. The session a redeem issues never appears in any body: the
//! pipeline puts its tokens into cookies and keeps them out of every body
//! it writes.

use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::fmt;
use std::net::SocketAddr;

use crate::lan::config::{
    LanConfig, LanPairingConfig, LanRateLimitConfig, LanSanEntry, LanSessionConfig,
};
use crate::lan::session::AuthoritySet;

/// Path of the public pairing page on the LAN listener.
pub const PAIRING_PAGE_PATH: &str = "/lan/pairing";

/// Path of the public endpoint that redeems an invite code.
pub const PAIRING_REDEEM_PATH: &str = "/lan/pairing/redeem";

/// Path of the public endpoint that polls the state of a pairing request.
pub const PAIRING_STATUS_PATH: &str = "/lan/pairing/status";

/// Prefix of every owner endpoint of the local control plane.
pub const OWNER_PATH_PREFIX: &str = "/api/lan";

/// `GET` and `PUT`: read or write the LAN settings.
pub const OWNER_SETTINGS_PATH: &str = "/api/lan/settings";

/// `GET`: the running state of LAN access.
pub const OWNER_STATUS_PATH: &str = "/api/lan/status";

/// `GET`: the bindable addresses of this machine.
pub const OWNER_INTERFACES_PATH: &str = "/api/lan/interfaces";

/// `POST`: start the LAN listener.
pub const OWNER_ENABLE_PATH: &str = "/api/lan/enable";

/// `POST`: stop the LAN listener and invalidate every session.
pub const OWNER_DISABLE_PATH: &str = "/api/lan/disable";

/// `GET`: the SHA-256 fingerprint of the server certificate.
pub const OWNER_CERT_FINGERPRINT_PATH: &str = "/api/lan/cert/fingerprint";

/// `GET`: the CA certificate, as PEM bytes.
pub const OWNER_CERT_CA_PATH: &str = "/api/lan/cert/ca";

/// `POST`: issue new certificate material and invalidate every session.
pub const OWNER_CERT_RESIGN_PATH: &str = "/api/lan/cert/resign";

/// `POST`: create an invite.
pub const OWNER_INVITES_PATH: &str = "/api/lan/invites";

/// `GET`: the pairing requests that wait for a decision.
pub const OWNER_PENDING_PATH: &str = "/api/lan/pending";

/// `GET`: the list of sessions.
pub const OWNER_SESSIONS_PATH: &str = "/api/lan/sessions";

/// `POST`: invalidate every session.
pub const OWNER_REVOKE_ALL_PATH: &str = "/api/lan/sessions/revoke-all";

/// `POST`: rename a session.
pub const OWNER_RENAME_SESSION_PATH: &str = "/api/lan/sessions/:id/rename";

/// `POST`: rename a pending pairing request.
pub const OWNER_RENAME_PENDING_PATH: &str = "/api/lan/pending/:id/rename";

/// Media type of the `GET /api/lan/cert/ca` response.
pub const CA_MEDIA_TYPE: &str = "application/x-pem-file";

/// The request header that carries the `poll_token` to
/// `POST /lan/pairing/status`.
pub const POLL_TOKEN_HEADER: &str = "X-Lan-Poll-Token";

/// The request header that carries the CSRF token on authenticated
/// non-idempotent requests.
pub const CSRF_HEADER: &str = "X-CSRF-Token";

/// Name of the cookie that holds the CSRF token. It is readable by scripts:
/// the frontend copies it into [`CSRF_HEADER`].
pub const CSRF_COOKIE: &str = "lan_csrf";

/// Name of the cookie that holds the session token. It is `HttpOnly`.
pub const SESSION_COOKIE: &str = "lan_session";

/// The response header that marks every response of the LAN listener.
pub const LAN_RESPONSE_HEADER: &str = "X-RepoHarbor-Lan";

/// The request header every call to the local control plane has to carry,
/// with the value `1`.
pub const CONTROL_HEADER: &str = "X-RepoHarbor-Control";

/// The closed set of error codes of LAN access (§4.13).
///
/// The JSON form is the `snake_case` name of the variant, so the type
/// serializes to the `error` field of an error body directly.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LanErrorCode {
    /// `401`. No session, or a session that is invalid, expired, revoked or
    /// bound to another authority. The reasons are deliberately not told
    /// apart.
    Unauthenticated,
    /// `401`. An invite code is unknown, consumed, expired or revoked, or a
    /// `poll_token` is missing, invalid or already used. All of these share
    /// one body.
    PairingRejected,
    /// `403`. A request the LAN pipeline or the control plane refuses: a bad
    /// `Host`, `Origin`, `Sec-Fetch-Site` or CSRF token, the control plane
    /// reached over LAN, or a control-plane request that fails the admission
    /// checks.
    Forbidden,
    /// `400`. The body of a request is malformed: an unknown field, a device
    /// name that is empty or too long, or an invite code that is not
    /// canonical base32.
    InvalidRequest,
    /// `400`. The LAN configuration violates a rule. The rule is not reported.
    InvalidLanConfig,
    /// `404`. A resource of the control plane does not exist: an invite, a
    /// pairing request or a session id that is unknown or already gone.
    NotFound,
    /// `409`. A control-plane action was called while LAN access is off.
    LanDisabled,
    /// `503`. The LAN context is not installed or is sealed, as after a
    /// factory reset. Every owner endpoint answers this.
    LanUnavailable,
    /// `409`. The LAN port is taken. The listener is never moved to another
    /// port.
    PortInUse,
    /// `409`. The certificate material is missing and could not be generated.
    CertMissing,
    /// `409`. The server certificate is expired or not valid yet; it has to be
    /// reissued.
    CertExpired,
    /// `409`. The binding address is not covered by the certificate; it has to
    /// be reissued.
    CertSanMismatch,
    /// `409`. `REPOHARBOR_LAN_ACCESS=off` is in effect for this process, so
    /// LAN access cannot be enabled until the variable is removed and the
    /// process restarts.
    ForcedOffByEnv,
    /// `409`. Another invite is still valid, so no new one can be created.
    InviteLimitReached,
    /// `429`. A rate limit was hit. The response carries `Retry-After`.
    RateLimited,
    /// `400`. `tls.material_dir` is not the one supported directory.
    TlsMaterialDirUnsupported,
}

impl LanErrorCode {
    /// Every error code, in the order of the table in §4.13.
    pub const ALL: [Self; 16] = [
        Self::Unauthenticated,
        Self::PairingRejected,
        Self::Forbidden,
        Self::InvalidRequest,
        Self::InvalidLanConfig,
        Self::NotFound,
        Self::LanDisabled,
        Self::PortInUse,
        Self::CertSanMismatch,
        Self::CertExpired,
        Self::InviteLimitReached,
        Self::ForcedOffByEnv,
        Self::CertMissing,
        Self::TlsMaterialDirUnsupported,
        Self::RateLimited,
        Self::LanUnavailable,
    ];

    /// The stable `snake_case` wire name of this code.
    pub const fn code(self) -> &'static str {
        match self {
            Self::Unauthenticated => "unauthenticated",
            Self::PairingRejected => "pairing_rejected",
            Self::Forbidden => "forbidden",
            Self::InvalidRequest => "invalid_request",
            Self::InvalidLanConfig => "invalid_lan_config",
            Self::NotFound => "not_found",
            Self::LanDisabled => "lan_disabled",
            Self::LanUnavailable => "lan_unavailable",
            Self::PortInUse => "port_in_use",
            Self::CertMissing => "cert_missing",
            Self::CertExpired => "cert_expired",
            Self::CertSanMismatch => "cert_san_mismatch",
            Self::ForcedOffByEnv => "forced_off_by_env",
            Self::InviteLimitReached => "invite_limit_reached",
            Self::RateLimited => "rate_limited",
            Self::TlsMaterialDirUnsupported => "tls_material_dir_unsupported",
        }
    }

    /// The HTTP status that goes with this code.
    pub fn http_status(self) -> StatusCode {
        match self {
            Self::Unauthenticated | Self::PairingRejected => StatusCode::UNAUTHORIZED,
            Self::Forbidden => StatusCode::FORBIDDEN,
            Self::InvalidRequest | Self::InvalidLanConfig | Self::TlsMaterialDirUnsupported => {
                StatusCode::BAD_REQUEST
            }
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::LanDisabled
            | Self::PortInUse
            | Self::CertMissing
            | Self::CertExpired
            | Self::CertSanMismatch
            | Self::ForcedOffByEnv
            | Self::InviteLimitReached => StatusCode::CONFLICT,
            Self::RateLimited => StatusCode::TOO_MANY_REQUESTS,
            Self::LanUnavailable => StatusCode::SERVICE_UNAVAILABLE,
        }
    }

    /// The fixed error body of this code.
    pub fn body(self) -> LanErrorBody {
        LanErrorBody {
            error: self,
            detail: None,
        }
    }

    /// The code whose wire name is `code`, or `None` when `code` is not one
    /// of the codes of this phase.
    ///
    /// The owner endpoints use it to turn the error codes other parts record,
    /// such as `last_error` of the runtime status, into a response without
    /// repeating the names.
    pub fn from_code(code: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|known| known.code() == code)
    }
}

/// The body of every error response: `{"error":"<code>"}`, optionally with a
/// `detail` field that carries a human-readable hint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LanErrorBody {
    /// The error code.
    pub error: LanErrorCode,

    /// A human-readable hint that explains why the error occurred and what the
    /// user can do about it. Absent when the code alone is self-explanatory.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub detail: Option<String>,
}

impl LanErrorBody {
    /// The body of `error` without a detail.
    pub fn new(error: LanErrorCode) -> Self {
        Self {
            error,
            detail: None,
        }
    }

    /// The body of `error` with a human-readable `detail`.
    pub fn with_detail(error: LanErrorCode, detail: impl Into<String>) -> Self {
        Self {
            error,
            detail: Some(detail.into()),
        }
    }

    /// The HTTP status that goes with the body.
    pub fn http_status(&self) -> StatusCode {
        self.error.http_status()
    }

    /// The body as compact JSON.
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| {
            // A unit variant of a plain enum always serializes; the fallback
            // only keeps the function total.
            "{\"error\":\"unauthenticated\"}".to_string()
        })
    }
}

/// The state of a pairing request, as both pairing endpoints report it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PairingState {
    /// The owner has not decided yet.
    Pending,
    /// The owner approved the request.
    Approved,
    /// The owner rejected the request. The device has to pair again.
    Rejected,
}

/// `POST /lan/pairing/redeem`.
///
/// The type is for reading a request only. Its `Debug` output does not show
/// the invite code.
#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RedeemRequest {
    /// The invite code, as displayed or normalized: grouping hyphens,
    /// whitespace and lower-case letters are accepted.
    pub invite: String,

    /// The name the device shows in the owner panel. At most 64 Unicode
    /// scalar values once control characters are stripped.
    pub device_name: String,
}

impl fmt::Debug for RedeemRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // The invite code is a credential: it is never part of a debug line.
        f.debug_struct("RedeemRequest")
            .field("invite", &"[redacted]")
            .field("device_name", &self.device_name)
            .finish()
    }
}

/// The successful response of `POST /lan/pairing/redeem`: a `200` that
/// reports the `approved` state.
///
/// The redeem issues the session itself, and its tokens travel in the
/// `Set-Cookie` headers of this response (`lan_session` and `lan_csrf`),
/// never in the body. No `poll_token` exists in the share-link flow.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RedeemResponse {
    /// Always [`PairingState::Approved`].
    pub state: PairingState,
}

impl RedeemResponse {
    /// The `approved` response of a redeem that issued a session.
    pub const fn approved() -> Self {
        Self {
            state: PairingState::Approved,
        }
    }
}

/// The body variant of `POST /lan/pairing/status`.
///
/// The `poll_token` travels in the [`POLL_TOKEN_HEADER`] request header or
/// in this body. It must never be put into the query string of a URL: query
/// strings end up in server logs, proxy logs, browser history and the
/// `Referer` header. A token found in a query string has to be ignored by
/// the pipeline; the request counts as one without a token.
/// The endpoint serves the legacy decision flow: a state file of an earlier
/// version may hold a pending record whose device holds this token.
///
/// The type is for reading a request only. Its `Debug` output does not show
/// the token.
#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StatusPollRequest {
    /// The `poll_token` of the legacy pairing request the device holds.
    pub poll_token: String,
}

impl fmt::Debug for StatusPollRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("StatusPollRequest")
            .field("poll_token", &"[redacted]")
            .finish()
    }
}

/// The response of `POST /lan/pairing/status`.
///
/// For [`PairingState::Approved`] the pipeline also sets the session and
/// CSRF cookies; those are not part of this body.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatusPollResponse {
    /// The state of the pairing request.
    pub state: PairingState,
}

impl StatusPollResponse {
    /// The response that reports `state`.
    pub const fn new(state: PairingState) -> Self {
        Self { state }
    }
}

/// The certificate facts the owner panel shows. They are recorded by the
/// task that issues the certificate and are read-only here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LanTlsFacts {
    /// SHA-256 of the server certificate, as lower-case hex, for the
    /// out-of-band check. `None` until a certificate exists.
    pub cert_fingerprint_sha256: Option<String>,

    /// When the current certificate was issued.
    pub generated_at: Option<DateTime<Utc>>,

    /// When the current certificate expires.
    pub not_after: Option<DateTime<Utc>>,

    /// The addresses and host names the certificate covers.
    pub san: Vec<LanSanEntry>,
}

/// `GET /api/lan/settings`: the LAN configuration as the owner panel reads
/// it.
///
/// Nothing in it is a secret: the configuration file holds no key and no
/// credential. `enabled` is reported but changed through the `enable` and
/// `disable` endpoints only, and the certificate fields change through
/// `cert/resign` only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LanSettingsResponse {
    /// Whether LAN access is enabled in the persisted configuration.
    pub enabled: bool,

    /// The address the listener binds, when one address is configured.
    pub bind_address: Option<String>,

    /// Whether the listener binds every interface.
    pub bind_all_interfaces: bool,

    /// When the owner confirmed binding every interface.
    pub bind_all_confirmed_at: Option<DateTime<Utc>>,

    /// The LAN listener port.
    pub port: u16,

    /// The limits of the pairing flow.
    pub pairing: LanPairingConfig,

    /// The limits of authenticated sessions.
    pub session: LanSessionConfig,

    /// The limits of unauthenticated requests.
    pub rate_limit: LanRateLimitConfig,

    /// The facts of the server certificate.
    pub tls: LanTlsFacts,
}

impl From<&LanConfig> for LanSettingsResponse {
    fn from(config: &LanConfig) -> Self {
        Self {
            enabled: config.enabled,
            bind_address: config.bind_address.clone(),
            bind_all_interfaces: config.bind_all_interfaces,
            bind_all_confirmed_at: config.bind_all_confirmed_at,
            port: config.port,
            pairing: config.pairing,
            session: config.session,
            rate_limit: config.rate_limit,
            tls: LanTlsFacts {
                cert_fingerprint_sha256: config.tls.cert_fingerprint_sha256.clone(),
                generated_at: config.tls.generated_at,
                not_after: config.tls.not_after,
                san: config.tls.san.clone(),
            },
        }
    }
}

/// `PUT /api/lan/settings`: the fields of the LAN configuration the owner
/// may write.
///
/// Every field is optional: an absent field keeps its stored value. The two
/// ways to bind are kept exclusive: naming an address selects that address,
/// and asking for every interface clears the address.
///
/// `enabled` and the certificate fields are not part of it on purpose; they
/// change through `enable`, `disable` and `cert/resign`, because each of
/// those operations also starts or stops the listener or invalidates
/// sessions.
///
/// # Exception for the nested limits
///
/// `pairing`, `session` and `rate_limit` are the configuration types
/// themselves. Unlike the rest of this module, those three nested objects do
/// not refuse unknown fields, and a key they leave out takes its default
/// value instead of failing the request. The whole configuration is
/// validated after the update is applied, so an update can still be refused
/// as a whole with `invalid_lan_config`.
///
/// The type is for reading a request only.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateLanSettingsRequest {
    /// The address to bind, as an IP literal. Setting it selects this one
    /// address and clears `bind_all_interfaces`.
    pub bind_address: Option<String>,

    /// Whether to bind every interface. `true` clears `bind_address` and
    /// needs `bind_all_confirmed`; otherwise the configuration stays
    /// invalid and is refused.
    pub bind_all_interfaces: Option<bool>,

    /// The owner's confirmation of binding every interface: `true` records
    /// the confirmation, `false` withdraws it.
    pub bind_all_confirmed: Option<bool>,

    /// The LAN listener port. It must differ from the port of the local
    /// control plane.
    pub port: Option<u16>,

    /// New limits of the pairing flow.
    pub pairing: Option<LanPairingConfig>,

    /// New limits of authenticated sessions. Sessions never renew, so
    /// `renewal_allowed` has to stay `false`.
    pub session: Option<LanSessionConfig>,

    /// New limits of unauthenticated requests.
    pub rate_limit: Option<LanRateLimitConfig>,
}

impl UpdateLanSettingsRequest {
    /// Writes the fields that are present into `config`.
    ///
    /// A confirmation of binding every interface is recorded as `now`. The
    /// result is not validated here: the caller runs [`LanConfig::validate`]
    /// afterwards and answers `400 invalid_lan_config` when it fails, so that
    /// an invalid configuration is never stored.
    pub fn apply(&self, config: &mut LanConfig, now: DateTime<Utc>) {
        if let Some(bind_all) = self.bind_all_interfaces {
            config.bind_all_interfaces = bind_all;
            if bind_all {
                // Exactly one of the two ways to bind can be configured.
                config.bind_address = None;
            }
        }
        if let Some(address) = &self.bind_address {
            config.bind_address = Some(address.clone());
            config.bind_all_interfaces = false;
        }
        if let Some(confirmed) = self.bind_all_confirmed {
            config.bind_all_confirmed_at = if confirmed { Some(now) } else { None };
        }
        if let Some(port) = self.port {
            config.port = port;
        }
        if let Some(pairing) = self.pairing {
            config.pairing = pairing;
        }
        if let Some(session) = self.session {
            config.session = session;
        }
        if let Some(rate_limit) = self.rate_limit {
            config.rate_limit = rate_limit;
        }
    }
}

/// Why LAN access is not listening, in the priority the status endpoint
/// reports (implementation decision E7). It is a reason for a panel to
/// show, not an error code for a response.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LanStoppedBy {
    /// `REPOHARBOR_LAN_ACCESS=off` is in effect for this process.
    EnvOff,
    /// The host is paused. LAN access has to be enabled again afterwards.
    HostPause,
    /// LAN access is disabled in the persisted configuration.
    LanDisabled,
    /// LAN access is enabled but the last start failed; `last_error` says
    /// why.
    StartFailed,
}

/// `GET /api/lan/status`: the running state of LAN access.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LanStatusResponse {
    /// Whether LAN access is enabled in the persisted configuration.
    pub enabled: bool,

    /// Whether the listener accepts connections right now.
    pub listening: bool,

    /// The address the listener is configured to bind, when one address is
    /// configured.
    pub bind_address: Option<String>,

    /// Whether the listener is configured to bind every interface.
    pub bind_all_interfaces: bool,

    /// The LAN listener port.
    pub port: u16,

    /// Why the listener is not running, when it is not.
    pub stopped_by: Option<LanStoppedBy>,

    /// The error code of the most recent failed start, when there was one.
    pub last_error: Option<String>,

    /// When `last_error` was recorded.
    pub last_error_at: Option<DateTime<Utc>>,

    /// The addresses and host names the server certificate covers.
    pub san: Vec<LanSanEntry>,

    /// SHA-256 of the server certificate, as lower-case hex, when a
    /// certificate exists.
    pub cert_fingerprint_sha256: Option<String>,

    /// How many sessions are valid right now.
    pub sessions_count: usize,

    /// How many pairing requests wait for a decision. Only requests in the
    /// `pending` state are counted: an approved request that the device has
    /// not collected yet is not part of this number.
    pub pending_count: usize,

    /// The URL a remote device should visit to pair, when the listener is
    /// running. It is `https://<address>:<port>`, computed from the effective
    /// bind address and the port.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub access_url: Option<String>,
}

/// The address family of a bindable address.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LanAddressFamily {
    /// An IPv4 address.
    Ipv4,
    /// An IPv6 address.
    Ipv6,
}

/// One bindable address of this machine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LanInterface {
    /// The address, without a zone identifier.
    pub address: String,

    /// Whether the address is IPv4 or IPv6.
    pub family: LanAddressFamily,

    /// Whether the current server certificate already covers the address.
    /// An address it does not cover needs a `cert/resign` before it can be
    /// bound.
    pub in_san: bool,

    /// Whether this is the address the backend would auto-select for
    /// one-click enable. The frontend highlights it so the user knows which
    /// address the system would pick.
    #[serde(default)]
    pub recommended: bool,
}

/// `GET /api/lan/interfaces`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LanInterfacesResponse {
    /// The non-loopback, non-link-local unicast addresses of this machine.
    /// Loopback, link-local and multicast addresses are never listed.
    pub interfaces: Vec<LanInterface>,

    /// The address the backend would auto-select for one-click enable, when
    /// one is available. The frontend uses it to pre-fill and highlight the
    /// recommended choice.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub recommended: Option<String>,
}

/// The response of a successful `POST /api/lan/enable`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnableLanResponse {
    /// Whether the listener accepts connections after the call. It is always
    /// `true`: a failed start is an error response instead.
    pub listening: bool,

    /// The address and port the listener is bound to.
    pub listen_addr: Option<SocketAddr>,

    /// SHA-256 of the server certificate, for the out-of-band check. The
    /// panel shows it right after enabling, because it may have been created
    /// by this call.
    pub cert_fingerprint_sha256: Option<String>,

    /// The URL a remote device should visit to pair, when the listener is
    /// running. It is `https://<address>:<port>`.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub access_url: Option<String>,
}

/// The response of a successful `POST /api/lan/disable`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DisableLanResponse {
    /// How many sessions the call invalidated.
    pub revoked_sessions: usize,
}

/// `GET /api/lan/cert/fingerprint`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CertificateFingerprintResponse {
    /// SHA-256 of the server certificate, as lower-case hex. `None` when no
    /// certificate exists yet.
    pub cert_fingerprint_sha256: Option<String>,
}

/// The response of a successful `POST /api/lan/cert/resign`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResignCertificateResponse {
    /// SHA-256 of the new server certificate, as lower-case hex.
    pub cert_fingerprint_sha256: String,

    /// When the new certificate was issued.
    pub generated_at: DateTime<Utc>,

    /// When the new certificate expires.
    pub not_after: DateTime<Utc>,

    /// The addresses and host names the new certificate covers.
    pub san: Vec<LanSanEntry>,

    /// Whether the call triggered session invalidation. Reissuing the
    /// certificate invalidates every session, so every device pairs again.
    pub sessions_invalidated: bool,
}

/// The response of a successful `POST /api/lan/invites`.
///
/// The code appears exactly once, here, and inside the share link, which
/// carries it to the device the owner sends it to. Only the digest is
/// stored, so no other response can show either again. The `Debug` output
/// of this type shows neither.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateInviteResponse {
    /// The identifier of the invite, for `DELETE /api/lan/invites/{id}`.
    pub id: String,

    /// A number that grows with every invite created. The pending list shows
    /// it with each pairing request, so the owner can tell which invite a
    /// request used.
    pub seq: u64,

    /// The invite code, as the owner hands it to the device: 26 base32
    /// characters in groups of five, separated by hyphens.
    pub code: String,

    /// The share link of the invite: the pairing page URL with the code as
    /// the `invite` query parameter, `None` when no LAN address is known.
    /// A device that opens it is paired by the page itself. It is as
    /// secret as the code inside it.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub share_url: Option<String>,

    /// When the code stops being redeemable.
    pub expires_at: DateTime<Utc>,
}

impl fmt::Debug for CreateInviteResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // The code is a credential: it is never part of a debug line.
        f.debug_struct("CreateInviteResponse")
            .field("id", &self.id)
            .field("seq", &self.seq)
            .field("code", &"[redacted]")
            .field("share_url", &"[redacted]")
            .field("expires_at", &self.expires_at)
            .finish()
    }
}

/// One invite of a list. The code is not part of it, because it is not
/// stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InviteSummary {
    /// The identifier of the invite, for `DELETE /api/lan/invites/{id}`.
    pub id: String,

    /// A number that grows with every invite created.
    pub seq: u64,

    /// When the invite was created.
    pub created_at: DateTime<Utc>,

    /// When the code stops being redeemable.
    pub expires_at: DateTime<Utc>,
}

/// `GET /api/lan/invites`: the invites that are valid right now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InviteListResponse {
    /// At most `max_concurrent_invites` entries; one by default.
    pub invites: Vec<InviteSummary>,
}

/// One pairing request of the pending list.
///
/// The device name is what the remote device typed and can be forged. The
/// owner decides by the invite number, the source address and the time, and
/// the panel has to say so.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingRequestSummary {
    /// The identifier of the pairing request, for the `approve` and `reject`
    /// endpoints.
    pub id: String,

    /// The name the device supplied, with control characters stripped.
    pub device_name: String,

    /// The socket address the redeem request came from.
    pub peer_ip: String,

    /// When the redeem request arrived.
    pub requested_at: DateTime<Utc>,

    /// When the request disappears, whether or not it was decided.
    pub expires_at: DateTime<Utc>,

    /// The number of the invite the request redeemed.
    pub invite_seq: u64,

    /// Whether the owner decided: `pending`, `approved` or `rejected`. An
    /// approved request stays in the list until the device collects its
    /// session or the request expires.
    pub state: PairingState,

    /// When the owner decided, or `None` while the request is `pending`.
    pub decided_at: Option<DateTime<Utc>>,

    /// The client metadata the device sent when it redeemed. `None` for a
    /// pending record created by an older version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<crate::lan::client_info::ClientInfo>,
}

/// `GET /api/lan/pending`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingListResponse {
    /// The pairing requests that are live, oldest first: those that wait
    /// for a decision and those that were approved and not collected yet.
    /// Each entry carries its `state`.
    pub pending: Vec<PendingRequestSummary>,
}

/// The response of a successful `POST /api/lan/pending/{id}/approve` or
/// `POST /api/lan/pending/{id}/reject`.
///
/// Approving does not create a session. It only changes the state; the
/// session is created when the device next polls its status with a valid
/// `poll_token`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecidePendingResponse {
    /// The state after the call: `approved` or `rejected`.
    pub state: PairingState,
}

/// One session of the session list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionSummary {
    /// The identifier of the session, for `DELETE /api/lan/sessions/{id}`
    /// and for the audit log. It is not a credential.
    pub id: String,

    /// The name the device supplied when it paired.
    pub device_name: String,

    /// The authorities the session accepts: every request has to carry a
    /// `Host` that is one of these addresses or host names on this port.
    pub authority: AuthoritySet,

    /// When the session was created.
    pub issued_at: DateTime<Utc>,

    /// When the session ends. A session never lasts longer, however often
    /// it is used.
    pub expires_at: DateTime<Utc>,

    /// When the session last authenticated a request, or `None` when it
    /// never did.
    pub last_seen_at: Option<DateTime<Utc>>,

    /// The client metadata the device sent when it paired. `None` for a
    /// session created by an older version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<crate::lan::client_info::ClientInfo>,

    /// The peer IP the redeem request came from, as text. `None` for a
    /// session created by an older version.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub peer_ip: Option<String>,

    /// The hostname the server resolved for `peer_ip`, best-effort.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hostname: Option<String>,

    /// The logged-in user name a NetBIOS Node Status response carried.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_name: Option<String>,
}

/// `GET /api/lan/sessions`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionListResponse {
    /// The valid sessions, oldest first.
    pub sessions: Vec<SessionSummary>,
}

/// The response of a successful `DELETE /api/lan/sessions/{id}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RevokeSessionResponse {
    /// Always `true`: an unknown identifier is `404 not_found` instead.
    pub revoked: bool,
}

/// The response of a successful `POST /api/lan/sessions/revoke-all`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct RevokeAllSessionsResponse {
    /// How many sessions the call invalidated.
    pub revoked_sessions: usize,
}

/// `POST /api/lan/sessions/{id}/rename` and
/// `POST /api/lan/pending/{id}/rename`.
///
/// The type is for reading a request only.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RenameRequest {
    /// The new device name, with control characters stripped by the server.
    /// At most 64 Unicode scalar values.
    pub device_name: String,
}

/// The response of a successful rename: the updated device name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RenameResponse {
    /// The identifier of the renamed session or pending request.
    pub id: String,

    /// The new device name, as the server stored it.
    pub device_name: String,
}
