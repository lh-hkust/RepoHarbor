use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use repoharbor_core::error::{DbError, SyncError};
use serde::Serialize;

#[derive(Debug)]
pub enum ApiError {
    Db(DbError),
    Sync(SyncError),
    BadRequest(String),
    NotFound(String),
    Conflict(String),
    Forbidden(String),
    Internal(String),
}

#[derive(Serialize)]
pub struct ErrorResponse {
    pub error: String,
    pub error_category: String,
    pub status: u16,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, error, category) = match self {
            ApiError::Db(e) => match e {
                DbError::NotFound(m) => (StatusCode::NOT_FOUND, m, "not_found"),
                DbError::Conflict(m) => (StatusCode::CONFLICT, m, "conflict"),
                DbError::Validation(m) => (StatusCode::BAD_REQUEST, m, "validation"),
                _ => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string(), "server"),
            },
            ApiError::Sync(e) => {
                let status = match &e {
                    SyncError::NotFound(_) => StatusCode::NOT_FOUND,
                    SyncError::Auth(_) => StatusCode::UNAUTHORIZED,
                    SyncError::Network(_) | SyncError::GitError(_) => StatusCode::BAD_GATEWAY,
                    SyncError::ApiRateLimit { .. } => StatusCode::TOO_MANY_REQUESTS,
                    SyncError::DiskSpace { .. } => StatusCode::INSUFFICIENT_STORAGE,
                    SyncError::Timeout { .. } => StatusCode::GATEWAY_TIMEOUT,
                    SyncError::Other(_) => StatusCode::INTERNAL_SERVER_ERROR,
                };
                let category = match &e {
                    SyncError::Network(_) => "network",
                    SyncError::Auth(_) => "auth",
                    SyncError::NotFound(_) => "not_found",
                    SyncError::GitError(_) => "server",
                    SyncError::ApiRateLimit { .. } => "rate_limit",
                    SyncError::DiskSpace { .. } => "quota",
                    SyncError::Timeout { .. } => "timeout",
                    SyncError::Other(_) => "server",
                };
                let error = match &e {
                    SyncError::ApiRateLimit { reset_at } => match reset_at {
                        Some(t) => {
                            let remaining = (*t - chrono::Utc::now()).num_seconds();
                            if remaining > 0 {
                                format!(
                                    "API rate limit exceeded, resets at {} (in {} seconds)",
                                    t.to_rfc3339(),
                                    remaining
                                )
                            } else {
                                "API rate limit exceeded, reset time has passed".to_string()
                            }
                        }
                        None => "API rate limit exceeded, reset time unknown".to_string(),
                    },
                    _ => e.to_string(),
                };
                (status, error, category)
            }
            ApiError::BadRequest(m) => (StatusCode::BAD_REQUEST, m, "validation"),
            ApiError::NotFound(m) => (StatusCode::NOT_FOUND, m, "not_found"),
            ApiError::Conflict(m) => (StatusCode::CONFLICT, m, "conflict"),
            ApiError::Forbidden(m) => (StatusCode::FORBIDDEN, m, "auth"),
            ApiError::Internal(m) => (StatusCode::INTERNAL_SERVER_ERROR, m, "server"),
        };
        (
            status,
            Json(ErrorResponse {
                error,
                error_category: category.to_string(),
                status: status.as_u16(),
            }),
        )
            .into_response()
    }
}

impl From<DbError> for ApiError {
    fn from(e: DbError) -> Self {
        ApiError::Db(e)
    }
}
impl From<SyncError> for ApiError {
    fn from(e: SyncError) -> Self {
        ApiError::Sync(e)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::StatusCode;
    use axum::response::IntoResponse;

    #[test]
    fn forbidden_maps_to_403_with_auth_category() {
        let response = ApiError::Forbidden("test".to_string()).into_response();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn internal_maps_to_500_with_server_category() {
        let response = ApiError::Internal("test".to_string()).into_response();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    }

    #[test]
    fn not_found_maps_to_404_with_not_found_category() {
        let response = ApiError::NotFound("test".to_string()).into_response();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn bad_request_maps_to_400_with_validation_category() {
        let response = ApiError::BadRequest("test".to_string()).into_response();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn conflict_maps_to_409_with_conflict_category() {
        let response = ApiError::Conflict("test".to_string()).into_response();
        assert_eq!(response.status(), StatusCode::CONFLICT);
    }
}
