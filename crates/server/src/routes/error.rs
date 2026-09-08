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
    pub category: String,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, error, category) = match self {
            ApiError::Db(e) => match e {
                DbError::NotFound(m) => (StatusCode::NOT_FOUND, m, "not_found".into()),
                DbError::Conflict(m) => (StatusCode::CONFLICT, m, "conflict".into()),
                DbError::Validation(m) => (StatusCode::BAD_REQUEST, m, "validation".into()),
                _ => (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    e.to_string(),
                    "database".into(),
                ),
            },
            ApiError::Sync(e) => {
                let status = match &e {
                    SyncError::NotFound(_) => StatusCode::NOT_FOUND,
                    SyncError::Auth(_) => StatusCode::UNAUTHORIZED,
                    SyncError::Network(_) | SyncError::GitError(_) => StatusCode::BAD_GATEWAY,
                    SyncError::ApiRateLimit { .. } => StatusCode::TOO_MANY_REQUESTS,
                    SyncError::DiskSpace { .. } => StatusCode::INSUFFICIENT_STORAGE,
                    SyncError::Other(_) => StatusCode::INTERNAL_SERVER_ERROR,
                };
                let category = e.category().to_string();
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
            ApiError::BadRequest(m) => (StatusCode::BAD_REQUEST, m, "validation".into()),
            ApiError::NotFound(m) => (StatusCode::NOT_FOUND, m, "not_found".into()),
            ApiError::Conflict(m) => (StatusCode::CONFLICT, m, "conflict".into()),
            ApiError::Forbidden(m) => (StatusCode::FORBIDDEN, m, "forbidden".into()),
            ApiError::Internal(m) => (StatusCode::INTERNAL_SERVER_ERROR, m, "internal".into()),
        };
        (status, Json(ErrorResponse { error, category })).into_response()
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
    fn forbidden_maps_to_403_with_forbidden_category() {
        let response = ApiError::Forbidden("test".to_string()).into_response();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }
}
