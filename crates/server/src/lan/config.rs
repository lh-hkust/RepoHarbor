//! The LAN access configuration: `<data_dir>/lan-config.json`.
//!
//! The LAN configuration is a file of its own and is deliberately not part of
//! `Settings`: that map is flat, and a nested JSON value does not fit it. The
//! file also stays out of the config export and of `config-backup.json`
//! (INV-LAN-24); task T2.2 and task T2.4 keep the export on the main
//! database.
//!
//! [`LanConfig`] reads files written by any earlier version. `#[serde(default)]`
//! fills every missing field with its default, and because the default is a
//! disabled LAN, a data directory that never saw LAN access needs no
//! migration (INV-LAN-01). An explicit `enabled: true` is persisted and is
//! what makes the next process start the listener again.
//!
//! Validation follows one rule: an illegal configuration fails closed
//! (INV-LAN-02). [`LanConfig::validate`] only reports; the caller keeps the
//! LAN listener off and leaves `8427` to its normal work.
//!
//! What this module does not decide is whether `bind_address` is an address of
//! this machine. Answering that needs the network interfaces at bind time, so
//! the task that owns the listener (task T2.3) enforces this rule the only
//! reliable way: it binds, and a failed bind fails closed.
//!
//! Who writes which part of the file:
//!
//! - Task T2.3 applies the command line before the local control plane takes
//!   its first request; it is the only caller of [`apply_cli_overrides`] and
//!   [`effective_lan_enabled`].
//! - Task T2.1 records the certificate facts in `tls` when it issues or
//!   rotates the certificate.
//! - Task T2.4 serves the owner panel and the `enable` / `disable` actions.
//!
//! Every read-modify-write of the file, whichever task performs it, runs
//! under one process-wide mutex that task T2.4 keeps in `lan/owner.rs`. Two
//! writers can therefore never replace each other's change. Task T2.3 writes
//! only before the control plane takes requests and is the only writer that
//! needs no other coordination. [`LanConfigStore`] itself holds no lock: its
//! atomic write protects the content of one save, not a read-modify-write
//! sequence, so a writer reads the file and saves the result under that
//! mutex.
//!
//! This module parses the command line and the environment, and nothing
//! more: it never writes a file, never starts a listener and never creates
//! network material.

use std::ffi::OsStr;
use std::fmt;
use std::net::{IpAddr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::str::FromStr;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::lan::state_store::{atomic_write_json, read_json_or_default, LanStateStoreError};

/// File name of the LAN configuration inside the data directory.
pub const LAN_CONFIG_FILE: &str = "lan-config.json";

/// Port of the local control plane on `127.0.0.1`. The LAN listener never
/// uses it: the local channel keeps working whatever happens to LAN access.
pub const LOCAL_PORT: u16 = 8427;

/// Default LAN listener port. A port collision fails closed and is never
/// resolved by moving to another port (INV-LAN-03).
pub const LAN_DEFAULT_PORT: u16 = 8428;

/// Environment variable that can force LAN access off for one process.
pub const ENV_LAN_ACCESS: &str = "REPOHARBOR_LAN_ACCESS";

/// The only legal [`LanTlsConfig::material_dir`], relative to the data
/// directory: it names `<data_dir>/lan-tls`.
pub const DEFAULT_TLS_MATERIAL_DIR: &str = "lan-tls";

/// Smallest legal [`LanRateLimitConfig::backoff_max_secs`].
pub const BACKOFF_MAX_SECS_MIN: u32 = 1;

/// Largest legal [`LanRateLimitConfig::backoff_max_secs`].
pub const BACKOFF_MAX_SECS_MAX: u32 = 30;

/// The LAN access configuration.
///
/// The JSON shape is the contract of `lan-config.json`. Every field is
/// optional in the file; see the module documentation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LanConfig {
    /// Whether LAN access is on. `false` until the owner enables it, and
    /// `true` stays written across process restarts. A failed start never
    /// changes this value.
    pub enabled: bool,

    /// IP literal of the interface to bind, such as `192.168.1.5`. Exactly
    /// one of `bind_address` and `bind_all_interfaces` is set while LAN
    /// access is enabled.
    pub bind_address: Option<String>,

    /// Bind every interface instead of one address. This widens the
    /// exposure and needs the owner's second confirmation.
    pub bind_all_interfaces: bool,

    /// When the owner confirmed binding every interface (ISO-8601). A
    /// missing value means "not confirmed", which fails validation while
    /// `bind_all_interfaces` is `true`.
    pub bind_all_confirmed_at: Option<DateTime<Utc>>,

    /// LAN listener port.
    pub port: u16,

    /// Server certificate material and its recorded facts.
    pub tls: LanTlsConfig,

    /// Limits of the pairing flow.
    pub pairing: LanPairingConfig,

    /// Limits of authenticated sessions.
    pub session: LanSessionConfig,

    /// Limits of unauthenticated requests. Authenticated requests are not
    /// counted by any of them.
    pub rate_limit: LanRateLimitConfig,
}

/// Server certificate material: where it lives and what was recorded when
/// it was issued.
///
/// Task T2.1 writes this part when it issues or rotates the certificate.
/// The private key itself is never part of the configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LanTlsConfig {
    /// Directory of the CA and the server certificate, `<data_dir>/lan-tls`.
    ///
    /// The value has to stay `lan-tls` (it counts from the data directory).
    /// A different directory would hold certificate material that a factory
    /// reset does not remove, so validation refuses every other value. Task
    /// T2.1 leaves the field alone and resolves the directory with
    /// [`LanTlsConfig::material_dir`].
    pub material_dir: String,

    /// SHA-256 of the server certificate, shown by the local panel so the
    /// fingerprint can be checked out of band.
    pub cert_fingerprint_sha256: Option<String>,

    /// When the current certificate was issued.
    pub generated_at: Option<DateTime<Utc>>,

    /// When the current server certificate expires. Task T2.3 checks this
    /// at startup and before every enable.
    pub not_after: Option<DateTime<Utc>>,

    /// Addresses and host names in the certificate, as they were when the
    /// certificate was issued. The authority of every LAN request has to be
    /// one of them.
    pub san: Vec<LanSanEntry>,
}

/// One entry of the certificate subject alternative name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LanSanEntry {
    /// Whether `value` is an IP address or a host name.
    #[serde(rename = "type")]
    pub kind: LanSanEntryType,

    /// The IP literal or host name.
    pub value: String,
}

/// The kind of a [`LanSanEntry`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LanSanEntryType {
    /// An IP address, stored as an IP SAN.
    Ip,
    /// A host name, stored as a DNS SAN.
    Dns,
}

/// Limits of the pairing flow.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LanPairingConfig {
    /// How long an invite code can be redeemed, in seconds.
    pub invite_ttl_secs: u32,

    /// How long an unredeemed or not-yet-collected pairing record is kept,
    /// in seconds.
    pub pending_ttl_secs: u32,

    /// How many invites may be valid at the same time. The owner face never
    /// issues more than one.
    pub max_concurrent_invites: u32,
}

/// Limits of authenticated sessions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LanSessionConfig {
    /// Absolute lifetime of a session, in seconds. The default is seven
    /// days.
    pub absolute_ttl_secs: u32,

    /// Whether a session may be renewed. Sessions never renew
    /// (INV-LAN-15), so only `false` is a legal value.
    pub renewal_allowed: bool,
}

/// Limits of unauthenticated requests, per minute.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct LanRateLimitConfig {
    /// Requests per minute from one IP that reach no public endpoint
    /// without a session.
    pub unauthenticated_per_minute_per_ip: u32,

    /// `POST /lan/pairing/redeem` requests per minute from one IP.
    pub pairing_redeem_per_minute_per_ip: u32,

    /// `POST /lan/pairing/status` requests per minute from one IP.
    pub pairing_status_per_minute_per_ip: u32,

    /// Requests per minute over all rate-limited requests. It is a ceiling
    /// for the per-IP limits and must not be smaller than any of them.
    pub global_per_minute: u32,

    /// Longest wait that a failing IP is told to back off, in seconds.
    /// Failures raise the cost for that IP exponentially up to this limit
    /// and never lock it out for long.
    pub backoff_max_secs: u32,
}

impl Default for LanConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            bind_address: None,
            bind_all_interfaces: false,
            bind_all_confirmed_at: None,
            port: LAN_DEFAULT_PORT,
            tls: LanTlsConfig::default(),
            pairing: LanPairingConfig::default(),
            session: LanSessionConfig::default(),
            rate_limit: LanRateLimitConfig::default(),
        }
    }
}

impl Default for LanTlsConfig {
    fn default() -> Self {
        Self {
            material_dir: DEFAULT_TLS_MATERIAL_DIR.to_string(),
            cert_fingerprint_sha256: None,
            generated_at: None,
            not_after: None,
            san: Vec::new(),
        }
    }
}

impl Default for LanPairingConfig {
    fn default() -> Self {
        Self {
            invite_ttl_secs: 300,
            pending_ttl_secs: 900,
            max_concurrent_invites: 1,
        }
    }
}

impl Default for LanSessionConfig {
    fn default() -> Self {
        Self {
            absolute_ttl_secs: 604_800,
            renewal_allowed: false,
        }
    }
}

impl Default for LanRateLimitConfig {
    fn default() -> Self {
        Self {
            unauthenticated_per_minute_per_ip: 30,
            pairing_redeem_per_minute_per_ip: 5,
            pairing_status_per_minute_per_ip: 30,
            global_per_minute: 120,
            backoff_max_secs: BACKOFF_MAX_SECS_MAX,
        }
    }
}

/// One rule of the configuration contract that a configuration violates.
///
/// [`code`](LanConfigRule::code) is a stable snake_case name for logs and
/// the owner panel. The owner panel reports every rule as the single error
/// code `invalid_lan_config`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LanConfigRule {
    /// `port` is outside `1..=65535`. The field is a `u16`, so only `0` can
    /// reach this rule; larger values already fail to parse.
    PortOutOfRange,
    /// `port` equals the port of the local control plane, `8427`.
    PortReserved,
    /// LAN access is enabled but neither `bind_address` nor
    /// `bind_all_interfaces` says where to listen.
    BindTargetMissing,
    /// LAN access is enabled and both `bind_address` and
    /// `bind_all_interfaces` are set.
    BindTargetAmbiguous,
    /// `bind_address` is not an IP literal.
    BindAddressNotAnIp,
    /// `bind_address` carries a zone id, as in `fe80::1%eth0`.
    BindAddressHasZoneId,
    /// `bind_address` is a loopback address.
    BindAddressLoopback,
    /// `bind_address` is a link-local address: IPv6 `fe80::/10` or IPv4
    /// `169.254.0.0/16`.
    BindAddressLinkLocal,
    /// `bind_address` is a multicast address.
    BindAddressMulticast,
    /// `bind_address` is the unspecified address, `0.0.0.0` or `::`.
    BindAddressUnspecified,
    /// `bind_address` is an IPv4 broadcast address.
    BindAddressBroadcast,
    /// `bind_all_interfaces` is `true` but `bind_all_confirmed_at` is
    /// missing, so the owner did not confirm the wider exposure.
    BindAllUnconfirmed,
    /// A `rate_limit` field is not a positive number. The value names the
    /// field.
    RateLimitNotPositive(&'static str),
    /// `rate_limit.global_per_minute` is smaller than one of the per-IP
    /// limits.
    RateLimitGlobalTooSmall,
    /// `rate_limit.backoff_max_secs` is outside `1..=30`.
    BackoffOutOfRange,
    /// `session.absolute_ttl_secs` is not a positive number.
    SessionTtlNotPositive,
    /// `session.renewal_allowed` is `true`. Sessions never renew, so the
    /// value is refused rather than silently ignored.
    RenewalNotSupported,
    /// A `pairing` lifetime is not a positive number. The value names the
    /// field.
    PairingTtlNotPositive(&'static str),
    /// `pairing.max_concurrent_invites` is smaller than `1`.
    PairingInviteLimitTooSmall,
    /// `tls.material_dir` is empty.
    TlsMaterialDirEmpty,
    /// `tls.material_dir` is a directory other than `lan-tls`. Only the
    /// default is legal, because a factory reset removes `<data_dir>/lan-tls`
    /// and nothing else.
    TlsMaterialDirUnsupported,
    /// A `tls.san` entry has an empty value, or an `ip` entry whose value
    /// is not an IP literal.
    TlsSanEntryInvalid,
}

impl LanConfigRule {
    /// The stable snake_case name of this rule.
    pub fn code(&self) -> &'static str {
        match self {
            Self::PortOutOfRange => "port_out_of_range",
            Self::PortReserved => "port_reserved",
            Self::BindTargetMissing => "bind_target_missing",
            Self::BindTargetAmbiguous => "bind_target_ambiguous",
            Self::BindAddressNotAnIp => "bind_address_not_an_ip",
            Self::BindAddressHasZoneId => "bind_address_has_zone_id",
            Self::BindAddressLoopback => "bind_address_loopback",
            Self::BindAddressLinkLocal => "bind_address_link_local",
            Self::BindAddressMulticast => "bind_address_multicast",
            Self::BindAddressUnspecified => "bind_address_unspecified",
            Self::BindAddressBroadcast => "bind_address_broadcast",
            Self::BindAllUnconfirmed => "bind_all_unconfirmed",
            Self::RateLimitNotPositive(_) => "rate_limit_not_positive",
            Self::RateLimitGlobalTooSmall => "rate_limit_global_too_small",
            Self::BackoffOutOfRange => "backoff_out_of_range",
            Self::SessionTtlNotPositive => "session_ttl_not_positive",
            Self::RenewalNotSupported => "renewal_not_supported",
            Self::PairingTtlNotPositive(_) => "pairing_ttl_not_positive",
            Self::PairingInviteLimitTooSmall => "pairing_invite_limit_too_small",
            Self::TlsMaterialDirEmpty => "tls_material_dir_empty",
            Self::TlsMaterialDirUnsupported => "tls_material_dir_unsupported",
            Self::TlsSanEntryInvalid => "tls_san_entry_invalid",
        }
    }
}

impl fmt::Display for LanConfigRule {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.code())?;
        match self {
            Self::RateLimitNotPositive(field) | Self::PairingTtlNotPositive(field) => {
                write!(f, ": {field} must be a positive number")
            }
            _ => Ok(()),
        }
    }
}

/// Why a LAN configuration could not be read, written or accepted.
#[derive(Debug)]
pub enum LanConfigError {
    /// The file could not be read, replaced or removed.
    Io(std::io::Error),
    /// The configuration could not be turned into JSON.
    Serialize(serde_json::Error),
    /// The file exists but is not valid JSON for [`LanConfig`], for example
    /// a wrongly typed field. Callers fail closed; nothing falls back to
    /// the default configuration.
    Parse(serde_json::Error),
    /// The file path has no file name.
    InvalidPath(PathBuf),
    /// The configuration violates one rule of the contract.
    Invalid(LanConfigRule),
}

impl fmt::Display for LanConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => write!(f, "failed to read or replace LAN configuration: {error}"),
            Self::Serialize(error) => write!(f, "failed to serialize LAN configuration: {error}"),
            Self::Parse(error) => {
                write!(f, "LAN configuration exists but cannot be parsed: {error}")
            }
            Self::InvalidPath(path) => write!(
                f,
                "LAN configuration path has no file name: {}",
                path.display()
            ),
            Self::Invalid(rule) => write!(f, "invalid LAN configuration: {rule}"),
        }
    }
}

impl std::error::Error for LanConfigError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            Self::Serialize(error) | Self::Parse(error) => Some(error),
            Self::InvalidPath(_) | Self::Invalid(_) => None,
        }
    }
}

impl From<LanStateStoreError> for LanConfigError {
    fn from(error: LanStateStoreError) -> Self {
        match error {
            LanStateStoreError::Serialize(error) => Self::Serialize(error),
            LanStateStoreError::Io(error) => Self::Io(error),
            LanStateStoreError::Corrupt(error) => Self::Parse(error),
            LanStateStoreError::InvalidPath(path) => Self::InvalidPath(path),
        }
    }
}

impl From<LanConfigRule> for LanConfigError {
    fn from(rule: LanConfigRule) -> Self {
        Self::Invalid(rule)
    }
}

/// Checks `port` against the port rules: `1..=65535`, and never `8427`.
pub fn validate_lan_port(port: u16) -> Result<(), LanConfigRule> {
    if port == 0 {
        Err(LanConfigRule::PortOutOfRange)
    } else if port == LOCAL_PORT {
        Err(LanConfigRule::PortReserved)
    } else {
        Ok(())
    }
}

/// Parses a bind address and checks that it is one the LAN listener may
/// use.
///
/// The address has to be an IP literal without a zone id, and it must not be
/// loopback, link-local, multicast, unspecified or broadcast. Whether
/// the address exists on this machine is left to the bind of task T2.3.
///
/// Returns the address, with an IPv4-mapped IPv6 literal reduced to its IPv4
/// address.
pub fn parse_bind_address(raw: &str) -> Result<IpAddr, LanConfigRule> {
    // The zone id is rejected before parsing, so it reports its own rule
    // instead of a generic syntax error.
    if raw.contains('%') {
        return Err(LanConfigRule::BindAddressHasZoneId);
    }
    let parsed = IpAddr::from_str(raw).map_err(|_| LanConfigRule::BindAddressNotAnIp)?;
    // An IPv4-mapped IPv6 literal is judged by the IPv4 address it carries.
    let address = match parsed {
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4),
            None => IpAddr::V6(v6),
        },
        ipv4 @ IpAddr::V4(_) => ipv4,
    };
    match address {
        IpAddr::V4(v4) => {
            if v4.is_loopback() {
                Err(LanConfigRule::BindAddressLoopback)
            } else if v4.is_multicast() {
                Err(LanConfigRule::BindAddressMulticast)
            } else if v4.is_unspecified() {
                Err(LanConfigRule::BindAddressUnspecified)
            } else if v4.is_link_local() {
                Err(LanConfigRule::BindAddressLinkLocal)
            } else if v4.is_broadcast() {
                Err(LanConfigRule::BindAddressBroadcast)
            } else {
                Ok(address)
            }
        }
        IpAddr::V6(v6) => {
            if v6.is_loopback() {
                Err(LanConfigRule::BindAddressLoopback)
            } else if v6.is_multicast() {
                Err(LanConfigRule::BindAddressMulticast)
            } else if v6.is_unspecified() {
                Err(LanConfigRule::BindAddressUnspecified)
            } else if is_ipv6_link_local(&v6) {
                Err(LanConfigRule::BindAddressLinkLocal)
            } else {
                Ok(address)
            }
        }
    }
}

/// `fe80::/10`: the first ten bits of the address are `0xfe80 >> 6`.
fn is_ipv6_link_local(address: &Ipv6Addr) -> bool {
    address.segments()[0] & 0xffc0 == 0xfe80
}

/// Where the LAN listener binds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LanBindTarget {
    /// One address of this machine.
    Address(IpAddr),
    /// Every interface. This is the wildcard address, and it is only legal
    /// after the owner's confirmation.
    AllInterfaces,
}

impl LanConfig {
    /// Checks every rule of the configuration contract.
    ///
    /// Returns the first rule that is violated. A caller that gets an error
    /// fails closed: it keeps the LAN listener off and does not touch the
    /// local control plane.
    pub fn validate(&self) -> Result<(), LanConfigError> {
        self.check().map_err(LanConfigError::Invalid)
    }

    fn check(&self) -> Result<(), LanConfigRule> {
        validate_lan_port(self.port)?;

        // The bind target is only required while LAN access is enabled; a
        // disabled configuration may leave it unset.
        if self.enabled {
            match (&self.bind_address, self.bind_all_interfaces) {
                (None, false) => return Err(LanConfigRule::BindTargetMissing),
                (Some(_), true) => return Err(LanConfigRule::BindTargetAmbiguous),
                _ => {}
            }
        }
        // A stored address has to be legal in its own right, even while LAN
        // access is disabled, so that enabling can never revive a bad value.
        if let Some(address) = &self.bind_address {
            parse_bind_address(address)?;
        }
        if self.bind_all_interfaces && self.bind_all_confirmed_at.is_none() {
            return Err(LanConfigRule::BindAllUnconfirmed);
        }

        self.rate_limit.check()?;
        self.session.check()?;
        self.pairing.check()?;
        self.tls.check()?;
        Ok(())
    }

    /// The address the LAN listener would bind, after checking that the
    /// configuration is legal.
    ///
    /// Returns an error when the configuration violates any rule, or when no
    /// bind target is set, which is legal only while LAN access is disabled.
    pub fn bind_target(&self) -> Result<LanBindTarget, LanConfigError> {
        self.validate()?;
        match &self.bind_address {
            Some(address) => parse_bind_address(address)
                .map(LanBindTarget::Address)
                .map_err(LanConfigError::Invalid),
            None if self.bind_all_interfaces => Ok(LanBindTarget::AllInterfaces),
            None => Err(LanConfigRule::BindTargetMissing.into()),
        }
    }
}

impl LanRateLimitConfig {
    fn check(&self) -> Result<(), LanConfigRule> {
        let per_ip: [(&'static str, u32); 3] = [
            (
                "unauthenticated_per_minute_per_ip",
                self.unauthenticated_per_minute_per_ip,
            ),
            (
                "pairing_redeem_per_minute_per_ip",
                self.pairing_redeem_per_minute_per_ip,
            ),
            (
                "pairing_status_per_minute_per_ip",
                self.pairing_status_per_minute_per_ip,
            ),
        ];
        for (field, value) in per_ip {
            if value == 0 {
                return Err(LanConfigRule::RateLimitNotPositive(field));
            }
        }
        if self.global_per_minute == 0 {
            return Err(LanConfigRule::RateLimitNotPositive("global_per_minute"));
        }
        if per_ip
            .iter()
            .any(|(_, value)| *value > self.global_per_minute)
        {
            return Err(LanConfigRule::RateLimitGlobalTooSmall);
        }
        if !(BACKOFF_MAX_SECS_MIN..=BACKOFF_MAX_SECS_MAX).contains(&self.backoff_max_secs) {
            return Err(LanConfigRule::BackoffOutOfRange);
        }
        Ok(())
    }
}

impl LanSessionConfig {
    fn check(&self) -> Result<(), LanConfigRule> {
        if self.absolute_ttl_secs == 0 {
            return Err(LanConfigRule::SessionTtlNotPositive);
        }
        if self.renewal_allowed {
            return Err(LanConfigRule::RenewalNotSupported);
        }
        Ok(())
    }
}

impl LanPairingConfig {
    fn check(&self) -> Result<(), LanConfigRule> {
        let lifetimes: [(&'static str, u32); 2] = [
            ("invite_ttl_secs", self.invite_ttl_secs),
            ("pending_ttl_secs", self.pending_ttl_secs),
        ];
        for (field, value) in lifetimes {
            if value == 0 {
                return Err(LanConfigRule::PairingTtlNotPositive(field));
            }
        }
        if self.max_concurrent_invites == 0 {
            return Err(LanConfigRule::PairingInviteLimitTooSmall);
        }
        Ok(())
    }
}

impl LanTlsConfig {
    /// The directory of the certificate material inside `data_dir`.
    ///
    /// A configuration that passed validation holds `lan-tls` here, so the
    /// result is `<data_dir>/lan-tls`. An absolute `material_dir` is taken as
    /// it is, so that a value that was never validated still names a path.
    pub fn material_dir(&self, data_dir: &Path) -> PathBuf {
        let dir = Path::new(&self.material_dir);
        if dir.is_absolute() {
            dir.to_path_buf()
        } else {
            data_dir.join(dir)
        }
    }

    fn check(&self) -> Result<(), LanConfigRule> {
        if self.material_dir.trim().is_empty() {
            return Err(LanConfigRule::TlsMaterialDirEmpty);
        }
        // Only the default directory is legal: it is the one a factory
        // reset removes, so no certificate material can survive a reset.
        if self.material_dir != DEFAULT_TLS_MATERIAL_DIR {
            return Err(LanConfigRule::TlsMaterialDirUnsupported);
        }
        if self.san.iter().any(|entry| {
            entry.value.trim().is_empty()
                || (entry.kind == LanSanEntryType::Ip && IpAddr::from_str(&entry.value).is_err())
        }) {
            return Err(LanConfigRule::TlsSanEntryInvalid);
        }
        Ok(())
    }
}

/// Read and write access to `<data_dir>/lan-config.json`.
///
/// The store is the single entry point for the file. It writes atomically,
/// through a temporary file and a rename, with the same mechanics as the LAN
/// state store. It holds no lock of its own: the atomic write protects the
/// content of one save, not a read-modify-write sequence.
///
/// Writers serialize themselves with the rule in the module documentation.
/// Every read-modify-write runs under the process-wide mutex that task T2.4
/// keeps in `lan/owner.rs`, including the one that records the certificate
/// facts. Task T2.3 writes only before the control plane takes requests,
/// when it applies the command line, and is then the only writer.
#[derive(Debug, Clone)]
pub struct LanConfigStore {
    path: PathBuf,
}

impl LanConfigStore {
    /// Creates a store for the LAN configuration inside `data_dir`.
    ///
    /// Nothing is read or created until the first load or save.
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        Self {
            path: data_dir.into().join(LAN_CONFIG_FILE),
        }
    }

    /// The file this store reads and writes.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Reads the configuration from the file, without checking the rules.
    ///
    /// A missing file yields [`LanConfig::default`], which has LAN access
    /// disabled. A file that exists but cannot be parsed is an error.
    pub fn load(&self) -> Result<LanConfig, LanConfigError> {
        Ok(read_json_or_default::<LanConfig>(&self.path)?)
    }

    /// Reads the configuration and checks every rule.
    ///
    /// Returns an error when the file cannot be parsed or when the
    /// configuration violates a rule. This is the call a process start uses
    /// to decide whether LAN access may start; an error means fail closed.
    pub fn load_validated(&self) -> Result<LanConfig, LanConfigError> {
        let config = self.load()?;
        config.validate()?;
        Ok(config)
    }

    /// Replaces the file with `config`, atomically.
    ///
    /// The rules are not checked here, on purpose: writing `enabled: false`
    /// has to work whatever else the file contains, because
    /// `--lan-access=off` must always be able to disable LAN access. A
    /// caller that writes an owner action calls [`LanConfig::validate`]
    /// first, so an illegal configuration is never persisted by mistake, and
    /// every start checks the rules again in any case.
    pub fn save(&self, config: &LanConfig) -> Result<(), LanConfigError> {
        Ok(atomic_write_json(&self.path, config)?)
    }

    /// Deletes the configuration file. A file that is already absent is not
    /// an error.
    ///
    /// The factory-reset hook of task T2.4 uses this to return LAN access to
    /// its default: disabled, with nothing bound.
    pub fn remove(&self) -> Result<(), LanConfigError> {
        match std::fs::remove_file(&self.path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(LanConfigError::Io(error)),
        }
    }
}

/// What the command line says about LAN access.
///
/// [`parse_cli_args`] fills this from the process arguments and rejects
/// every illegal combination, so a value that reaches a caller is one the
/// configuration contract allows. Only arguments that start with `--lan-`
/// are LAN arguments; everything else belongs to the rest of the program.
///
/// The struct only states the intent. Task T2.3 applies it with
/// [`apply_cli_overrides`], persists the result and starts or stops the
/// listener; nothing here touches a file.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct LanCliOverrides {
    /// `--lan-access=on` gives `Some(true)`, which is the owner's enable:
    /// `enabled` is persisted as `true` and the listener starts in this
    /// process. `--lan-access=off` gives `Some(false)`, which is the owner's
    /// disable: `enabled` is persisted as `false` and every session is
    /// invalidated with [`InvalidateReason::LanDisabled`](crate::lan::state_store::InvalidateReason::LanDisabled).
    /// `None` leaves the switch as persisted.
    pub enabled: Option<bool>,

    /// `--lan-bind <addr>`: the interface address to bind. It passed the
    /// bind address rules and is stored in canonical form, as `IpAddr`
    /// formats it, so that two spellings of one address compare equal.
    pub bind_address: Option<String>,

    /// `--lan-port <port>`: the listener port, already checked against the
    /// port rules.
    pub port: Option<u16>,

    /// `--lan-bind-all` was given: bind every interface.
    pub bind_all_interfaces: bool,

    /// `--lan-bind-all-confirm` was given: the owner confirmed binding
    /// every interface. It is only ever `true` together with
    /// `bind_all_interfaces`.
    pub bind_all_confirmed: bool,
}

/// Why the LAN command line was refused.
///
/// A refused command line means LAN access does not start. The local control
/// plane on `8427` is not affected.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LanCliError {
    /// An argument starts with `--lan-` but is not a LAN flag.
    UnknownFlag(String),
    /// A flag that needs a value was the last argument, or is followed by
    /// another LAN flag.
    MissingValue(String),
    /// A flag received a value it cannot take.
    InvalidValue { flag: String, value: String },
    /// `--lan-port` breaks a port rule.
    InvalidPort(LanConfigRule),
    /// `--lan-bind` breaks a bind address rule.
    InvalidBindAddress(LanConfigRule),
    /// The same flag was given more than once.
    DuplicateFlag(String),
    /// `--lan-access=on` came without `--lan-bind` and without
    /// `--lan-bind-all`, so it does not say where to listen.
    EnableRequiresBindTarget,
    /// `--lan-bind-all` came without `--lan-bind-all-confirm`.
    BindAllRequiresConfirmation,
    /// `--lan-bind-all-confirm` came without `--lan-bind-all`.
    ConfirmWithoutBindAll,
    /// `--lan-bind` and `--lan-bind-all` came together.
    ConflictingBindTargets,
}

impl fmt::Display for LanCliError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownFlag(flag) => write!(f, "unknown LAN flag: {flag}"),
            Self::MissingValue(flag) => write!(f, "LAN flag needs a value: {flag}"),
            Self::InvalidValue { flag, value } => {
                write!(f, "invalid value for {flag}: {value}")
            }
            Self::InvalidPort(rule) => write!(f, "invalid --lan-port: {rule}"),
            Self::InvalidBindAddress(rule) => write!(f, "invalid --lan-bind: {rule}"),
            Self::DuplicateFlag(flag) => write!(f, "LAN flag given more than once: {flag}"),
            Self::EnableRequiresBindTarget => write!(
                f,
                "--lan-access=on needs --lan-bind <addr> or --lan-bind-all"
            ),
            Self::BindAllRequiresConfirmation => {
                write!(f, "--lan-bind-all needs --lan-bind-all-confirm")
            }
            Self::ConfirmWithoutBindAll => {
                write!(f, "--lan-bind-all-confirm needs --lan-bind-all")
            }
            Self::ConflictingBindTargets => {
                write!(f, "--lan-bind and --lan-bind-all cannot be combined")
            }
        }
    }
}

impl std::error::Error for LanCliError {}

/// Every LAN flag starts with this prefix. Arguments with a longer stem, such
/// as `--lang`, belong to the rest of the program.
const LAN_FLAG_PREFIX: &str = "--lan-";

const FLAG_ACCESS: &str = "--lan-access";
const FLAG_BIND: &str = "--lan-bind";
const FLAG_PORT: &str = "--lan-port";
const FLAG_BIND_ALL: &str = "--lan-bind-all";
const FLAG_BIND_ALL_CONFIRM: &str = "--lan-bind-all-confirm";

/// Parses the LAN flags out of the process arguments.
///
/// `args` is the argument vector without the program name, as in
/// `std::env::args().skip(1)`. Arguments that do not start with `--lan-` are
/// ignored.
///
/// Both `--flag value` and `--flag=value` are accepted. A flag that is given
/// twice, an unknown `--lan-*` flag, a missing value and every illegal
/// combination named in [`LanCliError`] are refused. The values of
/// `--lan-bind` and `--lan-port` are checked against the configuration
/// contract here, so an address or port that leaves this function is legal.
pub fn parse_cli_args<I, S>(args: I) -> Result<LanCliOverrides, LanCliError>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let args: Vec<String> = args
        .into_iter()
        .map(|arg| arg.as_ref().to_string())
        .collect();
    let mut overrides = LanCliOverrides::default();

    let mut index = 0;
    while index < args.len() {
        let argument = &args[index];
        index += 1;
        if !argument.starts_with(LAN_FLAG_PREFIX) {
            continue;
        }
        let (flag, inline_value) = match argument.split_once('=') {
            Some((flag, value)) => (flag.to_string(), Some(value.to_string())),
            None => (argument.clone(), None),
        };

        match flag.as_str() {
            FLAG_ACCESS => {
                refuse_duplicate(overrides.enabled.is_some(), FLAG_ACCESS)?;
                let value = take_value(&args, &mut index, &flag, inline_value)?;
                overrides.enabled = Some(match value.as_str() {
                    "on" => true,
                    "off" => false,
                    other => {
                        return Err(LanCliError::InvalidValue {
                            flag: FLAG_ACCESS.to_string(),
                            value: other.to_string(),
                        });
                    }
                });
            }
            FLAG_BIND => {
                refuse_duplicate(overrides.bind_address.is_some(), FLAG_BIND)?;
                let value = take_value(&args, &mut index, &flag, inline_value)?;
                // The address is stored the way `IpAddr` prints it, so that
                // upper-case hex or an IPv4-mapped spelling compares equal
                // to the plain form later on.
                let address =
                    parse_bind_address(&value).map_err(LanCliError::InvalidBindAddress)?;
                overrides.bind_address = Some(address.to_string());
            }
            FLAG_PORT => {
                refuse_duplicate(overrides.port.is_some(), FLAG_PORT)?;
                let value = take_value(&args, &mut index, &flag, inline_value)?;
                let port = value
                    .parse::<u16>()
                    .map_err(|_| LanCliError::InvalidValue {
                        flag: FLAG_PORT.to_string(),
                        value: value.clone(),
                    })?;
                validate_lan_port(port).map_err(LanCliError::InvalidPort)?;
                overrides.port = Some(port);
            }
            FLAG_BIND_ALL | FLAG_BIND_ALL_CONFIRM => {
                if let Some(value) = inline_value {
                    return Err(LanCliError::InvalidValue { flag, value });
                }
                if flag == FLAG_BIND_ALL {
                    refuse_duplicate(overrides.bind_all_interfaces, FLAG_BIND_ALL)?;
                    overrides.bind_all_interfaces = true;
                } else {
                    refuse_duplicate(overrides.bind_all_confirmed, FLAG_BIND_ALL_CONFIRM)?;
                    overrides.bind_all_confirmed = true;
                }
            }
            other => return Err(LanCliError::UnknownFlag(other.to_string())),
        }
    }

    if overrides.bind_all_interfaces && !overrides.bind_all_confirmed {
        return Err(LanCliError::BindAllRequiresConfirmation);
    }
    if overrides.bind_all_confirmed && !overrides.bind_all_interfaces {
        return Err(LanCliError::ConfirmWithoutBindAll);
    }
    if overrides.bind_all_interfaces && overrides.bind_address.is_some() {
        return Err(LanCliError::ConflictingBindTargets);
    }
    if overrides.enabled == Some(true)
        && overrides.bind_address.is_none()
        && !overrides.bind_all_interfaces
    {
        return Err(LanCliError::EnableRequiresBindTarget);
    }
    Ok(overrides)
}

/// Takes the value of a flag, from `--flag=value` or from the next argument.
/// A following LAN flag is never taken as the value.
fn take_value(
    args: &[String],
    index: &mut usize,
    flag: &str,
    inline_value: Option<String>,
) -> Result<String, LanCliError> {
    if let Some(value) = inline_value {
        return Ok(value);
    }
    match args.get(*index) {
        Some(value) if !value.starts_with(LAN_FLAG_PREFIX) => {
            *index += 1;
            Ok(value.clone())
        }
        _ => Err(LanCliError::MissingValue(flag.to_string())),
    }
}

/// Refuses a flag that already has a value in this command line.
fn refuse_duplicate(given: bool, flag: &str) -> Result<(), LanCliError> {
    if given {
        Err(LanCliError::DuplicateFlag(flag.to_string()))
    } else {
        Ok(())
    }
}

/// Applies the command line to a configuration and returns the result.
///
/// The result is what the caller persists and what decides whether LAN
/// access may start in this process:
///
/// - `enabled` and `port` replace the stored values when the flag is given.
/// - `--lan-bind` sets `bind_address` and drops a stored "bind every
///   interface" choice with its confirmation, so the two never conflict.
/// - `--lan-bind-all --lan-bind-all-confirm` sets `bind_all_interfaces`,
///   records `now` as the confirmation time and drops a stored
///   `bind_address`.
///
/// The function never fails. Call [`LanConfig::validate`] on the result
/// before starting the listener: `--lan-access=on` combined with the stored
/// configuration can still be illegal, and that fails closed.
///
/// A changed bind address or port changes the authority, so the caller
/// invalidates every session with
/// [`InvalidateReason::AuthorityChanged`](crate::lan::state_store::InvalidateReason::AuthorityChanged)
/// before serving on the new authority.
pub fn apply_cli_overrides(
    config: &LanConfig,
    overrides: &LanCliOverrides,
    now: DateTime<Utc>,
) -> LanConfig {
    let mut next = config.clone();
    if let Some(enabled) = overrides.enabled {
        next.enabled = enabled;
    }
    if let Some(port) = overrides.port {
        next.port = port;
    }
    if let Some(address) = &overrides.bind_address {
        next.bind_address = Some(address.clone());
        next.bind_all_interfaces = false;
        next.bind_all_confirmed_at = None;
    }
    if overrides.bind_all_interfaces {
        next.bind_all_interfaces = true;
        next.bind_all_confirmed_at = Some(now);
        next.bind_address = None;
    }
    next
}

/// What `REPOHARBOR_LAN_ACCESS` does to one process.
///
/// The variable can only tighten. `on`, an address, a port or any other
/// value is refused, so an environment variable can never silently widen
/// the exposure; enabling LAN access stays with the owner.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum LanEnvOverride {
    /// The variable is unset: the persisted `enabled` decides.
    #[default]
    Persisted,
    /// `off`: LAN access stays off for this process, whatever the
    /// persisted `enabled` says.
    ForceOff,
}

/// Why `REPOHARBOR_LAN_ACCESS` was refused.
///
/// Both variants mean the same to a caller: the variable is refused, and LAN
/// access does not start in this process.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LanEnvError {
    /// The variable holds a value other than `off`. An empty value lands
    /// here too.
    InvalidValue(String),
    /// The variable holds bytes that are not valid Unicode, so it cannot
    /// be `off`. It is refused like any other value and is never taken for
    /// an unset variable.
    NotUnicode,
}

impl fmt::Display for LanEnvError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidValue(value) => {
                write!(f, "{ENV_LAN_ACCESS} only accepts off, found {value:?}")
            }
            Self::NotUnicode => write!(
                f,
                "{ENV_LAN_ACCESS} holds a value that is not valid Unicode; it only accepts off"
            ),
        }
    }
}

impl std::error::Error for LanEnvError {}

/// Parses the value of `REPOHARBOR_LAN_ACCESS`.
///
/// `None` is an unset variable. The only accepted value is exactly `off`;
/// every other value, including an empty one, is refused. A refused value
/// fails closed: LAN access does not start in this process.
pub fn parse_env_lan_access(raw: Option<&str>) -> Result<LanEnvOverride, LanEnvError> {
    match raw {
        None => Ok(LanEnvOverride::Persisted),
        Some("off") => Ok(LanEnvOverride::ForceOff),
        Some(value) => Err(LanEnvError::InvalidValue(value.to_string())),
    }
}

/// Parses the value of `REPOHARBOR_LAN_ACCESS` the way the environment holds
/// it.
///
/// Same as [`parse_env_lan_access`], with one addition: a value that is not
/// valid Unicode cannot be `off`, so it is refused with
/// [`LanEnvError::NotUnicode`] instead of being treated as an unset variable.
pub fn parse_env_lan_access_os(raw: Option<&OsStr>) -> Result<LanEnvOverride, LanEnvError> {
    match raw {
        None => Ok(LanEnvOverride::Persisted),
        Some(value) => match value.to_str() {
            Some(text) => parse_env_lan_access(Some(text)),
            None => Err(LanEnvError::NotUnicode),
        },
    }
}

/// Reads `REPOHARBOR_LAN_ACCESS` from the environment of this process.
///
/// See [`parse_env_lan_access_os`]: a variable that is set is never taken for
/// unset, whatever it holds.
pub fn env_lan_access() -> Result<LanEnvOverride, LanEnvError> {
    parse_env_lan_access_os(std::env::var_os(ENV_LAN_ACCESS).as_deref())
}

/// Whether LAN access is on in this process.
///
/// `persisted_enabled` is the `enabled` of the stored configuration and
/// `env` is the parsed environment variable. The variable can only turn LAN
/// access off for this process; it never turns it on and it never changes
/// the stored file. To close LAN access for good, the owner uses
/// `--lan-access=off` or the disable action, which persist `enabled: false`.
pub fn effective_lan_enabled(persisted_enabled: bool, env: LanEnvOverride) -> bool {
    match env {
        LanEnvOverride::Persisted => persisted_enabled,
        LanEnvOverride::ForceOff => false,
    }
}
