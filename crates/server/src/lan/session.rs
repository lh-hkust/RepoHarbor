//! Authenticated LAN sessions: issuance, storage of their hashes, absolute
//! expiry and revocation.
//!
//! A session is created in one place only: when a device polls an approved
//! pairing request with a valid `poll_token`
//! ([`LanCredentialStore::poll`](crate::lan::pairing::LanCredentialStore::poll)).
//! From then on its life is managed here, on the same
//! [`LanCredentialStore`](crate::lan::pairing::LanCredentialStore) that owns
//! the pairing records, so that `lan-state.json` keeps its single writer.
//!
//! # What a session is bound to
//!
//! - A random token of 256 bits. The cookie `lan_session` carries it in
//!   plaintext; the store keeps only its SHA-256.
//! - A CSRF token of 256 bits. The cookie `lan_csrf` carries it in
//!   plaintext; the store keeps only its SHA-256, so that the pipeline can
//!   check the `X-CSRF-Token` header against the session it belongs to, and
//!   not only against the cookie.
//! - The device name and the [`AuthoritySet`] that was current when the
//!   session was issued. A request is served only when its `Host` is one of
//!   these authorities.
//! - An absolute expiry, seven days after issuance by default. A session
//!   never lasts longer, however often it is used: there is no renewal.
//!
//! # Revocation
//!
//! A revoked session is refused by the next request. To also end the
//! connections that a revoked session already has, the store publishes every
//! revocation on a broadcast channel; [`subscribe_revocations`] returns a
//! receiver. The LAN runtime keeps a registry from connection to session
//! id, awaits [`RevocationEvents::recv`] in one task per listener and ends
//! every connection whose session an event names. An `All` event ends
//! every connection.
//!
//! A consumer that falls behind is told so through
//! [`RevocationStreamError::Lagged`]: the events it missed are not
//! repeated. It must then go through its registry once and end every
//! connection whose session [`session_is_live`] no longer reports live.
//! That keeps a slow consumer from keeping a revoked connection open.
//!
//! [`subscribe_revocations`]: LanCredentialStore::subscribe_revocations
//! [`session_is_live`]: LanCredentialStore::session_is_live
//!
//! # Restart
//!
//! The hashes and the absolute expiries are in `lan-state.json`. A new
//! process loads them and the sessions stay valid until they expire; a
//! process start is not one of the triggers that invalidate sessions. At
//! load, sessions whose time is over are dropped from the file.

use std::borrow::Cow;
use std::fmt;
use std::net::IpAddr;
use std::sync::Arc;

use chrono::{DateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

use crate::lan::audit::{self, LifecycleEvent};

/// Why one session ended before its absolute expiry.
///
/// It is the reason a [`RevocationEvent::Session`] carries and the one the
/// audit log records.
pub use crate::lan::audit::SessionEndReason;
use crate::lan::config::{LanSanEntry, LanSanEntryType, LanSessionConfig};
use crate::lan::pairing::{
    constant_time_eq, constant_time_index, encode_base64url_unpadded, plus_seconds, random_bytes,
    sha256_hex, sweep, Effects, LanCredentialStore, LanStoreError, PairingError, SecretString,
    MAX_PRESENTED_TOKEN_BYTES,
};
use crate::lan::state_store::{InvalidateReason, SessionInvalidator};
use uuid::Uuid;

/// Random bytes of a session token: 256 bits.
pub const SESSION_TOKEN_BYTES: usize = 32;

/// Random bytes of a CSRF token: 256 bits.
pub const CSRF_TOKEN_BYTES: usize = 32;

/// How long the store waits before it writes a session's last activity to
/// the file. The time is kept in memory on every request and written at
/// most this often, so that a busy session does not rewrite the file on
/// every request.
pub const LAST_SEEN_PERSIST_SECS: i64 = 60;

/// The port an `https` authority carries when the `Host` header names none.
const DEFAULT_HTTPS_PORT: u16 = 443;

/// The authorities a request may carry for one LAN listener: the addresses
/// and host names of the server certificate, together with the port.
///
/// The set is the certificate's SAN plus the port (INV-LAN-16). A session
/// keeps the set that was current when it was issued and compares the `Host`
/// of every request against it. Two sets are equal when they hold the same
/// entries, in any order, and the same port.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthoritySet {
    /// The certificate entries, sorted and free of duplicates.
    san: Vec<LanSanEntry>,
    /// The port every authority carries.
    port: u16,
}

impl fmt::Debug for AuthoritySet {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AuthoritySet")
            .field("san", &self.san)
            .field("port", &self.port)
            .finish()
    }
}

impl AuthoritySet {
    /// Builds the set of `san` and `port`.
    ///
    /// The entries are normalized, sorted and deduplicated, so that two
    /// sets built from the same authorities in a different order or
    /// notation compare equal. The port is part of the set.
    #[must_use]
    pub fn new(san: impl IntoIterator<Item = LanSanEntry>, port: u16) -> Self {
        // An address is stored in its canonical notation and a host name in
        // lower case, so that one authority spelled two ways is one entry.
        let mut san: Vec<LanSanEntry> = san
            .into_iter()
            .map(|entry| {
                let value = entry.value.trim().to_string();
                let value = match entry.kind {
                    LanSanEntryType::Ip => value
                        .parse::<IpAddr>()
                        .map_or(value.clone(), |address| address.to_string()),
                    LanSanEntryType::Dns => value.to_ascii_lowercase(),
                };
                LanSanEntry {
                    kind: entry.kind,
                    value,
                }
            })
            .collect();
        san.sort_by_key(entry_key);
        san.dedup_by(|left, right| entry_key(left) == entry_key(right));
        Self { san, port }
    }

    /// The certificate entries, in normalized order.
    #[must_use]
    pub fn san(&self) -> &[LanSanEntry] {
        &self.san
    }

    /// The port every authority carries.
    #[must_use]
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Whether `host` is one of the entries.
    ///
    /// `host` is a bare IP literal or host name, without a port and without
    /// brackets. An IP entry matches the same address in any notation; a
    /// host name entry matches the name case-insensitively.
    #[must_use]
    pub fn allows_host(&self, host: &str) -> bool {
        let host = host.trim();
        if host.is_empty() {
            return false;
        }
        if let Ok(address) = host.parse::<IpAddr>() {
            return self.san.iter().any(|entry| {
                entry.kind == LanSanEntryType::Ip
                    && entry.value.trim().parse::<IpAddr>() == Ok(address)
            });
        }
        self.san.iter().any(|entry| {
            entry.kind == LanSanEntryType::Dns && entry.value.eq_ignore_ascii_case(host)
        })
    }

    /// Whether an authority names `port` and a host the set allows.
    #[must_use]
    pub fn allows(&self, host: &str, port: u16) -> bool {
        port == self.port && self.allows_host(host)
    }

    /// Whether a `Host` header value names an authority of the set.
    ///
    /// The value is `host` or `host:port`; an IPv6 address stands in
    /// brackets. A value without a port means port 443, the port of `https`.
    /// A malformed value is never allowed.
    #[must_use]
    pub fn allows_authority(&self, host_header: &str) -> bool {
        match split_authority(host_header) {
            Some((host, port)) => self.allows(host, port.unwrap_or(DEFAULT_HTTPS_PORT)),
            None => false,
        }
    }
}

/// The text two entries are ordered and compared by.
fn entry_key(entry: &LanSanEntry) -> (u8, String) {
    let kind = match entry.kind {
        LanSanEntryType::Ip => 0,
        LanSanEntryType::Dns => 1,
    };
    (kind, entry.value.trim().to_ascii_lowercase())
}

/// Splits an authority, the value of a `Host` header, into its host and
/// port.
///
/// The host of an IPv6 authority is returned without its brackets. The port
/// is `None` when the authority names none. A malformed authority gives
/// `None`: an empty host, an IPv6 address without brackets, a missing
/// closing bracket, or a port that is not a number below 65536.
#[must_use]
pub fn split_authority(authority: &str) -> Option<(&str, Option<u16>)> {
    let authority = authority.trim();
    if let Some(rest) = authority.strip_prefix('[') {
        let end = rest.find(']')?;
        let host = &rest[..end];
        let after = &rest[end + 1..];
        let port = match after.strip_prefix(':') {
            Some(digits) => Some(parse_port(digits)?),
            None if after.is_empty() => None,
            None => return None,
        };
        return (!host.is_empty()).then_some((host, port));
    }
    match authority.rfind(':') {
        Some(position) => {
            let host = &authority[..position];
            // An IPv6 address is only valid in brackets; without them a
            // colon inside the host could be read as a port separator.
            if host.contains(':') {
                return None;
            }
            let port = parse_port(&authority[position + 1..])?;
            (!host.is_empty()).then_some((host, Some(port)))
        }
        None => (!authority.is_empty()).then_some((authority, None)),
    }
}

/// Parses the port of an authority. Empty text means no port was given,
/// which is malformed when a colon was present.
fn parse_port(digits: &str) -> Option<u16> {
    if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// A session as it is stored: hashes of its tokens, never the tokens.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionRecord {
    /// Identifier of the session. It is not a credential.
    pub(crate) id: String,
    /// SHA-256 of the session token, as lower-case hex.
    pub(crate) token_hash: String,
    /// SHA-256 of the CSRF token, as lower-case hex.
    pub(crate) csrf_token_hash: String,
    /// The cleaned name the device supplied when it paired.
    pub(crate) device_name: String,
    /// The authorities the session accepts.
    pub(crate) authority: AuthoritySet,
    /// Number of the invite the pairing started with.
    pub(crate) invite_seq: u64,
    /// When the session was issued.
    pub(crate) issued_at: DateTime<Utc>,
    /// When the session ends, however often it is used.
    pub(crate) expires_at: DateTime<Utc>,
    /// When the session last authenticated a request.
    pub(crate) last_seen_at: Option<DateTime<Utc>>,
    /// When `last_seen_at` was last written to the file. In memory only:
    /// every process writes the time once for its first request.
    #[serde(skip)]
    pub(crate) last_seen_saved_at: Option<DateTime<Utc>>,
    /// The client metadata the device sent when it paired. `None` for a
    /// session created by an older version; the server backfills it on the
    /// next request that carries the session cookie.
    #[serde(default)]
    pub(crate) client: Option<crate::lan::client_info::ClientInfo>,
    /// The peer IP the redeem request came from, as text. `None` for a
    /// session created by an older version.
    #[serde(default)]
    pub(crate) peer_ip: Option<String>,
    /// The hostname the server resolved for `peer_ip`, best-effort. `None`
    /// when no resolution was attempted or it failed.
    #[serde(default)]
    pub(crate) hostname: Option<String>,
    /// The logged-in user name a NetBIOS Node Status response carried, when
    /// one did. `None` for a PTR-only resolution or a failed one.
    #[serde(default)]
    pub(crate) user_name: Option<String>,
}

impl fmt::Debug for SessionRecord {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Hashes are not printed: a debug line is a log line.
        f.debug_struct("SessionRecord")
            .field("id", &self.id)
            .field("device_name", &self.device_name)
            .field("authority", &self.authority)
            .field("expires_at", &self.expires_at)
            .finish()
    }
}

/// A session as it is listed: everything about it except its hashes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionSummary {
    /// Identifier of the session.
    pub id: String,
    /// The cleaned name the device supplied when it paired.
    pub device_name: String,
    /// The authorities the session accepts, as they were when the session
    /// was issued.
    pub authority: AuthoritySet,
    /// When the session was issued.
    pub issued_at: DateTime<Utc>,
    /// When the session ends, however often it is used.
    pub expires_at: DateTime<Utc>,
    /// When the session last authenticated a request, or `None` when it
    /// never did.
    pub last_seen_at: Option<DateTime<Utc>>,
    /// The client metadata the device sent when it paired. `None` for a
    /// session created by an older version.
    pub client: Option<crate::lan::client_info::ClientInfo>,
    /// The peer IP the redeem request came from, as text. `None` for a
    /// session created by an older version.
    pub peer_ip: Option<String>,
    /// The hostname the server resolved for `peer_ip`, best-effort.
    pub hostname: Option<String>,
    /// The logged-in user name a NetBIOS Node Status response carried.
    pub user_name: Option<String>,
}

impl From<&SessionRecord> for SessionSummary {
    fn from(record: &SessionRecord) -> Self {
        Self {
            id: record.id.clone(),
            device_name: record.device_name.clone(),
            authority: record.authority.clone(),
            issued_at: record.issued_at,
            expires_at: record.expires_at,
            last_seen_at: record.last_seen_at,
            client: record.client.clone(),
            peer_ip: record.peer_ip.clone(),
            hostname: record.hostname.clone(),
            user_name: record.user_name.clone(),
        }
    }
}

/// A session that authenticated a request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthenticatedSession {
    /// Identifier of the session, for the audit log and the connection
    /// registry of the LAN runtime.
    pub id: String,
    /// The cleaned name the device supplied when it paired.
    pub device_name: String,
    /// The authorities this session accepts. A request has to carry a `Host`
    /// that is one of them.
    pub authority: AuthoritySet,
    /// When the session ends.
    pub expires_at: DateTime<Utc>,
    /// The peer IP the redeem request came from, as text. `None` for a
    /// session created by an older version.
    pub peer_ip: Option<String>,
    /// Whether the session already has a resolved hostname. `false` when the
    /// session was created by an older version or a resolution has not yet
    /// succeeded.
    pub has_hostname: bool,
}

/// The session that a poll of an approved pairing request issued, with its
/// tokens in plaintext.
///
/// This is the only moment the tokens exist as plaintext. The pipeline puts
/// `session_token` into the `lan_session` cookie and `csrf_token` into the
/// `lan_csrf` cookie, and drops this value afterwards. Neither token belongs
/// into a response body or a log line.
#[derive(Debug, Clone)]
pub struct CollectedSession {
    /// The session, without its hashes.
    pub session: SessionSummary,
    /// The session token, base64url without padding.
    pub session_token: SecretString,
    /// The CSRF token, base64url without padding.
    pub csrf_token: SecretString,
}

/// A revocation, published to the LAN runtime so that it ends the
/// connections of the affected sessions.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RevocationEvent {
    /// One session is no longer valid.
    Session {
        /// Identifier of the session.
        session_id: String,
        /// Why it ended.
        reason: SessionEndReason,
    },
    /// Every session is no longer valid.
    All {
        /// The trigger.
        reason: InvalidateReason,
    },
}

/// Why no revocation event could be delivered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RevocationStreamError {
    /// The consumer fell behind and missed this many events. They are not
    /// repeated: go through the connection registry and end every
    /// connection whose session is no longer live.
    Lagged(u64),
    /// The store was dropped; no further event can arrive.
    Closed,
}

/// A subscription to the revocation events of a store.
///
/// Take one with
/// [`subscribe_revocations`](LanCredentialStore::subscribe_revocations)
/// and await [`recv`](RevocationEvents::recv) in a loop.
pub struct RevocationEvents {
    receiver: broadcast::Receiver<RevocationEvent>,
}

impl fmt::Debug for RevocationEvents {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RevocationEvents")
    }
}

impl RevocationEvents {
    /// Waits for the next revocation event.
    ///
    /// After [`RevocationStreamError::Lagged`], end every connection whose
    /// session is no longer live and then keep awaiting: the stream stays
    /// open.
    pub async fn recv(&mut self) -> Result<RevocationEvent, RevocationStreamError> {
        match self.receiver.recv().await {
            Ok(event) => Ok(event),
            Err(broadcast::error::RecvError::Lagged(skipped)) => {
                Err(RevocationStreamError::Lagged(skipped))
            }
            Err(broadcast::error::RecvError::Closed) => Err(RevocationStreamError::Closed),
        }
    }
}

/// How long the store waits before it writes a session's last activity.
fn last_seen_interval() -> TimeDelta {
    TimeDelta::try_seconds(LAST_SEEN_PERSIST_SECS).unwrap_or_else(TimeDelta::zero)
}

/// Issues a session and appends it to `sessions`.
///
/// The tokens are random and returned in plaintext together with the
/// session; only their hashes go into the record.
#[allow(clippy::too_many_arguments)]
pub(crate) fn issue_session(
    sessions: &mut Vec<SessionRecord>,
    device_name: String,
    invite_seq: u64,
    authority: &AuthoritySet,
    config: &LanSessionConfig,
    now: DateTime<Utc>,
    client: Option<crate::lan::client_info::ClientInfo>,
    peer_ip: Option<String>,
) -> Result<(SessionSummary, SecretString, SecretString), LanStoreError> {
    if config.absolute_ttl_secs == 0 {
        return Err(LanStoreError::Time);
    }
    let session_token = SecretString::new(encode_base64url_unpadded(&random_bytes(
        SESSION_TOKEN_BYTES,
    )?));
    let csrf_token = SecretString::new(encode_base64url_unpadded(&random_bytes(CSRF_TOKEN_BYTES)?));
    let record = SessionRecord {
        id: Uuid::new_v4().to_string(),
        token_hash: sha256_hex(session_token.expose().as_bytes()),
        csrf_token_hash: sha256_hex(csrf_token.expose().as_bytes()),
        device_name,
        authority: authority.clone(),
        invite_seq,
        issued_at: now,
        expires_at: plus_seconds(now, config.absolute_ttl_secs)?,
        last_seen_at: None,
        last_seen_saved_at: None,
        client,
        peer_ip,
        hostname: None,
        user_name: None,
    };
    let summary = SessionSummary::from(&record);
    sessions.push(record);
    Ok((summary, session_token, csrf_token))
}

/// Session operations on the credential store.
impl LanCredentialStore {
    /// A new subscription to the revocation events.
    ///
    /// A subscription receives the events published after it was taken;
    /// revocations that happened earlier are not replayed. Take the
    /// subscription before the listener accepts connections.
    pub fn subscribe_revocations(&self) -> RevocationEvents {
        RevocationEvents {
            receiver: self.revocations.subscribe(),
        }
    }

    /// Authenticates a session token.
    ///
    /// Returns the session when a live session has exactly this token, and
    /// `None` for every other token: unknown, expired or revoked are not
    /// told apart. A successful authentication records the time of the
    /// request as the session's last activity; the file is rewritten for
    /// that at most once every [`LAST_SEEN_PERSIST_SECS`].
    ///
    /// When `client` is `Some` and the session record has no client metadata
    /// — a session created by an older version — the metadata is backfilled
    /// and persisted. The backfill runs at most once per session.
    pub fn authenticate(
        &self,
        session_token: &str,
        now: DateTime<Utc>,
        client: Option<&crate::lan::client_info::ClientInfo>,
    ) -> Result<Option<AuthenticatedSession>, LanStoreError> {
        if session_token.len() > MAX_PRESENTED_TOKEN_BYTES {
            return Ok(None);
        }
        let token_hash = sha256_hex(session_token.trim().as_bytes());
        let mut guard = self.lock()?;
        let mut effects = Effects::default();
        let mut write_needed = sweep(&mut guard, now, &mut effects);
        let Some(position) = constant_time_index(
            guard
                .sessions
                .iter()
                .map(|session| session.token_hash.as_str()),
            &token_hash,
        ) else {
            // Expired records were removed above; write them out here too,
            // best effort, so the file does not keep them until a later
            // change.
            if write_needed {
                if let Err(error) = self.file.save(&*guard) {
                    audit::state_store_write_deferred("drop expired records", &error, None);
                }
            }
            drop(guard);
            effects.emit(&self.revocations);
            return Ok(None);
        };
        let session = &mut guard.sessions[position];
        session.last_seen_at = Some(now);
        if session
            .last_seen_saved_at
            .is_none_or(|saved| now.signed_duration_since(saved) >= last_seen_interval())
        {
            session.last_seen_saved_at = Some(now);
            write_needed = true;
        }
        // Backfill the client metadata of a session created by an older
        // version, the first time a request that carries the session cookie
        // arrives after the upgrade. The backfill runs only when the newly
        // parsed `ClientInfo` is non-empty and differs from what is already
        // stored, so an empty metadata payload does not trigger a write on
        // every request.
        if let Some(client) = client {
            if !client.is_empty() {
                let needs_backfill = match &session.client {
                    None => true,
                    Some(stored) if stored.is_empty() => true,
                    Some(stored) if stored != client => true,
                    _ => false,
                };
                if needs_backfill {
                    session.client = Some(client.clone());
                    write_needed = true;
                }
            }
        }
        let authenticated = AuthenticatedSession {
            id: session.id.clone(),
            device_name: session.device_name.clone(),
            authority: session.authority.clone(),
            expires_at: session.expires_at,
            peer_ip: session.peer_ip.clone(),
            has_hostname: session.hostname.is_some(),
        };
        if write_needed {
            if let Err(error) = self.file.save(&*guard) {
                audit::state_store_write_deferred(
                    "record session activity",
                    &error,
                    Some(&authenticated.id),
                );
            }
        }
        drop(guard);
        effects.emit(&self.revocations);
        Ok(Some(authenticated))
    }

    /// Whether `presented_csrf` is the CSRF token of the live session
    /// `session_id`.
    ///
    /// The comparison is constant time. The result is `false` for a session
    /// that is not live, so the double-submit check of the pipeline compares
    /// this header against the cookie and the cookie against the session.
    pub fn verify_csrf(
        &self,
        session_id: &str,
        presented_csrf: &str,
        now: DateTime<Utc>,
    ) -> Result<bool, LanStoreError> {
        if presented_csrf.len() > MAX_PRESENTED_TOKEN_BYTES {
            return Ok(false);
        }
        let csrf_hash = sha256_hex(presented_csrf.trim().as_bytes());
        self.inspect(now, |state| {
            let Some(session) = state
                .sessions
                .iter()
                .find(|session| session.id == session_id)
            else {
                return false;
            };
            constant_time_eq(session.csrf_token_hash.as_bytes(), csrf_hash.as_bytes())
        })
    }

    /// The sessions that are valid right now, oldest first.
    pub fn list_sessions(&self, now: DateTime<Utc>) -> Result<Vec<SessionSummary>, LanStoreError> {
        self.inspect(now, |state| {
            state.sessions.iter().map(SessionSummary::from).collect()
        })
    }

    /// The hostname resolver cache, for the background resolution tasks.
    pub fn hostname_cache(&self) -> Arc<crate::lan::hostname::HostnameCache> {
        Arc::clone(&self.hostname_cache)
    }

    /// Updates the hostname (and the optional user name) of the session
    /// `session_id`, when the session still exists and the hostname is not
    /// already set. The change is persisted.
    ///
    /// Returns `true` when the session was found and updated, `false` when
    /// the session is gone or already had a hostname.
    pub fn update_session_hostname(
        &self,
        session_id: &str,
        hostname: Option<String>,
        user_name: Option<String>,
        now: DateTime<Utc>,
    ) -> Result<bool, LanStoreError> {
        let hostname = hostname.filter(|s| !s.is_empty());
        let user_name = user_name.filter(|s| !s.is_empty());
        if hostname.is_none() && user_name.is_none() {
            return Ok(false);
        }
        self.transact(now, |state, _effects| {
            let Some(session) = state
                .sessions
                .iter_mut()
                .find(|session| session.id == session_id)
            else {
                return Ok(false);
            };
            if session.hostname.is_some() && session.user_name.is_some() {
                return Ok(false);
            }
            if session.hostname.is_none() {
                session.hostname = hostname.clone();
            }
            if session.user_name.is_none() {
                session.user_name = user_name.clone();
            }
            Ok(true)
        })
    }

    /// Renames a session: sets `device_name` to the sanitized `new_name`.
    ///
    /// Returns the updated [`SessionSummary`], or [`PairingError::NotFound`]
    /// when no live session has this identifier.
    pub fn rename_session(
        &self,
        session_id: &str,
        new_name: &str,
        now: DateTime<Utc>,
    ) -> Result<SessionSummary, PairingError> {
        let new_name = crate::lan::pairing::sanitize_device_name(new_name)?;
        self.transact(now, |state, effects| {
            let Some(session) = state
                .sessions
                .iter_mut()
                .find(|session| session.id == session_id)
            else {
                return Err(PairingError::NotFound);
            };
            session.device_name = new_name.clone();
            effects.log(LifecycleEvent::SessionRenamed {
                session_id: Cow::Owned(session.id.clone()),
                device_name: Cow::Owned(new_name.clone()),
            });
            Ok(SessionSummary::from(&*session))
        })
    }

    /// Renames a pending pairing request: sets `device_name` to the
    /// sanitized `new_name`.
    ///
    /// Returns the updated [`PendingRequest`], or [`PairingError::NotFound`]
    /// when no pending record has this identifier.
    pub fn rename_pending(
        &self,
        pending_id: &str,
        new_name: &str,
        now: DateTime<Utc>,
    ) -> Result<crate::lan::pairing::PendingRequest, PairingError> {
        let new_name = crate::lan::pairing::sanitize_device_name(new_name)?;
        self.transact(now, |state, effects| {
            let Some(record) = state
                .pending
                .iter_mut()
                .find(|record| record.id == pending_id)
            else {
                return Err(PairingError::NotFound);
            };
            record.device_name = new_name.clone();
            effects.log(LifecycleEvent::PendingRenamed {
                pending_id: Cow::Owned(record.id.clone()),
                device_name: Cow::Owned(new_name.clone()),
            });
            Ok(crate::lan::pairing::PendingRequest {
                id: record.id.clone(),
                invite_seq: record.invite_seq,
                device_name: record.device_name.clone(),
                peer_ip: record.peer_ip.clone(),
                state: record.state,
                requested_at: record.requested_at,
                expires_at: record.expires_at,
                decided_at: record.decided_at,
                client: record.client.clone(),
            })
        })
    }

    /// Whether `session_id` names a session that is valid right now.
    ///
    /// The LAN runtime uses this after it fell behind on
    /// [`RevocationEvents`], and wherever it has only a session id.
    pub fn session_is_live(
        &self,
        session_id: &str,
        now: DateTime<Utc>,
    ) -> Result<bool, LanStoreError> {
        self.inspect(now, |state| {
            state
                .sessions
                .iter()
                .any(|session| session.id == session_id)
        })
    }

    /// Whether every live session was issued for exactly `current`.
    ///
    /// `true` when no session exists. When this is `false`, the authority or
    /// the certificate changed since some session was issued, and the
    /// caller invalidates every session with
    /// [`InvalidateReason::AuthorityChanged`] or
    /// [`InvalidateReason::ServerCertificateRotated`], as the cause was.
    pub fn all_sessions_match_authority(
        &self,
        current: &AuthoritySet,
        now: DateTime<Utc>,
    ) -> Result<bool, LanStoreError> {
        self.inspect(now, |state| {
            state
                .sessions
                .iter()
                .all(|session| &session.authority == current)
        })
    }

    /// Revokes one session.
    ///
    /// From now on its token is refused and an event tells the LAN runtime
    /// to end its connections. Returns `false` when no live session has this
    /// identifier. The revocation takes effect even if the file cannot be
    /// written; in that case an error is returned instead, because the
    /// removal would not survive a restart.
    pub fn revoke_session(
        &self,
        session_id: &str,
        now: DateTime<Utc>,
    ) -> Result<bool, LanStoreError> {
        let (revoked, saved) = self.transact_memory_first(now, |state, effects| {
            let Some(position) = state
                .sessions
                .iter()
                .position(|session| session.id == session_id)
            else {
                return (false, false);
            };
            let session = state.sessions.remove(position);
            effects.log(LifecycleEvent::SessionEnded {
                session_id: Cow::Owned(session.id.clone()),
                reason: SessionEndReason::OwnerRevoked,
            });
            effects.revoke(RevocationEvent::Session {
                session_id: session.id,
                reason: SessionEndReason::OwnerRevoked,
            });
            (true, true)
        });
        saved.map(|()| revoked)
    }

    /// Revokes every session, for `reason`.
    ///
    /// Returns how many sessions were valid. An event tells the LAN runtime
    /// to end every connection. The revocation takes effect even if the file
    /// cannot be written; in that case an error is returned instead.
    pub fn revoke_all(
        &self,
        reason: InvalidateReason,
        now: DateTime<Utc>,
    ) -> Result<usize, LanStoreError> {
        let (count, saved) = self.transact_memory_first(now, |state, effects| {
            let count = state.sessions.len();
            state.sessions.clear();
            // The event is published even when nothing was invalidated, so
            // that the runtime ends every connection for this reason.
            effects.log(LifecycleEvent::AllSessionsEnded { reason, count });
            effects.revoke(RevocationEvent::All { reason });
            (count, count > 0)
        });
        saved.map(|()| count)
    }
}

impl SessionInvalidator for LanCredentialStore {
    /// Invalidates every session now and records `reason` in the audit
    /// log.
    ///
    /// Nothing secret is logged: the audit line carries the reason and the
    /// number of sessions.
    fn invalidate_all(&self, reason: InvalidateReason) {
        let _unused = self.revoke_all(reason, Utc::now());
    }
}
