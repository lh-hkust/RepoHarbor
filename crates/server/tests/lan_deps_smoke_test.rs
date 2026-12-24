//! Smoke tests for the direct LAN access dependencies.
//!
//! The workspace enables no rustls crypto provider on its own, so these tests
//! prove that the explicitly declared `ring` provider is usable on the current
//! toolchain. No certificate is generated and no listener is started.

use std::sync::Once;

use rustls::crypto::{ring, CryptoProvider};
use rustls::ServerConfig;

/// Builds the ring-backed crypto provider.
///
/// `ring::default_provider` is deprecated since rustls 0.23.48 because ring has
/// no post-quantum algorithms, and it is the only public constructor of that
/// provider. LAN access deliberately keeps ring to avoid `aws-lc-sys`, so the
/// deprecation is accepted for this one call.
#[allow(deprecated)]
fn ring_provider() -> CryptoProvider {
    ring::default_provider()
}

/// `CryptoProvider::install_default` is a per-process singleton that only
/// succeeds once, so the whole test binary installs it exactly one time.
fn install_ring_provider_once() {
    static INSTALL: Once = Once::new();

    INSTALL.call_once(|| {
        ring_provider()
            .install_default()
            .expect("ring crypto provider must install as the process default");
    });
}

#[test]
fn ring_provider_is_installable() {
    install_ring_provider_once();

    let provider = CryptoProvider::get_default()
        .expect("a default crypto provider must be installed after install_default");

    let installed_suites: Vec<_> = provider.cipher_suites.iter().map(|s| s.suite()).collect();
    let ring_suites: Vec<_> = ring_provider()
        .cipher_suites
        .iter()
        .map(|s| s.suite())
        .collect();
    assert_eq!(installed_suites, ring_suites);
}

#[test]
fn rustls_server_config_builds() {
    let provider = std::sync::Arc::new(ring_provider());

    let config_builder = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("ring provider must support the safe default protocol versions");

    // Reaching this builder state proves the configuration gets to the step
    // that requires a certificate (`with_single_cert`), which is not exercised.
    let _wants_server_cert = config_builder.with_no_client_auth();
}
