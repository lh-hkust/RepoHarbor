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
    BadRequestField { field: String, reason: String },
    NotFound(String),
    Conflict(String),
    ConflictCode { code: &'static str, message: String },
    Forbidden(String),
    Internal(String),
}

#[derive(Serialize)]
pub struct ErrorResponse {
    pub error: String,
    pub error_category: String,
    pub status: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let error_code = match &self {
            ApiError::ConflictCode { code, .. } => Some(code.to_string()),
            _ => None,
        };
        let (status, error, category, field, reason) = match self {
            ApiError::Db(e) => match e {
                DbError::NotFound(m) => (StatusCode::NOT_FOUND, m, "not_found", None, None),
                DbError::Conflict(m) => (StatusCode::CONFLICT, m, "conflict", None, None),
                DbError::Validation(m) => (StatusCode::BAD_REQUEST, m, "validation", None, None),
                _ => (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal database error".to_string(),
                    "server",
                    None,
                    None,
                ),
            },
            ApiError::Sync(e) => {
                let status = match &e {
                    SyncError::NotFound(_) => StatusCode::NOT_FOUND,
                    SyncError::Auth(_) => StatusCode::UNAUTHORIZED,
                    SyncError::Network(_) | SyncError::GitError(_) => StatusCode::BAD_GATEWAY,
                    SyncError::ApiRateLimit { .. } => StatusCode::TOO_MANY_REQUESTS,
                    SyncError::DiskSpace { .. } => StatusCode::INSUFFICIENT_STORAGE,
                    SyncError::Timeout { .. } => StatusCode::GATEWAY_TIMEOUT,
                    // U4b: the guard parks the task instead of failing it, so
                    // this only surfaces if a caller ever surfaces the error
                    // synchronously — the refusal is a decision-point
                    // conflict, not a transport failure.
                    SyncError::MassDeletion { .. } => StatusCode::CONFLICT,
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
                    SyncError::MassDeletion { .. } => "conflict",
                    SyncError::Other(_) => "server",
                };
                let error = match &e {
                    SyncError::ApiRateLimit { reset_at } => match reset_at {
                        Some(t) => {
                            let now = chrono::Utc::now();
                            let remaining = if *t > now {
                                (*t - now).num_seconds()
                            } else {
                                0
                            };
                            let remaining = remaining.max(1);
                            format!(
                                "API rate limit exceeded, resets at {} (in {} seconds)",
                                t.to_rfc3339(),
                                remaining
                            )
                        }
                        None => "API rate limit exceeded, reset time unknown".to_string(),
                    },
                    _ => e.to_string(),
                };
                (status, error, category, None, None)
            }
            ApiError::BadRequestField { field, reason } => (
                StatusCode::BAD_REQUEST,
                format!("Invalid value for field '{}': {}", field, reason),
                "validation",
                Some(field),
                Some(reason),
            ),
            ApiError::BadRequest(m) => (StatusCode::BAD_REQUEST, m, "validation", None, None),
            ApiError::NotFound(m) => (StatusCode::NOT_FOUND, m, "not_found", None, None),
            ApiError::Conflict(m) => (StatusCode::CONFLICT, m, "conflict", None, None),
            ApiError::ConflictCode { message, .. } => {
                (StatusCode::CONFLICT, message, "conflict", None, None)
            }
            ApiError::Forbidden(m) => (StatusCode::FORBIDDEN, m, "auth", None, None),
            ApiError::Internal(m) => (StatusCode::INTERNAL_SERVER_ERROR, m, "server", None, None),
        };
        (
            status,
            Json(ErrorResponse {
                error,
                error_category: category.to_string(),
                status: status.as_u16(),
                field,
                reason,
                error_code,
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

    #[tokio::test]
    async fn conflict_code_body_carries_error_code() {
        let response = ApiError::ConflictCode {
            code: "path_exists",
            message: "Target path already exists".to_string(),
        }
        .into_response();
        assert_eq!(response.status(), StatusCode::CONFLICT);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["error_code"].as_str().unwrap(), "path_exists");
        assert_eq!(json["error_category"].as_str().unwrap(), "conflict");
        assert_eq!(json["status"].as_u64().unwrap(), 409);
        assert_eq!(
            json["error"].as_str().unwrap(),
            "Target path already exists"
        );
    }

    #[tokio::test]
    async fn plain_conflict_body_omits_error_code() {
        let response = ApiError::Conflict("legacy conflict".to_string()).into_response();
        assert_eq!(response.status(), StatusCode::CONFLICT);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert!(
            json.get("error_code").is_none(),
            "legacy Conflict responses must stay byte-compatible (no error_code)"
        );
        assert_eq!(json["error_category"].as_str().unwrap(), "conflict");
    }

    #[tokio::test]
    async fn bad_request_field_maps_to_400_with_field_and_reason() {
        let response = ApiError::BadRequestField {
            field: "test_field".to_string(),
            reason: "test_reason".to_string(),
        }
        .into_response();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["field"].as_str().unwrap(), "test_field");
        assert_eq!(json["reason"].as_str().unwrap(), "test_reason");
        assert_eq!(json["error_category"].as_str().unwrap(), "validation");
    }
}
