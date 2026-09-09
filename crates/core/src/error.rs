use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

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
    ApiRateLimit {
        reset_at: Option<DateTime<Utc>>,
    },
    #[error("disk space insufficient: required {required_space} bytes, available {available_space} bytes")]
    DiskSpace {
        required_space: u64,
        available_space: u64,
    },
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

impl SyncError {
    pub fn category(&self) -> &'static str {
        match self {
            Self::Network(_) => "network",
            Self::Auth(_) => "auth",
            Self::NotFound(_) => "not_found",
            Self::GitError(_) => "git_error",
            Self::ApiRateLimit { .. } => "api_rate_limit",
            Self::DiskSpace { .. } => "disk_space",
            Self::Other(_) => "unknown",
        }
    }

    pub fn from_git_stderr(stderr: &str, exit_code: i32) -> Self {
        let lower = stderr.to_lowercase();
        if lower.contains("could not resolve host")
            || lower.contains("connection refused")
            || lower.contains("timeout")
        {
            Self::Network(stderr.to_string())
        } else if lower.contains("401")
            || lower.contains("403")
            || lower.contains("authentication failed")
            || lower.contains("not authorized")
        {
            Self::Auth(stderr.to_string())
        } else if lower.contains("404")
            || lower.contains("not found")
            || lower.contains("repository unavailable")
        {
            Self::NotFound(stderr.to_string())
        } else if lower.contains("rate limit") {
            Self::ApiRateLimit { reset_at: None }
        } else if exit_code != 0 {
            Self::GitError(stderr.to_string())
        } else {
            Self::Other(anyhow::anyhow!("unknown git error: {}", stderr))
        }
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
            required_space: 1000,
            available_space: 500,
        };
        assert_eq!(err.category(), "disk_space");
    }

    #[test]
    fn test_disk_space_display() {
        let err = SyncError::DiskSpace {
            required_space: 1000,
            available_space: 500,
        };
        let msg = err.to_string();
        assert!(msg.contains("1000"));
        assert!(msg.contains("500"));
    }
}
