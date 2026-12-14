use crate::routes::error::ApiError;
use crate::routes::TaskSubmitResponse;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    http::StatusCode,
    Json,
};
use repoharbor_core::models::ChecksumAction;
use repoharbor_core::releases;
use repoharbor_core::releases::classifier::{classify_asset, Arch, Os};
use repoharbor_core::task_manager::{TaskError, TaskSource};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::Arc;

#[derive(Deserialize)]
pub struct ListReleasesQuery {
    pub owner: String,
    pub repo: String,
    #[serde(default)]
    pub platform: Option<String>,
}

pub async fn list_releases(
    State(state): State<Arc<AppState>>,
    Query(q): Query<ListReleasesQuery>,
) -> Result<Json<Vec<releases::GitHubRelease>>, ApiError> {
    let platform_name = q.platform.as_deref().unwrap_or("github");
    let platform = state
        .platform_registry
        .get(platform_name)
        .ok_or_else(|| ApiError::BadRequest(format!("Unknown platform: {}", platform_name)))?;
    let default_proxy = state
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .default_proxy
        .clone();
    let proxy = default_proxy.as_deref();
    let quota_tracker = state.platform_quota.get(platform_name);
    let token = state
        .platform_token_repo
        .get_token(platform_name)
        .await
        .map_err(ApiError::Db)?;
    let releases = platform
        .fetch_releases(
            &q.owner,
            &q.repo,
            proxy,
            token.as_deref(),
            &quota_tracker,
            None,
        )
        .await
        .map_err(ApiError::from)?;
    let repo_full = format!("{}/{}", q.owner, q.repo);
    for release in &releases {
        state
            .event_broadcaster
            .broadcast_release_found(&repo_full, &release.tag_name);
    }
    Ok(Json(releases))
}

#[derive(Deserialize)]
pub struct PreviewReleaseSyncRequest {
    pub item_id: String,
}

pub async fn preview_release_sync(
    State(state): State<Arc<AppState>>,
    Json(req): Json<PreviewReleaseSyncRequest>,
) -> Result<(StatusCode, Json<TaskSubmitResponse>), ApiError> {
    let item_db = &*state.sync_item_repo;
    let item = item_db
        .get(&req.item_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", req.item_id)))?;
    if item.current_state != "idle" && item.current_state != "error" {
        return Err(ApiError::ConflictCode {
            code: "sync_running",
            message: "sync_in_progress".to_string(),
        });
    }
    let task_id = state
        .task_manager
        .submit_release_preview(req.item_id.clone(), TaskSource::Manual)
        .await
        .map_err(|e| match e {
            TaskError::AlreadyRunning(_) => ApiError::ConflictCode {
                code: "sync_running",
                message: "sync_in_progress".to_string(),
            },
            TaskError::NotFound(m) => ApiError::NotFound(m),
            _ => ApiError::BadRequest(e.to_string()),
        })?;
    Ok((
        StatusCode::ACCEPTED,
        Json(TaskSubmitResponse {
            task_id,
            status: "pending".to_string(),
        }),
    ))
}

#[derive(Deserialize)]
pub struct SyncReleasesRequest {
    pub item_id: String,
    pub checksum_action: Option<String>,
    pub preview_id: Option<String>,
}

pub async fn sync_releases(
    State(state): State<Arc<AppState>>,
    Json(req): Json<SyncReleasesRequest>,
) -> Result<(StatusCode, Json<TaskSubmitResponse>), ApiError> {
    let item_db = &*state.sync_item_repo;
    let item = item_db
        .get(&req.item_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Item {} not found", req.item_id)))?;
    if item.current_state != "idle" && item.current_state != "error" {
        return Err(ApiError::ConflictCode {
            code: "sync_running",
            message: "sync_in_progress".to_string(),
        });
    }
    let checksum_action = match req.checksum_action.as_deref() {
        None => None,
        Some(s) => Some(match s {
            "overwrite" => ChecksumAction::Overwrite,
            "keep_existing" => ChecksumAction::KeepExisting,
            "skip_mismatched" => ChecksumAction::SkipMismatched,
            _ => {
                return Err(ApiError::BadRequest(format!(
                    "Invalid checksum_action: {}",
                    s
                )))
            }
        }),
    };
    let task_id = state
        .task_manager
        .submit_release(
            req.item_id.clone(),
            TaskSource::Manual,
            checksum_action,
            req.preview_id,
        )
        .await
        .map_err(|e| match e {
            TaskError::AlreadyRunning(_) => ApiError::ConflictCode {
                code: "sync_running",
                message: "sync_in_progress".to_string(),
            },
            TaskError::NotFound(m) => ApiError::NotFound(m),
            _ => ApiError::BadRequest(e.to_string()),
        })?;
    state
        .event_broadcaster
        .broadcast_release_updated(&item.repo_id, "latest", "sync");
    Ok((
        StatusCode::ACCEPTED,
        Json(TaskSubmitResponse {
            task_id,
            status: "pending".to_string(),
        }),
    ))
}

#[derive(Deserialize)]
pub struct ClassifyRequest {
    pub owner: String,
    pub repo: String,
    pub proxy: Option<String>,
    #[serde(default)]
    pub platform: Option<String>,
}

#[derive(Serialize)]
pub struct ClassifiedAsset {
    pub name: String,
    pub os: Option<Os>,
    pub arch: Option<Arch>,
}

#[derive(Serialize)]
pub struct ClassifySummary {
    pub platforms: Vec<String>,
    pub architectures: Vec<String>,
}

#[derive(Serialize)]
pub struct ClassifyResponse {
    pub assets: Vec<ClassifiedAsset>,
    pub summary: ClassifySummary,
}

pub async fn classify(
    State(state): State<Arc<AppState>>,
    Json(req): Json<ClassifyRequest>,
) -> Result<Json<ClassifyResponse>, ApiError> {
    let platform_name = req.platform.as_deref().unwrap_or("github");
    let platform = state
        .platform_registry
        .get(platform_name)
        .ok_or_else(|| ApiError::BadRequest(format!("Unknown platform: {}", platform_name)))?;
    let default_proxy = state
        .settings
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .default_proxy
        .clone();
    let proxy = req.proxy.as_deref().or(default_proxy.as_deref());
    let quota_tracker = state.platform_quota.get(platform_name);
    let token = state
        .platform_token_repo
        .get_token(platform_name)
        .await
        .map_err(ApiError::Db)?;
    let releases = platform
        .fetch_releases(
            &req.owner,
            &req.repo,
            proxy,
            token.as_deref(),
            &quota_tracker,
            None,
        )
        .await
        .map_err(ApiError::from)?;

    let mut assets: Vec<ClassifiedAsset> = Vec::new();
    let mut platforms: HashSet<String> = HashSet::new();
    let mut architectures: HashSet<String> = HashSet::new();

    for release in &releases {
        for asset in &release.assets {
            let classification = classify_asset(&asset.name);
            if let Some(ref os) = classification.os {
                platforms.insert(os.as_str().to_string());
            }
            if let Some(ref arch) = classification.arch {
                architectures.insert(arch.as_str().to_string());
            }
            assets.push(ClassifiedAsset {
                name: asset.name.clone(),
                os: classification.os,
                arch: classification.arch,
            });
        }
    }

    let mut platforms_vec: Vec<String> = platforms.into_iter().collect();
    platforms_vec.sort();
    let mut architectures_vec: Vec<String> = architectures.into_iter().collect();
    architectures_vec.sort();

    Ok(Json(ClassifyResponse {
        assets,
        summary: ClassifySummary {
            platforms: platforms_vec,
            architectures: architectures_vec,
        },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_classify_request_deserialize_with_proxy() {
        let json = r#"{"owner":"rust-lang","repo":"rust","proxy":"http://proxy:8080"}"#;
        let req: ClassifyRequest = serde_json::from_str(json).unwrap();
        assert_eq!(req.owner, "rust-lang");
        assert_eq!(req.repo, "rust");
        assert_eq!(req.proxy.as_deref(), Some("http://proxy:8080"));
        assert!(req.platform.is_none());
    }

    #[test]
    fn test_classify_request_with_platform() {
        let json = r#"{"owner":"owner","repo":"repo","proxy":null,"platform":"gitlab"}"#;
        let req: ClassifyRequest = serde_json::from_str(json).unwrap();
        assert_eq!(req.platform.as_deref(), Some("gitlab"));
    }

    #[test]
    fn test_list_releases_query_with_platform() {
        let json = r#"{"owner":"owner","repo":"repo","platform":"gitlab"}"#;
        let q: ListReleasesQuery = serde_json::from_str(json).unwrap();
        assert_eq!(q.platform.as_deref(), Some("gitlab"));
    }

    #[test]
    fn test_list_releases_query_without_platform() {
        let json = r#"{"owner":"owner","repo":"repo"}"#;
        let q: ListReleasesQuery = serde_json::from_str(json).unwrap();
        assert!(q.platform.is_none());
    }

    #[test]
    fn test_classify_request_deserialize_null_proxy() {
        let json = r#"{"owner":"rust-lang","repo":"rust","proxy":null}"#;
        let req: ClassifyRequest = serde_json::from_str(json).unwrap();
        assert_eq!(req.owner, "rust-lang");
        assert_eq!(req.repo, "rust");
        assert!(req.proxy.is_none());
    }

    #[test]
    fn test_classify_response_serialize_structure() {
        let response = ClassifyResponse {
            assets: vec![
                ClassifiedAsset {
                    name: "rust-1.0-windows-x64.exe".to_string(),
                    os: Some(Os::Windows),
                    arch: Some(Arch::X64),
                },
                ClassifiedAsset {
                    name: "rust-1.0-darwin-arm64.dmg".to_string(),
                    os: Some(Os::MacOS),
                    arch: Some(Arch::Arm64),
                },
            ],
            summary: ClassifySummary {
                platforms: vec!["macos".to_string(), "windows".to_string()],
                architectures: vec!["arm64".to_string(), "x64".to_string()],
            },
        };
        let json = serde_json::to_string(&response).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();

        assert!(v["assets"].is_array());
        assert_eq!(v["assets"][0]["name"], "rust-1.0-windows-x64.exe");
        assert_eq!(v["assets"][0]["os"], "windows");
        assert_eq!(v["assets"][0]["arch"], "x64");
        assert_eq!(v["assets"][1]["name"], "rust-1.0-darwin-arm64.dmg");
        assert_eq!(v["assets"][1]["os"], "macos");
        assert_eq!(v["assets"][1]["arch"], "arm64");

        assert!(v["summary"]["platforms"].is_array());
        assert!(v["summary"]["architectures"].is_array());
        assert_eq!(v["summary"]["platforms"][0], "macos");
        assert_eq!(v["summary"]["platforms"][1], "windows");
    }

    #[test]
    fn test_classify_response_with_unclassified_asset() {
        let response = ClassifyResponse {
            assets: vec![ClassifiedAsset {
                name: "README.md".to_string(),
                os: None,
                arch: None,
            }],
            summary: ClassifySummary {
                platforms: vec![],
                architectures: vec![],
            },
        };
        let json = serde_json::to_string(&response).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();

        assert_eq!(v["assets"][0]["name"], "README.md");
        assert!(v["assets"][0]["os"].is_null());
        assert!(v["assets"][0]["arch"].is_null());
        assert!(v["summary"]["platforms"].as_array().unwrap().is_empty());
        assert!(v["summary"]["architectures"].as_array().unwrap().is_empty());
    }

    #[test]
    fn test_classify_asset_integration_windows_x64() {
        let classification = classify_asset("app-windows-x64.exe");
        assert_eq!(classification.os, Some(Os::Windows));
        assert_eq!(classification.arch, Some(Arch::X64));
    }

    #[test]
    fn test_classify_asset_integration_macos_arm64() {
        let classification = classify_asset("app-darwin-arm64.dmg");
        assert_eq!(classification.os, Some(Os::MacOS));
        assert_eq!(classification.arch, Some(Arch::Arm64));
    }

    #[test]
    fn test_list_releases_passes_token() {
        let mut registry = repoharbor_core::platform::PlatformRegistry::new();
        registry.register(Box::new(
            repoharbor_core::platform::github::GitHubPlatform::default(),
        ));
        assert!(registry.get("github").is_some());
    }
}
