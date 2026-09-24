use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    Json,
};
use repoharbor_core::paths::{is_path_descendant, normalize_path, strip_verbatim_prefix};
use repoharbor_core::repository::DockRepository;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;

async fn validate_path(
    state: &AppState,
    dock_id: &str,
    raw_path: &str,
) -> Result<PathBuf, ApiError> {
    if raw_path.is_empty() {
        return Err(ApiError::BadRequest("Path cannot be empty".into()));
    }
    let path = std::path::Path::new(raw_path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let dock = DockRepository::get(&*state.dock_repo, dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", dock_id)))?;
    let dock_root = dock.root_path.clone();
    let raw_path_owned = raw_path.to_string();
    let validated_path = tokio::task::spawn_blocking(move || {
        let child = std::path::Path::new(&raw_path_owned);
        let parent = std::path::Path::new(&dock_root);
        if !is_path_descendant(child, parent) {
            return None;
        }
        Some(std::fs::canonicalize(child).unwrap_or_else(|_| normalize_path(child)))
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Path validation task failed: {}", e)))?
    .ok_or_else(|| ApiError::Forbidden("Path is outside dock root".into()))?;
    Ok(validated_path)
}

async fn validate_system_path(state: &AppState, raw_path: &str) -> Result<(), ApiError> {
    if raw_path.is_empty() {
        return Err(ApiError::BadRequest("Path cannot be empty".into()));
    }
    let path = std::path::Path::new(raw_path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }

    let roots = state
        .config_repo
        .list_root_directories()
        .await
        .map_err(|e| ApiError::Internal(format!("Failed to list root directories: {}", e)))?;
    let docks = state
        .dock_repo
        .list()
        .await
        .map_err(|e| ApiError::Internal(format!("Failed to list docks: {}", e)))?;

    if roots.is_empty() && docks.is_empty() {
        return Ok(());
    }

    let is_allowed = roots
        .iter()
        .any(|r| is_path_descendant(path, std::path::Path::new(&r.path)))
        || docks
            .iter()
            .any(|d| is_path_descendant(path, std::path::Path::new(&d.root_path)));

    if !is_allowed {
        return Err(ApiError::Forbidden(
            "Path is outside allowed root directories".into(),
        ));
    }

    Ok(())
}

#[derive(Deserialize)]
pub struct BrowseQuery {
    pub path: String,
    pub dock_id: String,
}

#[derive(Serialize)]
pub struct DirEntry {
    pub name: String,
    pub is_dir: bool,
}

pub async fn browse(
    State(state): State<Arc<AppState>>,
    Query(q): Query<BrowseQuery>,
) -> Result<Json<Vec<DirEntry>>, ApiError> {
    let validated_path = validate_path(&state, &q.dock_id, &q.path).await?;
    let entries = tokio::task::spawn_blocking(move || {
        if !validated_path.exists() || !validated_path.is_dir() {
            return Err(ApiError::BadRequest(
                "Path does not exist or is not a directory".into(),
            ));
        }
        let mut entries = Vec::new();
        for entry in
            std::fs::read_dir(&validated_path).map_err(|e| ApiError::BadRequest(e.to_string()))?
        {
            let entry = entry.map_err(|e| ApiError::BadRequest(e.to_string()))?;
            entries.push(DirEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                is_dir: entry.file_type().map(|t| t.is_dir()).unwrap_or(false),
            });
        }
        entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(entries)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Browse task failed: {}", e)))??;
    Ok(Json(entries))
}

#[derive(Deserialize)]
pub struct ValidateBody {
    pub path: String,
    pub dock_id: String,
}

#[derive(Serialize)]
pub struct ValidateResponse {
    pub exists: bool,
    pub is_dir: bool,
    pub is_readable: bool,
}

pub async fn validate(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ValidateBody>,
) -> Result<Json<ValidateResponse>, ApiError> {
    let validated_path = validate_path(&state, &body.dock_id, &body.path).await?;
    let (exists, is_dir, is_readable) = tokio::task::spawn_blocking(move || {
        let exists = validated_path.exists();
        let is_dir = exists && validated_path.is_dir();
        let is_readable = exists && std::fs::metadata(&validated_path).is_ok();
        (exists, is_dir, is_readable)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Validate task failed: {}", e)))?;
    Ok(Json(ValidateResponse {
        exists,
        is_dir,
        is_readable,
    }))
}

#[derive(Deserialize)]
pub struct MkdirBody {
    pub path: String,
    pub dock_id: String,
}

pub async fn mkdir(
    State(state): State<Arc<AppState>>,
    Json(body): Json<MkdirBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let validated_path = validate_path(&state, &body.dock_id, &body.path).await?;
    let result = tokio::task::spawn_blocking(move || {
        if validated_path.exists() {
            if validated_path.is_dir() {
                return Ok(serde_json::json!({"status": "exists"}));
            }
            return Err(ApiError::BadRequest(
                "Path exists but is not a directory".into(),
            ));
        }
        std::fs::create_dir_all(&validated_path)
            .map_err(|e| ApiError::BadRequest(format!("Failed to create directory: {}", e)))?;
        Ok(serde_json::json!({"status": "created"}))
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Mkdir task failed: {}", e)))??;
    Ok(Json(result))
}

#[derive(Deserialize)]
pub struct CanonicalQuery {
    pub path: String,
    pub dock_id: String,
}

#[derive(Serialize)]
pub struct CanonicalResponse {
    pub path: String,
}

pub async fn canonical(
    State(state): State<Arc<AppState>>,
    Query(q): Query<CanonicalQuery>,
) -> Result<Json<CanonicalResponse>, ApiError> {
    let validated_path = validate_path(&state, &q.dock_id, &q.path).await?;
    let path_str = tokio::task::spawn_blocking(move || {
        if !validated_path.exists() {
            return Err(ApiError::BadRequest("Path does not exist".into()));
        }
        let canonical = std::fs::canonicalize(&validated_path)
            .map_err(|e| ApiError::BadRequest(e.to_string()))?;
        let s = strip_verbatim_prefix(&canonical)
            .to_string_lossy()
            .to_string();
        Ok(s)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Canonical task failed: {}", e)))??;
    Ok(Json(CanonicalResponse { path: path_str }))
}

#[derive(Deserialize)]
pub struct SystemBrowseQuery {
    pub path: String,
    #[serde(default)]
    pub allow_any: Option<bool>,
}

pub async fn system_browse(
    State(state): State<Arc<AppState>>,
    Query(q): Query<SystemBrowseQuery>,
) -> Result<Json<Vec<DirEntry>>, ApiError> {
    if !q.allow_any.unwrap_or(false) {
        validate_system_path(&state, &q.path).await?;
    }
    let path = std::path::Path::new(&q.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let path_owned = q.path.clone();
    let entries = tokio::task::spawn_blocking(move || {
        let path = std::path::Path::new(&path_owned);
        if !path.exists() || !path.is_dir() {
            return Err(ApiError::BadRequest(
                "Path does not exist or is not a directory".into(),
            ));
        }
        let mut entries = Vec::new();
        for entry in std::fs::read_dir(path).map_err(|e| ApiError::BadRequest(e.to_string()))? {
            let entry = entry.map_err(|e| ApiError::BadRequest(e.to_string()))?;
            entries.push(DirEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                is_dir: entry.file_type().map(|t| t.is_dir()).unwrap_or(false),
            });
        }
        entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(entries)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System browse task failed: {}", e)))??;
    Ok(Json(entries))
}

#[derive(Deserialize)]
pub struct SystemValidateBody {
    pub path: String,
}

pub async fn system_validate(
    State(state): State<Arc<AppState>>,
    Json(body): Json<SystemValidateBody>,
) -> Result<Json<ValidateResponse>, ApiError> {
    validate_system_path(&state, &body.path).await?;
    let path = std::path::Path::new(&body.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let path_owned = body.path.clone();
    let (exists, is_dir, is_readable) = tokio::task::spawn_blocking(move || {
        let path = std::path::Path::new(&path_owned);
        let exists = path.exists();
        let is_dir = exists && path.is_dir();
        let is_readable = exists && std::fs::metadata(path).is_ok();
        (exists, is_dir, is_readable)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System validate task failed: {}", e)))?;
    Ok(Json(ValidateResponse {
        exists,
        is_dir,
        is_readable,
    }))
}

#[derive(Deserialize)]
pub struct SystemCanonicalQuery {
    pub path: String,
}

pub async fn system_canonical(
    State(state): State<Arc<AppState>>,
    Query(q): Query<SystemCanonicalQuery>,
) -> Result<Json<CanonicalResponse>, ApiError> {
    validate_system_path(&state, &q.path).await?;
    let path = std::path::Path::new(&q.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let path_owned = q.path.clone();
    let path_str = tokio::task::spawn_blocking(move || {
        let path = std::path::Path::new(&path_owned);
        let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| normalize_path(path));
        strip_verbatim_prefix(&canonical)
            .to_string_lossy()
            .to_string()
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System canonical task failed: {}", e)))?;
    Ok(Json(CanonicalResponse { path: path_str }))
}

#[derive(Deserialize)]
pub struct SystemMkdirBody {
    pub path: String,
}

pub async fn system_mkdir(
    State(state): State<Arc<AppState>>,
    Json(body): Json<SystemMkdirBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    validate_system_path(&state, &body.path).await?;
    let path = std::path::Path::new(&body.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let path_owned = body.path.clone();
    let result = tokio::task::spawn_blocking(move || {
        let path = std::path::Path::new(&path_owned);
        if path.exists() {
            if path.is_dir() {
                return Ok(serde_json::json!({"status": "exists"}));
            }
            return Err(ApiError::BadRequest(
                "Path exists but is not a directory".into(),
            ));
        }
        std::fs::create_dir_all(path)
            .map_err(|e| ApiError::BadRequest(format!("Failed to create directory: {}", e)))?;
        Ok(serde_json::json!({"status": "created"}))
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System mkdir task failed: {}", e)))??;
    Ok(Json(result))
}

#[derive(Serialize)]
pub struct DriveInfo {
    pub drive: String,
    pub label: String,
    pub available_bytes: u64,
}

pub async fn list_drives() -> Result<Json<Vec<DriveInfo>>, ApiError> {
    let drives = tokio::task::spawn_blocking(|| {
        let sys_disks = sysinfo::Disks::new_with_refreshed_list();
        let mut result = Vec::new();
        for disk in sys_disks.list() {
            let mount = disk.mount_point();
            let drive_str = mount.to_string_lossy().to_string();
            let label = disk
                .name()
                .to_string_lossy()
                .trim_end_matches('\0')
                .to_string();
            let available = disk.available_space();
            result.push(DriveInfo {
                drive: drive_str,
                label,
                available_bytes: available,
            });
        }
        result
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Drives enumeration task failed: {}", e)))?;
    Ok(Json(drives))
}
