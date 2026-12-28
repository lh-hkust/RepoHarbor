//! The pairing flow: invite codes and the sessions they turn into.
//!
//! # The flow
//!
//! 1. The owner creates an invite on the local control plane. The code is
//!    128 bits of randomness in base32; only its digest is kept. The owner
//!    hands the code out as a share link,
//!    `https://<address>:<port>/lan/pairing?invite=<code>`, which the
//!    control plane returns with the invite.
//! 2. A device redeems the code. The redeem approves the pairing itself
//!    and issues the session in the same step: the tokens travel in the
//!    `lan_session` and `lan_csrf` cookies of the redeem response, and no
//!    second round trip exists. See [`LanCredentialStore::redeem`] for why
//!    that is the owner's approval.
//!
//! # The legacy decision flow
//!
//! A `lan-state.json` written by an earlier version may hold a pairing
//! request in the `pending` state, redeemed before an upgrade while it
//! waited for the owner. That request still goes through the decision
//! flow, unchanged:
//!
//! 1. The owner approves or rejects the request on the local control plane.
//!    Approving changes the state of the request only: it still creates no
//!    session.
//! 2. The device polls with the `poll_token`. Once the request is approved,
//!    the poll issues the session, hands out its token and the CSRF token,
//!    and voids the `poll_token`. A second poll with the same `poll_token`
//!    is refused: there is no grace period for a lost response.
//!
//! # One writer for `lan-state.json`
//!
//! [`LanCredentialStore`] keeps every record of the flow and every session
//! (see [`crate::lan::session`]) in memory under one mutex. After each
//! change it writes the whole state through [`LanStateStore`], so the file
//! has exactly one writer and two changes cannot overwrite each other. A
//! change that creates a credential is saved before it becomes visible; if
//! the file cannot be written the change is refused. A revocation takes
//! effect in memory first, because a revoked session must never come back,
//! and a failed save of it is reported as an error.
//!
//! A store is loaded, never opened implicitly: [`LanCredentialStore::load`]
//! reads the file once. A missing file is an empty state; a file that cannot
//! be parsed is an error, and the caller fails closed by not starting LAN
//! access. Expired records are dropped lazily, whenever the state is
//! touched; no timer is needed.
//!
//! # Secrets
//!
//! Invite codes, `poll_token` values, session tokens and CSRF tokens exist
//! as plaintext in exactly one place: the value returned to the caller at
//! the moment the secret is created, wrapped in [`SecretString`], which does
//! not print itself. The file holds SHA-256 digests of them and nothing
//! else. Every comparison of a presented secret with a stored digest goes
//! through `subtle`: the lookup compares the presented digest with every
//! stored digest in constant time, including one dummy comparison when no
//! record exists, so an unknown secret and a wrong secret for an existing
//! record take the same path.
//!
//! # Time
//!
//! Every operation takes the current time as an argument. Nothing reads the
//! clock, which keeps the lifetimes testable without waiting.

use std::borrow::Cow;
use std::fmt;
use std::net::IpAddr;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use chrono::{DateTime, TimeDelta, Utc};
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::sync::broadcast;
use tracing::warn;
use uuid::Uuid;

use crate::lan::audit::{self, LifecycleEvent, SessionEndReason};
use crate::lan::config::{LanPairingConfig, LanSessionConfig};
use crate::lan::dto::LanErrorCode;
use crate::lan::session::{
    issue_session, AuthoritySet, CollectedSession, RevocationEvent, SessionRecord, SessionSummary,
};
use crate::lan::state_store::{LanStateStore, LanStateStoreError};

/// Random bytes of an invite code: 128 bits.
pub const INVITE_CODE_BYTES: usize = 16;

/// Characters of an invite code: 128 bits in base32, without padding.
pub const INVITE_CODE_CHARS: usize = 26;

/// Characters per group of a displayed invite code.
pub const INVITE_GROUP_CHARS: usize = 5;

/// Random bytes of a `poll_token`: 256 bits, twice the required minimum.
pub const POLL_TOKEN_BYTES: usize = 32;

/// Characters of a `poll_token` in base64url, without padding.
pub const POLL_TOKEN_CHARS: usize = 43;

/// Longest device name, counted in Unicode scalar values after control
/// characters were stripped.
pub const DEVICE_NAME_MAX_CHARS: usize = 64;

/// Longest presented token that is hashed at all. A valid token is far
/// shorter; a longer one is refused without a lookup.
pub const MAX_PRESENTED_TOKEN_BYTES: usize = 512;

/// How many revocation events a slow subscriber may lag behind the newest
/// one before it is told to re-check its connections.
const REVOCATION_CHANNEL_CAPACITY: usize = 1024;

/// A secret in memory that does not print itself.
///
/// `Debug` and `Display` show `[redacted]`; the value is reachable through
/// [`expose`](SecretString::expose) only. The type deliberately has no
/// `PartialEq`, `Hash` or `Serialize`: comparing a secret has to go through
/// a constant-time comparison, and a secret is never serialized.
#[derive(Clone)]
pub struct SecretString {
    value: String,
}

impl SecretString {
    /// Wraps `value`, which must already be its final text.
    pub(crate) fn new(value: String) -> Self {
        Self { value }
    }

    /// The secret, for the one place that has to use it: a response body or
    /// a cookie.
    pub fn expose(&self) -> &str {
        &self.value
    }
}

impl fmt::Debug for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretString([redacted])")
    }
}

impl fmt::Display for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[redacted]")
    }
}

/// An invite code.
///
/// The normalized form is 26 uppercase base32 characters; the displayed
/// form groups them in fives. Both are secret, so neither is printed.
#[derive(Clone)]
pub struct InviteCode {
    normalized: SecretString,
}

impl InviteCode {
    /// Wraps a normalized code.
    fn new(normalized: String) -> Self {
        Self {
            normalized: SecretString::new(normalized),
        }
    }

    /// Parses an invite code as a device sends it.
    ///
    /// Whitespace, hyphens and lower-case letters are accepted. Everything
    /// else is refused: the length has to be 26, the characters have to be
    /// base32, and the two padding bits of the last character have to be
    /// zero. A code that is not canonical is a malformed request, not a
    /// rejected credential.
    pub fn parse(raw: &str) -> Result<Self, &'static str> {
        let normalized = normalize_invite_code(raw);
        check_base32_canonical(&normalized, INVITE_CODE_BYTES)?;
        Ok(Self::new(normalized))
    }

    /// The code as it is digested: 26 uppercase characters.
    pub fn normalized(&self) -> &str {
        self.normalized.expose()
    }

    /// The code as the owner reads it out or copies it: groups of five
    /// characters separated by hyphens.
    #[must_use]
    pub fn display(&self) -> String {
        let normalized = self.normalized();
        let mut display = String::with_capacity(INVITE_CODE_CHARS + 5);
        for (position, ch) in normalized.chars().enumerate() {
            if position > 0 && position % INVITE_GROUP_CHARS == 0 {
                display.push('-');
            }
            display.push(ch);
        }
        display
    }

    /// SHA-256 of the normalized code, as lower-case hex. This is what the
    /// store keeps.
    fn digest_hex(&self) -> String {
        sha256_hex(self.normalized().as_bytes())
    }
}

impl fmt::Debug for InviteCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("InviteCode([redacted])")
    }
}

impl fmt::Display for InviteCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[redacted]")
    }
}

/// Removes whitespace and hyphens from an invite code and uppercases it.
///
/// This is the normalization every code goes through before it is checked
/// or digested, so the grouped display form and the plain form are the same
/// same code.
#[must_use]
pub fn normalize_invite_code(raw: &str) -> String {
    raw.chars()
        .filter(|ch| !ch.is_whitespace() && *ch != '-')
        .map(|ch| ch.to_ascii_uppercase())
        .collect()
}

const BASE32_ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// Encodes `bytes` as unpadded RFC 4648 base32.
pub(crate) fn encode_base32_unpadded(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len().div_ceil(5) * 8);
    let mut buffer: u32 = 0;
    let mut bits: u32 = 0;
    for &byte in bytes {
        buffer = (buffer << 8) | u32::from(byte);
        bits += 8;
        while bits >= 5 {
            let index = ((buffer >> (bits - 5)) & 0x1f) as usize;
            text.push(char::from(BASE32_ALPHABET[index]));
            bits -= 5;
        }
    }
    if bits > 0 {
        let index = ((buffer << (5 - bits)) & 0x1f) as usize;
        text.push(char::from(BASE32_ALPHABET[index]));
    }
    text
}

/// Checks that `text` is the canonical unpadded base32 form of exactly
/// `expected_bytes` bytes.
fn check_base32_canonical(text: &str, expected_bytes: usize) -> Result<(), &'static str> {
    let mut buffer: u32 = 0;
    let mut bits: u32 = 0;
    let mut produced: usize = 0;
    let mut characters: usize = 0;
    for ch in text.chars() {
        let value = match ch {
            'A'..='Z' => u32::from(ch as u8 - b'A'),
            '2'..='7' => u32::from(ch as u8 - b'2') + 26,
            _ => return Err("invite code contains a character outside base32"),
        };
        buffer = (buffer << 5) | value;
        bits += 5;
        characters += 1;
        if bits >= 8 {
            produced += 1;
            bits -= 8;
        }
    }
    let expected_characters = expected_bytes * 8;
    if produced != expected_bytes || characters != expected_characters.div_ceil(5) {
        return Err("invite code is not 26 base32 characters");
    }
    if buffer & ((1 << bits) - 1) != 0 {
        return Err("invite code has nonzero padding bits");
    }
    Ok(())
}

const BASE64URL_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/// Encodes `bytes` as unpadded base64url (RFC 4648, section 5).
pub(crate) fn encode_base64url_unpadded(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = u32::from(chunk[0]);
        let second = chunk.get(1).map_or(0, |byte| u32::from(*byte));
        let third = chunk.get(2).map_or(0, |byte| u32::from(*byte));
        text.push(char::from(BASE64URL_ALPHABET[(first >> 2) as usize]));
        text.push(char::from(
            BASE64URL_ALPHABET[(((first & 0x03) << 4) | (second >> 4)) as usize],
        ));
        if chunk.len() > 1 {
            text.push(char::from(
                BASE64URL_ALPHABET[(((second & 0x0f) << 2) | (third >> 6)) as usize],
            ));
        }
        if chunk.len() > 2 {
            text.push(char::from(BASE64URL_ALPHABET[(third & 0x3f) as usize]));
        }
    }
    text
}

const HEX_DIGITS: &[u8; 16] = b"0123456789abcdef";

/// Lower-case hexadecimal text of `bytes`.
pub(crate) fn to_hex(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        text.push(char::from(HEX_DIGITS[(byte >> 4) as usize]));
        text.push(char::from(HEX_DIGITS[(byte & 0x0f) as usize]));
    }
    text
}

/// SHA-256 of `input`, as lower-case hex.
pub(crate) fn sha256_hex(input: &[u8]) -> String {
    to_hex(&Sha256::digest(input))
}

/// `len` bytes from the operating system's random source.
pub(crate) fn random_bytes(len: usize) -> Result<Vec<u8>, LanStoreError> {
    let mut bytes = vec![0u8; len];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| LanStoreError::Entropy)?;
    Ok(bytes)
}

/// Compares two values in constant time with respect to their content.
///
/// The running time depends on the length only. Use it wherever a presented
/// token is compared with a value the server knows, such as the CSRF token
/// of a request against the one in the cookie.
#[must_use]
pub fn constant_time_eq(presented: &[u8], expected: &[u8]) -> bool {
    bool::from(presented.ct_eq(expected))
}

/// Finds the stored digest that equals `presented` by comparing every one
/// of them in constant time.
///
/// When nothing is stored, one comparison against a zero digest still runs:
/// a caller can learn nothing from the time this takes. The first match
/// wins; digests are unique because they are digests of random values.
pub(crate) fn constant_time_index<'a>(
    stored: impl IntoIterator<Item = &'a str>,
    presented: &str,
) -> Option<usize> {
    let presented = presented.as_bytes();
    let mut found: u64 = 0;
    let mut index: u64 = 0;
    let mut compared = false;
    for (position, candidate) in stored.into_iter().enumerate() {
        let equal = u64::from(candidate.as_bytes().ct_eq(presented).unwrap_u8());
        let is_match = equal.wrapping_neg();
        let already_found = found.wrapping_neg();
        index = (index & already_found) | ((position as u64) & !already_found & is_match);
        found |= equal;
        compared = true;
    }
    if !compared {
        let _unused = [0u8; 64].ct_eq(presented);
    }
    (found != 0).then_some(index as usize)
}

/// Why a device name is not acceptable.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeviceNameError {
    /// Nothing is left once control characters are stripped.
    Empty,
    /// More than [`DEVICE_NAME_MAX_CHARS`] Unicode scalar values are left.
    TooLong(usize),
}

impl fmt::Display for DeviceNameError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Empty => write!(f, "device name is empty"),
            Self::TooLong(length) => write!(
                f,
                "device name has {length} characters, more than the {DEVICE_NAME_MAX_CHARS} allowed"
            ),
        }
    }
}

impl std::error::Error for DeviceNameError {}

/// Whether `ch` is invisible in running text: a format character such as a
/// zero-width space, a bidi override or a tag character, which can carry
/// hidden text.
fn is_format_character(ch: char) -> bool {
    matches!(
        ch,
        '\u{00ad}'
            | '\u{061c}'
            | '\u{180e}'
            | '\u{200b}'..='\u{200f}'
            | '\u{202a}'..='\u{202e}'
            | '\u{2060}'..='\u{2064}'
            | '\u{2066}'..='\u{206f}'
            | '\u{feff}'
            | '\u{034f}'
            | '\u{e0000}'..='\u{e007f}'
    )
}

/// Whether `ch` ends a line or steers its rendering.
fn is_log_breaker(ch: char) -> bool {
    ch.is_control() || matches!(ch, '\u{2028}' | '\u{2029}')
}

/// Cleans the name a device supplies.
///
/// Control characters, line breaks, separators and invisible format
/// characters (zero-width and bidi characters, tag characters, the combining
/// grapheme joiner) are removed, and the ends are trimmed. What is left has to be
/// between 1 and [`DEVICE_NAME_MAX_CHARS`] Unicode scalar values; the result
/// is what the store keeps, what the owner panel shows and what the audit
/// log records.
pub fn sanitize_device_name(raw: &str) -> Result<String, DeviceNameError> {
    let mut name = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if is_log_breaker(ch) || is_format_character(ch) {
            continue;
        }
        name.push(ch);
    }
    let name = name.trim();
    let length = name.chars().count();
    match length {
        0 => Err(DeviceNameError::Empty),
        1..=DEVICE_NAME_MAX_CHARS => Ok(name.to_string()),
        _ => Err(DeviceNameError::TooLong(length)),
    }
}

/// Why the credential store could not do its work on the file.
///
/// Every variant means the same thing to a caller: fail closed. The LAN
/// runtime does not start on [`LanStoreError::Storage`] at load, and an
/// endpoint answers `lan_unavailable` when a change cannot be saved.
#[derive(Debug)]
pub enum LanStoreError {
    /// Reading or replacing `lan-state.json` failed, or the file exists and
    /// cannot be parsed.
    Storage(LanStateStoreError),
    /// The in-memory state was left inconsistent by a panic in another
    /// thread. It is not used again.
    Poisoned,
    /// The operating system's random source is unavailable. No credential
    /// can be issued without it.
    Entropy,
    /// A configured lifetime is out of range.
    Time,
}

impl fmt::Display for LanStoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Storage(error) => write!(f, "LAN state file is unusable: {error}"),
            Self::Poisoned => write!(f, "LAN state lock was poisoned by an earlier panic"),
            Self::Entropy => write!(f, "system random source is unavailable"),
            Self::Time => write!(f, "configured LAN lifetime is out of range"),
        }
    }
}

impl std::error::Error for LanStoreError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Storage(error) => Some(error),
            Self::Poisoned | Self::Entropy | Self::Time => None,
        }
    }
}

impl From<LanStateStoreError> for LanStoreError {
    fn from(error: LanStateStoreError) -> Self {
        Self::Storage(error)
    }
}

/// Adds `seconds` to `now`, or fails when the result leaves the
/// representable range.
pub(crate) fn plus_seconds(
    now: DateTime<Utc>,
    seconds: u32,
) -> Result<DateTime<Utc>, LanStoreError> {
    let delta = TimeDelta::try_seconds(i64::from(seconds)).ok_or(LanStoreError::Time)?;
    now.checked_add_signed(delta).ok_or(LanStoreError::Time)
}

/// Why a pairing operation failed, with the error code an endpoint answers.
///
/// [`PairingError::Rejected`] is the uniform result of every refused
/// credential: an invite that is unknown, consumed, expired or revoked, and
/// a `poll_token` that is missing, wrong or already used. The variant
/// carries no detail about which case it was, because there is none to
/// carry.
#[derive(Debug)]
pub enum PairingError {
    /// The credential was refused. Answered as `401 pairing_rejected`.
    Rejected,
    /// The request is malformed: a device name that is empty or too long,
    /// or an invite code that is not canonical base32. Answered as
    /// `400 invalid_request`.
    InvalidRequest(&'static str),
    /// Another invite is still valid. Answered as `409 invite_limit_reached`.
    InviteLimitReached,
    /// No record has this identifier, or the record expired. Answered as
    /// `404 not_found`.
    NotFound,
    /// The configuration gives a zero lifetime or a zero limit. Answered as
    /// `400 invalid_lan_config`.
    InvalidConfig(&'static str),
    /// The state could not be read, locked or written. Answered as
    /// `503 lan_unavailable`.
    Store(LanStoreError),
}

impl PairingError {
    /// The error code an endpoint answers for this failure.
    #[must_use]
    pub fn error_code(&self) -> LanErrorCode {
        match self {
            Self::Rejected => LanErrorCode::PairingRejected,
            Self::InvalidRequest(_) => LanErrorCode::InvalidRequest,
            Self::InviteLimitReached => LanErrorCode::InviteLimitReached,
            Self::NotFound => LanErrorCode::NotFound,
            Self::InvalidConfig(_) => LanErrorCode::InvalidLanConfig,
            Self::Store(_) => LanErrorCode::LanUnavailable,
        }
    }
}

impl fmt::Display for PairingError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected => write!(f, "pairing credential refused"),
            Self::InvalidRequest(reason) => write!(f, "invalid pairing request: {reason}"),
            Self::InviteLimitReached => write!(f, "another invite is still valid"),
            Self::NotFound => write!(f, "pairing record not found"),
            Self::InvalidConfig(field) => {
                write!(f, "LAN configuration gives zero for {field}")
            }
            Self::Store(error) => write!(f, "LAN credential store failed: {error}"),
        }
    }
}

impl std::error::Error for PairingError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Store(error) => Some(error),
            Self::Rejected
            | Self::InvalidRequest(_)
            | Self::InviteLimitReached
            | Self::NotFound
            | Self::InvalidConfig(_) => None,
        }
    }
}

impl From<LanStoreError> for PairingError {
    fn from(error: LanStoreError) -> Self {
        Self::Store(error)
    }
}

impl From<DeviceNameError> for PairingError {
    fn from(error: DeviceNameError) -> Self {
        Self::InvalidRequest(match error {
            DeviceNameError::Empty => "device name is empty",
            DeviceNameError::TooLong(_) => "device name is too long",
        })
    }
}

/// The state of a pairing request as the store keeps it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PendingState {
    /// The owner has not decided yet.
    Pending,
    /// The owner approved the request; the device may collect a session
    /// exactly once.
    Approved,
    /// The owner rejected the request.
    Rejected,
}

/// An invite as it is stored: a digest, never the code.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InviteRecord {
    /// Identifier of the invite.
    pub(crate) id: String,
    /// Number of the invite, counting from 1.
    pub(crate) seq: u64,
    /// SHA-256 of the normalized code, as lower-case hex.
    pub(crate) digest: String,
    /// When the invite was created.
    pub(crate) created_at: DateTime<Utc>,
    /// When the invite stops being redeemable.
    pub(crate) expires_at: DateTime<Utc>,
}

/// A pairing request as it is stored: a `poll_token` hash, never the token.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingRecord {
    /// Identifier of the pairing request.
    pub(crate) id: String,
    /// Identifier of the invite that was redeemed.
    pub(crate) invite_id: String,
    /// Number of the invite that was redeemed.
    pub(crate) invite_seq: u64,
    /// The cleaned name the device supplied.
    pub(crate) device_name: String,
    /// The socket address the redeem request came from.
    pub(crate) peer_ip: String,
    /// SHA-256 of the `poll_token`, as lower-case hex.
    pub(crate) poll_token_hash: String,
    /// Whether the owner decided.
    pub(crate) state: PendingState,
    /// When the redeem request arrived.
    pub(crate) requested_at: DateTime<Utc>,
    /// When the request disappears, decided or not.
    pub(crate) expires_at: DateTime<Utc>,
    /// When the owner decided, if they did.
    pub(crate) decided_at: Option<DateTime<Utc>>,
    /// The client metadata the device sent when it redeemed. `None` for a
    /// pending record created by an older version.
    #[serde(default)]
    pub(crate) client: Option<crate::lan::client_info::ClientInfo>,
}

/// Everything the credential store persists, in the shape of
/// `lan-state.json`.
///
/// No field holds a credential in plaintext: `digest`, `poll_token_hash`,
/// `token_hash` and `csrf_token_hash` are SHA-256 values.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LanCredentialState {
    /// Number to give the next invite; `1` until the first one exists.
    pub(crate) next_invite_seq: u64,
    /// The invites that have not expired yet.
    pub(crate) invites: Vec<InviteRecord>,
    /// The pairing requests that have not expired yet.
    pub(crate) pending: Vec<PendingRecord>,
    /// The sessions that have not expired yet.
    pub(crate) sessions: Vec<SessionRecord>,
}

impl fmt::Debug for LanCredentialState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Digests and hashes are not printed: a debug line is a log line.
        f.debug_struct("LanCredentialState")
            .field("invites", &self.invites.len())
            .field("pending", &self.pending.len())
            .field("sessions", &self.sessions.len())
            .finish()
    }
}

/// An invite right after it was created, with its code.
///
/// `Debug` does not show the code.
#[derive(Debug, Clone)]
pub struct InviteCreated {
    /// Identifier of the invite.
    pub id: String,
    /// Number of the invite, counting from 1.
    pub seq: u64,
    /// When the invite was created.
    pub created_at: DateTime<Utc>,
    /// When the invite stops being redeemable.
    pub expires_at: DateTime<Utc>,
    /// The code, shown to the owner this once.
    pub code: InviteCode,
}

/// An invite of a list. The code is not part of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InviteSummary {
    /// Identifier of the invite.
    pub id: String,
    /// Number of the invite, counting from 1.
    pub seq: u64,
    /// When the invite was created.
    pub created_at: DateTime<Utc>,
    /// When the invite stops being redeemable.
    pub expires_at: DateTime<Utc>,
}

/// The session a redeem issued, with its tokens in plaintext.
///
/// This is the only moment the tokens exist as plaintext. The listener
/// puts `session_token` into the `lan_session` cookie and `csrf_token`
/// into the `lan_csrf` cookie, and drops this value afterwards. Neither
/// token belongs into a response body or a log line.
#[derive(Debug, Clone)]
pub struct RedeemedSession {
    /// The session, without its hashes.
    pub session: SessionSummary,
    /// The session token, base64url without padding.
    pub session_token: SecretString,
    /// The CSRF token, base64url without padding.
    pub csrf_token: SecretString,
}

/// A pairing request of the pending list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingRequest {
    /// Identifier of the pairing request.
    pub id: String,
    /// Number of the invite that was redeemed.
    pub invite_seq: u64,
    /// The cleaned name the device supplied.
    pub device_name: String,
    /// The socket address the redeem request came from.
    pub peer_ip: String,
    /// Whether the owner decided.
    pub state: PendingState,
    /// When the redeem request arrived.
    pub requested_at: DateTime<Utc>,
    /// When the request disappears, decided or not.
    pub expires_at: DateTime<Utc>,

    /// When the owner decided, or `None` while the request waits.
    pub decided_at: Option<DateTime<Utc>>,
    /// The client metadata the device sent when it redeemed. `None` for a
    /// pending record created by an older version.
    pub client: Option<crate::lan::client_info::ClientInfo>,
}

/// What the read half of a poll found.
enum PollPhase {
    Pending,
    Rejected,
    Approved,
}

/// The result of polling a pairing request with a `poll_token`.
#[derive(Debug, Clone)]
pub enum PollOutcome {
    /// The owner has not decided yet.
    Pending,
    /// The owner approved the request and this poll collected it. The
    /// session was issued now and the `poll_token` is void.
    Approved(Box<CollectedSession>),
    /// The owner rejected the request. The device has to pair again.
    Rejected,
}

/// How many records of each kind are live.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct CredentialCounts {
    /// Invites that can still be redeemed.
    pub invites: usize,
    /// Pairing requests that wait for a decision.
    pub pending: usize,
    /// Sessions that are valid right now.
    pub sessions: usize,
}

/// Work a completed change leaves for after the lock is released: audit
/// lines to write and revocation events to publish.
#[derive(Default)]
pub(crate) struct Effects {
    logs: Vec<LifecycleEvent<'static>>,
    revocations: Vec<RevocationEvent>,
}

impl Effects {
    /// Queues an audit line.
    pub(crate) fn log(&mut self, event: LifecycleEvent<'static>) {
        self.logs.push(event);
    }

    /// Queues a revocation event.
    pub(crate) fn revoke(&mut self, event: RevocationEvent) {
        self.revocations.push(event);
    }

    /// Writes the audit lines and publishes the events.
    pub(crate) fn emit(self, revocations: &broadcast::Sender<RevocationEvent>) {
        for event in self.logs {
            audit::lifecycle(event);
        }
        for event in self.revocations {
            // An error means nobody subscribes, which is normal.
            let _unused = revocations.send(event);
        }
    }
}

/// Removes the records whose time is over.
///
/// A record is live while `now` is before its expiry: at the expiry instant
/// it is gone. Every session that goes this way is published as expired, so
/// the LAN runtime can end its connections.
///
/// Returns whether anything was removed.
pub(crate) fn sweep(
    state: &mut LanCredentialState,
    now: DateTime<Utc>,
    effects: &mut Effects,
) -> bool {
    let before = state.invites.len() + state.pending.len() + state.sessions.len();
    state.invites.retain(|invite| now < invite.expires_at);
    state.pending.retain(|record| now < record.expires_at);
    state.sessions.retain(|session| {
        let live = now < session.expires_at;
        if !live {
            let session_id = session.id.clone();
            effects.log(LifecycleEvent::SessionEnded {
                session_id: Cow::Owned(session_id.clone()),
                reason: SessionEndReason::Expired,
            });
            effects.revoke(RevocationEvent::Session {
                session_id,
                reason: SessionEndReason::Expired,
            });
        }
        live
    });
    let after = state.invites.len() + state.pending.len() + state.sessions.len();
    before != after
}

/// The number of the next invite and the state that follows it.
fn take_invite_seq(state: &mut LanCredentialState) -> u64 {
    let seq = state.next_invite_seq.max(1);
    state.next_invite_seq = seq.saturating_add(1);
    seq
}

/// The pairing and session records of one process, and the only writer of
/// `lan-state.json`.
///
/// Create one per process with [`LanCredentialStore::load`], share it as an
/// `Arc`, and publish it with [`install`] so that handlers that get no state
/// injected, such as those of the owner router, can reach it through
/// [`get`]. An `Arc` of the store is also the
/// [`SessionInvalidator`](crate::lan::state_store::SessionInvalidator)
/// that [`LanContext::new`](crate::lan::context::LanContext::new) takes.
///
/// Every method takes the current time. None of them reads the clock, logs
/// a secret, or holds the lock after it returns. The session operations are
/// in [`crate::lan::session`].
pub struct LanCredentialStore {
    /// The in-memory state. Every change goes through it.
    pub(crate) state: Mutex<LanCredentialState>,
    /// The file behind the state.
    pub(crate) file: LanStateStore,
    /// Where revocation events are published.
    pub(crate) revocations: broadcast::Sender<RevocationEvent>,
    /// The hostname resolver cache, shared with the background resolution
    /// tasks spawned by the redeem handler.
    pub(crate) hostname_cache: Arc<crate::lan::hostname::HostnameCache>,
}

impl fmt::Debug for LanCredentialStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let counts = self.lock().map(|state| CredentialCounts {
            invites: state.invites.len(),
            pending: state.pending.len(),
            sessions: state.sessions.len(),
        });
        f.debug_struct("LanCredentialStore")
            .field("path", &self.file.path())
            .field("invites", &counts.as_ref().map(|counts| counts.invites))
            .field("pending", &counts.as_ref().map(|counts| counts.pending))
            .field("sessions", &counts.as_ref().map(|counts| counts.sessions))
            .finish()
    }
}

impl LanCredentialStore {
    /// Loads the store for the data directory `data_dir`.
    ///
    /// A missing state file is an empty store. A file that cannot be parsed
    /// is an error: the caller must fail closed and not start LAN access.
    /// Records whose time is over are not loaded; when that removes
    /// something, the file is written back without them. A write that fails
    /// here is a warning, because the in-memory state is already correct.
    pub fn load<P: AsRef<Path>>(data_dir: P, now: DateTime<Utc>) -> Result<Self, LanStoreError> {
        let file = LanStateStore::new(data_dir.as_ref());
        let mut state: LanCredentialState = file.load()?;
        for session in &mut state.sessions {
            // A file written by hand may list the authority in any order.
            session.authority = AuthoritySet::new(
                session.authority.san().iter().cloned(),
                session.authority.port(),
            );
        }
        let removed = sweep(&mut state, now, &mut Effects::default());
        if removed {
            if let Err(error) = file.save(&state) {
                warn!(
                    error = %error,
                    "lan: failed to write expired records out of state file"
                );
            }
        }
        let (revocations, _) = broadcast::channel(REVOCATION_CHANNEL_CAPACITY);
        Ok(Self {
            state: Mutex::new(state),
            file,
            revocations,
            hostname_cache: Arc::new(crate::lan::hostname::HostnameCache::new()),
        })
    }

    /// The file this store reads and writes.
    #[must_use]
    pub fn path(&self) -> &Path {
        self.file.path()
    }

    /// Locks the in-memory state.
    pub(crate) fn lock(&self) -> Result<MutexGuard<'_, LanCredentialState>, LanStoreError> {
        self.state.lock().map_err(|_| LanStoreError::Poisoned)
    }

    /// Runs `read` on the current state, after expired records are removed.
    pub(crate) fn inspect<T>(
        &self,
        now: DateTime<Utc>,
        read: impl FnOnce(&LanCredentialState) -> T,
    ) -> Result<T, LanStoreError> {
        let mut guard = self.lock()?;
        let mut effects = Effects::default();
        if sweep(&mut guard, now, &mut effects) {
            if let Err(error) = self.file.save(&*guard) {
                audit::state_store_write_deferred("drop expired records", &error, None);
            }
        }
        let value = read(&guard);
        drop(guard);
        effects.emit(&self.revocations);
        Ok(value)
    }

    /// Applies `edit` to a copy of the state and saves the copy.
    ///
    /// The copy replaces the in-memory state only after the file holds it.
    /// When `edit` fails or the file cannot be written, nothing changes.
    pub(crate) fn transact<T, E: From<LanStoreError>>(
        &self,
        now: DateTime<Utc>,
        edit: impl FnOnce(&mut LanCredentialState, &mut Effects) -> Result<T, E>,
    ) -> Result<T, E> {
        let mut guard = self.lock()?;
        let mut next = guard.clone();
        let mut effects = Effects::default();
        sweep(&mut next, now, &mut effects);
        let outcome = edit(&mut next, &mut effects)?;
        if let Err(error) = self.file.save(&next) {
            audit::state_store_failed("save", &error);
            return Err(LanStoreError::Storage(error).into());
        }
        *guard = next;
        drop(guard);
        effects.emit(&self.revocations);
        Ok(outcome)
    }

    /// Applies `edit` to the state and keeps the change even when the file
    /// cannot be written.
    ///
    /// Revocations use this: once a session is revoked it stays revoked for
    /// this process. A failed save is returned, so the caller does not
    /// report a lasting success.
    ///
    /// `edit` returns whether it changed anything. When it did not, and no
    /// expired record was removed, the file is left as it is.
    pub(crate) fn transact_memory_first<T>(
        &self,
        now: DateTime<Utc>,
        edit: impl FnOnce(&mut LanCredentialState, &mut Effects) -> (T, bool),
    ) -> (T, Result<(), LanStoreError>) {
        let mut guard = match self.state.lock() {
            Ok(guard) => guard,
            // A revocation must not be stopped by a panic elsewhere, so the
            // lock is taken over.
            Err(poisoned) => poisoned.into_inner(),
        };
        let mut effects = Effects::default();
        let changed = sweep(&mut guard, now, &mut effects);
        let (outcome, edited) = edit(&mut guard, &mut effects);
        let saved = if changed || edited {
            self.file.save(&*guard).map_err(|error| {
                audit::state_store_failed("save revocation", &error);
                LanStoreError::Storage(error)
            })
        } else {
            Ok(())
        };
        drop(guard);
        effects.emit(&self.revocations);
        (outcome, saved)
    }

    /// Creates an invite.
    ///
    /// At most `pairing.max_concurrent_invites` invites are valid at the
    /// same time; one more is [`PairingError::InviteLimitReached`]. The
    /// code can be redeemed until `invite_ttl_secs` from `now`, and it is
    /// returned here, once.
    pub fn create_invite(
        &self,
        pairing: &LanPairingConfig,
        now: DateTime<Utc>,
    ) -> Result<InviteCreated, PairingError> {
        if pairing.invite_ttl_secs == 0 {
            return Err(PairingError::InvalidConfig("pairing.invite_ttl_secs"));
        }
        if pairing.max_concurrent_invites == 0 {
            return Err(PairingError::InvalidConfig(
                "pairing.max_concurrent_invites",
            ));
        }
        self.transact(now, |state, effects| {
            let limit = pairing.max_concurrent_invites as usize;
            if state.invites.len() >= limit {
                return Err(PairingError::InviteLimitReached);
            }
            let bytes = random_bytes(INVITE_CODE_BYTES)?;
            let created = InviteCreated {
                id: Uuid::new_v4().to_string(),
                seq: take_invite_seq(state),
                created_at: now,
                expires_at: plus_seconds(now, pairing.invite_ttl_secs)?,
                code: InviteCode::new(encode_base32_unpadded(&bytes)),
            };
            effects.log(LifecycleEvent::InviteCreated {
                invite_id: Cow::Owned(created.id.clone()),
                invite_seq: created.seq,
                expires_at: created.expires_at,
            });
            state.invites.push(InviteRecord {
                id: created.id.clone(),
                seq: created.seq,
                digest: created.code.digest_hex(),
                created_at: created.created_at,
                expires_at: created.expires_at,
            });
            Ok(created)
        })
    }

    /// Revokes an invite before it is redeemed.
    ///
    /// Returns `true`. An identifier that is unknown, expired or already
    /// redeemed is [`PairingError::NotFound`].
    pub fn revoke_invite(&self, invite_id: &str, now: DateTime<Utc>) -> Result<bool, PairingError> {
        self.transact(now, |state, effects| {
            let position = state
                .invites
                .iter()
                .position(|invite| invite.id == invite_id)
                .ok_or(PairingError::NotFound)?;
            let invite = state.invites.remove(position);
            effects.log(LifecycleEvent::InviteRevoked {
                invite_id: Cow::Owned(invite.id),
                invite_seq: invite.seq,
            });
            Ok(true)
        })
    }

    /// The invites that can still be redeemed, oldest first.
    pub fn list_invites(&self, now: DateTime<Utc>) -> Result<Vec<InviteSummary>, LanStoreError> {
        self.inspect(now, |state| {
            state
                .invites
                .iter()
                .map(|invite| InviteSummary {
                    id: invite.id.clone(),
                    seq: invite.seq,
                    created_at: invite.created_at,
                    expires_at: invite.expires_at,
                })
                .collect()
        })
    }

    /// Redeems an invite code and issues the session at once.
    ///
    /// A valid code is consumed, the pairing is approved by this very call
    /// and the session is issued inside the same transaction, bound to
    /// `authority` and limited by `session`. No pairing request waits
    /// afterwards: the request that a redeem used to leave behind is
    /// approved the moment it arrives and never persisted. Every refused
    /// code is the same [`PairingError::Rejected`]: unknown, consumed,
    /// expired and revoked are not told apart. A code that is not canonical
    /// base32 and a device name that is empty or too long are
    /// [`PairingError::InvalidRequest`], which says nothing about any
    /// invite.
    ///
    /// `peer_ip` is the socket address the request came from. It is shown
    /// to the owner in the audit log; it never identifies the device.
    ///
    /// # Why the redeem approves
    ///
    /// An invite is one-time, short-lived (`invite_ttl_secs`, 300 seconds
    /// by default) and 128 bits of entropy, and the owner chooses who
    /// receives the code by handing the share link to exactly that person.
    /// Possession of the link is therefore the approval — the same trust a
    /// URL with a token in it carries anywhere else — so the redeem
    /// records a request that was approved as it arrived, and the session
    /// follows immediately. A code is spent by the first redeem that
    /// presents it, so a lost response cannot be replayed: the device
    /// pairs again with a new link.
    #[allow(clippy::too_many_arguments)]
    pub fn redeem(
        &self,
        session: &LanSessionConfig,
        authority: &AuthoritySet,
        code: &str,
        device_name: &str,
        peer_ip: IpAddr,
        now: DateTime<Utc>,
        client: Option<crate::lan::client_info::ClientInfo>,
    ) -> Result<RedeemedSession, PairingError> {
        let mut device_name = sanitize_device_name(device_name)?;
        let code = InviteCode::parse(code).map_err(PairingError::InvalidRequest)?;
        if session.absolute_ttl_secs == 0 {
            return Err(PairingError::InvalidConfig("session.absolute_ttl_secs"));
        }
        // When the client metadata yields a more informative default name
        // than the legacy `<Platform> browser` form, replace the legacy name
        // with it. This keeps a cached old pairing page from producing
        // "Windows browser" sessions.
        if let Some(name) = client
            .as_ref()
            .and_then(crate::lan::client_info::ClientInfo::default_device_name)
        {
            if is_legacy_default_device_name(&device_name) {
                device_name = name;
            }
        }
        let peer_ip_text = peer_ip.to_string();
        self.transact(now, |state, effects| {
            let digest = code.digest_hex();
            let position = constant_time_index(
                state.invites.iter().map(|invite| invite.digest.as_str()),
                &digest,
            )
            .ok_or(PairingError::Rejected)?;
            // The code is spent before anything else happens, so a redeemed
            // code cannot be used again.
            let invite = state.invites.remove(position);
            // The pairing id links the audit lines of this redemption. No
            // pending record is written: nothing waits for a decision.
            let pairing_id = Uuid::new_v4().to_string();
            effects.log(LifecycleEvent::PairingRequested {
                pending_id: Cow::Owned(pairing_id.clone()),
                invite_seq: invite.seq,
                peer_ip,
                device_name: Cow::Owned(device_name.clone()),
            });
            effects.log(LifecycleEvent::PairingApproved {
                pending_id: Cow::Owned(pairing_id.clone()),
                invite_seq: invite.seq,
                device_name: Cow::Owned(device_name.clone()),
            });
            let (issued, session_token, csrf_token) = issue_session(
                &mut state.sessions,
                device_name,
                invite.seq,
                authority,
                session,
                now,
                client.clone(),
                Some(peer_ip_text),
            )?;
            effects.log(LifecycleEvent::SessionIssued {
                session_id: Cow::Owned(issued.id.clone()),
                pending_id: Cow::Owned(pairing_id),
                invite_seq: invite.seq,
                device_name: Cow::Owned(issued.device_name.clone()),
                expires_at: issued.expires_at,
            });
            Ok(RedeemedSession {
                session: issued,
                session_token,
                csrf_token,
            })
        })
    }

    /// The pairing requests that are live, oldest first.
    ///
    /// A request is live until `pending_ttl_secs` after its redeem, whether
    /// or not the owner decided. An approved request stays listed until the
    /// device collects the session or the time is over. Only a state file
    /// of an earlier version holds these: a redeem now approves and issues
    /// at once, so no request waits for a decision.
    pub fn list_pending(&self, now: DateTime<Utc>) -> Result<Vec<PendingRequest>, LanStoreError> {
        self.inspect(now, |state| {
            state
                .pending
                .iter()
                .map(|record| PendingRequest {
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
                .collect()
        })
    }

    /// Approves a pairing request.
    ///
    /// Approving changes the state of the request only: no session exists
    /// before the device polls with its `poll_token`. Returns `true` when
    /// this call approved the request and `false` when it was already
    /// approved.
    pub fn approve(&self, pending_id: &str, now: DateTime<Utc>) -> Result<bool, PairingError> {
        self.decide(pending_id, PendingState::Approved, now)
    }

    /// Rejects a pairing request. A device that polls it is told
    /// `rejected`.
    ///
    /// Returns `true` when this call rejected the request and `false` when
    /// it was already rejected.
    pub fn reject(&self, pending_id: &str, now: DateTime<Utc>) -> Result<bool, PairingError> {
        self.decide(pending_id, PendingState::Rejected, now)
    }

    /// Sets the state of a pairing request that waits for a decision.
    fn decide(
        &self,
        pending_id: &str,
        decision: PendingState,
        now: DateTime<Utc>,
    ) -> Result<bool, PairingError> {
        self.transact(now, |state, effects| {
            let record = state
                .pending
                .iter_mut()
                .find(|record| record.id == pending_id)
                .ok_or(PairingError::NotFound)?;
            if record.state != PendingState::Pending {
                return Ok(false);
            }
            record.state = decision;
            record.decided_at = Some(now);
            let pending_id = Cow::Owned(record.id.clone());
            let invite_seq = record.invite_seq;
            let device_name = Cow::Owned(record.device_name.clone());
            let event = if decision == PendingState::Approved {
                LifecycleEvent::PairingApproved {
                    pending_id,
                    invite_seq,
                    device_name,
                }
            } else {
                LifecycleEvent::PairingRejected {
                    pending_id,
                    invite_seq,
                    device_name,
                }
            };
            effects.log(event);
            Ok(true)
        })
    }

    /// Polls a pairing request with its `poll_token`.
    ///
    /// A missing, unknown or already used `poll_token` is the uniform
    /// [`PairingError::Rejected`]. With a valid token the outcome is
    /// [`PollOutcome::Pending`] until the owner decides and
    /// [`PollOutcome::Rejected`] after a rejection. After an approval the
    /// first poll returns [`PollOutcome::Approved`]: it issues the session,
    /// bound to `authority` and limited by `session`, and voids the
    /// `poll_token`. A later poll with the same token is refused; a lost
    /// response cannot be replayed.
    pub fn poll(
        &self,
        session: &LanSessionConfig,
        authority: &AuthoritySet,
        poll_token: &str,
        now: DateTime<Utc>,
    ) -> Result<PollOutcome, PairingError> {
        if poll_token.len() > MAX_PRESENTED_TOKEN_BYTES {
            return Err(PairingError::Rejected);
        }
        let token_hash = sha256_hex(poll_token.trim().as_bytes());
        let phase = self.inspect(now, |state| -> Result<PollPhase, PairingError> {
            let position = constant_time_index(
                state
                    .pending
                    .iter()
                    .map(|record| record.poll_token_hash.as_str()),
                &token_hash,
            )
            .ok_or(PairingError::Rejected)?;
            let record = &state.pending[position];
            Ok(match record.state {
                PendingState::Pending => PollPhase::Pending,
                PendingState::Rejected => PollPhase::Rejected,
                PendingState::Approved => PollPhase::Approved,
            })
        })??;
        match phase {
            PollPhase::Pending => Ok(PollOutcome::Pending),
            PollPhase::Rejected => Ok(PollOutcome::Rejected),
            PollPhase::Approved => self.transact(now, |state, effects| {
                let position = constant_time_index(
                    state
                        .pending
                        .iter()
                        .map(|record| record.poll_token_hash.as_str()),
                    &token_hash,
                )
                .ok_or(PairingError::Rejected)?;
                if state.pending[position].state != PendingState::Approved {
                    return Err(PairingError::Rejected);
                }
                let record = state.pending.remove(position);
                let (issued, session_token, csrf_token) = issue_session(
                    &mut state.sessions,
                    record.device_name.clone(),
                    record.invite_seq,
                    authority,
                    session,
                    now,
                    record.client.clone(),
                    Some(record.peer_ip.clone()),
                )?;
                effects.log(LifecycleEvent::SessionIssued {
                    session_id: Cow::Owned(issued.id.clone()),
                    pending_id: Cow::Owned(record.id),
                    invite_seq: record.invite_seq,
                    device_name: Cow::Owned(record.device_name.clone()),
                    expires_at: issued.expires_at,
                });
                Ok(PollOutcome::Approved(Box::new(CollectedSession {
                    session: issued,
                    session_token,
                    csrf_token,
                })))
            }),
        }
    }

    /// How many records of each kind are live.
    ///
    /// `pending` counts the pairing requests that wait for a decision; an
    /// approved request that was not collected yet is not counted.
    pub fn counts(&self, now: DateTime<Utc>) -> Result<CredentialCounts, LanStoreError> {
        self.inspect(now, |state| CredentialCounts {
            invites: state.invites.len(),
            pending: state
                .pending
                .iter()
                .filter(|record| record.state == PendingState::Pending)
                .count(),
            sessions: state.sessions.len(),
        })
    }
}

/// Whether `name` is the legacy default device name `<Platform> browser`,
/// produced by the pairing page before this change. The server replaces it
/// with a more informative name built from the client metadata.
/// The platform names the old pairing page could produce, in the exact
/// casing the page used. A name is a legacy default only when it is one of
/// these followed by `" browser"`.
const LEGACY_DEFAULT_PLATFORMS: &[&str] = &[
    "Windows",
    "macOS",
    "Linux",
    "Android",
    "iOS",
    "iPadOS",
    "Chrome OS",
    "Unknown",
];

/// Whether `name` is a legacy default device name the old pairing page
/// generated, of the form `<Platform> browser` where `<Platform>` is one of
/// the known platform names.
///
/// The match is case-sensitive on the platform name (the old page used these
/// exact spellings) and case-insensitive on the ` browser` suffix, so a name
/// a user typed by hand like `"Living room browser"` is not matched.
#[must_use]
pub(crate) fn is_legacy_default_device_name(name: &str) -> bool {
    for platform in LEGACY_DEFAULT_PLATFORMS {
        let prefix = *platform;
        if name.len() == prefix.len() + 8 && name.starts_with(prefix) {
            let suffix = &name[prefix.len()..];
            if suffix.eq_ignore_ascii_case(" browser") {
                return true;
            }
        }
    }
    false
}

static PROCESS_STORE: OnceLock<Arc<LanCredentialStore>> = OnceLock::new();

/// Why a store could not be published.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreInstallError {
    /// A store is already published. The published store is unchanged and
    /// the one passed to [`install`] is dropped.
    AlreadyInstalled,
}

impl fmt::Display for StoreInstallError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::AlreadyInstalled => write!(f, "LAN credential store is already installed"),
        }
    }
}

impl std::error::Error for StoreInstallError {}

/// Publishes `store` as the credential store of this process.
///
/// Succeeds at most once per process. A second call fails with
/// [`StoreInstallError::AlreadyInstalled`] and keeps the first store, so a
/// store can never be replaced behind the back of code that uses it.
///
/// The LAN runtime wiring calls this once at startup, right after the store
/// is loaded. The alternative for code that receives its dependencies is to
/// share the `Arc` directly; [`get`] exists for the handlers that cannot.
pub fn install(store: Arc<LanCredentialStore>) -> Result<(), StoreInstallError> {
    PROCESS_STORE
        .set(store)
        .map_err(|_| StoreInstallError::AlreadyInstalled)
}

/// The credential store of this process, or `None` when none is published.
///
/// `None` is a normal outcome: the caller treats it like an unavailable LAN
/// and answers `503 lan_unavailable`.
#[must_use]
pub fn get() -> Option<Arc<LanCredentialStore>> {
    PROCESS_STORE.get().cloned()
}

#[cfg(test)]
mod tests {
    use super::{
        encode_base32_unpadded, encode_base64url_unpadded, sanitize_device_name, to_hex,
        DEVICE_NAME_MAX_CHARS,
    };

    #[test]
    fn base32_matches_the_rfc4648_test_vectors() {
        // The vectors of RFC 4648, section 10, without padding.
        for (bytes, text) in [
            (&b""[..], ""),
            (b"f", "MY"),
            (b"fo", "MZXQ"),
            (b"foo", "MZXW6"),
            (b"foob", "MZXW6YQ"),
            (b"fooba", "MZXW6YTB"),
            (b"foobar", "MZXW6YTBOI"),
        ] {
            assert_eq!(encode_base32_unpadded(bytes), text);
        }
        // 128 bits take 26 characters, and the last one has zero padding
        // bits.
        let code = encode_base32_unpadded(&[0xff; 16]);
        assert_eq!(code.len(), 26);
        for (position, ch) in code.chars().enumerate() {
            let expected = if position == 25 { '4' } else { '7' };
            assert_eq!(ch, expected);
        }
    }

    #[test]
    fn base64url_matches_the_known_answers() {
        for (bytes, text) in [
            (&b""[..], ""),
            (b"f", "Zg"),
            (b"fb", "ZmI"),
            // The byte pairs are hexadecimal: fb ff and ff ff ff.
            (&[0xfb, 0xff][..], "-_8"),
            (&[0xff, 0xff, 0xff][..], "____"),
            // 32 bytes of 0xff: ten full groups of 63, then the last two
            // bytes as 63, 63 and 1111 padded with two zeros (60).
            (&[0xff; 32][..], &format!("{}8", "_".repeat(42))),
        ] {
            assert_eq!(encode_base64url_unpadded(bytes), text);
        }
    }

    #[test]
    fn hex_covers_both_ends_of_a_byte() {
        assert_eq!(to_hex(&[0x00]), "00");
        assert_eq!(to_hex(&[0xff]), "ff");
        assert_eq!(to_hex(&[0x00, 0xff, 0x10, 0x01]), "00ff1001");
        assert_eq!(to_hex(&[]), "");
    }

    #[test]
    fn device_name_loses_hidden_characters() {
        // Tag characters can carry hidden text; the combining grapheme joiner
        // is invisible as well.
        assert_eq!(
            sanitize_device_name("TV\u{e0041}\u{e0042}\u{034f}").unwrap(),
            "TV"
        );
        // An ordinary combining mark stays: it is visible as part of a letter.
        assert_eq!(
            sanitize_device_name("e\u{0301}clair").unwrap(),
            "e\u{0301}clair"
        );
        let longest = "\u{e0001}".repeat(DEVICE_NAME_MAX_CHARS + 1);
        assert!(sanitize_device_name(&longest).is_err());
    }

    #[test]
    fn legacy_default_device_name_matches_known_platforms() {
        // The old pairing page produced exactly these forms.
        for name in [
            "Windows browser",
            "macOS browser",
            "Linux browser",
            "Android browser",
            "iOS browser",
            "iPadOS browser",
            "Chrome OS browser",
            "Unknown browser",
        ] {
            assert!(
                super::is_legacy_default_device_name(name),
                "{name:?} is a legacy default"
            );
        }
    }

    #[test]
    fn legacy_default_device_name_rejects_user_typed_names() {
        // A name a user typed by hand is not a legacy default, even though it
        // ends with " browser".
        for name in [
            "Living room browser",
            "My browser",
            "windows browser",
            "browser",
            "Windows browser 2",
        ] {
            assert!(
                !super::is_legacy_default_device_name(name),
                "{name:?} is not a legacy default"
            );
        }
    }
}
