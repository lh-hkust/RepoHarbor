//! Tests of the LAN configuration contract, the LAN state store, the
//! command line and environment overrides, and the process-wide LAN context
//! (task T1.2).
//!
//! Every test works on pure functions or on files in a temporary directory.
//! None of them opens a socket, generates a certificate or creates an invite
//! or a session.
//!
//! Test discipline for the context singleton: `context_cannot_be_installed_twice`
//! is the only test in this binary that calls `install`. It must stay the
//! only one, because a process installs a context at most once and a test
//! must never depend on execution order. The seal is exercised on a context
//! that is never installed, for the same reason.

mod common;

use std::collections::BTreeSet;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use chrono::{DateTime, Utc};
use repoharbor_server::lan::config::{
    apply_cli_overrides, effective_lan_enabled, env_lan_access, parse_bind_address, parse_cli_args,
    parse_env_lan_access, parse_env_lan_access_os, validate_lan_port, LanBindTarget, LanCliError,
    LanCliOverrides, LanConfig, LanConfigError, LanConfigRule, LanConfigStore, LanEnvError,
    LanEnvOverride, LanPairingConfig, LanRateLimitConfig, LanSanEntry, LanSanEntryType,
    LanTlsConfig, BACKOFF_MAX_SECS_MAX, BACKOFF_MAX_SECS_MIN, DEFAULT_TLS_MATERIAL_DIR,
    ENV_LAN_ACCESS, LAN_CONFIG_FILE, LAN_DEFAULT_PORT, LOCAL_PORT,
};
use repoharbor_server::lan::context::{
    self, ContextError, LanContext, LanRuntime, LanRuntimeError, LanRuntimeStatus, STOP_DRAIN_LIMIT,
};
use repoharbor_server::lan::owner;
use repoharbor_server::lan::state_store::{
    atomic_write_json, InvalidateReason, LanStateStore, LanStateStoreError, SessionInvalidator,
    LAN_STATE_FILE,
};
use repoharbor_server::routes;
use serde::{Deserialize, Serialize};
use tower::ServiceExt;

/// A private IPv4 address that passes every bind address rule.
const LAN_ADDRESS: &str = "192.168.1.5";

/// Another private IPv4 address that passes every bind address rule.
const OTHER_LAN_ADDRESS: &str = "10.0.0.7";

fn now() -> DateTime<Utc> {
    Utc::now()
}

/// A configuration with LAN access enabled on one interface address.
fn enabled_config() -> LanConfig {
    LanConfig {
        enabled: true,
        bind_address: Some(LAN_ADDRESS.to_string()),
        ..LanConfig::default()
    }
}

/// The rule a configuration violates.
fn violated_rule(config: &LanConfig) -> LanConfigRule {
    match config.validate() {
        Err(LanConfigError::Invalid(rule)) => rule,
        other => panic!("expected a rule violation, got {other:?}"),
    }
}

/// Asserts that `result` failed on `rule` and on nothing else.
fn assert_rule<T: std::fmt::Debug>(result: Result<T, LanConfigError>, rule: LanConfigRule) {
    match result {
        Err(LanConfigError::Invalid(found)) => assert_eq!(found, rule),
        other => panic!("expected {rule}, got {other:?}"),
    }
}

/// The rule `raw` violates as a bind address.
fn bind_address_rule(raw: &str) -> LanConfigRule {
    match parse_bind_address(raw) {
        Err(rule) => rule,
        Ok(address) => panic!("expected {raw} to be refused, got {address}"),
    }
}

fn read_dir_names(dir: &Path) -> BTreeSet<String> {
    std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect()
}

/// One change to a configuration, for one row of a table-driven test.
type ConfigMutation = fn(&mut LanConfig);

/// One change to the rate limits, for one row of a table-driven test.
type RateLimitMutation = fn(&mut LanRateLimitConfig);

/// An environment value that is not valid Unicode, built the way each
/// platform spells it.
fn non_unicode_value() -> OsString {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStringExt;
        OsString::from_vec(vec![0xff])
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStringExt;
        OsString::from_wide(&[0xd800])
    }
}

#[test]
fn default_is_disabled() {
    let config = LanConfig::default();
    assert!(!config.enabled, "LAN access defaults to off (INV-LAN-01)");
    assert_eq!(config.bind_address, None);
    assert!(!config.bind_all_interfaces);
    assert_eq!(config.bind_all_confirmed_at, None);
    assert_eq!(config.port, LAN_DEFAULT_PORT);
    assert_eq!(config.port, 8428);
    assert_eq!(config.tls, LanTlsConfig::default());
    assert_eq!(config.tls.material_dir, DEFAULT_TLS_MATERIAL_DIR);
    // The value is a name inside the data directory: the directory a factory
    // reset removes.
    assert_eq!(
        config.tls.material_dir(Path::new("/data")),
        Path::new("/data").join(DEFAULT_TLS_MATERIAL_DIR)
    );
    assert_eq!(config.tls.cert_fingerprint_sha256, None);
    assert_eq!(config.tls.generated_at, None);
    assert_eq!(config.tls.not_after, None);
    assert!(config.tls.san.is_empty());
    assert_eq!(config.pairing.invite_ttl_secs, 300);
    assert_eq!(config.pairing.pending_ttl_secs, 900);
    assert_eq!(config.pairing.max_concurrent_invites, 1);
    assert_eq!(config.session.absolute_ttl_secs, 604_800);
    assert!(!config.session.renewal_allowed);
    assert_eq!(config.rate_limit.unauthenticated_per_minute_per_ip, 30);
    assert_eq!(config.rate_limit.pairing_redeem_per_minute_per_ip, 5);
    assert_eq!(config.rate_limit.pairing_status_per_minute_per_ip, 30);
    assert_eq!(config.rate_limit.global_per_minute, 120);
    assert_eq!(config.rate_limit.backoff_max_secs, 30);
    config.validate().unwrap();

    // A data directory without a LAN configuration reads as the default.
    let dir = tempfile::tempdir().unwrap();
    let store = LanConfigStore::new(dir.path());
    assert_eq!(store.path(), dir.path().join(LAN_CONFIG_FILE));
    assert!(!store.path().exists());
    let loaded = store.load_validated().unwrap();
    assert_eq!(loaded, LanConfig::default());
    assert!(!loaded.enabled);
    // Loading does not create the file.
    assert!(!store.path().exists());

    // The configuration contract (section 4.12) with every default filled
    // in parses into the same value.
    let contract = r#"{
        "enabled": false,
        "bind_address": null,
        "bind_all_interfaces": false,
        "bind_all_confirmed_at": null,
        "port": 8428,
        "tls": {
            "material_dir": "lan-tls",
            "cert_fingerprint_sha256": null,
            "generated_at": null,
            "not_after": null,
            "san": []
        },
        "pairing": {
            "invite_ttl_secs": 300,
            "pending_ttl_secs": 900,
            "max_concurrent_invites": 1
        },
        "session": {
            "absolute_ttl_secs": 604800,
            "renewal_allowed": false
        },
        "rate_limit": {
            "unauthenticated_per_minute_per_ip": 30,
            "pairing_redeem_per_minute_per_ip": 5,
            "pairing_status_per_minute_per_ip": 30,
            "global_per_minute": 120,
            "backoff_max_secs": 30
        }
    }"#;
    assert_eq!(
        serde_json::from_str::<LanConfig>(contract).unwrap(),
        LanConfig::default()
    );

    // Files from an earlier version that lack fields load with defaults for
    // the missing ones: there is no data migration.
    assert_eq!(
        serde_json::from_str::<LanConfig>("{}").unwrap(),
        LanConfig::default()
    );
    let partial: LanConfig = serde_json::from_str(
        r#"{"port": 9000, "tls": {"cert_fingerprint_sha256": "ab"}, "session": {"absolute_ttl_secs": 3600}}"#,
    )
    .unwrap();
    assert_eq!(partial.port, 9000);
    assert!(!partial.enabled);
    assert_eq!(partial.tls.cert_fingerprint_sha256.as_deref(), Some("ab"));
    assert_eq!(partial.tls.material_dir, DEFAULT_TLS_MATERIAL_DIR);
    assert_eq!(partial.session.absolute_ttl_secs, 3600);
    assert!(!partial.session.renewal_allowed);
    assert_eq!(partial.pairing, LanPairingConfig::default());
    partial.validate().unwrap();
}

#[test]
fn invalid_config_is_rejected() {
    let cases: Vec<(&str, LanConfigRule, ConfigMutation)> = vec![
        (
            "enabled without a bind target",
            LanConfigRule::BindTargetMissing,
            |config| config.enabled = true,
        ),
        (
            "enabled with both bind targets",
            LanConfigRule::BindTargetAmbiguous,
            |config| {
                config.enabled = true;
                config.bind_address = Some(LAN_ADDRESS.to_string());
                config.bind_all_interfaces = true;
                config.bind_all_confirmed_at = Some(now());
            },
        ),
        (
            "empty bind address",
            LanConfigRule::BindAddressNotAnIp,
            |config| config.bind_address = Some(String::new()),
        ),
        (
            "backoff of 31 seconds",
            LanConfigRule::BackoffOutOfRange,
            |config| config.rate_limit.backoff_max_secs = BACKOFF_MAX_SECS_MAX + 1,
        ),
        (
            "backoff of 60 seconds",
            LanConfigRule::BackoffOutOfRange,
            |config| config.rate_limit.backoff_max_secs = 60,
        ),
        (
            "backoff of 0 seconds",
            LanConfigRule::BackoffOutOfRange,
            |config| config.rate_limit.backoff_max_secs = 0,
        ),
        (
            "zero session lifetime",
            LanConfigRule::SessionTtlNotPositive,
            |config| config.session.absolute_ttl_secs = 0,
        ),
        (
            "renewal switched on",
            LanConfigRule::RenewalNotSupported,
            |config| config.session.renewal_allowed = true,
        ),
        (
            "zero invite lifetime",
            LanConfigRule::PairingTtlNotPositive("invite_ttl_secs"),
            |config| config.pairing.invite_ttl_secs = 0,
        ),
        (
            "zero pending lifetime",
            LanConfigRule::PairingTtlNotPositive("pending_ttl_secs"),
            |config| config.pairing.pending_ttl_secs = 0,
        ),
        (
            "no invite allowed",
            LanConfigRule::PairingInviteLimitTooSmall,
            |config| config.pairing.max_concurrent_invites = 0,
        ),
        (
            "empty TLS material directory",
            LanConfigRule::TlsMaterialDirEmpty,
            |config| config.tls.material_dir = "  ".to_string(),
        ),
        (
            "custom TLS material directory",
            LanConfigRule::TlsMaterialDirUnsupported,
            |config| config.tls.material_dir = "certs".to_string(),
        ),
        (
            "absolute TLS material directory",
            LanConfigRule::TlsMaterialDirUnsupported,
            |config| config.tls.material_dir = "/elsewhere/lan-tls".to_string(),
        ),
        (
            "TLS material directory with a path prefix",
            LanConfigRule::TlsMaterialDirUnsupported,
            |config| config.tls.material_dir = "./lan-tls".to_string(),
        ),
        (
            "IPv4 link-local bind address",
            LanConfigRule::BindAddressLinkLocal,
            |config| config.bind_address = Some("169.254.10.10".to_string()),
        ),
        (
            "SAN ip entry that is not an IP address",
            LanConfigRule::TlsSanEntryInvalid,
            |config| {
                config.tls.san = vec![LanSanEntry {
                    kind: LanSanEntryType::Ip,
                    value: "printer.local".to_string(),
                }];
            },
        ),
        (
            "SAN entry without a value",
            LanConfigRule::TlsSanEntryInvalid,
            |config| {
                config.tls.san = vec![LanSanEntry {
                    kind: LanSanEntryType::Dns,
                    value: " ".to_string(),
                }];
            },
        ),
    ];
    for (name, expected, mutate) in cases {
        let mut config = LanConfig::default();
        mutate(&mut config);
        match config.validate() {
            Err(LanConfigError::Invalid(rule)) => assert_eq!(rule, expected, "{name}"),
            other => panic!("{name}: expected a rule violation, got {other:?}"),
        }
        // The file store reports the same rule for the same content.
        let dir = tempfile::tempdir().unwrap();
        let store = LanConfigStore::new(dir.path());
        store.save(&config).unwrap();
        match store.load_validated() {
            Err(LanConfigError::Invalid(loaded_rule)) => assert_eq!(loaded_rule, expected),
            other => panic!("{name}: expected the stored rule, got {other:?}"),
        }
    }

    // Every rule has a stable snake_case code for logs and the owner panel.
    assert_eq!(
        LanConfigRule::BackoffOutOfRange.code(),
        "backoff_out_of_range"
    );
    assert_eq!(
        LanConfigRule::BindAddressLinkLocal.code(),
        "bind_address_link_local"
    );
    assert_eq!(
        LanConfigRule::RateLimitNotPositive("global_per_minute").code(),
        "rate_limit_not_positive"
    );
    assert_eq!(
        LanConfigRule::PairingTtlNotPositive("invite_ttl_secs").code(),
        "pairing_ttl_not_positive"
    );
    assert_eq!(
        LanConfigRule::TlsMaterialDirUnsupported.code(),
        "tls_material_dir_unsupported"
    );

    // Every legal shape passes.
    let one_address = enabled_config();
    one_address.validate().unwrap();
    let every_interface = LanConfig {
        enabled: true,
        bind_all_interfaces: true,
        bind_all_confirmed_at: Some(now()),
        ..LanConfig::default()
    };
    every_interface.validate().unwrap();
    let disabled_with_address = LanConfig {
        bind_address: Some(LAN_ADDRESS.to_string()),
        ..LanConfig::default()
    };
    disabled_with_address.validate().unwrap();
    let mut edge_ports = enabled_config();
    edge_ports.port = 1;
    edge_ports.validate().unwrap();
    edge_ports.port = 65535;
    edge_ports.validate().unwrap();
    let mut edge_limits = enabled_config();
    edge_limits.rate_limit = LanRateLimitConfig {
        unauthenticated_per_minute_per_ip: 1,
        pairing_redeem_per_minute_per_ip: 1,
        pairing_status_per_minute_per_ip: 1,
        global_per_minute: 1,
        backoff_max_secs: BACKOFF_MAX_SECS_MIN,
    };
    edge_limits.validate().unwrap();
    let mut pending_outlives_invite = enabled_config();
    pending_outlives_invite.pairing.pending_ttl_secs = 10_000;
    pending_outlives_invite.pairing.max_concurrent_invites = 5;
    pending_outlives_invite.validate().unwrap();
}

#[test]
fn bind_all_requires_confirmation() {
    let mut enabled = LanConfig {
        enabled: true,
        bind_all_interfaces: true,
        ..LanConfig::default()
    };
    assert_eq!(violated_rule(&enabled), LanConfigRule::BindAllUnconfirmed);

    // The confirmation timestamp is what makes binding every interface legal.
    enabled.bind_all_confirmed_at = Some(now());
    enabled.validate().unwrap();
    assert_eq!(enabled.bind_target().unwrap(), LanBindTarget::AllInterfaces);

    // The rule holds while LAN access is disabled too: a stored choice to
    // bind every interface is never legal without the confirmation.
    let disabled = LanConfig {
        bind_all_interfaces: true,
        ..LanConfig::default()
    };
    assert_eq!(violated_rule(&disabled), LanConfigRule::BindAllUnconfirmed);

    // A confirmation that is stored but unreadable fails closed at parse time.
    let dir = tempfile::tempdir().unwrap();
    let store = LanConfigStore::new(dir.path());
    std::fs::write(
        store.path(),
        r#"{"bind_all_interfaces": true, "bind_all_confirmed_at": "yesterday"}"#,
    )
    .unwrap();
    assert!(matches!(store.load(), Err(LanConfigError::Parse(_))));

    // A disabled configuration reports the bind target it names, so the
    // owner panel can show it. One without a bind target reports none.
    let confirmed = LanConfig {
        bind_all_interfaces: true,
        bind_all_confirmed_at: Some(now()),
        ..LanConfig::default()
    };
    assert_eq!(
        confirmed.bind_target().unwrap(),
        LanBindTarget::AllInterfaces
    );
    assert!(matches!(
        LanConfig::default().bind_target(),
        Err(LanConfigError::Invalid(LanConfigRule::BindTargetMissing))
    ));
}

#[test]
fn env_cannot_enable() {
    // Only `off` is accepted: the variable can never enable LAN access or
    // change the address and port it binds.
    for raw in [
        "on",
        "ON",
        "true",
        "1",
        "0",
        "yes",
        "off ",
        "",
        "0.0.0.0",
        "192.168.1.5",
        "8428",
        "on --lan-bind 0.0.0.0",
    ] {
        match parse_env_lan_access(Some(raw)) {
            Err(LanEnvError::InvalidValue(value)) => assert_eq!(value, raw),
            other => panic!("expected {raw:?} to be refused, got {other:?}"),
        }
    }
    // The reader of the real environment refuses the same values.
    for raw in ["on", "", "0.0.0.0"] {
        assert_eq!(
            parse_env_lan_access_os(Some(OsStr::new(raw))),
            Err(LanEnvError::InvalidValue(raw.to_string())),
            "{raw:?}"
        );
    }

    // A variable that is set but holds bytes that are not valid Unicode is
    // refused as well. It is never taken for an unset variable: that would
    // silently hand the decision back to the persisted switch.
    let not_unicode = parse_env_lan_access_os(Some(&non_unicode_value()));
    assert_eq!(not_unicode, Err(LanEnvError::NotUnicode));
    assert_eq!(
        not_unicode.unwrap_err().to_string(),
        "REPOHARBOR_LAN_ACCESS holds a value that is not valid Unicode; it only accepts off"
    );

    // The accepted value has exactly one meaning, and it only tightens: the
    // type has no variant that could carry an address or a port.
    assert_eq!(
        parse_env_lan_access(Some("off")).unwrap(),
        LanEnvOverride::ForceOff
    );
    assert_eq!(
        parse_env_lan_access_os(Some(OsStr::new("off"))).unwrap(),
        LanEnvOverride::ForceOff
    );
    assert_eq!(
        parse_env_lan_access(None).unwrap(),
        LanEnvOverride::Persisted
    );
    assert_eq!(
        parse_env_lan_access_os(None).unwrap(),
        LanEnvOverride::Persisted
    );
    assert_eq!(ENV_LAN_ACCESS, "REPOHARBOR_LAN_ACCESS");

    // The environment of the test process is either unset or holds an
    // accepted value, so the reader agrees with the parser.
    assert_eq!(
        env_lan_access(),
        parse_env_lan_access_os(std::env::var_os(ENV_LAN_ACCESS).as_deref())
    );
}

#[test]
fn env_can_only_tighten() {
    // Unset: the persisted switch decides.
    let unset = parse_env_lan_access(None).unwrap();
    assert!(effective_lan_enabled(true, unset));
    assert!(!effective_lan_enabled(false, unset));

    // `off`: LAN access stays off for this process, whatever is persisted.
    let off = parse_env_lan_access(Some("off")).unwrap();
    assert!(!effective_lan_enabled(true, off));
    assert!(!effective_lan_enabled(false, off));

    // A refused value never reaches the switch: the caller fails closed.
    assert!(parse_env_lan_access(Some("on")).is_err());
}

#[test]
fn env_off_does_not_rewrite_persisted_config() {
    let dir = tempfile::tempdir().unwrap();
    let store = LanConfigStore::new(dir.path());
    store.save(&enabled_config()).unwrap();
    let before = std::fs::read_to_string(store.path()).unwrap();
    assert!(before.contains("\"enabled\": true"));

    // Reading the environment and working out the switch touches no file.
    let env = parse_env_lan_access(Some("off")).unwrap();
    assert!(!effective_lan_enabled(true, env));

    // The stored configuration is byte for byte what it was, so the next
    // process without the variable still restores LAN access.
    let after = std::fs::read_to_string(store.path()).unwrap();
    assert_eq!(before, after);
    assert!(store.load_validated().unwrap().enabled);
    assert_eq!(
        read_dir_names(dir.path()),
        BTreeSet::from([LAN_CONFIG_FILE.to_string()])
    );

    // The command line is the other way round: `--lan-access=off` is the
    // owner's disable, and the configuration it produces keeps `enabled:
    // false` once the caller persists it.
    let off = parse_cli_args(["--lan-access=off"]).unwrap();
    let next = apply_cli_overrides(&enabled_config(), &off, now());
    assert!(!next.enabled);
    store.save(&next).unwrap();
    assert!(!store.load_validated().unwrap().enabled);
}

#[test]
fn port_must_not_equal_8427() {
    assert_eq!(LOCAL_PORT, 8427);
    for port in [1u16, 8426, 8428, 8429, 65535] {
        validate_lan_port(port).unwrap();
    }
    assert_eq!(validate_lan_port(0), Err(LanConfigRule::PortOutOfRange));
    assert_eq!(
        validate_lan_port(LOCAL_PORT),
        Err(LanConfigRule::PortReserved)
    );

    // The LAN configuration cannot take the port of the local control plane.
    let mut config = enabled_config();
    config.port = LOCAL_PORT;
    assert_eq!(violated_rule(&config), LanConfigRule::PortReserved);
    config.port = 8426;
    config.validate().unwrap();
    config.port = 8428;
    config.validate().unwrap();

    let dir = tempfile::tempdir().unwrap();
    let store = LanConfigStore::new(dir.path());
    std::fs::write(store.path(), r#"{"port": 0}"#).unwrap();
    assert_rule(store.load_validated(), LanConfigRule::PortOutOfRange);
    std::fs::write(store.path(), r#"{"port": 8427}"#).unwrap();
    assert_rule(store.load_validated(), LanConfigRule::PortReserved);
    // A port outside the `u16` range does not parse at all, which fails
    // closed in the same way.
    for raw in [
        r#"{"port": -1}"#,
        r#"{"port": 65536}"#,
        r#"{"port": "8428"}"#,
    ] {
        std::fs::write(store.path(), raw).unwrap();
        assert!(
            matches!(store.load(), Err(LanConfigError::Parse(_))),
            "{raw}"
        );
    }

    // The same rules hold for the command line, so no caller has to repeat
    // them. The listener never moves to another port (INV-LAN-03).
    assert_eq!(
        parse_cli_args(["--lan-port", "8427"]),
        Err(LanCliError::InvalidPort(LanConfigRule::PortReserved))
    );
    assert_eq!(
        parse_cli_args(["--lan-port", "0"]),
        Err(LanCliError::InvalidPort(LanConfigRule::PortOutOfRange))
    );
    assert_eq!(
        parse_cli_args(["--lan-port", "65536"]),
        Err(LanCliError::InvalidValue {
            flag: "--lan-port".to_string(),
            value: "65536".to_string()
        })
    );
    assert_eq!(
        parse_cli_args(["--lan-port=8429"]).unwrap().port,
        Some(8429)
    );
}

#[test]
fn bind_address_rejects_loopback() {
    for raw in [
        "127.0.0.1",
        "127.255.255.254",
        "127.1.2.3",
        "::1",
        "0:0:0:0:0:0:0:1",
        "::ffff:127.0.0.1",
    ] {
        assert_eq!(
            bind_address_rule(raw),
            LanConfigRule::BindAddressLoopback,
            "{raw}"
        );
    }

    // Loopback is refused from the file and from the command line alike,
    // whether LAN access is enabled or not.
    let mut config = enabled_config();
    config.bind_address = Some("127.0.0.1".to_string());
    assert_eq!(violated_rule(&config), LanConfigRule::BindAddressLoopback);
    config.enabled = false;
    assert_eq!(violated_rule(&config), LanConfigRule::BindAddressLoopback);
    assert_eq!(
        parse_cli_args(["--lan-bind", "127.0.0.1"]),
        Err(LanCliError::InvalidBindAddress(
            LanConfigRule::BindAddressLoopback
        ))
    );

    // An IPv4-mapped IPv6 literal is reduced to its IPv4 address.
    assert_eq!(
        parse_bind_address("::ffff:192.168.1.5").unwrap(),
        LAN_ADDRESS.parse::<std::net::IpAddr>().unwrap()
    );
}

#[test]
fn bind_address_rejects_link_local_ipv6() {
    // fe80::/10 runs from fe80:: to febf:ffff:…
    for raw in ["fe80::", "fe80::1", "febf:ffff::1", "FE80::1"] {
        assert_eq!(
            bind_address_rule(raw),
            LanConfigRule::BindAddressLinkLocal,
            "{raw}"
        );
    }
    // The limits of the range are exact.
    parse_bind_address("fec0::1").unwrap();
    parse_bind_address("fe7f::1").unwrap();
    // Unique local addresses are ordinary LAN addresses.
    parse_bind_address("fd00::1").unwrap();

    // IPv4 link-local addresses (169.254.0.0/16) are refused under the same
    // rule: they are no stable address of an interface either.
    for raw in ["169.254.0.1", "169.254.1.1", "169.254.255.254"] {
        assert_eq!(
            bind_address_rule(raw),
            LanConfigRule::BindAddressLinkLocal,
            "{raw}"
        );
    }
    // The limits of the range are exact.
    parse_bind_address("169.253.255.254").unwrap();
    parse_bind_address("169.255.0.1").unwrap();

    let mut config = enabled_config();
    config.bind_address = Some("fe80::1".to_string());
    assert_eq!(violated_rule(&config), LanConfigRule::BindAddressLinkLocal);
    config.bind_address = Some("169.254.1.1".to_string());
    assert_eq!(violated_rule(&config), LanConfigRule::BindAddressLinkLocal);
    assert_eq!(
        parse_cli_args(["--lan-bind", "169.254.1.1"]),
        Err(LanCliError::InvalidBindAddress(
            LanConfigRule::BindAddressLinkLocal
        ))
    );
}

#[test]
fn bind_address_rejects_zone_id_and_multicast() {
    // A zone id is refused for every address, and is reported as such.
    for raw in ["fe80::1%eth0", "fe80::1%12", "192.168.1.5%1"] {
        assert_eq!(
            bind_address_rule(raw),
            LanConfigRule::BindAddressHasZoneId,
            "{raw}"
        );
    }
    for raw in ["224.0.0.1", "239.255.255.250", "ff02::1", "ffff::1"] {
        assert_eq!(
            bind_address_rule(raw),
            LanConfigRule::BindAddressMulticast,
            "{raw}"
        );
    }
    for raw in ["0.0.0.0", "::", "::ffff:0.0.0.0"] {
        assert_eq!(
            bind_address_rule(raw),
            LanConfigRule::BindAddressUnspecified,
            "{raw}"
        );
    }
    assert_eq!(
        bind_address_rule("255.255.255.255"),
        LanConfigRule::BindAddressBroadcast
    );
    // Only an IP literal is a bind address: no host name, no port, no
    // padding and no typo.
    for raw in [
        "localhost",
        "example.com",
        "192.168.1.256",
        "192.168.1.5:8428",
        " 192.168.1.5",
        "192.168.1.5 ",
        "",
    ] {
        assert_eq!(
            bind_address_rule(raw),
            LanConfigRule::BindAddressNotAnIp,
            "{raw:?}"
        );
    }

    // Binding every interface is the only way to reach the wildcard
    // address, and it needs the owner's confirmation.
    let every_interface = LanConfig {
        enabled: true,
        bind_all_interfaces: true,
        bind_all_confirmed_at: Some(now()),
        ..LanConfig::default()
    };
    assert_eq!(
        every_interface.bind_target().unwrap(),
        LanBindTarget::AllInterfaces
    );
    let mut explicit_wildcard = every_interface.clone();
    explicit_wildcard.bind_all_interfaces = false;
    explicit_wildcard.bind_address = Some("0.0.0.0".to_string());
    assert_eq!(
        violated_rule(&explicit_wildcard),
        LanConfigRule::BindAddressUnspecified
    );
}

#[test]
fn rate_limit_config_is_consistent() {
    // Every limit is a positive number.
    let zeros: [(&'static str, RateLimitMutation); 5] = [
        ("unauthenticated_per_minute_per_ip", |limits| {
            limits.unauthenticated_per_minute_per_ip = 0
        }),
        ("pairing_redeem_per_minute_per_ip", |limits| {
            limits.pairing_redeem_per_minute_per_ip = 0
        }),
        ("pairing_status_per_minute_per_ip", |limits| {
            limits.pairing_status_per_minute_per_ip = 0
        }),
        ("global_per_minute", |limits| limits.global_per_minute = 0),
        ("backoff_max_secs", |limits| limits.backoff_max_secs = 0),
    ];
    for (field, zero_out) in zeros {
        let mut config = enabled_config();
        zero_out(&mut config.rate_limit);
        let expected = if field == "backoff_max_secs" {
            LanConfigRule::BackoffOutOfRange
        } else {
            LanConfigRule::RateLimitNotPositive(field)
        };
        assert_eq!(violated_rule(&config), expected, "{field}");
    }

    // The global limit is a ceiling for every per-IP limit. It may equal one.
    let mut ceiling = enabled_config();
    ceiling.rate_limit.unauthenticated_per_minute_per_ip = 5;
    ceiling.rate_limit.pairing_redeem_per_minute_per_ip = 5;
    ceiling.rate_limit.pairing_status_per_minute_per_ip = 5;
    ceiling.rate_limit.global_per_minute = 4;
    assert_rule(ceiling.validate(), LanConfigRule::RateLimitGlobalTooSmall);
    ceiling.rate_limit.global_per_minute = 5;
    ceiling.validate().unwrap();
    // A raised per-IP limit takes the ceiling with it.
    ceiling.rate_limit.unauthenticated_per_minute_per_ip = 30;
    assert_rule(ceiling.validate(), LanConfigRule::RateLimitGlobalTooSmall);
    ceiling.rate_limit.global_per_minute = 30;
    ceiling.validate().unwrap();

    // The back-off ceiling is between one and thirty seconds (N7).
    let mut backoff = enabled_config();
    backoff.rate_limit.backoff_max_secs = BACKOFF_MAX_SECS_MIN;
    backoff.validate().unwrap();
    backoff.rate_limit.backoff_max_secs = BACKOFF_MAX_SECS_MAX;
    backoff.validate().unwrap();
    assert_eq!(BACKOFF_MAX_SECS_MIN, 1);
    assert_eq!(BACKOFF_MAX_SECS_MAX, 30);

    // Half of the settings are stored and reloaded without change.
    let dir = tempfile::tempdir().unwrap();
    let store = LanConfigStore::new(dir.path());
    store.save(&ceiling).unwrap();
    let loaded = store.load_validated().unwrap();
    assert_eq!(loaded.rate_limit, ceiling.rate_limit);

    // A file that breaks the ceiling rule fails closed when it is loaded.
    std::fs::write(
        store.path(),
        r#"{"rate_limit": {"backoff_max_secs": 60, "global_per_minute": 3}}"#,
    )
    .unwrap();
    // The first file breaks two rules and reports the one checked first.
    assert_rule(
        store.load_validated(),
        LanConfigRule::RateLimitGlobalTooSmall,
    );
    std::fs::write(store.path(), r#"{"rate_limit": {"backoff_max_secs": 60}}"#).unwrap();
    assert_rule(store.load_validated(), LanConfigRule::BackoffOutOfRange);
    let error = store.load_validated().unwrap_err();
    assert_eq!(
        error.to_string(),
        "invalid LAN configuration: backoff_out_of_range"
    );
    let mut field_level = enabled_config();
    field_level.rate_limit.pairing_redeem_per_minute_per_ip = 0;
    assert_rule(
        field_level.validate(),
        LanConfigRule::RateLimitNotPositive("pairing_redeem_per_minute_per_ip"),
    );
    assert_eq!(
        field_level.validate().unwrap_err().to_string(),
        "invalid LAN configuration: rate_limit_not_positive: pairing_redeem_per_minute_per_ip must be a positive number"
    );
}

#[test]
fn enabled_flag_roundtrips() {
    let dir = tempfile::tempdir().unwrap();
    let store = LanConfigStore::new(dir.path());

    // Nothing persisted: LAN access is off.
    assert!(!store.load_validated().unwrap().enabled);

    // The owner enables LAN access: `true` is what the file says afterwards.
    store.save(&enabled_config()).unwrap();
    let on_disk = std::fs::read_to_string(store.path()).unwrap();
    assert!(on_disk.contains("\"enabled\": true"));
    assert!(on_disk.contains(&format!("\"bind_address\": \"{LAN_ADDRESS}\"")));
    let loaded = store.load_validated().unwrap();
    assert!(loaded.enabled);
    assert_eq!(loaded, enabled_config());

    // The owner disables it again: `false` stays written, and the address
    // is kept for the next enable.
    let mut disabled = enabled_config();
    disabled.enabled = false;
    store.save(&disabled).unwrap();
    let on_disk = std::fs::read_to_string(store.path()).unwrap();
    assert!(on_disk.contains("\"enabled\": false"));
    let loaded = store.load_validated().unwrap();
    assert!(!loaded.enabled);
    assert_eq!(loaded, disabled);

    // `--lan-access=on` is the owner's enable. The configuration it yields
    // persists `enabled: true`, and `--lan-access=off` persists `false`.
    let on = parse_cli_args(["--lan-access=on", "--lan-bind", OTHER_LAN_ADDRESS]).unwrap();
    assert_eq!(on.enabled, Some(true));
    let next = apply_cli_overrides(&LanConfig::default(), &on, now());
    next.validate().unwrap();
    store.save(&next).unwrap();
    let loaded = store.load_validated().unwrap();
    assert!(loaded.enabled);
    assert_eq!(loaded.bind_address.as_deref(), Some(OTHER_LAN_ADDRESS));

    let off = parse_cli_args(["--lan-access=off"]).unwrap();
    assert_eq!(off.enabled, Some(false));
    let next = apply_cli_overrides(&loaded, &off, now());
    assert!(!next.enabled);
    store.save(&next).unwrap();
    let loaded = store.load_validated().unwrap();
    assert!(!loaded.enabled);
    assert_eq!(loaded.bind_address.as_deref(), Some(OTHER_LAN_ADDRESS));
}

#[test]
fn cli_requires_bind_target_when_enabling() {
    // Enabling has to say where to listen.
    assert_eq!(
        parse_cli_args(["--lan-access=on"]),
        Err(LanCliError::EnableRequiresBindTarget)
    );
    // Arguments of the rest of the program are not LAN arguments.
    assert_eq!(
        parse_cli_args(["--lan-access=on", "--port", "9000"]),
        Err(LanCliError::EnableRequiresBindTarget)
    );
    // One interface address...
    assert_eq!(
        parse_cli_args(["--lan-access=on", "--lan-bind", LAN_ADDRESS]).unwrap(),
        LanCliOverrides {
            enabled: Some(true),
            bind_address: Some(LAN_ADDRESS.to_string()),
            port: None,
            bind_all_interfaces: false,
            bind_all_confirmed: false,
        }
    );
    // ... or every interface, with the second confirmation.
    assert_eq!(
        parse_cli_args([
            "--lan-access=on",
            "--lan-bind-all",
            "--lan-bind-all-confirm",
        ])
        .unwrap(),
        LanCliOverrides {
            enabled: Some(true),
            bind_address: None,
            port: None,
            bind_all_interfaces: true,
            bind_all_confirmed: true,
        }
    );

    // Binding every interface needs its confirmation, in both directions.
    assert_eq!(
        parse_cli_args(["--lan-bind-all"]),
        Err(LanCliError::BindAllRequiresConfirmation)
    );
    assert_eq!(
        parse_cli_args(["--lan-bind-all", "--lan-access=on"]),
        Err(LanCliError::BindAllRequiresConfirmation)
    );
    assert_eq!(
        parse_cli_args(["--lan-bind-all-confirm"]),
        Err(LanCliError::ConfirmWithoutBindAll)
    );
    assert_eq!(
        parse_cli_args([
            "--lan-bind",
            LAN_ADDRESS,
            "--lan-bind-all",
            "--lan-bind-all-confirm"
        ]),
        Err(LanCliError::ConflictingBindTargets)
    );

    // Unknown flags, missing and malformed values and repeats are refused.
    assert_eq!(
        parse_cli_args(["--lan-foo"]),
        Err(LanCliError::UnknownFlag("--lan-foo".to_string()))
    );
    assert_eq!(
        parse_cli_args(["--lan"]),
        Ok(LanCliOverrides::default()),
        "only --lan- introduces a LAN flag"
    );
    // A longer stem is some other option: it and its value are not LAN
    // arguments and are left alone.
    assert_eq!(
        parse_cli_args(["--lang=fr", "--language", "fr"]),
        Ok(LanCliOverrides::default())
    );
    assert_eq!(
        parse_cli_args(["--lang", "--lan-port=8429"]).unwrap(),
        LanCliOverrides {
            port: Some(8429),
            ..LanCliOverrides::default()
        },
        "a LAN flag is still found after a longer stem"
    );
    assert_eq!(
        parse_cli_args(["--lan-access"]),
        Err(LanCliError::MissingValue("--lan-access".to_string()))
    );
    assert_eq!(
        parse_cli_args(["--lan-bind"]),
        Err(LanCliError::MissingValue("--lan-bind".to_string()))
    );
    assert_eq!(
        parse_cli_args(["--lan-bind", "--lan-port", "9000"]),
        Err(LanCliError::MissingValue("--lan-bind".to_string()))
    );
    assert_eq!(
        parse_cli_args(["--lan-access=maybe"]),
        Err(LanCliError::InvalidValue {
            flag: "--lan-access".to_string(),
            value: "maybe".to_string()
        })
    );
    assert_eq!(
        parse_cli_args(["--lan-port", "eight"]),
        Err(LanCliError::InvalidValue {
            flag: "--lan-port".to_string(),
            value: "eight".to_string()
        })
    );
    assert_eq!(
        parse_cli_args(["--lan-bind-all=1"]),
        Err(LanCliError::InvalidValue {
            flag: "--lan-bind-all".to_string(),
            value: "1".to_string()
        })
    );
    assert_eq!(
        parse_cli_args(["--lan-port", "9000", "--lan-port=9001"]),
        Err(LanCliError::DuplicateFlag("--lan-port".to_string()))
    );
    assert_eq!(
        parse_cli_args(["--lan-bind-all", "--lan-bind-all"]),
        Err(LanCliError::DuplicateFlag("--lan-bind-all".to_string()))
    );
    assert_eq!(
        parse_cli_args(["--lan-bind", "localhost", "--lan-bind", LAN_ADDRESS]),
        Err(LanCliError::InvalidBindAddress(
            LanConfigRule::BindAddressNotAnIp
        )),
        "a value is checked before its repeat is noticed"
    );

    // The bind address is stored the way `IpAddr` prints it, so that two
    // spellings of one address compare equal later on.
    let upper_case =
        parse_cli_args(["--lan-bind", "2001:0DB8:0000:0000:0000:0000:0000:0001"]).unwrap();
    assert_eq!(upper_case.bind_address.as_deref(), Some("2001:db8::1"));
    let mapped = parse_cli_args(["--lan-bind=::ffff:192.168.1.5"]).unwrap();
    assert_eq!(mapped.bind_address.as_deref(), Some(LAN_ADDRESS));

    // No LAN flag at all is a valid command line that changes nothing.
    assert_eq!(
        parse_cli_args(["--port", "9000"]).unwrap(),
        LanCliOverrides::default()
    );
    assert_eq!(parse_cli_args(Vec::<String>::new()).unwrap(), {
        LanCliOverrides::default()
    });
}

#[test]
fn cli_overrides_replace_stored_values() {
    let stored_enabled = enabled_config();
    let stored_every_interface = LanConfig {
        enabled: true,
        bind_all_interfaces: true,
        bind_all_confirmed_at: Some(now()),
        ..LanConfig::default()
    };
    let at = "2026-01-02T03:04:05Z".parse::<DateTime<Utc>>().unwrap();

    // `--lan-bind` turns a stored "every interface" into that one address.
    let address = parse_cli_args(["--lan-bind", OTHER_LAN_ADDRESS]).unwrap();
    let next = apply_cli_overrides(&stored_every_interface, &address, at);
    assert!(next.enabled, "the switch is not part of the command line");
    assert_eq!(next.bind_address.as_deref(), Some(OTHER_LAN_ADDRESS));
    assert!(!next.bind_all_interfaces);
    assert_eq!(next.bind_all_confirmed_at, None);
    next.validate().unwrap();

    // `--lan-bind-all --lan-bind-all-confirm` turns a stored address into
    // every interface, with the time of the command line as confirmation.
    let every_interface = parse_cli_args(["--lan-bind-all", "--lan-bind-all-confirm"]).unwrap();
    let next = apply_cli_overrides(&stored_enabled, &every_interface, at);
    assert_eq!(next.bind_address, None);
    assert!(next.bind_all_interfaces);
    assert_eq!(next.bind_all_confirmed_at, Some(at));
    next.validate().unwrap();

    // Port and switch are replaced, the rest is kept, and the input is not
    // changed.
    let both = parse_cli_args(["--lan-access=off", "--lan-port", "9000", "--port", "1"]).unwrap();
    let next = apply_cli_overrides(&stored_enabled, &both, at);
    assert!(!next.enabled);
    assert_eq!(next.port, 9000);
    assert_eq!(next.bind_address.as_deref(), Some(LAN_ADDRESS));
    assert_eq!(next.tls, stored_enabled.tls);
    assert!(stored_enabled.enabled);
    assert_eq!(stored_enabled.port, LAN_DEFAULT_PORT);

    // A hand-made override that the parser would refuse still yields the
    // configuration it asks for. It is invalid, and the caller fails closed
    // on it when it checks the result before starting the listener.
    let no_target = LanCliOverrides {
        enabled: Some(true),
        ..LanCliOverrides::default()
    };
    let next = apply_cli_overrides(&LanConfig::default(), &no_target, at);
    assert_rule(next.validate(), LanConfigRule::BindTargetMissing);
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Probe {
    sessions: Vec<String>,
    counter: u64,
}

#[test]
fn state_store_atomic_write_roundtrip() {
    let dir = tempfile::tempdir().unwrap();
    let store = LanStateStore::new(dir.path());
    assert_eq!(store.path(), dir.path().join(LAN_STATE_FILE));

    // No file yet: the state is the default of the record type.
    assert_eq!(store.load::<Probe>().unwrap(), Probe::default());
    assert!(!store.path().exists());

    // The first write creates the file; the content is what was saved.
    let first = Probe {
        sessions: vec!["session-hash-a".to_string()],
        counter: 1,
    };
    store.save(&first).unwrap();
    assert_eq!(store.load::<Probe>().unwrap(), first);

    // The second write replaces the first one completely.
    let second = Probe {
        sessions: Vec::new(),
        counter: 2,
    };
    store.save(&second).unwrap();
    assert_eq!(store.load::<Probe>().unwrap(), second);
    assert_eq!(store.load::<Probe>().unwrap(), second);

    // No temporary file is left behind, whichever way a write went.
    assert_eq!(
        read_dir_names(dir.path()),
        BTreeSet::from([LAN_STATE_FILE.to_string()])
    );

    // The content is JSON that a later task can read with its own types.
    let on_disk: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(store.path()).unwrap()).unwrap();
    assert_eq!(on_disk["counter"], 2);
    assert_eq!(on_disk["sessions"], serde_json::json!([]));

    // The same mechanics serve the configuration file.
    let config_store = LanConfigStore::new(dir.path());
    config_store.save(&enabled_config()).unwrap();
    assert_eq!(config_store.load().unwrap(), enabled_config());

    // Removing a file that is absent is not an error, and removing one that
    // exists clears it back to the default.
    store.remove().unwrap();
    store.remove().unwrap();
    assert!(!store.path().exists());
    assert_eq!(store.load::<Probe>().unwrap(), Probe::default());

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(config_store.path())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600, "owner read and write only");
    }
}

#[test]
fn state_store_corrupt_file_fails_closed() {
    let dir = tempfile::tempdir().unwrap();
    let store = LanStateStore::new(dir.path());

    // Content that is not JSON is an error, never an empty state.
    std::fs::write(store.path(), "{ this is not json").unwrap();
    assert!(matches!(
        store.load::<Probe>(),
        Err(LanStateStoreError::Corrupt(_))
    ));

    // Valid JSON of another shape is an error too.
    std::fs::write(store.path(), r#"{"sessions": "not-a-list", "counter": 1}"#).unwrap();
    assert!(matches!(
        store.load::<Probe>(),
        Err(LanStateStoreError::Corrupt(_))
    ));
    std::fs::write(store.path(), "[]").unwrap();
    assert!(matches!(
        store.load::<Probe>(),
        Err(LanStateStoreError::Corrupt(_))
    ));

    // An empty file is an unreadable state, not a default one.
    std::fs::write(store.path(), "").unwrap();
    assert!(matches!(
        store.load::<Probe>(),
        Err(LanStateStoreError::Corrupt(_))
    ));

    // A path that cannot be read at all is an error, not a default.
    let other = tempfile::tempdir().unwrap();
    let blocked = LanStateStore::new(other.path());
    std::fs::create_dir_all(blocked.path()).unwrap();
    assert!(matches!(
        blocked.load::<Probe>(),
        Err(LanStateStoreError::Io(_))
    ));
    assert!(blocked.save(&Probe::default()).is_err());

    // An error carries a readable reason.
    let error = store.load::<Probe>().unwrap_err();
    assert!(error.to_string().contains("cannot be parsed"), "{error}");

    // Saving replaces the unreadable file with a valid one. The decision to
    // do so belongs to the caller; the store itself never repairs a file.
    let recovered = Probe {
        sessions: vec!["session-hash-b".to_string()],
        counter: 7,
    };
    store.save(&recovered).unwrap();
    assert_eq!(store.load::<Probe>().unwrap(), recovered);

    // A target without a file name is refused before anything is written.
    let impossible = atomic_write_json(Path::new(".."), &Probe::default());
    assert!(matches!(
        impossible,
        Err(LanStateStoreError::InvalidPath(_))
    ));

    // The configuration file fails closed in the same way.
    let config_store = LanConfigStore::new(dir.path());
    std::fs::write(config_store.path(), "not json at all").unwrap();
    assert!(matches!(config_store.load(), Err(LanConfigError::Parse(_))));
    assert!(matches!(
        config_store.load_validated(),
        Err(LanConfigError::Parse(_))
    ));
    // A field of the wrong type is refused rather than defaulted.
    std::fs::write(config_store.path(), r#"{"enabled": "yes"}"#).unwrap();
    assert!(matches!(config_store.load(), Err(LanConfigError::Parse(_))));
    std::fs::write(config_store.path(), r#"{"port": "8428"}"#).unwrap();
    assert!(matches!(config_store.load(), Err(LanConfigError::Parse(_))));
}

#[derive(Default)]
struct StubRuntime {
    status: Mutex<LanRuntimeStatus>,
}

#[async_trait]
impl LanRuntime for StubRuntime {
    async fn start(&self) -> Result<(), LanRuntimeError> {
        let mut status = self.status.lock().unwrap();
        status.listening = true;
        status.listen_addr = Some("192.168.1.5:8428".parse().unwrap());
        status.last_error = None;
        status.last_error_at = None;
        Ok(())
    }

    async fn stop(&self) -> Result<(), LanRuntimeError> {
        let mut status = self.status.lock().unwrap();
        status.listening = false;
        status.listen_addr = None;
        Ok(())
    }

    fn status(&self) -> LanRuntimeStatus {
        self.status.lock().unwrap().clone()
    }
}

#[derive(Default)]
struct RecordingInvalidator {
    reasons: Mutex<Vec<InvalidateReason>>,
}

impl SessionInvalidator for RecordingInvalidator {
    fn invalidate_all(&self, reason: InvalidateReason) {
        self.reasons.lock().unwrap().push(reason);
    }
}

fn assert_send_sync<T: Send + Sync>() {}

/// This is the only test in the binary that installs a context.
#[tokio::test]
async fn context_cannot_be_installed_twice() {
    // The types cross thread and task boundaries: the context sits in a
    // static, and the runtime is shared between the control plane and the
    // lifecycle watcher.
    assert_send_sync::<LanContext>();
    assert_send_sync::<LanRuntimeStatus>();

    assert!(
        context::get().is_none(),
        "no context is installed before the first install"
    );
    assert_eq!(STOP_DRAIN_LIMIT, std::time::Duration::from_secs(2));

    let dir = tempfile::tempdir().unwrap();
    let runtime = Arc::new(StubRuntime::default());
    let invalidator = Arc::new(RecordingInvalidator::default());
    let first = LanContext::new(
        dir.path().to_path_buf(),
        LAN_DEFAULT_PORT,
        invalidator.clone(),
        runtime.clone(),
    );
    assert!(!first.is_sealed());
    context::install(first).unwrap();

    // The installed context is the one that was passed in.
    let installed = context::get().expect("the context is installed");
    assert_eq!(installed.data_dir, dir.path());
    assert_eq!(installed.listen_port, LAN_DEFAULT_PORT);
    assert_eq!(installed.config.path(), dir.path().join(LAN_CONFIG_FILE));
    assert_eq!(installed.store.path(), dir.path().join(LAN_STATE_FILE));
    assert!(!installed.is_sealed());

    // The second context is told apart by its directory and its port, so
    // the check below would notice if it replaced the first one.
    let other_dir = tempfile::tempdir().unwrap();
    let refused = LanContext::new(
        other_dir.path().to_path_buf(),
        LAN_DEFAULT_PORT + 1,
        invalidator.clone(),
        runtime.clone(),
    );
    assert_ne!(refused.data_dir, installed.data_dir);
    assert_ne!(refused.listen_port, installed.listen_port);
    assert!(matches!(
        context::install(refused),
        Err(ContextError::AlreadyInstalled)
    ));
    // The first context stays in place after the refused second install.
    let installed = context::get().expect("the context is installed");
    assert_eq!(installed.data_dir, dir.path());
    assert_ne!(installed.data_dir, other_dir.path());
    assert_eq!(installed.listen_port, LAN_DEFAULT_PORT);
    assert_eq!(
        ContextError::AlreadyInstalled.to_string(),
        "LAN context is already installed"
    );

    // The traits are used through the context, with whatever implementation
    // was installed.
    let mut status = installed.runtime.status();
    assert!(!status.listening);
    assert_eq!(status.last_error, None);
    installed.runtime.start().await.unwrap();
    status = installed.runtime.status();
    assert!(status.listening);
    assert_eq!(status.listen_addr.unwrap().port(), LAN_DEFAULT_PORT);
    installed.runtime.stop().await.unwrap();
    assert!(!installed.runtime.status().listening);

    installed
        .invalidator
        .invalidate_all(InvalidateReason::OwnerRevokeAll);
    assert_eq!(
        *invalidator.reasons.lock().unwrap(),
        vec![InvalidateReason::OwnerRevokeAll]
    );

    // The stores of the context work on the data directory of the context.
    installed.config.save(&enabled_config()).unwrap();
    assert!(installed.config.load_validated().unwrap().enabled);
    installed.store.save(&Probe::default()).unwrap();
    assert_eq!(read_dir_names(dir.path()).len(), 2);
}

#[test]
fn seal_is_irreversible_and_scoped_to_its_context() {
    // The contexts here are never installed, so the singleton is untouched.
    let dir = tempfile::tempdir().unwrap();
    let make = || {
        LanContext::new(
            dir.path().to_path_buf(),
            LAN_DEFAULT_PORT,
            Arc::new(RecordingInvalidator::default()),
            Arc::new(StubRuntime::default()),
        )
    };
    let sealed = make();
    let other = make();
    assert!(!sealed.is_sealed());
    sealed.seal();
    assert!(sealed.is_sealed(), "a sealed context stays sealed");
    sealed.seal();
    assert!(sealed.is_sealed());
    assert!(
        !other.is_sealed(),
        "sealing does not spread to another context"
    );
}

#[test]
fn invalidation_reasons_cover_every_trigger() {
    // INV-LAN-17: the reasons that invalidate every session, and no others.
    let codes: Vec<&str> = [
        InvalidateReason::AuthorityChanged,
        InvalidateReason::ServerCertificateRotated,
        InvalidateReason::LanDisabled,
        InvalidateReason::FactoryReset,
        InvalidateReason::HostPaused,
        InvalidateReason::OwnerRevokeAll,
    ]
    .into_iter()
    .map(InvalidateReason::code)
    .collect();
    assert_eq!(
        codes,
        vec![
            "authority_changed",
            "server_certificate_rotated",
            "lan_disabled",
            "factory_reset",
            "host_pause",
            "owner_revoke_all",
        ]
    );
    assert_eq!(InvalidateReason::HostPaused.to_string(), "host_pause");
}

#[test]
fn state_store_failed_write_leaves_target_untouched() {
    // Failure after the temporary file exists. Renaming a file over an
    // existing directory fails on every platform, so the write cannot
    // complete.
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("occupied.json");
    std::fs::create_dir_all(&target).unwrap();
    std::fs::write(target.join("marker.txt"), "kept").unwrap();
    let before = read_dir_names(dir.path());
    let error = atomic_write_json(&target, &Probe::default()).unwrap_err();
    assert!(matches!(error, LanStateStoreError::Io(_)), "{error:?}");
    assert!(target.is_dir(), "the target is left as it was");
    assert_eq!(
        std::fs::read_to_string(target.join("marker.txt")).unwrap(),
        "kept"
    );
    assert_eq!(
        read_dir_names(dir.path()),
        before,
        "no temporary file is left behind"
    );

    // Failure before the temporary file exists: the value cannot be
    // serialized, because a JSON object key has to be a string and a tuple
    // cannot be written as one.
    let store = LanStateStore::new(dir.path());
    let kept = Probe {
        sessions: vec!["session-hash-a".to_string()],
        counter: 3,
    };
    store.save(&kept).unwrap();
    let before = read_dir_names(dir.path());
    let error = store
        .save(&std::collections::HashMap::from([(
            (1u32, 2u32),
            "answer".to_string(),
        )]))
        .unwrap_err();
    assert!(
        matches!(error, LanStateStoreError::Serialize(_)),
        "{error:?}"
    );
    assert_eq!(store.load::<Probe>().unwrap(), kept);
    assert_eq!(
        read_dir_names(dir.path()),
        before,
        "no temporary file is left behind"
    );
}

#[test]
fn runtime_error_codes_are_stable() {
    // Only a port that is already taken is reported as such (INV-LAN-03).
    let in_use = LanRuntimeError::Bind(std::io::Error::new(std::io::ErrorKind::AddrInUse, "taken"));
    assert_eq!(in_use.code(), "port_in_use");
    // Every other bind failure, an address that is gone included.
    let gone = LanRuntimeError::Bind(std::io::Error::new(
        std::io::ErrorKind::AddrNotAvailable,
        "gone",
    ));
    assert_eq!(gone.code(), "bind_failed");
    let unknown = LanRuntimeError::Bind(std::io::Error::other("unknown"));
    assert_eq!(unknown.code(), "bind_failed");

    assert_eq!(
        LanRuntimeError::Tls("expired".to_string()).code(),
        "cert_unusable"
    );
    assert_eq!(
        LanRuntimeError::InvalidConfig("bind_target_missing".to_string()).code(),
        "invalid_lan_config"
    );
    assert_eq!(
        LanRuntimeError::Internal("accept loop stopped".to_string()).code(),
        "internal"
    );
}

#[tokio::test]
async fn owner_router_placeholder_is_empty() {
    // T2.4 replaces the placeholder with actual routes. The admission triple
    // and require_localhost now reject bare requests: a request without
    // ConnectInfo is forbidden (403), not a 404.
    let response = owner::router()
        .oneshot(
            Request::builder()
                .uri("/api/lan/settings")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn export_excludes_lan_secrets() {
    // Stand-ins for what the LAN files hold: a private key, an invite
    // digest, a poll-token hash and a session hash (INV-LAN-24).
    const KEY_SENTINEL: &str = "LAN_TEST_PRIVATE_KEY_6d1f4e2a9b8c7d30";
    const INVITE_SENTINEL: &str = "LAN_TEST_INVITE_DIGEST_0a1b2c3d4e5f6071";
    const POLL_TOKEN_SENTINEL: &str = "LAN_TEST_POLL_TOKEN_HASH_7f6e5d4c3b2a1908";
    const SESSION_SENTINEL: &str = "LAN_TEST_SESSION_HASH_1122334455667788";
    let sentinels = [
        KEY_SENTINEL,
        INVITE_SENTINEL,
        POLL_TOKEN_SENTINEL,
        SESSION_SENTINEL,
    ];

    let state = common::setup_test_state_with_data().await;
    let data_dir: PathBuf = state.data_dir.clone();
    std::fs::create_dir_all(&data_dir).unwrap();

    // The LAN files sit in the data directory next to the main database.
    // The two JSON files go through the LAN stores, so they have the exact
    // layout and file names of the LAN feature.
    let mut lan_config = enabled_config();
    lan_config.tls.cert_fingerprint_sha256 = Some(KEY_SENTINEL.to_string());
    LanConfigStore::new(&data_dir).save(&lan_config).unwrap();
    LanStateStore::new(&data_dir)
        .save(&serde_json::json!({
            "invites": [{ "digest": INVITE_SENTINEL }],
            "poll_tokens": [{ "hash": POLL_TOKEN_SENTINEL }],
            "sessions": [{ "hash": SESSION_SENTINEL }]
        }))
        .unwrap();
    let lan_files = [
        data_dir.join(LAN_CONFIG_FILE),
        data_dir.join(LAN_STATE_FILE),
        data_dir.join(DEFAULT_TLS_MATERIAL_DIR).join("server.key"),
    ];
    std::fs::create_dir_all(data_dir.join(DEFAULT_TLS_MATERIAL_DIR)).unwrap();
    std::fs::write(
        &lan_files[2],
        format!("-----BEGIN PRIVATE KEY-----\n{KEY_SENTINEL}\n-----END PRIVATE KEY-----\n"),
    )
    .unwrap();

    // The stand-ins really are in place: without this, the assertions below
    // would pass on nothing.
    for file in &lan_files {
        let content = std::fs::read_to_string(file).unwrap();
        assert!(
            sentinels.iter().any(|sentinel| content.contains(sentinel)),
            "{} holds a stand-in",
            file.display()
        );
    }

    // The JSON export carries the settings and docks, and none of them.
    let app = routes::create_router(state.clone());
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/config/export?format=json")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let export_json = String::from_utf8(body.to_vec()).unwrap();
    let parsed: serde_json::Value = serde_json::from_str(&export_json).unwrap();
    assert!(parsed.get("settings").is_some(), "the export has content");

    // The TOML export is the same configuration in the other format.
    let app = routes::create_router(state.clone());
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/config/export?format=toml")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let export_toml = String::from_utf8(body.to_vec()).unwrap();
    assert!(export_toml.contains("[settings]"), "the export has content");

    // `config-backup.json` is written by the import handler before it
    // applies a configuration.
    let import = serde_json::json!({
        "schemaVersion": 4,
        "settings": { "cacheTtlDays": 42 },
        "rootDirectories": [],
        "folderGroups": [],
        "items": [],
        "llm": {}
    });
    let app = routes::create_router(state.clone());
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/config/import/apply")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({ "json": import.to_string() }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let backup_path = data_dir.join("config-backup.json");
    let backup = std::fs::read_to_string(&backup_path)
        .unwrap_or_else(|error| panic!("{}: {error}", backup_path.display()));
    serde_json::from_str::<serde_json::Value>(&backup).unwrap();

    let exports = [
        ("json export", export_json.as_str()),
        ("toml export", export_toml.as_str()),
        ("config backup", backup.as_str()),
    ];
    for (name, content) in exports {
        assert!(!content.is_empty(), "{name} has content");
        for sentinel in sentinels {
            assert!(
                !content.contains(sentinel),
                "{name} must not contain {sentinel}"
            );
        }
        for name_of_lan_file in ["lan-config", "lan-state", "lan-tls"] {
            assert!(
                !content.contains(name_of_lan_file),
                "{name} must not refer to {name_of_lan_file}"
            );
        }
    }
}
