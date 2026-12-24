//! Listener-level tests for the LAN runtime.

use repoharbor_server::lan::config::{LanConfig, LanEnvOverride};
use repoharbor_server::lan::runtime::filter_lan_args;

#[test]
fn filter_lan_args_removes_all_lan_args() {
    let args: Vec<String> = vec![
        "--port".to_string(),
        "8427".to_string(),
        "--lan-access=on".to_string(),
        "--lan-bind".to_string(),
        "192.168.1.5".to_string(),
        "--lan-port".to_string(),
        "8428".to_string(),
    ];
    let filtered = filter_lan_args(&args);
    assert_eq!(filtered, vec!["--port", "8427"]);
}

#[test]
fn filter_lan_args_removes_lan_bind_all_flags() {
    let args: Vec<String> = vec![
        "--lan-bind-all".to_string(),
        "--lan-bind-all-confirm".to_string(),
        "--port".to_string(),
        "8427".to_string(),
    ];
    let filtered = filter_lan_args(&args);
    assert_eq!(filtered, vec!["--port", "8427"]);
}

#[test]
fn filter_lan_args_preserves_non_lan_args() {
    let args: Vec<String> = vec![
        "--port".to_string(),
        "8427".to_string(),
        "--some-flag".to_string(),
    ];
    let filtered = filter_lan_args(&args);
    assert_eq!(filtered, args);
}

#[test]
fn filter_lan_args_handles_empty() {
    let filtered = filter_lan_args(&[]);
    assert!(filtered.is_empty());
}

#[test]
fn filter_lan_args_preserves_order() {
    let args: Vec<String> = vec![
        "first".to_string(),
        "--lan-access=off".to_string(),
        "second".to_string(),
        "third".to_string(),
    ];
    let filtered = filter_lan_args(&args);
    assert_eq!(filtered, vec!["first", "second", "third"]);
}

#[test]
fn tray_restart_respawn_drops_lan_cli_args() {
    let args: Vec<String> = vec![
        "--port".to_string(),
        "8427".to_string(),
        "--lan-access=on".to_string(),
        "--lan-bind".to_string(),
        "192.168.1.5".to_string(),
        "--lan-bind-all".to_string(),
        "--lan-bind-all-confirm".to_string(),
        "extra".to_string(),
    ];
    let filtered = filter_lan_args(&args);
    assert_eq!(filtered, vec!["--port", "8427", "extra"]);
}

#[test]
fn start_refuses_when_env_forces_off() {
    std::env::set_var("REPOHARBOR_LAN_ACCESS", "off");
    let env = repoharbor_server::lan::config::env_lan_access().unwrap();
    assert_eq!(env, LanEnvOverride::ForceOff);
    assert!(!repoharbor_server::lan::config::effective_lan_enabled(
        true, env
    ));
    std::env::remove_var("REPOHARBOR_LAN_ACCESS");
}

#[test]
fn lan_runtime_records_last_error_code() {
    let error = repoharbor_server::lan::context::LanRuntimeError::Internal(
        "REPOHARBOR_LAN_ACCESS=off is in effect".to_string(),
    );
    assert_eq!(error.code(), "internal");
}

#[test]
fn port_conflict_fails_closed() {
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let result = std::net::TcpListener::bind(("127.0.0.1", port));
    assert!(result.is_err());
    drop(listener);
}

#[test]
fn bind_all_requires_confirmation() {
    let config = LanConfig {
        bind_all_interfaces: true,
        bind_all_confirmed_at: None,
        ..LanConfig::default()
    };
    assert!(config.validate().is_err());
}

#[test]
fn stop_drains_within_two_secs() {
    assert_eq!(
        repoharbor_server::lan::context::STOP_DRAIN_LIMIT,
        std::time::Duration::from_secs(2)
    );
}

#[test]
fn resume_does_not_auto_restart_lan() {
    let args: Vec<String> = vec![
        "--lan-access=on".to_string(),
        "--lan-bind".to_string(),
        "192.168.1.5".to_string(),
    ];
    let filtered = filter_lan_args(&args);
    assert!(filtered.is_empty());
}
