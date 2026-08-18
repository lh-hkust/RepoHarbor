use repoharbor_core::error::{SyncError, SyncException, ExceptionSeverity};

#[test]
fn network_error_category_is_network() {
    let err = SyncError::Network("test".into());
    assert_eq!(err.category(), "network");
}

#[test]
fn auth_error_category_is_auth() {
    let err = SyncError::Auth("bad token".into());
    assert_eq!(err.category(), "auth");
}

#[test]
fn notfound_error_category_is_not_found() {
    let err = SyncError::NotFound("repo missing".into());
    assert_eq!(err.category(), "not_found");
}

#[test]
fn giterror_category_is_git_error() {
    let err = SyncError::GitError("fetch failed".into());
    assert_eq!(err.category(), "git_error");
}

#[test]
fn api_rate_limit_category() {
    let err = SyncError::ApiRateLimit;
    assert_eq!(err.category(), "api_rate_limit");
}

#[test]
fn from_git_stderr_network_patterns() {
    let err = SyncError::from_git_stderr("fatal: could not resolve host github.com", 128);
    assert_eq!(err.category(), "network");

    let err2 = SyncError::from_git_stderr("connection refused", 1);
    assert_eq!(err2.category(), "network");

    let err3 = SyncError::from_git_stderr("operation timeout", 1);
    assert_eq!(err3.category(), "network");
}

#[test]
fn from_git_stderr_auth_patterns() {
    let err = SyncError::from_git_stderr("HTTP 401 Unauthorized", 1);
    assert_eq!(err.category(), "auth");

    let err2 = SyncError::from_git_stderr("403 Forbidden", 1);
    assert_eq!(err2.category(), "auth");

    let err3 = SyncError::from_git_stderr("authentication failed", 1);
    assert_eq!(err3.category(), "auth");

    let err4 = SyncError::from_git_stderr("not authorized", 1);
    assert_eq!(err4.category(), "auth");
}

#[test]
fn from_git_stderr_notfound_patterns() {
    let err = SyncError::from_git_stderr("404 Not Found", 1);
    assert_eq!(err.category(), "not_found");

    let err2 = SyncError::from_git_stderr("repository not found", 1);
    assert_eq!(err2.category(), "not_found");

    let err3 = SyncError::from_git_stderr("repository unavailable", 1);
    assert_eq!(err3.category(), "not_found");
}

#[test]
fn from_git_stderr_rate_limit_pattern() {
    let err = SyncError::from_git_stderr("rate limit exceeded", 1);
    assert_eq!(err.category(), "api_rate_limit");
}

#[test]
fn from_git_stderr_generic_git_error_on_nonzero_exit() {
    let err = SyncError::from_git_stderr("some unknown git failure", 1);
    assert_eq!(err.category(), "git_error");
}

#[test]
fn from_git_stderr_unknown_when_exit_zero() {
    let err = SyncError::from_git_stderr("some unknown message", 0);
    assert_eq!(err.category(), "unknown");
}

#[test]
fn sync_exception_mass_deletion_serializes() {
    let exc = SyncException::MassDeletion {
        deleted_count: 50,
        total_count: 100,
        ratio: 0.5,
        files: vec!["a.txt".into()],
    };
    let json = serde_json::to_string(&exc).unwrap();
    assert!(json.contains("MassDeletion"));
    assert!(json.contains("\"kind\""));
    assert!(json.contains("\"deleted_count\":50"));
}

#[test]
fn exception_severity_variants_exist() {
    let _w = ExceptionSeverity::Warning;
    let _c = ExceptionSeverity::Critical;
}
