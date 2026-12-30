use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use repoharbor_core::db::repository::collection::{MAX_BATCH_REPOS, MAX_COLLECTION_DEPTH};
use repoharbor_core::error::{DbError, SyncError};
use serde::Serialize;

#[derive(Debug)]
pub enum ApiError {
    Db(DbError),
    Sync(SyncError),
    BadRequest(String),
    BadRequestField {
        field: String,
        reason: String,
    },
    NotFound(String),
    Conflict(String),
    ConflictCode {
        code: &'static str,
        message: String,
    },
    /// A failure that is named by a machine-readable `error_code` although
    /// it is not a conflict: the account routes use it for the platform's
    /// refusals. The code and the category are the contract of the route.
    Coded {
        status: StatusCode,
        code: &'static str,
        category: &'static str,
        message: String,
    },
    Forbidden(String),
    Internal(String),
}

impl ApiError {
    /// 404 `collection_not_found` — the fleet named by the path does not
    /// exist (design §4.4).
    pub fn collection_not_found(id: &str) -> Self {
        ApiError::Coded {
            status: StatusCode::NOT_FOUND,
            code: "collection_not_found",
            category: "not_found",
            message: format!("Collection {id} not found"),
        }
    }

    /// 404 `collection_parent_not_found` — a create or move names a parent
    /// fleet that does not exist.
    pub fn collection_parent_not_found(id: &str) -> Self {
        ApiError::Coded {
            status: StatusCode::NOT_FOUND,
            code: "collection_parent_not_found",
            category: "not_found",
            message: format!("Parent collection {id} not found"),
        }
    }

    /// 404 `repo_not_found` — a batch membership change names a repository
    /// that does not exist; the whole batch is refused.
    pub fn repo_not_found(id: &str) -> Self {
        ApiError::Coded {
            status: StatusCode::NOT_FOUND,
            code: "repo_not_found",
            category: "not_found",
            message: format!("Repository {id} not found"),
        }
    }

    /// 409 `collection_name_conflict` — a case-insensitive sibling name
    /// clash (INV-RC-4).
    pub fn collection_name_conflict(name: &str) -> Self {
        ApiError::ConflictCode {
            code: "collection_name_conflict",
            message: format!("Collection name \"{name}\" already exists at this level"),
        }
    }

    /// 400 `collection_cycle` — the requested parent is the fleet itself or
    /// one of its descendants.
    pub fn collection_cycle() -> Self {
        ApiError::Coded {
            status: StatusCode::BAD_REQUEST,
            code: "collection_cycle",
            category: "validation",
            message: "The new parent would create a cycle in the collection tree".to_string(),
        }
    }

    /// 400 `collection_depth_exceeded` — the move would push the tree past
    /// the depth limit (INV-RC-4).
    pub fn collection_depth_exceeded() -> Self {
        ApiError::Coded {
            status: StatusCode::BAD_REQUEST,
            code: "collection_depth_exceeded",
            category: "validation",
            message: format!(
                "Collection depth would exceed the maximum of {MAX_COLLECTION_DEPTH} levels"
            ),
        }
    }

    /// 400 `collection_batch_limit` — a batch membership change names more
    /// repositories than the limit allows (design §3.2).
    pub fn collection_batch_limit() -> Self {
        ApiError::Coded {
            status: StatusCode::BAD_REQUEST,
            code: "collection_batch_limit",
            category: "validation",
            message: format!(
                "A batch membership change accepts at most {MAX_BATCH_REPOS} repository ids"
            ),
        }
    }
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
            ApiError::ConflictCode { code, .. } | ApiError::Coded { code, .. } => {
                Some(code.to_string())
            }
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
            ApiError::Coded {
                status,
                message,
                category,
                ..
            } => (status, message, category, None, None),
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

    async fn body_of(error: ApiError) -> (StatusCode, serde_json::Value) {
        let response = error.into_response();
        let status = response.status();
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (status, serde_json::from_slice(&body).unwrap())
    }

    #[tokio::test]
    async fn coded_carries_its_code_and_category() {
        let (status, json) = body_of(ApiError::Coded {
            status: StatusCode::UNAUTHORIZED,
            code: "account_invalid_token",
            category: "auth",
            message: "The platform rejected the access token".to_string(),
        })
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        assert_eq!(
            json["error_code"].as_str().unwrap(),
            "account_invalid_token"
        );
        assert_eq!(json["error_category"].as_str().unwrap(), "auth");
        assert_eq!(json["status"].as_u64().unwrap(), 401);
        assert_eq!(
            json["error"].as_str().unwrap(),
            "The platform rejected the access token"
        );
        // A coded error names neither a field nor a reason.
        assert!(json.get("field").is_none());
        assert!(json.get("reason").is_none());
    }

    #[tokio::test]
    async fn coded_keeps_the_status_it_was_given() {
        let cases = [
            (
                StatusCode::BAD_REQUEST,
                "validation",
                "account_platform_unsupported",
            ),
            (
                StatusCode::FORBIDDEN,
                "auth",
                "account_insufficient_permissions",
            ),
            (
                StatusCode::TOO_MANY_REQUESTS,
                "rate_limit",
                "account_rate_limited",
            ),
            (
                StatusCode::BAD_GATEWAY,
                "network",
                "account_upstream_unavailable",
            ),
            (StatusCode::BAD_GATEWAY, "timeout", "account_timeout"),
            (
                StatusCode::BAD_GATEWAY,
                "server",
                "account_unexpected_response",
            ),
        ];
        for (status, category, code) in cases {
            let (actual, json) = body_of(ApiError::Coded {
                status,
                code,
                category,
                message: "message".to_string(),
            })
            .await;
            assert_eq!(actual, status);
            assert_eq!(json["status"].as_u64().unwrap(), u64::from(status.as_u16()));
            assert_eq!(json["error_category"].as_str().unwrap(), category);
            assert_eq!(json["error_code"].as_str().unwrap(), code);
        }
    }

    #[tokio::test]
    async fn collection_error_constructors_carry_their_codes() {
        // The seven collection codes of design §4.4: status, category and
        // error_code of each constructor, in the order the table lists them.
        let cases = [
            (
                ApiError::collection_not_found("c-1"),
                StatusCode::NOT_FOUND,
                "not_found",
                "collection_not_found",
            ),
            (
                ApiError::collection_parent_not_found("c-2"),
                StatusCode::NOT_FOUND,
                "not_found",
                "collection_parent_not_found",
            ),
            (
                ApiError::repo_not_found("r-1"),
                StatusCode::NOT_FOUND,
                "not_found",
                "repo_not_found",
            ),
            (
                ApiError::collection_name_conflict("Firmware"),
                StatusCode::CONFLICT,
                "conflict",
                "collection_name_conflict",
            ),
            (
                ApiError::collection_cycle(),
                StatusCode::BAD_REQUEST,
                "validation",
                "collection_cycle",
            ),
            (
                ApiError::collection_depth_exceeded(),
                StatusCode::BAD_REQUEST,
                "validation",
                "collection_depth_exceeded",
            ),
            (
                ApiError::collection_batch_limit(),
                StatusCode::BAD_REQUEST,
                "validation",
                "collection_batch_limit",
            ),
        ];
        for (error, status, category, code) in cases {
            let (actual, json) = body_of(error).await;
            assert_eq!(actual, status, "status of {code}");
            assert_eq!(json["status"].as_u64().unwrap(), u64::from(status.as_u16()));
            assert_eq!(
                json["error_category"].as_str().unwrap(),
                category,
                "category of {code}"
            );
            assert_eq!(json["error_code"].as_str().unwrap(), code, "code of {code}");
            assert!(
                !json["error"].as_str().unwrap().is_empty(),
                "message of {code} must not be empty"
            );
        }
    }

    #[tokio::test]
    async fn collection_error_messages_name_their_entity() {
        let (_, json) = body_of(ApiError::collection_not_found("c-404")).await;
        assert!(json["error"].as_str().unwrap().contains("c-404"));

        let (_, json) = body_of(ApiError::collection_parent_not_found("c-parent")).await;
        assert!(json["error"].as_str().unwrap().contains("c-parent"));

        let (_, json) = body_of(ApiError::repo_not_found("r-9")).await;
        assert!(json["error"].as_str().unwrap().contains("r-9"));

        let (_, json) = body_of(ApiError::collection_name_conflict("Firmware")).await;
        assert!(json["error"].as_str().unwrap().contains("Firmware"));
    }

    #[tokio::test]
    async fn existing_errors_keep_their_bytes() {
        // The fields in their declared order, without `field` and `reason`
        // when there are none and without `error_code` for the variants that
        // never carried one.
        let cases = [
            (
                ApiError::NotFound("gone".to_string()),
                r#"{"error":"gone","error_category":"not_found","status":404}"#,
            ),
            (
                ApiError::BadRequest("invalid".to_string()),
                r#"{"error":"invalid","error_category":"validation","status":400}"#,
            ),
            (
                ApiError::Conflict("dup".to_string()),
                r#"{"error":"dup","error_category":"conflict","status":409}"#,
            ),
            (
                ApiError::Forbidden("no".to_string()),
                r#"{"error":"no","error_category":"auth","status":403}"#,
            ),
            (
                ApiError::Internal("boom".to_string()),
                r#"{"error":"boom","error_category":"server","status":500}"#,
            ),
            (
                ApiError::Db(DbError::Validation("bad".to_string())),
                r#"{"error":"bad","error_category":"validation","status":400}"#,
            ),
            (
                ApiError::Db(DbError::Conflict("dup".to_string())),
                r#"{"error":"dup","error_category":"conflict","status":409}"#,
            ),
            (
                ApiError::BadRequestField {
                    field: "name".to_string(),
                    reason: "required".to_string(),
                },
                r#"{"error":"Invalid value for field 'name': required","error_category":"validation","status":400,"field":"name","reason":"required"}"#,
            ),
            (
                ApiError::ConflictCode {
                    code: "path_conflict",
                    message: "Path conflict detected".to_string(),
                },
                r#"{"error":"Path conflict detected","error_category":"conflict","status":409,"error_code":"path_conflict"}"#,
            ),
        ];
        for (error, expected) in cases {
            let response = error.into_response();
            let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            assert_eq!(
                std::str::from_utf8(&body).unwrap(),
                expected,
                "the body of {expected} changed"
            );
        }
    }
}
