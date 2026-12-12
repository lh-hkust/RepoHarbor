use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// Error category recorded on a task parked by the mass-deletion guard, and
/// on preview tasks parked with a `MassDeletion` exception (U4b). Mirrors the
/// `checksum_mismatch` category the conflict-state tasks already filter on.
pub const ERROR_CATEGORY_MASS_DELETION: &str = "mass_deletion";

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    #[error("network error: {0}")]
    Network(String),
    #[error("authentication failed: {0}")]
    Auth(String),
    #[error("repository not found: {0}")]
    NotFound(String),
    #[error("git error: {0}")]
    GitError(String),
    #[error("API rate limit exceeded{}", reset_at.as_ref().map(|t| format!(", resets at {}", t.to_rfc3339())).unwrap_or_default())]
    ApiRateLimit { reset_at: Option<DateTime<Utc>> },
    #[error("disk space insufficient: {required} required, {available} available")]
    DiskSpace { required: String, available: String },
    #[error("sync timeout after {minutes} minutes")]
    Timeout { minutes: u64 },
    /// The mass-deletion guard refused to apply a sync whose pending changes
    /// are dominated by deletions (U4b). Not retryable: the worker parks the
    /// task as `awaiting_confirmation` instead of failing it, and only an
    /// explicitly confirmed run applies the deletion.
    #[error("{message}")]
    MassDeletion { message: String },
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

struct ClassifyRule {
    matches: &'static [&'static str],
    excludes: &'static [&'static str],
    category: SyncError,
}

const CLASSIFY_RULES: &[ClassifyRule] = &[
    ClassifyRule {
        matches: &[
            "could not resolve host",
            "connection refused",
            "connection timeout",
            "operation timeout",
            "connect tunnel failed",
            "failed to connect",
            "ssl certificate",
        ],
        excludes: &["lock timeout", "acquire timeout"],
        category: SyncError::Network(String::new()),
    },
    ClassifyRule {
        matches: &[
            "401",
            "403",
            "authentication failed",
            "not authorized",
            "invalid username or token",
        ],
        excludes: &["rate limit", "secondary rate limit", "x-ratelimit"],
        category: SyncError::Auth(String::new()),
    },
    ClassifyRule {
        matches: &[
            "repository not found",
            "repository unavailable",
            "remote: repository not found",
            "could not find repository",
            "404 not found",
        ],
        excludes: &["branch", "path", "reference"],
        category: SyncError::NotFound(String::new()),
    },
    ClassifyRule {
        matches: &["rate limit", "too many requests", "429"],
        excludes: &[],
        category: SyncError::ApiRateLimit { reset_at: None },
    },
    ClassifyRule {
        matches: &[
            "no space left on device",
            "disk full",
            "insufficient disk space",
            "write error: no space",
        ],
        excludes: &[],
        category: SyncError::DiskSpace {
            required: String::new(),
            available: String::new(),
        },
    },
];

impl SyncError {
    pub fn category(&self) -> &'static str {
        match self {
            Self::Network(_) => "network",
            Self::Auth(_) => "auth",
            Self::NotFound(_) => "not_found",
            Self::GitError(_) => "git_error",
            Self::ApiRateLimit { .. } => "api_rate_limit",
            Self::DiskSpace { .. } => "disk_space",
            Self::Timeout { .. } => "timeout",
            Self::MassDeletion { .. } => ERROR_CATEGORY_MASS_DELETION,
            Self::Other(_) => "unknown",
        }
    }

    pub fn from_git_stderr(stderr: &str, exit_code: i32) -> Self {
        let lower = stderr.to_lowercase();

        for rule in CLASSIFY_RULES {
            let matched = rule.matches.iter().any(|p| lower.contains(p));
            if !matched {
                continue;
            }
            let excluded = rule.excludes.iter().any(|p| lower.contains(p));
            if excluded {
                continue;
            }
            return Self::clone_with_message(&rule.category, stderr);
        }

        if exit_code != 0 {
            Self::GitError(stderr.to_string())
        } else {
            Self::Other(anyhow::anyhow!("unknown git error: {}", stderr))
        }
    }

    fn clone_with_message(template: &Self, msg: &str) -> Self {
        match template {
            Self::Network(_) => Self::Network(msg.to_string()),
            Self::Auth(_) => Self::Auth(msg.to_string()),
            Self::NotFound(_) => Self::NotFound(msg.to_string()),
            Self::ApiRateLimit { reset_at } => Self::ApiRateLimit {
                reset_at: *reset_at,
            },
            Self::DiskSpace {
                required,
                available,
            } => Self::DiskSpace {
                required: required.clone(),
                available: available.clone(),
            },
            Self::GitError(_) => Self::GitError(msg.to_string()),
            Self::Timeout { minutes } => Self::Timeout { minutes: *minutes },
            // The guard's message is built, never classified from stderr.
            Self::MassDeletion { .. } => Self::MassDeletion {
                message: msg.to_string(),
            },
            Self::Other(_) => Self::Other(anyhow::anyhow!("{}", msg)),
        }
    }
}

pub fn format_bytes(bytes: u64) -> String {
    const UNITS: &[&str] = &["B", "KB", "MB", "GB", "TB"];
    if bytes == 0 {
        return "0 B".to_string();
    }
    let mut size = bytes as f64;
    let mut unit_idx = 0;
    while size >= 1024.0 && unit_idx < UNITS.len() - 1 {
        size /= 1024.0;
        unit_idx += 1;
    }
    if size.fract() == 0.0 {
        format!("{:.0} {}", size, UNITS[unit_idx])
    } else {
        format!("{:.2} {}", size, UNITS[unit_idx])
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind")]
pub enum SyncException {
    MassDeletion {
        deleted_count: usize,
        total_count: usize,
        ratio: f64,
        files: Vec<String>,
    },
    LicenseTypeChange {
        old_type: String,
        new_type: String,
        file: String,
        severity: ExceptionSeverity,
    },
    SourceUnavailable {
        category: String,
        message: String,
    },
    SettingsParse {
        field: String,
        message: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ExceptionSeverity {
    Warning,
    Critical,
}

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("database error: {0}")]
    Sqlx(#[from] sqlx::Error),
    #[error("migration error: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("orm error: {0}")]
    SeaOrm(#[from] sea_orm::DbErr),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("conflict: {0}")]
    Conflict(String),
    #[error("validation error: {0}")]
    Validation(String),
}

impl From<DbError> for SyncError {
    fn from(e: DbError) -> Self {
        Self::Other(anyhow::anyhow!("database error: {}", e))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_disk_space_category() {
        let err = SyncError::DiskSpace {
            required: "1.00 KB".to_string(),
            available: "500 B".to_string(),
        };
        assert_eq!(err.category(), "disk_space");
    }

    #[test]
    fn test_timeout_category() {
        let err = SyncError::Timeout { minutes: 30 };
        assert_eq!(err.category(), "timeout");
    }

    #[test]
    fn test_mass_deletion_category() {
        let err = SyncError::MassDeletion {
            message: "mass deletion warning: 8 of 8 pending changes".to_string(),
        };
        assert_eq!(err.category(), ERROR_CATEGORY_MASS_DELETION);
        assert_eq!(err.category(), "mass_deletion");
    }

    #[test]
    fn test_mass_deletion_display_is_the_message() {
        let err = SyncError::MassDeletion {
            message: "mass deletion warning: 8 of 8 pending changes (100%)".to_string(),
        };
        assert_eq!(
            err.to_string(),
            "mass deletion warning: 8 of 8 pending changes (100%)"
        );
    }

    #[test]
    fn test_disk_space_display() {
        let err = SyncError::DiskSpace {
            required: "1.00 KB".to_string(),
            available: "500 B".to_string(),
        };
        let msg = err.to_string();
        assert!(msg.contains("1.00 KB"));
        assert!(msg.contains("500 B"));
    }

    #[test]
    fn test_format_bytes_zero() {
        assert_eq!(format_bytes(0), "0 B");
    }

    #[test]
    fn test_format_bytes_bytes() {
        assert_eq!(format_bytes(500), "500 B");
    }

    #[test]
    fn test_format_bytes_mb() {
        assert_eq!(format_bytes(1048576), "1 MB");
    }

    #[test]
    fn test_format_bytes_gb() {
        assert_eq!(format_bytes(1073741824), "1 GB");
    }

    #[test]
    fn test_classify_network_dns() {
        let err = SyncError::from_git_stderr("fatal: could not resolve host github.com", 1);
        assert_eq!(err.category(), "network");
    }

    #[test]
    fn test_classify_network_ssl() {
        let err = SyncError::from_git_stderr("SSL certificate problem", 1);
        assert_eq!(err.category(), "network");
    }

    #[test]
    fn test_classify_network_excludes_lock_timeout() {
        let err = SyncError::from_git_stderr("the lock timeout", 1);
        assert_ne!(err.category(), "network");
        assert_eq!(err.category(), "git_error");
    }

    #[test]
    fn test_classify_auth_401() {
        let err = SyncError::from_git_stderr("401 Unauthorized", 1);
        assert_eq!(err.category(), "auth");
    }

    #[test]
    fn test_classify_auth_403_excludes_rate_limit() {
        let err = SyncError::from_git_stderr("403 rate limit exceeded", 1);
        assert_eq!(err.category(), "api_rate_limit");
    }

    #[test]
    fn test_classify_not_found_repository() {
        let err = SyncError::from_git_stderr("repository not found", 1);
        assert_eq!(err.category(), "not_found");
    }

    #[test]
    fn test_classify_not_found_excludes_branch() {
        let err = SyncError::from_git_stderr("branch 'foo' not found", 1);
        assert_ne!(err.category(), "not_found");
        assert_eq!(err.category(), "git_error");
    }

    #[test]
    fn test_classify_rate_limit_429() {
        let err = SyncError::from_git_stderr("429 Too Many Requests", 1);
        assert_eq!(err.category(), "api_rate_limit");
    }

    #[test]
    fn test_classify_disk_space() {
        let err = SyncError::from_git_stderr("fatal: no space left on device", 1);
        assert_eq!(err.category(), "disk_space");
    }

    #[test]
    fn test_classify_disk_space_full() {
        let err = SyncError::from_git_stderr("write error: disk full", 1);
        assert_eq!(err.category(), "disk_space");
    }

    #[test]
    fn test_classify_git_error_nonzero_exit() {
        let err = SyncError::from_git_stderr("merge conflict", 1);
        assert_eq!(err.category(), "git_error");
    }

    #[test]
    fn test_classify_unknown_zero_exit() {
        let err = SyncError::from_git_stderr("unknown output", 0);
        assert_eq!(err.category(), "unknown");
    }

    #[test]
    fn test_classify_case_insensitive() {
        let err = SyncError::from_git_stderr("COULD NOT RESOLVE HOST", 1);
        assert_eq!(err.category(), "network");
    }

    #[test]
    fn test_classify_priority_network_over_404() {
        let err = SyncError::from_git_stderr("could not resolve host and 404", 1);
        assert_eq!(err.category(), "network");
    }

    #[test]
    fn test_classify_empty_stderr_nonzero_exit() {
        let err = SyncError::from_git_stderr("", 1);
        assert_eq!(err.category(), "git_error");
    }

    #[test]
    fn test_classify_empty_stderr_zero_exit() {
        let err = SyncError::from_git_stderr("", 0);
        assert_eq!(err.category(), "unknown");
    }

    #[test]
    fn test_classify_403_secondary_rate_limit() {
        let err = SyncError::from_git_stderr("403 secondary rate limit", 1);
        assert_eq!(err.category(), "api_rate_limit");
    }
}
