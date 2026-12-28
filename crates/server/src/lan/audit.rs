//! The audit log of LAN access: the lifecycle events, the remote
//! non-idempotent requests and the control-plane actions (§4.11).
//!
//! Every line this module writes starts with `lan:` and carries its data in
//! structured fields. Three rules shape the API:
//!
//! - **No secret is ever logged.** Invite codes, `poll_token` values, session
//!   tokens and CSRF tokens never reach this module: the store passes
//!   identifiers only, and the identifiers are not credentials. A text that
//!   might carry a URL with credentials goes through [`sanitize_url`], which
//!   masks the credentials.
//! - **Remote text is cleaned before it is written.** [`sanitize_log_text`]
//!   removes control characters and line breaks, so a device name cannot
//!   forge or split a log line; [`sanitize_path`] also drops the query
//!   string, which may hold a token.
//! - **Refused control-plane requests leave a category, not a path.** The
//!   raw path of a rejected request is chosen by whoever sent it, so
//!   [`control_path_category`] reduces it to a fixed name.
//!
//! # Who logs what
//!
//! - The pairing and session store ([`crate::lan::pairing`],
//!   [`crate::lan::session`]) logs every change of a credential's state
//!   through [`lifecycle`]: an invite created or revoked, a pairing request
//!   recorded, approved or rejected, a session issued, revoked or expired.
//! - The LAN pipeline (task T2.3) logs each remote non-idempotent request
//!   with [`remote_request`] once it passed the checks, a rate-limit hit with
//!   [`rate_limited`], a rejection at `debug` level with
//!   [`remote_request_rejected`], and the listener's life with
//!   [`runtime_started`], [`runtime_stopped`] and [`runtime_start_failed`].
//! - The owner endpoints (task T2.4) log an accepted write with
//!   [`control_plane_write`] and a request refused by the admission checks
//!   with [`control_plane_refused`].
//!
//! Rejections and rate-limit hits that a remote party can trigger at will are
//! logged at `debug` level, so flooding the listener does not flood the log.
//! Lifecycle events are `info`, a failed start and a refused control-plane
//! request are `warn`, and a state file that cannot be written is `error`.

use std::borrow::Cow;
use std::fmt;
use std::net::{IpAddr, SocketAddr};

use chrono::{DateTime, Utc};
use repoharbor_core::utils::redact_credentials;
use tracing::{debug, error, info, warn};

use crate::lan::dto;
use crate::lan::state_store::InvalidateReason;

/// Longest text taken from one caller-supplied string. A longer text is cut,
/// so a long value cannot inflate the log.
pub const MAX_LOG_TEXT_CHARS: usize = 128;

/// Makes caller-supplied text safe for a log field.
///
/// Control characters, line breaks and Unicode line separators are removed
/// and the length is capped at [`MAX_LOG_TEXT_CHARS`], so a value can neither
/// forge or split a log line nor inflate it. Any `user:password` of a URL in
/// the text is masked, so an error that quotes a URL cannot leak its
/// credentials. The masking runs before and after the removal: a URL whose
/// user information hides a line break is masked once the break is gone.
///
/// Every string that comes from a request, a device or a header goes through
/// here before it becomes a log field.
#[must_use]
pub fn sanitize_log_text(raw: &str) -> String {
    // Credentials are masked before the text is cut: a cut through the
    // middle of a URL would otherwise leave its password unmasked.
    let redacted = redact_credentials(raw);
    let mut clean = String::with_capacity(redacted.len().min(MAX_LOG_TEXT_CHARS * 4));
    let mut kept = 0usize;
    for ch in redacted.chars() {
        if kept == MAX_LOG_TEXT_CHARS {
            break;
        }
        if is_log_breaker(ch) {
            continue;
        }
        clean.push(ch);
        kept += 1;
    }
    // And again once the line breaks are gone: they can split the user
    // information of a URL into pieces that the first pass does not see as
    // one.
    if clean.contains('@') {
        return redact_credentials(&clean);
    }
    clean
}

/// Whether `ch` ends a log line or steers its rendering.
fn is_log_breaker(ch: char) -> bool {
    ch.is_control() || matches!(ch, '\u{2028}' | '\u{2029}')
}

/// Prepares a request path for the log.
///
/// The query string and the fragment are dropped before the text is
/// sanitized: a query string can carry a token, and it is chosen by the
/// requester.
#[must_use]
pub fn sanitize_path(path: &str) -> String {
    let without_query = match path.find(['?', '#']) {
        Some(position) => &path[..position],
        None => path,
    };
    sanitize_log_text(without_query)
}

/// Prepares a URL for the log.
///
/// The query string and the fragment are dropped, because either can carry
/// a token. The remaining text is sanitized and any `user:password` before
/// the host is masked.
#[must_use]
pub fn sanitize_url(url: &str) -> String {
    let without_query = match url.find(['?', '#']) {
        Some(position) => &url[..position],
        None => url,
    };
    sanitize_log_text(without_query)
}

/// The fixed name of the owner endpoint a control-plane path targets.
///
/// Identifiers in the path are not copied: `/api/lan/pending/7/approve` is
/// `pending/{id}/approve`. A path that is not an owner endpoint is
/// `unknown`.
#[must_use]
pub fn control_path_category(path: &str) -> &'static str {
    match path {
        dto::OWNER_SETTINGS_PATH => "settings",
        dto::OWNER_STATUS_PATH => "status",
        dto::OWNER_INTERFACES_PATH => "interfaces",
        dto::OWNER_ENABLE_PATH => "enable",
        dto::OWNER_DISABLE_PATH => "disable",
        dto::OWNER_CERT_FINGERPRINT_PATH => "cert/fingerprint",
        dto::OWNER_CERT_CA_PATH => "cert/ca",
        dto::OWNER_CERT_RESIGN_PATH => "cert/resign",
        dto::OWNER_INVITES_PATH => "invites",
        dto::OWNER_PENDING_PATH => "pending",
        dto::OWNER_SESSIONS_PATH => "sessions",
        dto::OWNER_REVOKE_ALL_PATH => "sessions/revoke-all",
        other => categorized_by_shape(other),
    }
}

/// Classifies a parameterized owner path by its shape. Nothing of the path
/// is kept; this returns a fixed name.
fn categorized_by_shape(path: &str) -> &'static str {
    let Some(rest) = path.strip_prefix("/api/lan/") else {
        return "unknown";
    };
    let (resource, tail) = match rest.split_once('/') {
        Some((resource, tail)) => (resource, Some(tail)),
        None => (rest, None),
    };
    match (resource, tail) {
        ("invites", Some(id)) if !id.is_empty() && !id.contains('/') => "invites/{id}",
        ("pending", Some(id)) if id.ends_with("/approve") => "pending/{id}/approve",
        ("pending", Some(id)) if id.ends_with("/reject") => "pending/{id}/reject",
        ("pending", Some(id)) if id.ends_with("/rename") => "pending/{id}/rename",
        ("sessions", Some(id)) if id.ends_with("/rename") => "sessions/{id}/rename",
        ("sessions", Some(id)) if !id.is_empty() && !id.contains('/') => "sessions/{id}",
        _ => "unknown",
    }
}

/// A change in the life of a LAN credential, logged by the store that made
/// the change.
///
/// The variants carry identifiers, times and remote text only. The text
/// fields are sanitized here, at the point of writing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LifecycleEvent<'a> {
    /// An invite was created. The code is not part of the event.
    InviteCreated {
        /// Identifier of the invite.
        invite_id: Cow<'a, str>,
        /// Sequence number of the invite.
        invite_seq: u64,
        /// When the invite stops being redeemable.
        expires_at: DateTime<Utc>,
    },
    /// An invite was revoked before it was redeemed.
    InviteRevoked {
        /// Identifier of the invite.
        invite_id: Cow<'a, str>,
        /// Sequence number of the invite.
        invite_seq: u64,
    },
    /// A device redeemed an invite; a pairing request now waits.
    PairingRequested {
        /// Identifier of the pairing request.
        pending_id: Cow<'a, str>,
        /// Sequence number of the invite that was redeemed.
        invite_seq: u64,
        /// The socket address the redeem request came from.
        peer_ip: IpAddr,
        /// The name the device supplied.
        device_name: Cow<'a, str>,
    },
    /// The owner approved a pairing request. No session exists yet.
    PairingApproved {
        /// Identifier of the pairing request.
        pending_id: Cow<'a, str>,
        /// Sequence number of the invite that was redeemed.
        invite_seq: u64,
        /// The name the device supplied.
        device_name: Cow<'a, str>,
    },
    /// The owner rejected a pairing request.
    PairingRejected {
        /// Identifier of the pairing request.
        pending_id: Cow<'a, str>,
        /// Sequence number of the invite that was redeemed.
        invite_seq: u64,
        /// The name the device supplied.
        device_name: Cow<'a, str>,
    },
    /// A device collected an approved pairing request; a session exists.
    SessionIssued {
        /// Identifier of the new session.
        session_id: Cow<'a, str>,
        /// Identifier of the pairing request that produced the session.
        pending_id: Cow<'a, str>,
        /// Sequence number of the invite that started the pairing.
        invite_seq: u64,
        /// The name the device supplied.
        device_name: Cow<'a, str>,
        /// When the session ends.
        expires_at: DateTime<Utc>,
    },
    /// One session ended before its absolute expiry.
    SessionEnded {
        /// Identifier of the session.
        session_id: Cow<'a, str>,
        /// Why the session ended: `owner_revoke` or `expired`.
        reason: SessionEndReason,
    },
    /// Every session was invalidated at once.
    AllSessionsEnded {
        /// The trigger.
        reason: InvalidateReason,
        /// How many sessions were invalidated.
        count: usize,
    },
    /// The owner renamed a session.
    SessionRenamed {
        /// Identifier of the session.
        session_id: Cow<'a, str>,
        /// The new device name.
        device_name: Cow<'a, str>,
    },
    /// The owner renamed a pending pairing request.
    PendingRenamed {
        /// Identifier of the pending request.
        pending_id: Cow<'a, str>,
        /// The new device name.
        device_name: Cow<'a, str>,
    },
}

/// Why one session ended before its absolute expiry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionEndReason {
    /// The owner revoked this session.
    OwnerRevoked,
    /// The absolute lifetime is over.
    Expired,
}

impl SessionEndReason {
    /// The stable snake_case name of the reason.
    pub const fn code(self) -> &'static str {
        match self {
            Self::OwnerRevoked => "owner_revoke",
            Self::Expired => "expired",
        }
    }
}

impl fmt::Display for SessionEndReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())
    }
}

/// Writes a lifecycle event to the audit log.
pub fn lifecycle(event: LifecycleEvent<'_>) {
    match event {
        LifecycleEvent::InviteCreated {
            invite_id,
            invite_seq,
            expires_at,
        } => {
            info!(
                invite_id = %sanitize_log_text(&invite_id),
                invite_seq,
                expires_at = %expires_at,
                "lan: invite created"
            );
        }
        LifecycleEvent::InviteRevoked {
            invite_id,
            invite_seq,
        } => {
            info!(
                invite_id = %sanitize_log_text(&invite_id),
                invite_seq,
                "lan: invite revoked"
            );
        }
        LifecycleEvent::PairingRequested {
            pending_id,
            invite_seq,
            peer_ip,
            device_name,
        } => {
            info!(
                pending_id = %sanitize_log_text(&pending_id),
                invite_seq,
                peer_ip = %peer_ip,
                device_name = %sanitize_log_text(&device_name),
                "lan: pairing request recorded"
            );
        }
        LifecycleEvent::PairingApproved {
            pending_id,
            invite_seq,
            device_name,
        } => {
            info!(
                pending_id = %sanitize_log_text(&pending_id),
                invite_seq,
                device_name = %sanitize_log_text(&device_name),
                "lan: pairing request approved"
            );
        }
        LifecycleEvent::PairingRejected {
            pending_id,
            invite_seq,
            device_name,
        } => {
            info!(
                pending_id = %sanitize_log_text(&pending_id),
                invite_seq,
                device_name = %sanitize_log_text(&device_name),
                "lan: pairing request rejected"
            );
        }
        LifecycleEvent::SessionIssued {
            session_id,
            pending_id,
            invite_seq,
            device_name,
            expires_at,
        } => {
            info!(
                session_id = %sanitize_log_text(&session_id),
                pending_id = %sanitize_log_text(&pending_id),
                invite_seq,
                device_name = %sanitize_log_text(&device_name),
                expires_at = %expires_at,
                "lan: session issued"
            );
        }
        LifecycleEvent::SessionEnded { session_id, reason } => match reason {
            SessionEndReason::OwnerRevoked => {
                info!(
                    session_id = %sanitize_log_text(&session_id),
                    reason = %reason,
                    "lan: session revoked"
                );
            }
            SessionEndReason::Expired => {
                debug!(
                    session_id = %sanitize_log_text(&session_id),
                    reason = %reason,
                    "lan: session ended"
                );
            }
        },
        LifecycleEvent::AllSessionsEnded { reason, count } => {
            info!(reason = %reason, count, "lan: all sessions revoked");
        }
        LifecycleEvent::SessionRenamed {
            session_id,
            device_name,
        } => {
            info!(
                session_id = %sanitize_log_text(&session_id),
                device_name = %sanitize_log_text(&device_name),
                "lan: session renamed"
            );
        }
        LifecycleEvent::PendingRenamed {
            pending_id,
            device_name,
        } => {
            info!(
                pending_id = %sanitize_log_text(&pending_id),
                device_name = %sanitize_log_text(&device_name),
                "lan: pending request renamed"
            );
        }
    }
}

/// Why the LAN listener was stopped. These are the trigger reasons §4.11
/// names for `stop()`; the stable names go into the audit log.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopTrigger {
    /// The owner disabled LAN access.
    OwnerDisable,
    /// The host was paused.
    HostPause,
    /// The host is shutting down normally.
    HostShutdown,
    /// The process restarts itself and the listener must release its port.
    Restart,
    /// A factory reset is running.
    FactoryReset,
}

impl StopTrigger {
    /// The stable snake_case name of the trigger.
    pub const fn code(self) -> &'static str {
        match self {
            Self::OwnerDisable => "owner_disable",
            Self::HostPause => "host_pause",
            Self::HostShutdown => "host_shutdown",
            Self::Restart => "restart",
            Self::FactoryReset => "factory_reset",
        }
    }
}

impl fmt::Display for StopTrigger {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())
    }
}

/// Logs a remote request that changed something.
///
/// The pipeline calls this for every non-idempotent request from a remote
/// device that passed authentication, once per request. `path` loses its
/// query string. `session_id` is `None` only for the pairing endpoints,
/// which have no session yet.
pub fn remote_request(peer_ip: IpAddr, session_id: Option<&str>, method: &str, path: &str) {
    let session_id = session_id.map(sanitize_log_text).unwrap_or_default();
    info!(
        session_id = %session_id,
        peer_ip = %peer_ip,
        method = %sanitize_log_text(method),
        path = %sanitize_path(path),
        "lan: remote request"
    );
}

/// Why the pipeline refused a remote request without serving it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoteRefusal {
    /// No valid session, and the path is not one of the public endpoints.
    Unauthenticated,
    /// The invite or the `poll_token` was refused.
    PairingRejected,
    /// The `Host`, `Origin`, `Sec-Fetch-Site` or CSRF check failed, or the
    /// path is the control plane.
    Forbidden,
    /// A rate limit was hit.
    RateLimited,
    /// The body could not be parsed.
    InvalidRequest,
}

impl RemoteRefusal {
    /// The stable snake_case name of the refusal.
    pub const fn code(self) -> &'static str {
        match self {
            Self::Unauthenticated => "unauthenticated",
            Self::PairingRejected => "pairing_rejected",
            Self::Forbidden => "forbidden",
            Self::RateLimited => "rate_limited",
            Self::InvalidRequest => "invalid_request",
        }
    }
}

/// Logs a remote request the pipeline refused.
///
/// The log level is `debug`: a device can trigger these at will, so they
/// must not flood the log at the default level. The path is not logged,
/// only the socket address of the peer and the reason.
pub fn remote_request_rejected(peer_ip: IpAddr, reason: RemoteRefusal) {
    debug!(
        peer_ip = %peer_ip,
        reason = %reason.code(),
        "lan: remote request rejected"
    );
}

/// Logs a rate-limit hit. `bucket` is the wire name of the bucket.
///
/// The log level is `debug`: a remote device can trigger these at will, so
/// they must not be usable to flood the log at the default level.
pub fn rate_limited(peer_ip: IpAddr, bucket: &str, retry_after_secs: u64) {
    debug!(
        peer_ip = %peer_ip,
        bucket = %sanitize_log_text(bucket),
        retry_after_secs,
        "lan: rate limit hit"
    );
}

/// Logs an owner write request that passed the admission checks, before its
/// handler runs.
///
/// The owner endpoints call this for every non-idempotent request they
/// accept: enable, disable, reissue, create or revoke an invite, approve,
/// reject, revoke and revoke-all.
pub fn control_plane_write(method: &str, path: &str) {
    info!(
        method = %sanitize_log_text(method),
        path = %sanitize_path(path),
        "lan: control plane write accepted"
    );
}

/// Logs an owner request the admission checks refused.
///
/// Only the method, the fixed category of the path, the rule that failed
/// and the `Origin` are recorded. No other request header value is logged,
/// and the raw path is dropped.
pub fn control_plane_refused(method: &str, path: &str, origin: Option<&str>, rule: &str) {
    let origin = origin.map(sanitize_log_text).unwrap_or_default();
    warn!(
        method = %sanitize_log_text(method),
        path_category = control_path_category(path),
        origin = %origin,
        rule = %sanitize_log_text(rule),
        "lan: control plane request refused"
    );
}

/// Logs that the LAN listener started.
pub fn runtime_started(listen_addr: SocketAddr, bind_all: bool) {
    info!(
        listen_addr = %listen_addr,
        bind_all,
        "lan: listener started"
    );
}

/// Logs that the LAN listener stopped, and why.
pub fn runtime_stopped(trigger: StopTrigger) {
    info!(trigger = %trigger, "lan: listener stopped");
}

/// Logs a failed start of the LAN listener.
///
/// `code` is a stable error code such as `port_in_use`, `cert_expired` or
/// `cert_san_mismatch`; `detail` is the error text, sanitized here.
pub fn runtime_start_failed(code: &str, detail: &str) {
    warn!(
        code = %sanitize_log_text(code),
        error = %sanitize_log_text(detail),
        "lan: failed to start listener"
    );
}

/// Logs that the owner enabled LAN access through the control plane.
pub fn lan_enabled() {
    info!("lan: access enabled");
}

/// Logs that LAN access was disabled.
///
/// Disabling also invalidates every session; that is logged separately as
/// [`LifecycleEvent::AllSessionsEnded`].
pub fn lan_disabled() {
    info!("lan: access disabled");
}

/// Logs that the certificate material was issued again. The fingerprint is
/// public: the owner checks it out of band.
pub fn certificate_reissued(cert_fingerprint_sha256: &str) {
    info!(
        cert_fingerprint_sha256 = %sanitize_log_text(cert_fingerprint_sha256),
        "lan: certificate reissued"
    );
}

/// Logs that the server certificate does not cover addresses of the
/// configured authority. Those addresses get a `403` until the certificate
/// is reissued.
pub fn san_drift(uncovered: &[String]) {
    let uncovered_count = uncovered.len();
    let shown: Vec<String> = uncovered
        .iter()
        .take(16)
        .map(|address| sanitize_log_text(address))
        .collect();
    warn!(
        uncovered_count,
        uncovered = ?shown,
        "lan: certificate does not cover configured addresses"
    );
}

/// Logs a change that is in effect in memory but could not be written to
/// the LAN state file.
///
/// The change is one the process can afford to lose on a restart, such as
/// the time of a session's last activity or the removal of an expired
/// record, so it is a warning: the next successful write carries it again.
/// `session_id` names the session the change is about, when there is one.
pub fn state_store_write_deferred(
    operation: &str,
    error: &dyn std::error::Error,
    session_id: Option<&str>,
) {
    let session_id = session_id.map(sanitize_log_text).unwrap_or_default();
    warn!(
        operation = %sanitize_log_text(operation),
        session_id = %session_id,
        error = %error,
        "lan: change kept in memory only"
    );
}

/// Logs that the LAN state file could not be read or replaced.
pub fn state_store_failed(operation: &str, error: &dyn std::error::Error) {
    error!(
        operation = %sanitize_log_text(operation),
        error = %error,
        "lan: failed to read or write state file"
    );
}
