//! Source-level invariant: the `main` literal must not be used as a branch
//! fallback in the item/dock creation routes.
//!
//! `crates/core/src/config.rs` still uses `"main"` for legacy import parsing
//! and is intentionally whitelisted here — its parsing behavior is out of
//! scope for this change.

mod common;

#[test]
fn items_route_has_no_main_fallback() {
    let source = std::fs::read_to_string("src/routes/items.rs").expect("failed to read items.rs");
    assert!(
        !source.contains("unwrap_or_else(|| \"main\""),
        "items.rs must not fall back to \"main\"; use the repository default_branch or return 400"
    );
}

#[test]
fn docks_route_has_no_main_fallback() {
    let source = std::fs::read_to_string("src/routes/docks.rs").expect("failed to read docks.rs");
    assert!(
        !source.contains("_ => \"main\".to_string()"),
        "docks.rs must not fall back to \"main\"; use the repository default_branch or return 400"
    );
    assert!(
        !source.contains("unwrap_or_else(|| \"main\""),
        "docks.rs must not fall back to \"main\"; use the repository default_branch or return 400"
    );
}

#[test]
fn config_rs_is_whitelisted_for_legacy_main() {
    // config.rs retains the legacy import-parsing fallback and is out of
    // scope. This test documents the whitelist and fails loudly if the file
    // is ever moved or removed.
    let source =
        std::fs::read_to_string("../core/src/config.rs").expect("failed to read config.rs");
    assert!(
        source.contains("unwrap_or(\"main\")"),
        "config.rs legacy import fallback should still be present"
    );
}
