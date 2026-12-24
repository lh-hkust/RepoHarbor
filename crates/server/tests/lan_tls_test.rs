//! Tests of the LAN TLS material: generation, SAN coverage, validity,
//! fingerprints, the protection of the private keys, rotation and the server
//! configuration (task T2.1).
//!
//! Every test works on files in a temporary directory and passes the
//! "current time" into the production functions, so nothing waits and no
//! certificate has to expire by itself. No test opens a socket: the real
//! handshake is left to the B-class evidence of task T3.2.
//!
//! This binary installs no default crypto provider for the process, which
//! `server_config_uses_ring_provider_explicitly` relies on.

use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use chrono::{DateTime, Duration, Utc};
use repoharbor_server::lan::config::{LanConfig, LanSanEntry, LanSanEntryType};
use repoharbor_server::lan::state_store::{InvalidateReason, SessionInvalidator};
use repoharbor_server::lan::tls::{
    build_server_config, certificate_facts, ensure_material, enumerate_local_addresses,
    export_ca_pem, fingerprint_sha256, generate_material, key_file_is_restricted, key_protection,
    load_material, local_hostname, material_dir, normalize_hostname, resign_material,
    server_certificate_fingerprint, ExpectedAuthority, IssueTarget, KeyProtection,
    TlsMaterialError, ALPN_HTTP_1_1, CA_CERT_FILE, CA_KEY_FILE, CA_VALIDITY_DAYS,
    NOT_BEFORE_BACKDATE_SECS, SERVER_CERT_FILE, SERVER_CERT_VALIDITY_DAYS, SERVER_KEY_FILE,
};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, ServerName};
use rustls::server::ParsedCertificate;
use sha2::{Digest, Sha256};

/// A private IPv4 address that passes every bind address rule.
const ADDRESS: &str = "192.168.1.5";

/// Another one: an authority the certificate of [`ADDRESS`] does not cover.
const OTHER_ADDRESS: &str = "10.0.0.7";

/// A documentation address (RFC 5737) that is never assigned to a machine:
/// an address that appeared after the issuance.
const FOREIGN_ADDRESS: &str = "203.0.113.9";

/// A host name that is a valid DNS SAN.
const HOSTNAME: &str = "nas.local";

/// The moment every issuance in this binary uses, so that the validity of a
/// certificate follows from the time a check passes in.
fn issue_time() -> DateTime<Utc> {
    "2026-06-01T12:00:00Z"
        .parse()
        .expect("the fixed issue time has to parse")
}

fn address() -> IpAddr {
    ADDRESS.parse().expect("a valid address")
}

fn other_address() -> IpAddr {
    OTHER_ADDRESS.parse().expect("a valid address")
}

fn foreign_address() -> IpAddr {
    FOREIGN_ADDRESS.parse().expect("a valid address")
}

fn san(kind: LanSanEntryType, value: &str) -> LanSanEntry {
    LanSanEntry {
        kind,
        value: value.to_string(),
    }
}

/// The path of a material file.
fn file(data_dir: &Path, name: &str) -> PathBuf {
    material_dir(data_dir).join(name)
}

/// The DER of a certificate file.
fn certificate(data_dir: &Path, name: &str) -> CertificateDer<'static> {
    CertificateDer::from_pem_slice(&std::fs::read(file(data_dir, name)).expect("the file exists"))
        .expect("the file holds a certificate")
}

/// Whether rustls accepts the server certificate for `name`: the name check
/// a client applies, independent of the reader of this module.
fn rustls_accepts_name(data_dir: &Path, name: &ServerName<'_>) -> bool {
    let certificate = certificate(data_dir, SERVER_CERT_FILE);
    let parsed = ParsedCertificate::try_from(&certificate).expect("the certificate parses");
    rustls::client::verify_server_name(&parsed, name).is_ok()
}

/// Issues material for [`ADDRESS`], with `hostname` as a DNS SAN.
fn issue_for(
    data_dir: &Path,
    hostname: Option<&str>,
) -> repoharbor_server::lan::tls::TlsMaterialSummary {
    generate_material(
        data_dir,
        &IssueTarget::Address(address()),
        hostname,
        issue_time(),
    )
    .expect("the issuance succeeds")
}

/// The configuration of an enabled LAN listener on [`ADDRESS`], before any
/// certificate fact was recorded.
fn config() -> LanConfig {
    LanConfig {
        enabled: true,
        bind_address: Some(ADDRESS.to_string()),
        ..LanConfig::default()
    }
}

/// The configuration of an enabled LAN listener on every interface, the way
/// the confirmation of the owner leaves it: no certificate fact recorded yet.
fn config_for_every_interface() -> LanConfig {
    LanConfig {
        enabled: true,
        bind_all_interfaces: true,
        bind_all_confirmed_at: Some(issue_time()),
        ..LanConfig::default()
    }
}

/// The ring provider, built the way the smoke test builds it.
#[allow(deprecated)]
fn ring_provider() -> CryptoProvider {
    rustls::crypto::ring::default_provider()
}

/// The production functions send their results across threads; a
/// `ServerConfig` is shared between the accept loop and the runtime.
fn assert_send_sync<T: Send + Sync>() {}

/// Records every invalidation, standing in for the session store of T2.2.
#[derive(Default)]
struct RecordingInvalidator {
    reasons: Mutex<Vec<InvalidateReason>>,
}

impl RecordingInvalidator {
    fn reasons(&self) -> Vec<InvalidateReason> {
        self.reasons.lock().unwrap().clone()
    }
}

impl SessionInvalidator for RecordingInvalidator {
    fn invalidate_all(&self, reason: InvalidateReason) {
        self.reasons.lock().unwrap().push(reason);
    }
}

/// POSIX: the keys have mode `0600` and the directory `0700`.
#[cfg(unix)]
fn assert_keys_are_restricted(data_dir: &Path) {
    use std::os::unix::fs::PermissionsExt;

    assert_eq!(key_protection(), KeyProtection::PosixOwnerMode);
    for name in [SERVER_KEY_FILE, CA_KEY_FILE] {
        let path = file(data_dir, name);
        let mode = std::fs::metadata(&path)
            .expect("the key exists")
            .permissions()
            .mode();
        assert_eq!(
            mode & 0o777,
            0o600,
            "{name} must be readable by its owner only"
        );
        assert!(key_file_is_restricted(&path).expect("the mode is readable"));
    }
    let directory = std::fs::metadata(material_dir(data_dir)).expect("the directory exists");
    assert_eq!(directory.permissions().mode() & 0o777, 0o700);
}

/// Windows with `windows-sys`: the keys, and the directory, have an access
/// list with one entry, for the current user.
#[cfg(all(windows, feature = "windows-sys"))]
fn assert_keys_are_restricted(data_dir: &Path) {
    assert_eq!(key_protection(), KeyProtection::WindowsOwnerAcl);
    for name in [SERVER_KEY_FILE, CA_KEY_FILE] {
        let path = file(data_dir, name);
        assert!(
            key_file_is_restricted(&path).expect("the access list is readable"),
            "{name} must be readable by the current user only"
        );
    }
    assert!(key_file_is_restricted(&material_dir(data_dir)).expect("the access list is readable"));
    // The owner still reads the key: the material loads.
    load_material(
        data_dir,
        &ExpectedAuthority::Address(address()),
        issue_time(),
    )
    .expect("the material loads");
}

/// The headless build on Windows has no `windows-sys`: nothing restricts the
/// keys beyond the access list inherited from the data directory, and the
/// build cannot even read that list. This is the documented degradation of
/// [`KeyProtection::InheritedFromDataDir`]; the material itself is correct.
#[cfg(not(any(unix, all(windows, feature = "windows-sys"))))]
fn assert_keys_are_restricted(data_dir: &Path) {
    assert_eq!(key_protection(), KeyProtection::InheritedFromDataDir);
    for name in [SERVER_KEY_FILE, CA_KEY_FILE] {
        let error = key_file_is_restricted(&file(data_dir, name))
            .expect_err("this build cannot read access lists");
        assert_eq!(error.kind(), std::io::ErrorKind::Unsupported);
    }
    load_material(
        data_dir,
        &ExpectedAuthority::Address(address()),
        issue_time(),
    )
    .expect("the material loads");
}

#[test]
fn ca_and_leaf_generated() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    assert_eq!(
        material_dir(data_dir.path()),
        data_dir.path().join("lan-tls")
    );

    let summary = issue_for(data_dir.path(), Some(HOSTNAME));

    for name in [CA_CERT_FILE, CA_KEY_FILE, SERVER_CERT_FILE, SERVER_KEY_FILE] {
        assert!(file(data_dir.path(), name).is_file(), "{name} has to exist");
    }

    let ca = certificate_facts(&certificate(data_dir.path(), CA_CERT_FILE)).expect("the CA parses");
    assert!(ca.is_ca, "ca.pem has to be a CA certificate");
    let leaf = certificate_facts(&certificate(data_dir.path(), SERVER_CERT_FILE))
        .expect("the server certificate parses");
    assert!(!leaf.is_ca, "server.pem must not be a CA certificate");

    // The summary carries what the configuration has to record.
    assert_eq!(summary.generated_at, issue_time());
    assert_eq!(summary.not_before, leaf.not_before);
    assert_eq!(summary.not_after, leaf.not_after);
    assert_eq!(summary.san, leaf.san);
    assert_eq!(
        summary.cert_fingerprint_sha256,
        fingerprint_sha256(&certificate(data_dir.path(), SERVER_CERT_FILE))
    );
    assert_eq!(
        summary.ca_fingerprint_sha256,
        fingerprint_sha256(&certificate(data_dir.path(), CA_CERT_FILE))
    );

    // ... and `apply_to` puts it into the configuration without a private key.
    let mut config = LanConfig {
        enabled: true,
        bind_address: Some(ADDRESS.to_string()),
        ..LanConfig::default()
    };
    summary.apply_to(&mut config.tls);
    assert_eq!(
        config.tls.cert_fingerprint_sha256.as_deref(),
        Some(summary.cert_fingerprint_sha256.as_str())
    );
    assert_eq!(config.tls.generated_at, Some(issue_time()));
    assert_eq!(config.tls.not_after, Some(summary.not_after));
    assert_eq!(config.tls.san, summary.san);
    assert_eq!(config.tls.material_dir, "lan-tls");
    config
        .validate()
        .expect("the certificate facts keep the configuration valid");
    let exported = serde_json::to_string(&config).expect("the configuration serializes");
    assert!(
        !exported.contains("PRIVATE KEY"),
        "no private key may be exported"
    );
}

#[test]
fn san_contains_bind_address() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let summary = issue_for(data_dir.path(), None);

    assert_eq!(summary.san, vec![san(LanSanEntryType::Ip, ADDRESS)]);
    let leaf = certificate_facts(&certificate(data_dir.path(), SERVER_CERT_FILE))
        .expect("the server certificate parses");
    assert!(leaf.san.contains(&san(LanSanEntryType::Ip, ADDRESS)));

    // The material serves the address it was issued for.
    let material = load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(address()),
        issue_time(),
    )
    .expect("the material covers the address");
    assert_eq!(material.summary.san, summary.san);
    assert_eq!(material.cert_chain.len(), 1);
    // ... and is refused for another one.
    let error = load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(other_address()),
        issue_time(),
    )
    .expect_err("another address is outside the SAN");
    assert_eq!(error.code(), "cert_san_mismatch");
}

#[test]
fn san_covers_authority_set() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let summary = issue_for(data_dir.path(), Some(HOSTNAME));

    // The snapshot of the issuance is covered.
    load_material(
        data_dir.path(),
        &ExpectedAuthority::Snapshot(summary.san.clone()),
        issue_time(),
    )
    .expect("the issuance snapshot is covered");

    // An address that is not in the certificate is reported, not ignored.
    let mut drifted = summary.san.clone();
    drifted.push(san(LanSanEntryType::Ip, &foreign_address().to_string()));
    let error = load_material(
        data_dir.path(),
        &ExpectedAuthority::Snapshot(drifted),
        issue_time(),
    )
    .expect_err("an address outside the SAN fails closed");
    assert!(matches!(
        &error,
        TlsMaterialError::SanMismatch { missing } if missing == &vec![foreign_address().to_string()]
    ));
    assert_eq!(error.code(), "cert_san_mismatch");

    // Binding every interface: the issuance enumerates the addresses once and
    // records them as the snapshot. The check at start-up takes the recorded
    // snapshot, so an address that appeared later is not an authority.
    let all = tempfile::tempdir().expect("a temporary directory");
    let local = enumerate_local_addresses();
    let issued = generate_material(all.path(), &IssueTarget::AllInterfaces, None, issue_time());
    if local.is_empty() {
        // Nothing to bind and no host name: there is no SAN to issue.
        let error = issued.expect_err("an issuance without any address fails");
        assert_eq!(error.code(), "cert_missing");
        return;
    }
    let snapshot = issued.expect("an issuance for every interface succeeds");
    let expected: Vec<LanSanEntry> = local
        .iter()
        .map(|address| san(LanSanEntryType::Ip, &address.to_string()))
        .collect();
    let recorded: Vec<LanSanEntry> = snapshot
        .san
        .iter()
        .filter(|entry| entry.kind == LanSanEntryType::Ip)
        .cloned()
        .collect();
    assert_eq!(recorded, expected, "the snapshot holds every local address");

    load_material(
        all.path(),
        &ExpectedAuthority::Snapshot(snapshot.san.clone()),
        issue_time(),
    )
    .expect("the recorded snapshot is covered");
    let mut grown = snapshot.san.clone();
    grown.push(san(LanSanEntryType::Ip, &foreign_address().to_string()));
    let error = load_material(
        all.path(),
        &ExpectedAuthority::Snapshot(grown),
        issue_time(),
    )
    .expect_err("an address that appeared later is not an authority");
    assert_eq!(error.code(), "cert_san_mismatch");
}

#[test]
fn san_uses_ip_san_for_ip_and_dns_san_for_hostname() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let summary = issue_for(data_dir.path(), Some(HOSTNAME));

    assert_eq!(
        summary.san,
        vec![
            san(LanSanEntryType::Ip, ADDRESS),
            san(LanSanEntryType::Dns, HOSTNAME)
        ]
    );

    // Independent of the reader of this module: rustls matches a name only
    // against an entry of its own kind, so these prove the address is an IP
    // SAN and the host name a DNS SAN.
    assert!(rustls_accepts_name(
        data_dir.path(),
        &ServerName::IpAddress(address().into())
    ));
    assert!(rustls_accepts_name(
        data_dir.path(),
        &ServerName::try_from(HOSTNAME).expect("a valid host name")
    ));
    assert!(!rustls_accepts_name(
        data_dir.path(),
        &ServerName::try_from("printer.local").expect("a valid host name")
    ));
    assert!(!rustls_accepts_name(
        data_dir.path(),
        &ServerName::IpAddress(other_address().into())
    ));

    // And directly in the DER: `[2] "nas.local"` and `[7] 192.168.1.5`.
    let der = certificate(data_dir.path(), SERVER_CERT_FILE);
    let dns_name = {
        let mut encoded = vec![0x82, HOSTNAME.len() as u8];
        encoded.extend_from_slice(HOSTNAME.as_bytes());
        encoded
    };
    assert!(
        der.windows(dns_name.len()).any(|window| window == dns_name),
        "the host name has to be a dNSName ([2])"
    );
    let ip_address = [0x87, 0x04, 192, 168, 1, 5];
    assert!(
        der.windows(ip_address.len())
            .any(|window| window == ip_address),
        "the address has to be an iPAddress ([7])"
    );
}

#[test]
fn cert_validity_is_ca_ten_years_leaf_at_most_397_days() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let summary = issue_for(data_dir.path(), None);
    let ca = certificate_facts(&certificate(data_dir.path(), CA_CERT_FILE)).expect("the CA parses");
    let leaf = certificate_facts(&certificate(data_dir.path(), SERVER_CERT_FILE))
        .expect("the server certificate parses");
    let issued = issue_time();

    assert_eq!(CA_VALIDITY_DAYS, 3650);
    assert_eq!(
        ca.not_after - ca.not_before,
        Duration::days(CA_VALIDITY_DAYS)
    );

    let validity = leaf.not_after - leaf.not_before;
    assert!(
        validity <= Duration::days(397),
        "a server certificate may not exceed 397 days"
    );
    assert!(
        validity > Duration::days(396),
        "a server certificate is issued for close to 397 days"
    );
    assert_eq!(validity, Duration::days(SERVER_CERT_VALIDITY_DAYS));
    assert_eq!(
        leaf.not_before,
        issued - Duration::seconds(NOT_BEFORE_BACKDATE_SECS)
    );
    assert_eq!(summary.not_after, leaf.not_after);
    assert!(
        leaf.not_before <= issued && issued < leaf.not_after,
        "valid at the issue time"
    );
    assert_eq!(ca.not_before, leaf.not_before);
}

#[test]
fn hostname_unresolvable_does_not_block() {
    let long = "x".repeat(300);
    for hostname in [
        None,
        Some(""),
        Some("   "),
        Some("not a host name"),
        Some("bad\nname"),
        Some(ADDRESS),
        Some(long.as_str()),
    ] {
        let data_dir = tempfile::tempdir().expect("a temporary directory");
        let summary = generate_material(
            data_dir.path(),
            &IssueTarget::Address(address()),
            hostname,
            issue_time(),
        )
        .expect("an unusable host name does not block the issuance");
        assert!(
            summary
                .san
                .iter()
                .all(|entry| entry.kind == LanSanEntryType::Ip),
            "{hostname:?} must not produce a DNS SAN"
        );
        load_material(
            data_dir.path(),
            &ExpectedAuthority::Address(address()),
            issue_time(),
        )
        .expect("the material loads");
    }

    // The production source of the host name goes through the same filter.
    let _ = local_hostname();
    assert_eq!(
        normalize_hostname(" NAS.Local. "),
        Some("nas.local".to_string())
    );
    assert_eq!(normalize_hostname("192.168.1.5"), None);
    assert_eq!(normalize_hostname(""), None);
    assert_eq!(normalize_hostname("bad..name"), None);
}

#[test]
fn fingerprint_is_stable_sha256() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let summary = issue_for(data_dir.path(), None);
    let der = certificate(data_dir.path(), SERVER_CERT_FILE);

    let first = fingerprint_sha256(&der);
    assert_eq!(first, fingerprint_sha256(&der), "the fingerprint is stable");

    // Independently computed SHA-256, upper-case and colon separated.
    let expected: String = Sha256::digest(&der)
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(":");
    assert_eq!(first, expected);
    assert_eq!(first, summary.cert_fingerprint_sha256);
    assert_eq!(
        server_certificate_fingerprint(data_dir.path()).expect("the fingerprint reads"),
        first
    );
    assert_ne!(first, summary.ca_fingerprint_sha256);
}

#[test]
fn missing_material_fails_closed() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    for authority in [
        ExpectedAuthority::Address(address()),
        ExpectedAuthority::Snapshot(vec![san(LanSanEntryType::Ip, ADDRESS)]),
    ] {
        let error = load_material(data_dir.path(), &authority, issue_time())
            .expect_err("no material was issued");
        assert!(matches!(
            error,
            TlsMaterialError::Missing { file: CA_CERT_FILE }
        ));
        assert_eq!(error.code(), "cert_missing");
        assert!(
            !error.needs_resign(),
            "missing material is generated, not resigned"
        );
    }
    assert_eq!(
        export_ca_pem(data_dir.path())
            .expect_err("nothing to export")
            .code(),
        "cert_missing"
    );
    assert_eq!(
        server_certificate_fingerprint(data_dir.path())
            .expect_err("no certificate")
            .code(),
        "cert_missing"
    );

    // Each file of the serving set is required on its own.
    issue_for(data_dir.path(), None);
    std::fs::remove_file(file(data_dir.path(), SERVER_CERT_FILE)).expect("the file is removed");
    let error = load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(address()),
        issue_time(),
    )
    .expect_err("the certificate is missing");
    assert!(matches!(
        error,
        TlsMaterialError::Missing {
            file: SERVER_CERT_FILE
        }
    ));

    // A file that exists but is empty is not missing: it is invalid, it is
    // reported as such, and it is not generated over.
    std::fs::write(file(data_dir.path(), SERVER_CERT_FILE), b"").expect("an empty file is written");
    let error = ensure_material(data_dir.path(), &config(), None, issue_time())
        .expect_err("an invalid file is not generated over");
    assert_eq!(error.code(), "cert_invalid");
    assert_eq!(
        std::fs::read(file(data_dir.path(), SERVER_CERT_FILE)).unwrap(),
        b""
    );

    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), None);
    std::fs::remove_file(file(data_dir.path(), SERVER_KEY_FILE)).expect("the file is removed");
    let error = load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(address()),
        issue_time(),
    )
    .expect_err("the key is missing");
    assert!(matches!(
        error,
        TlsMaterialError::Missing {
            file: SERVER_KEY_FILE
        }
    ));
}

#[test]
fn expired_material_fails_closed() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), None);
    let authority = ExpectedAuthority::Address(address());
    let not_before = issue_time() - Duration::seconds(NOT_BEFORE_BACKDATE_SECS);
    let not_after = not_before + Duration::days(SERVER_CERT_VALIDITY_DAYS);

    // One second before the validity starts: not valid yet.
    let error = load_material(
        data_dir.path(),
        &authority,
        not_before - Duration::seconds(1),
    )
    .expect_err("the certificate is not valid yet");
    assert!(matches!(error, TlsMaterialError::Expired { .. }));
    assert_eq!(error.code(), "cert_expired");
    assert!(error.needs_resign());
    assert!(error.to_string().contains("resign"));

    // One second after it ends: expired.
    let error = load_material(
        data_dir.path(),
        &authority,
        not_after + Duration::seconds(1),
    )
    .expect_err("the certificate is expired");
    assert_eq!(error.code(), "cert_expired");

    // Both ends included and excluded the way the contract says:
    // `not_before <= now < not_after`.
    load_material(data_dir.path(), &authority, not_before).expect("valid at the first second");
    load_material(
        data_dir.path(),
        &authority,
        not_after - Duration::seconds(1),
    )
    .expect("valid at the last second");
    assert_eq!(
        load_material(data_dir.path(), &authority, not_after)
            .expect_err("not valid any more")
            .code(),
        "cert_expired"
    );
}

#[test]
fn san_drift_fails_closed() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), None);

    // The owner moves the listener to another address: the certificate was
    // issued for the first one.
    let error = load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(other_address()),
        issue_time(),
    )
    .expect_err("the SAN does not cover the new address");
    assert_eq!(error.code(), "cert_san_mismatch");
    assert!(error.needs_resign());
    assert!(
        error.to_string().contains(OTHER_ADDRESS),
        "the error names the address"
    );
    assert!(
        error.to_string().contains("resign"),
        "the error asks for a resignation"
    );

    // The same through the configuration the listener starts from.
    let config = LanConfig {
        enabled: true,
        bind_address: Some(OTHER_ADDRESS.to_string()),
        ..LanConfig::default()
    };
    let authority = ExpectedAuthority::from_config(&config).expect("the configuration is valid");
    let error = load_material(data_dir.path(), &authority, issue_time())
        .expect_err("the authority of the configuration is not covered");
    assert_eq!(error.code(), "cert_san_mismatch");

    // A resignation for the new address repairs the material.
    let invalidator = RecordingInvalidator::default();
    resign_material(
        data_dir.path(),
        &IssueTarget::from_config(&config).expect("the configuration is valid"),
        None,
        issue_time(),
        &invalidator,
    )
    .expect("the resignation succeeds");
    let material = load_material(data_dir.path(), &authority, issue_time())
        .expect("the new authority is covered");
    assert!(material
        .summary
        .san
        .contains(&san(LanSanEntryType::Ip, OTHER_ADDRESS)));
    assert_eq!(
        invalidator.reasons(),
        vec![InvalidateReason::ServerCertificateRotated]
    );
}

#[test]
fn key_file_perms_restricted() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), None);
    assert_keys_are_restricted(data_dir.path());

    // A resignation writes new keys with the same protection.
    resign_material(
        data_dir.path(),
        &IssueTarget::Address(address()),
        None,
        issue_time(),
        &RecordingInvalidator::default(),
    )
    .expect("the resignation succeeds");
    assert_keys_are_restricted(data_dir.path());
}

#[test]
fn rotate_calls_session_invalidator() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let first = issue_for(data_dir.path(), None);
    let key_before = std::fs::read(file(data_dir.path(), SERVER_KEY_FILE)).expect("the key exists");
    let invalidator = RecordingInvalidator::default();

    let rotated_at = issue_time() + Duration::days(1);
    let second = resign_material(
        data_dir.path(),
        &IssueTarget::Address(address()),
        None,
        rotated_at,
        &invalidator,
    )
    .expect("the rotation succeeds");

    assert_eq!(
        invalidator.reasons(),
        vec![InvalidateReason::ServerCertificateRotated]
    );
    assert_ne!(
        second.cert_fingerprint_sha256,
        first.cert_fingerprint_sha256
    );
    assert_ne!(
        std::fs::read(file(data_dir.path(), SERVER_KEY_FILE)).expect("the key exists"),
        key_before,
        "the private key rotates with the certificate"
    );
    assert_eq!(second.generated_at, rotated_at);
    assert!(second.not_after > first.not_after);
    assert_eq!(
        server_certificate_fingerprint(data_dir.path()).expect("the fingerprint reads"),
        second.cert_fingerprint_sha256
    );

    // The new material serves.
    let material = load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(address()),
        rotated_at,
    )
    .expect("the rotated material loads");
    build_server_config(&material).expect("the server configuration builds");
}

#[test]
fn alpn_is_http11_only() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), None);
    let material = load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(address()),
        issue_time(),
    )
    .expect("the material loads");
    let config = build_server_config(&material).expect("the server configuration builds");

    assert_eq!(ALPN_HTTP_1_1, b"http/1.1");
    assert_eq!(config.alpn_protocols, vec![b"http/1.1".to_vec()]);
    assert!(!config
        .alpn_protocols
        .iter()
        .any(|protocol| protocol == b"h2"));

    // No resumption and no early data.
    assert_eq!(config.max_early_data_size, 0);
    assert_eq!(config.send_tls13_tickets, 0);
    assert!(!config.send_half_rtt_data);
    assert!(!config.ticketer.enabled());
    assert!(!config.session_storage.can_cache());
}

#[test]
fn ensure_generates_when_material_is_missing() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");

    let first = ensure_material(data_dir.path(), &config(), None, issue_time())
        .expect("the material is issued");
    assert!(first.generated);
    assert_eq!(first.material.summary.generated_at, issue_time());
    for name in [CA_CERT_FILE, CA_KEY_FILE, SERVER_CERT_FILE, SERVER_KEY_FILE] {
        assert!(
            file(data_dir.path(), name).is_file(),
            "{name} has to exist after the issuance"
        );
    }
    assert_eq!(
        server_certificate_fingerprint(data_dir.path()).expect("the fingerprint reads"),
        first.material.summary.cert_fingerprint_sha256
    );

    // Existing material is validated, not issued again.
    let second = ensure_material(data_dir.path(), &config(), None, issue_time())
        .expect("the material is valid");
    assert!(!second.generated);
    assert_eq!(
        second.material.summary.cert_fingerprint_sha256,
        first.material.summary.cert_fingerprint_sha256
    );

    // Binding every interface: `tls.san` is still empty because nothing was
    // issued, which does not stop the issuance. The snapshot it records is
    // what the next check takes.
    if !enumerate_local_addresses().is_empty() {
        let all = tempfile::tempdir().expect("a temporary directory");
        let first = ensure_material(
            all.path(),
            &config_for_every_interface(),
            None,
            issue_time(),
        )
        .expect("the material is issued");
        assert!(first.generated);
        let mut recorded = config_for_every_interface();
        first.material.summary.apply_to(&mut recorded.tls);
        let second = ensure_material(all.path(), &recorded, None, issue_time())
            .expect("the material is valid");
        assert!(!second.generated);
    }
}

#[test]
fn ensure_reuses_intact_ca_when_material_is_incomplete() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let first = issue_for(data_dir.path(), None);
    let ca_before =
        std::fs::read(file(data_dir.path(), CA_CERT_FILE)).expect("the CA certificate exists");

    // The server certificate and its key are lost: as little is left as a
    // write that failed half-way could leave, or an owner with a file
    // manager. The CA is still intact and stays, so the paired devices keep
    // the trust they placed in it.
    for name in [SERVER_CERT_FILE, SERVER_KEY_FILE] {
        std::fs::remove_file(file(data_dir.path(), name)).expect("the file is removed");
    }
    let again = ensure_material(
        data_dir.path(),
        &config(),
        None,
        issue_time() + Duration::days(1),
    )
    .expect("the material is issued again");
    assert!(again.generated);
    assert_eq!(
        again.material.summary.ca_fingerprint_sha256, first.ca_fingerprint_sha256,
        "an intact CA is reused"
    );
    assert_ne!(
        again.material.summary.cert_fingerprint_sha256,
        first.cert_fingerprint_sha256
    );
    assert_eq!(
        std::fs::read(file(data_dir.path(), CA_CERT_FILE)).unwrap(),
        ca_before
    );

    // Without its key the CA cannot sign any more: a new one is created, and
    // the devices have to trust it again.
    for name in [CA_KEY_FILE, SERVER_CERT_FILE, SERVER_KEY_FILE] {
        std::fs::remove_file(file(data_dir.path(), name)).expect("the file is removed");
    }
    let anew = ensure_material(
        data_dir.path(),
        &config(),
        None,
        issue_time() + Duration::days(2),
    )
    .expect("the material is issued again");
    assert!(anew.generated);
    assert_ne!(
        anew.material.summary.ca_fingerprint_sha256,
        first.ca_fingerprint_sha256
    );
    assert!(file(data_dir.path(), CA_KEY_FILE).is_file());
}

#[test]
fn empty_snapshot_is_an_invalid_authority() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let summary = issue_for(data_dir.path(), None);

    // Nothing was recorded yet and everything is bound: there is no
    // authority to check the certificate against, and an empty snapshot
    // must not pass the check without comparing anything.
    let error = ExpectedAuthority::from_config(&config_for_every_interface())
        .expect_err("an empty snapshot is no authority");
    assert_eq!(error.code(), "invalid_lan_config");
    let error = load_material(
        data_dir.path(),
        &ExpectedAuthority::Snapshot(Vec::new()),
        issue_time(),
    )
    .expect_err("an empty snapshot covers nothing");
    assert_eq!(error.code(), "invalid_lan_config");
    let error = ensure_material(
        data_dir.path(),
        &config_for_every_interface(),
        None,
        issue_time(),
    )
    .expect_err("existing material is checked against the snapshot");
    assert_eq!(error.code(), "invalid_lan_config");
    assert_eq!(
        server_certificate_fingerprint(data_dir.path()).expect("the fingerprint reads"),
        summary.cert_fingerprint_sha256,
        "nothing above replaced the certificate"
    );

    // Issuing needs no authority: an empty snapshot does not stop it.
    let fresh = tempfile::tempdir().expect("a temporary directory");
    assert!(
        ensure_material(
            fresh.path(),
            &config_for_every_interface(),
            None,
            issue_time()
        )
        .expect("an empty snapshot does not stop the issuance")
        .generated
    );

    // With the snapshot recorded, the same material passes: it was issued
    // for this one address.
    let mut recorded = config_for_every_interface();
    recorded.tls.san = vec![san(LanSanEntryType::Ip, ADDRESS)];
    assert!(
        !ensure_material(data_dir.path(), &recorded, None, issue_time())
            .expect("the recorded snapshot is covered")
            .generated
    );
}

#[test]
fn existing_invalid_material_is_not_replaced() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let summary = issue_for(data_dir.path(), None);
    let target = IssueTarget::Address(address());
    let authority = ExpectedAuthority::Address(address());

    // Expired (a later clock): reported, left alone.
    let later = issue_time() + Duration::days(SERVER_CERT_VALIDITY_DAYS + 1);
    let error = ensure_material(data_dir.path(), &config(), None, later)
        .expect_err("the certificate is expired later");
    assert_eq!(error.code(), "cert_expired");
    assert!(error.needs_resign());

    // Outside the SAN of the certificate: the owner moved the listener to
    // another address. Reported, left alone.
    let mut moved = config();
    moved.bind_address = Some(OTHER_ADDRESS.to_string());
    let error = ensure_material(data_dir.path(), &moved, None, issue_time())
        .expect_err("the SAN does not cover the other address");
    assert_eq!(error.code(), "cert_san_mismatch");

    // Explicit generation refuses to replace complete material.
    let error = generate_material(data_dir.path(), &target, None, issue_time())
        .expect_err("the material already exists");
    assert!(matches!(error, TlsMaterialError::AlreadyExists));
    assert_eq!(
        server_certificate_fingerprint(data_dir.path()).expect("the fingerprint reads"),
        summary.cert_fingerprint_sha256,
        "nothing above replaced the certificate"
    );

    // A private key that belongs to another certificate: put next to a
    // certificate that was not issued for it.
    let other_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(other_dir.path(), None);
    std::fs::copy(
        file(data_dir.path(), SERVER_KEY_FILE),
        file(other_dir.path(), SERVER_KEY_FILE),
    )
    .expect("the key is copied over another one");
    let error = load_material(other_dir.path(), &authority, issue_time())
        .expect_err("the key does not belong to the certificate");
    assert_eq!(error.code(), "cert_invalid");

    // A certificate that does not parse: reported, left as it is.
    let certificate_path = file(data_dir.path(), SERVER_CERT_FILE);
    std::fs::write(&certificate_path, "not a certificate\n").expect("the file is tampered with");
    let error = ensure_material(data_dir.path(), &config(), None, issue_time())
        .expect_err("the certificate does not parse");
    assert_eq!(error.code(), "cert_invalid");
    assert!(error.needs_resign());
    assert_eq!(
        std::fs::read_to_string(&certificate_path).expect("the file is readable"),
        "not a certificate\n",
        "the invalid file is not replaced"
    );

    // Only a resignation replaces invalid material.
    let invalidator = RecordingInvalidator::default();
    let resigned = resign_material(data_dir.path(), &target, None, issue_time(), &invalidator)
        .expect("the resignation replaces the material");
    assert_ne!(
        resigned.cert_fingerprint_sha256,
        summary.cert_fingerprint_sha256
    );
    assert_eq!(
        invalidator.reasons(),
        vec![InvalidateReason::ServerCertificateRotated]
    );
    load_material(data_dir.path(), &authority, issue_time()).expect("the resigned material loads");
}

#[test]
fn resign_reuses_existing_ca() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let first = issue_for(data_dir.path(), None);
    let ca_before =
        std::fs::read(file(data_dir.path(), CA_CERT_FILE)).expect("the CA certificate exists");
    let ca_key_before =
        std::fs::read(file(data_dir.path(), CA_KEY_FILE)).expect("the CA key exists");

    // A resignation keeps a CA that can still sign.
    let second = resign_material(
        data_dir.path(),
        &IssueTarget::Address(address()),
        None,
        issue_time() + Duration::days(1),
        &RecordingInvalidator::default(),
    )
    .expect("the resignation succeeds");
    assert_eq!(second.ca_fingerprint_sha256, first.ca_fingerprint_sha256);
    assert_eq!(
        std::fs::read(file(data_dir.path(), CA_CERT_FILE)).unwrap(),
        ca_before
    );
    assert_eq!(
        std::fs::read(file(data_dir.path(), CA_KEY_FILE)).unwrap(),
        ca_key_before
    );
    assert_ne!(
        second.cert_fingerprint_sha256,
        first.cert_fingerprint_sha256
    );

    // Without its key, the CA is created anew together with the certificate.
    std::fs::remove_file(file(data_dir.path(), CA_KEY_FILE)).expect("the CA key is removed");
    let third = resign_material(
        data_dir.path(),
        &IssueTarget::Address(address()),
        None,
        issue_time() + Duration::days(2),
        &RecordingInvalidator::default(),
    )
    .expect("the resignation succeeds");
    assert_ne!(third.ca_fingerprint_sha256, first.ca_fingerprint_sha256);
    assert!(file(data_dir.path(), CA_KEY_FILE).is_file());
    load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(address()),
        issue_time() + Duration::days(2),
    )
    .expect("the material loads");

    // An expired CA is replaced as well: the CA lasts ten years, the check
    // below runs after them.
    let late = issue_time() + Duration::days(CA_VALIDITY_DAYS + 2);
    let late_dir = tempfile::tempdir().expect("a temporary directory");
    let late_first = issue_for(late_dir.path(), None);
    let late_second = resign_material(
        late_dir.path(),
        &IssueTarget::Address(address()),
        None,
        late,
        &RecordingInvalidator::default(),
    )
    .expect("the resignation succeeds");
    assert_ne!(
        late_second.ca_fingerprint_sha256,
        late_first.ca_fingerprint_sha256
    );
    load_material(
        late_dir.path(),
        &ExpectedAuthority::Address(address()),
        late,
    )
    .expect("the material loads");
}

#[test]
fn fingerprint_matches_openssl_format() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), None);
    let fingerprint =
        server_certificate_fingerprint(data_dir.path()).expect("the fingerprint reads");
    let ca_fingerprint = fingerprint_sha256(&certificate(data_dir.path(), CA_CERT_FILE));

    // `openssl x509 -noout -fingerprint -sha256` prints 32 upper-case
    // hexadecimal bytes, separated by colons: 95 characters.
    for (name, printed) in [
        (SERVER_CERT_FILE, &fingerprint),
        (CA_CERT_FILE, &ca_fingerprint),
    ] {
        assert_eq!(
            printed.len(),
            95,
            "{name}: a SHA-256 fingerprint has 95 characters"
        );
        let bytes: Vec<&str> = printed.split(':').collect();
        assert_eq!(bytes.len(), 32, "{name}: SHA-256 has 32 bytes");
        for byte in &bytes {
            assert_eq!(byte.len(), 2, "{name}: every byte is two characters");
            assert!(
                byte.bytes()
                    .all(|b| b.is_ascii_digit() || (b'A'..=b'F').contains(&b)),
                "{name}: {byte} is not upper-case hexadecimal"
            );
        }
    }

    // When openssl is installed, it prints the same text; a machine without
    // it still has the format assertions above.
    let printed = Command::new("openssl")
        .args(["x509", "-noout", "-fingerprint", "-sha256", "-in"])
        .arg(file(data_dir.path(), SERVER_CERT_FILE))
        .output()
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| String::from_utf8(output.stdout).ok())
        .and_then(|text| {
            text.trim()
                .rsplit('=')
                .next()
                .map(str::trim)
                .map(str::to_string)
        });
    if let Some(printed) = printed {
        assert_eq!(printed, fingerprint, "openssl prints another fingerprint");
    }
}

#[test]
fn server_config_uses_ring_provider_explicitly() {
    assert_send_sync::<repoharbor_server::lan::tls::LoadedMaterial>();
    assert_send_sync::<repoharbor_server::lan::tls::TlsMaterialSummary>();
    assert_send_sync::<rustls::ServerConfig>();

    // No default crypto provider is installed in this binary, and none is
    // needed: the configuration carries its provider explicitly.
    assert!(
        CryptoProvider::get_default().is_none(),
        "this test relies on no default provider"
    );

    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), None);
    let material = load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(address()),
        issue_time(),
    )
    .expect("the material loads");
    let config = build_server_config(&material).expect("the server configuration builds");
    let ring = ring_provider();

    let suites = |provider: &CryptoProvider| {
        provider
            .cipher_suites
            .iter()
            .map(|suite| suite.suite())
            .collect::<Vec<_>>()
    };
    assert_eq!(suites(config.crypto_provider()), suites(&ring));
    let groups = |provider: &CryptoProvider| {
        provider
            .kx_groups
            .iter()
            .map(|group| group.name())
            .collect::<Vec<_>>()
    };
    assert_eq!(groups(config.crypto_provider()), groups(&ring));
    assert!(
        CryptoProvider::get_default().is_none(),
        "building the configuration must not install a default provider"
    );

    // The CA is offered for download as PEM, with no key in it.
    let ca_pem = export_ca_pem(data_dir.path()).expect("the CA is exported");
    assert!(ca_pem.starts_with("-----BEGIN CERTIFICATE-----"));
    assert!(!ca_pem.contains("PRIVATE KEY"));
    assert_eq!(
        ca_pem,
        std::fs::read_to_string(file(data_dir.path(), CA_CERT_FILE))
            .expect("the CA file is readable")
    );
}

#[test]
fn server_cert_signed_by_other_ca_is_rejected() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    let summary = issue_for(data_dir.path(), None);
    let other = tempfile::tempdir().expect("a temporary directory");
    issue_for(other.path(), None);

    // A certificate and a private key that belong together, but to another
    // CA: every file parses, the key fits the certificate and the SAN
    // covers the address. Only the signature tells the certificate apart.
    for name in [SERVER_CERT_FILE, SERVER_KEY_FILE] {
        std::fs::copy(file(other.path(), name), file(data_dir.path(), name))
            .expect("the file is copied over the first material");
    }

    let error = load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(address()),
        issue_time(),
    )
    .expect_err("another CA signed the certificate");
    assert_eq!(error.code(), "cert_invalid");
    assert!(error.needs_resign());
    assert!(error.to_string().contains(CA_CERT_FILE), "{error}");
    assert!(
        !error.to_string().contains("PRIVATE"),
        "no key material in an error: {error}"
    );
    let error = ensure_material(data_dir.path(), &config(), None, issue_time())
        .expect_err("the enable path refuses the material as well");
    assert_eq!(error.code(), "cert_invalid");

    // Nothing was replaced...
    assert_ne!(
        server_certificate_fingerprint(data_dir.path()).expect("the fingerprint reads"),
        summary.cert_fingerprint_sha256
    );

    // ... and a resignation repairs the material with the CA of the first
    // material, which was left alone.
    let resigned = resign_material(
        data_dir.path(),
        &IssueTarget::Address(address()),
        None,
        issue_time(),
        &RecordingInvalidator::default(),
    )
    .expect("the resignation succeeds");
    assert_eq!(
        resigned.ca_fingerprint_sha256,
        summary.ca_fingerprint_sha256
    );
    assert_ne!(
        resigned.cert_fingerprint_sha256,
        summary.cert_fingerprint_sha256
    );
    load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(address()),
        issue_time(),
    )
    .expect("the resigned material loads");
}

/// One element of a DER structure: where its header starts, where its
/// content lies, and how deep it nests.
#[derive(Debug, Clone)]
struct Element {
    tag: u8,
    header: usize,
    content: std::ops::Range<usize>,
    depth: usize,
}

impl Element {
    /// The offsets of the length bytes: after the tag, one to four of them.
    fn length_offsets(&self) -> std::ops::Range<usize> {
        (self.header + 1)..self.content.start
    }

    /// Whether `offset` lies inside the content of the element.
    fn contains(&self, offset: usize) -> bool {
        self.content.contains(&offset)
    }
}

/// Collects the elements of `inner`, which starts at `base` of the whole
/// input and sits at `depth`; the elements of a constructed one are one
/// level deeper. The input is DER that parses, so the headers are complete.
fn collect_elements(inner: &[u8], base: usize, depth: usize, elements: &mut Vec<Element>) {
    let mut offset = 0;
    while offset < inner.len() {
        let (Some(&tag), Some(&first)) = (inner.get(offset), inner.get(offset + 1)) else {
            return;
        };
        if tag & 0x1F == 0x1F {
            return;
        }
        let (count, length) = if first < 0x80 {
            (0, first as usize)
        } else {
            let count = (first & 0x7F) as usize;
            let mut length = 0;
            for index in 0..count {
                let Some(byte) = inner.get(offset + 2 + index) else {
                    return;
                };
                length = (length << 8) | *byte as usize;
            }
            (count, length)
        };
        let content = offset + 2 + count;
        let end = content + length;
        if end > inner.len() {
            return;
        }
        elements.push(Element {
            tag,
            header: base + offset,
            content: (base + content)..(base + end),
            depth,
        });
        if tag & 0x20 != 0 {
            collect_elements(&inner[content..end], base + content, depth + 1, elements);
        }
        offset = end;
    }
}

/// Encodes `tag` with `content` behind it: a definite, minimal length.
fn element(tag: u8, content: &[u8]) -> Vec<u8> {
    let mut encoded = vec![tag];
    match content.len() {
        length if length < 0x80 => encoded.push(length as u8),
        length if length <= 0xFF => encoded.extend_from_slice(&[0x81, length as u8]),
        length => encoded.extend_from_slice(&[0x82, (length >> 8) as u8, (length & 0xFF) as u8]),
    }
    encoded.extend_from_slice(content);
    encoded
}

/// `der` with a second copy of the extension whose object identifier starts
/// with `oid` appended to the list of extensions.
///
/// The signature no longer matches afterwards; the reader that is put to
/// the test here does not verify signatures.
fn with_duplicated_extension(der: &[u8], oid: &[u8]) -> Vec<u8> {
    let mut elements = Vec::new();
    collect_elements(der, 0, 0, &mut elements);
    let tbs = elements
        .iter()
        .find(|element| element.depth == 1 && element.tag == 0x30)
        .expect("the TBSCertificate");
    let extensions = elements
        .iter()
        .find(|element| element.depth == 2 && element.tag == 0xA3)
        .expect("the extensions element");
    let list = elements
        .iter()
        .find(|element| element.header == extensions.content.start)
        .expect("the list of extensions");
    let duplicated = elements
        .iter()
        .find(|element| {
            element.depth == 4
                && element.tag == 0x30
                && der[element.content.clone()].starts_with(oid)
        })
        .expect("the extension to duplicate");
    let extension = &der[duplicated.header..duplicated.content.end];

    let mut content = der[list.content.clone()].to_vec();
    content.extend_from_slice(extension);
    let mut tbs_content = der[tbs.content.start..extensions.header].to_vec();
    tbs_content.extend_from_slice(&element(0xA3, &element(0x30, &content)));
    let mut certificate = element(0x30, &tbs_content);
    certificate.extend_from_slice(&der[tbs.content.end..]);
    element(0x30, &certificate)
}

#[test]
fn der_reader_rejects_malformed_input_without_panic() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), Some(HOSTNAME));
    let der = certificate(data_dir.path(), SERVER_CERT_FILE);
    let mut tampered = der.to_vec();
    certificate_facts(&der).expect("the certificate as issued parses");

    // Truncated at every position: no prefix of a certificate is one.
    for cut in 0..der.len() {
        assert!(
            certificate_facts(&der[..cut]).is_err(),
            "the first {cut} bytes must not parse as a certificate"
        );
    }

    // Data behind the certificate.
    for extra in [&b"\0"[..], b"\0\0", &[der[0]], &[0xFF; 8][..]] {
        let mut extended = der.to_vec();
        extended.extend_from_slice(extra);
        assert!(
            certificate_facts(&extended).is_err(),
            "{extra:?} behind the certificate"
        );
    }

    let mut elements = Vec::new();
    collect_elements(&der, 0, 0, &mut elements);
    // The fields the reader does not interpret beyond their shape: the
    // names, the algorithm identifiers and the public key. Inside the
    // TBSCertificate these are the SEQUENCEs other than the validity.
    let sequences = |depth| -> Vec<Element> {
        elements
            .iter()
            .filter(|element| element.depth == depth && element.tag == 0x30)
            .cloned()
            .collect()
    };
    let mut opaque: Vec<Element> = sequences(1).into_iter().skip(1).collect();
    opaque.extend(
        sequences(2)
            .into_iter()
            .enumerate()
            .filter(|(index, _)| *index != 2)
            .map(|(_, element)| element),
    );

    // A tampered tag byte on the first three levels — the certificate, its
    // TBSCertificate and their elements, which the reader consumes — is
    // refused without exception.
    for element in elements
        .iter()
        .filter(|element| element.depth <= 2)
        .filter(|element| !opaque.iter().any(|field| field.contains(element.header)))
    {
        for delta in [1u8, 0x20, 0x80] {
            tampered.copy_from_slice(&der);
            tampered[element.header] ^= delta;
            assert!(
                certificate_facts(&tampered).is_err(),
                "the tag byte at {} flipped with {delta:#04x}",
                element.header
            );
        }
    }

    // So is a tampered length byte, unless it lies in a field the reader
    // checks for shape only, where the tampering may still
    // produce a well-formed structure; the signature check of the chain is
    // what catches that one.
    for element in &elements {
        for offset in element.length_offsets() {
            if opaque.iter().any(|field| field.contains(offset)) {
                continue;
            }
            for delta in [1u8, 0x80] {
                tampered.copy_from_slice(&der);
                tampered[offset] ^= delta;
                assert!(
                    certificate_facts(&tampered).is_err(),
                    "the length byte at {offset} (depth {}) flipped with {delta:#04x}",
                    element.depth
                );
            }
        }
    }

    // Every single byte flipped, anywhere: the reader never panics.
    for offset in 0..der.len() {
        tampered.copy_from_slice(&der);
        tampered[offset] ^= 0xFF;
        let _ = certificate_facts(&tampered);
    }
}

#[test]
fn duplicate_san_or_basic_constraints_extensions_are_rejected() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), None);
    let subject_alt_name = [0x06, 0x03, 0x55, 0x1D, 0x11];
    let basic_constraints = [0x06, 0x03, 0x55, 0x1D, 0x13];

    // A second subject alternative name extension: the reader must not
    // take the last one for the only one, so it refuses both.
    let server = certificate(data_dir.path(), SERVER_CERT_FILE);
    let error = certificate_facts(&with_duplicated_extension(&server, &subject_alt_name))
        .expect_err("two subject alternative name extensions");
    assert!(
        error
            .to_string()
            .contains("two subject alternative name extensions"),
        "{error}"
    );

    // A second basic constraints extension next to the CA's own: the reader
    // must not take an appended "not a CA" for the real one.
    let ca = certificate(data_dir.path(), CA_CERT_FILE);
    let error = certificate_facts(&with_duplicated_extension(&ca, &basic_constraints))
        .expect_err("two basic constraints extensions");
    assert!(
        error
            .to_string()
            .contains("two basic constraints extensions"),
        "{error}"
    );

    // The splicing itself stays within the extension list: one more
    // extension of a kind the reader does not read — the extended key
    // usage, which it skips — still parses.
    let facts = certificate_facts(&with_duplicated_extension(
        &server,
        &[0x06, 0x03, 0x55, 0x1D, 0x25],
    ))
    .expect("a duplicated extension of another kind parses");
    assert_eq!(facts.san, vec![san(LanSanEntryType::Ip, ADDRESS)]);
}

#[test]
fn failed_resign_leaves_the_previous_material() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), None);
    let before: Vec<(String, Vec<u8>)> =
        [CA_CERT_FILE, CA_KEY_FILE, SERVER_CERT_FILE, SERVER_KEY_FILE]
            .into_iter()
            .map(|name| {
                let content = std::fs::read(file(data_dir.path(), name)).expect("the file is read");
                (name.to_string(), content)
            })
            .collect();
    let file_before = |name: &str| -> Vec<u8> {
        before
            .iter()
            .find(|(read, _)| read == name)
            .map(|(_, content)| content.clone())
            .expect("the file was read before")
    };
    let invalidator = RecordingInvalidator::default();
    let resign = || {
        resign_material(
            data_dir.path(),
            &IssueTarget::Address(address()),
            None,
            issue_time(),
            &invalidator,
        )
    };

    // A file that cannot be read before it is replaced — here a directory
    // in place of the certificate — stops the resignation before anything
    // is written.
    let certificate_path = file(data_dir.path(), SERVER_CERT_FILE);
    std::fs::remove_file(&certificate_path).expect("the certificate is removed");
    std::fs::create_dir(&certificate_path).expect("a directory takes its place");
    let error = resign().expect_err("the certificate cannot be read");
    assert_eq!(error.code(), "cert_missing");
    assert!(error.to_string().contains(SERVER_CERT_FILE), "{error}");
    assert_eq!(
        std::fs::read(file(data_dir.path(), CA_CERT_FILE)).unwrap(),
        file_before(CA_CERT_FILE)
    );
    assert_eq!(
        std::fs::read(file(data_dir.path(), SERVER_KEY_FILE)).unwrap(),
        file_before(SERVER_KEY_FILE)
    );
    assert!(
        invalidator.reasons().is_empty(),
        "nothing changed, so no session is invalidated"
    );
    std::fs::remove_dir(&certificate_path).expect("the directory is removed");
    std::fs::write(&certificate_path, file_before(SERVER_CERT_FILE))
        .expect("the certificate is put back");

    // Windows refuses to replace a read-only file. The CA files are replaced
    // before the certificate is, so this write fails half-way: the
    // resignation has to put them back.
    #[cfg(windows)]
    {
        let original = std::fs::metadata(&certificate_path)
            .expect("the metadata is read")
            .permissions();
        let mut permissions = original.clone();
        permissions.set_readonly(true);
        std::fs::set_permissions(&certificate_path, permissions)
            .expect("the certificate is read-only");

        let error = resign().expect_err("the certificate cannot be replaced");
        assert_eq!(error.code(), "cert_missing");
        assert!(error.to_string().contains("was put back"), "{error}");
        for name in [CA_CERT_FILE, CA_KEY_FILE, SERVER_CERT_FILE, SERVER_KEY_FILE] {
            assert_eq!(
                std::fs::read(file(data_dir.path(), name)).unwrap(),
                file_before(name),
                "{name} is as before"
            );
        }
        assert!(
            invalidator.reasons().is_empty(),
            "nothing changed, so no session is invalidated"
        );

        std::fs::set_permissions(&certificate_path, original)
            .expect("the certificate is writable again");
    }

    // Afterwards a resignation goes through.
    resign().expect("the resignation succeeds");
    assert_eq!(
        invalidator.reasons(),
        vec![InvalidateReason::ServerCertificateRotated]
    );
    assert_ne!(
        std::fs::read(file(data_dir.path(), SERVER_KEY_FILE)).unwrap(),
        file_before(SERVER_KEY_FILE)
    );
}

#[test]
fn stale_temp_files_are_removed_before_writing() {
    let data_dir = tempfile::tempdir().expect("a temporary directory");
    issue_for(data_dir.path(), None);

    // A write that crashed left copies of the private keys behind: one under
    // this process id and one under another.
    let stale = [".server-key.pem.tmp-1-0", ".ca-key.pem.tmp-12345-7"];
    for name in stale {
        std::fs::write(file(data_dir.path(), name), "a copy of a private key")
            .expect("the stale file is written");
    }
    // Files of another shape are none of this module's business.
    let kept = ["notes.tmp-1-1", ".server-key.pem.bak", ".tmp-1-1"];
    for name in kept {
        std::fs::write(file(data_dir.path(), name), "something else").expect("the file is written");
    }

    let summary = resign_material(
        data_dir.path(),
        &IssueTarget::Address(address()),
        None,
        issue_time(),
        &RecordingInvalidator::default(),
    )
    .expect("the resignation succeeds");
    load_material(
        data_dir.path(),
        &ExpectedAuthority::Address(address()),
        issue_time(),
    )
    .expect("the resigned material loads");
    assert_eq!(summary.cert_fingerprint_sha256.len(), 95);

    for name in stale {
        assert!(
            !file(data_dir.path(), name).exists(),
            "{name} has to be removed"
        );
    }
    for name in kept {
        assert_eq!(
            std::fs::read_to_string(file(data_dir.path(), name)).expect("the file is left alone"),
            "something else"
        );
    }
    // Nothing temporary is left after the issuance either.
    for entry in std::fs::read_dir(material_dir(data_dir.path())).expect("the directory is read") {
        let entry = entry.expect("an entry");
        let name = entry.file_name().to_string_lossy().into_owned();
        assert!(
            !name.contains(".tmp-") || kept.contains(&name.as_str()),
            "{name} is a leftover"
        );
    }
}
