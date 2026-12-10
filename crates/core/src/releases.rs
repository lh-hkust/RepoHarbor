pub mod classifier;

use crate::error::SyncError;
use crate::models::{
    ChecksumAction, ChecksumMismatch, ReleaseFileStatus, ReleaseFilter, ReleaseSyncFileEntry,
    ReleaseSyncPreview, SyncResult,
};
use crate::platform::{GitPlatform, Release, ReleaseAsset};
use crate::quota::QuotaTracker;
use crate::sync::ProgressCallback;
use chrono::{DateTime, Utc};
use reqwest::header::HeaderMap;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::Arc;

const MAX_CONCURRENT_ASSET_DOWNLOADS: usize = 3;

struct AssetDownloadTask {
    rel_key: String,
    asset_path: PathBuf,
    temp_path: Option<PathBuf>,
    download_url: String,
    asset_size: u64,
    release_tag: String,
    asset_name: String,
    old_entry: Option<ManifestEntry>,
}

pub type GitHubRelease = Release;
pub type GitHubAsset = ReleaseAsset;

#[derive(Deserialize)]
pub struct GitHubRepoInfo {
    pub size: u64,
    #[serde(default)]
    pub pushed_at: Option<String>,
    #[serde(default)]
    pub default_branch: Option<String>,
}

#[deprecated(note = "use GitPlatform::fetch_repo_info instead")]
pub async fn fetch_repo_size(
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    quota_tracker: QuotaTracker,
) -> Result<u64, SyncError> {
    let platform = crate::platform::github::GitHubPlatform::default();
    let info = platform
        .fetch_repo_info(owner, repo, proxy, None, &quota_tracker, None)
        .await?;
    Ok(info.size)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ReleaseManifest {
    pub files: Vec<ManifestEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManifestEntry {
    pub path: String,
    pub sha256: String,
    pub size: u64,
}

pub fn parse_repo_url(repo_url: &str) -> Option<(String, String)> {
    crate::repo_identity::parse_owner_repo(repo_url)
}

#[deprecated(note = "use GitHubPlatform::fetch_releases instead")]
pub async fn fetch_releases(
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
    quota_tracker: QuotaTracker,
) -> Result<Vec<GitHubRelease>, SyncError> {
    let platform = crate::platform::github::GitHubPlatform::default();
    platform
        .fetch_releases(owner, repo, proxy, None, &quota_tracker, None)
        .await
}

fn parse_reset_at_from_headers(headers: &HeaderMap) -> Option<DateTime<Utc>> {
    headers
        .get("x-ratelimit-reset")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<i64>().ok())
        .and_then(|ts| DateTime::from_timestamp(ts, 0).map(|dt| dt.with_timezone(&Utc)))
}

fn build_client(
    proxy: Option<&str>,
    timeout_seconds: Option<i64>,
) -> Result<reqwest::Client, SyncError> {
    let timeout = std::time::Duration::from_secs(timeout_seconds.unwrap_or(600) as u64);
    let mut builder = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(30))
        .timeout(timeout);
    if let Some(p) = proxy {
        if !p.is_empty() {
            builder = builder.proxy(
                reqwest::Proxy::all(p)
                    .map_err(|e| SyncError::Other(anyhow::anyhow!("proxy config: {}", e)))?,
            );
        }
    }
    builder
        .build()
        .map_err(|e| SyncError::Other(anyhow::anyhow!("HTTP client build: {}", e)))
}

// Note: The old implementation matched any .tar.gz file as Linux (when not darwin).
// The new rule engine only matches .tar.gz as Linux if it contains a Linux keyword
// or has a Linux-specific extension. Generic .tar.gz files will not match any platform.
// This is intentional — .tar.gz is a generic archive format, not Linux-specific.
fn matches_platform(asset_name: &str, platforms: &[String]) -> bool {
    if platforms.is_empty() {
        return true;
    }
    let lower = asset_name.to_lowercase();
    let classification = classifier::classify_asset(asset_name);
    platforms.iter().any(|p| {
        let p = p.to_lowercase();
        match p.as_str() {
            "win" | "windows" => classification.os == Some(classifier::Os::Windows),
            "linux" => classification.os == Some(classifier::Os::Linux),
            "macos" | "mac" | "darwin" => classification.os == Some(classifier::Os::MacOS),
            _ => lower.contains(&p),
        }
    })
}

fn matches_architecture(asset_name: &str, architectures: &[String]) -> bool {
    if architectures.is_empty() {
        return true;
    }
    let classification = classifier::classify_asset(asset_name);
    architectures.iter().any(|a| {
        let a = a.to_lowercase();
        match a.as_str() {
            "x64" | "amd64" => classification.arch == Some(classifier::Arch::X64),
            "arm64" | "aarch64" => classification.arch == Some(classifier::Arch::Arm64),
            "x86" | "i386" | "i686" => classification.arch == Some(classifier::Arch::X86),
            _ => false,
        }
    })
}

fn matches_format(asset_name: &str, formats: &[String]) -> bool {
    if formats.is_empty() {
        return true;
    }
    let lower = asset_name.to_lowercase();
    formats.iter().any(|f| {
        let f = f.to_lowercase();
        if f == "tar.gz" {
            lower.ends_with(".tar.gz") || lower.ends_with(".tgz")
        } else {
            lower.ends_with(&format!(".{}", f))
        }
    })
}

fn matches_include_patterns(asset_name: &str, patterns: &[String]) -> bool {
    if patterns.is_empty() {
        return true;
    }
    patterns.iter().any(|p| {
        regex::Regex::new(p)
            .ok()
            .map(|re| re.is_match(asset_name))
            .unwrap_or(false)
    })
}

fn matches_exclude_patterns(asset_name: &str, patterns: &[String]) -> bool {
    if patterns.is_empty() {
        return false;
    }
    patterns.iter().any(|p| {
        regex::Regex::new(p)
            .ok()
            .map(|re| re.is_match(asset_name))
            .unwrap_or(false)
    })
}

pub fn filter_releases(
    releases: Vec<GitHubRelease>,
    filter: &ReleaseFilter,
) -> Vec<(GitHubRelease, Vec<GitHubAsset>)> {
    let limited: Vec<GitHubRelease> = if filter.keep_versions > 0 {
        releases
            .into_iter()
            .take(filter.keep_versions as usize)
            .collect()
    } else {
        releases
    };
    limited
        .into_iter()
        .map(|release| {
            let GitHubRelease {
                tag_name,
                name,
                assets,
                published_at,
            } = release;
            let filtered_assets: Vec<GitHubAsset> = assets
                .into_iter()
                .filter(|a| matches_platform(&a.name, &filter.platforms))
                .filter(|a| matches_architecture(&a.name, &filter.architectures))
                .filter(|a| matches_format(&a.name, &filter.formats))
                .filter(|a| matches_include_patterns(&a.name, &filter.include_patterns))
                .filter(|a| !matches_exclude_patterns(&a.name, &filter.exclude_patterns))
                .collect();
            (
                GitHubRelease {
                    tag_name,
                    name,
                    assets: Vec::new(),
                    published_at,
                },
                filtered_assets,
            )
        })
        .collect()
}

pub async fn download_asset_internal(
    url: &str,
    dest: &Path,
    proxy: Option<&str>,
    auth_headers: Option<&reqwest::header::HeaderMap>,
    timeout_seconds: Option<i64>,
) -> Result<(), SyncError> {
    let client = build_client(proxy, timeout_seconds)?;
    tracing::debug!(url = %url, dest = %dest.display(), "releases: starting asset download");
    let mut req = client.get(url).header("User-Agent", "RepoHarbor");
    if let Some(headers) = auth_headers {
        for (key, value) in headers.iter() {
            req = req.header(key, value);
        }
    }
    let resp = req.send().await.map_err(|e| {
        tracing::warn!(
            error = %e,
            url = %url,
            dest = %dest.display(),
            "releases: failed to send download request"
        );
        SyncError::Network(format!("download failed: {}", e))
    })?;
    let status = resp.status();
    if status.as_u16() == 429 {
        let reset_at = parse_reset_at_from_headers(resp.headers());
        return Err(SyncError::ApiRateLimit { reset_at });
    }
    if status.as_u16() == 403 {
        let remaining = resp
            .headers()
            .get("x-ratelimit-remaining")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("0");
        if remaining == "0" {
            let reset_at = parse_reset_at_from_headers(resp.headers());
            return Err(SyncError::ApiRateLimit { reset_at });
        }
    }
    if !status.is_success() {
        if status.is_server_error()
            || status.as_u16() == 504
            || status.as_u16() == 502
            || status.as_u16() == 503
        {
            tracing::warn!(
                status = %status,
                url = %url,
                "releases: download server error"
            );
            return Err(SyncError::Network(format!(
                "download server error: {}",
                status
            )));
        }
        tracing::warn!(
            status = %status,
            url = %url,
            "releases: download HTTP error"
        );
        return Err(SyncError::Other(anyhow::anyhow!(
            "download HTTP {}",
            status
        )));
    }
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            tracing::warn!(
                error = %e,
                path = %parent.display(),
                "releases: failed to create parent directory"
            );
            SyncError::Other(anyhow::anyhow!("mkdir: {}", e))
        })?;
    }
    let mut file = tokio::fs::File::create(dest).await.map_err(|e| {
        tracing::warn!(
            error = %e,
            path = %dest.display(),
            "releases: failed to create file"
        );
        SyncError::Other(anyhow::anyhow!("create file: {}", e))
    })?;
    let mut stream = resp.bytes_stream();
    use futures_util::StreamExt;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %url,
                "releases: failed to read download chunk"
            );
            SyncError::Network(format!("read chunk: {}", e))
        })?;
        tokio::io::AsyncWriteExt::write_all(&mut file, &chunk)
            .await
            .map_err(|e| {
                tracing::warn!(
                    error = %e,
                    path = %dest.display(),
                    "releases: failed to write file"
                );
                SyncError::Other(anyhow::anyhow!("write file: {}", e))
            })?;
    }
    tracing::debug!(url = %url, dest = %dest.display(), "releases: asset download completed");
    Ok(())
}

pub fn compute_sha256(path: &Path) -> Option<String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Some(format!("{:x}", hasher.finalize()))
}

pub fn load_manifest(dest_dir: &Path) -> ReleaseManifest {
    let manifest_path = dest_dir.join(".repoharbor-manifest.json");
    if manifest_path.exists() {
        let content = std::fs::read_to_string(&manifest_path).unwrap_or_default();
        serde_json::from_str(&content).unwrap_or_default()
    } else {
        ReleaseManifest::default()
    }
}

pub fn detect_mismatches(dest_dir: &Path, manifest: &ReleaseManifest) -> Vec<ChecksumMismatch> {
    let mut mismatches = Vec::new();
    for entry in &manifest.files {
        let file_path = dest_dir.join(&entry.path);
        if let Some(current_hash) = compute_sha256(&file_path) {
            if current_hash != entry.sha256 {
                mismatches.push(ChecksumMismatch {
                    path: entry.path.clone(),
                    old_checksum: entry.sha256.clone(),
                    new_checksum: current_hash,
                });
            }
        }
    }
    mismatches
}

fn save_manifest(dest_dir: &Path, manifest: &ReleaseManifest) {
    let manifest_path = dest_dir.join(".repoharbor-manifest.json");
    if let Ok(json) = serde_json::to_string_pretty(manifest) {
        if let Err(e) = std::fs::write(&manifest_path, json) {
            tracing::warn!(
                error = %e,
                path = %manifest_path.display(),
                dest_dir = %dest_dir.display(),
                "releases: failed to write manifest"
            );
        }
    }
}

async fn update_manifest_entry(manifest: &mut ReleaseManifest, path: &str, file_path: &Path) {
    let fp = file_path.to_path_buf();
    let sha256 = tokio::task::spawn_blocking(move || compute_sha256(&fp))
        .await
        .ok()
        .flatten()
        .unwrap_or_default();
    let size = tokio::fs::metadata(file_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);
    if let Some(entry) = manifest.files.iter_mut().find(|e| e.path == path) {
        entry.sha256 = sha256;
        entry.size = size;
    } else {
        manifest.files.push(ManifestEntry {
            path: path.to_string(),
            sha256,
            size,
        });
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseSyncResult {
    pub sync_result: SyncResult,
    pub latest_release_date: Option<chrono::DateTime<chrono::Utc>>,
}

#[allow(clippy::too_many_arguments)]
pub async fn sync_releases(
    owner: &str,
    repo: &str,
    filter: &ReleaseFilter,
    dest_dir: &Path,
    proxy: Option<&str>,
    action: Option<ChecksumAction>,
    quota_tracker: QuotaTracker,
    platform_name: &str,
    base_url: Option<&str>,
    token: Option<&str>,
    timeout_seconds: Option<i64>,
    progress: Option<&ProgressCallback>,
) -> Result<ReleaseSyncResult, SyncError> {
    let platform = crate::platform::create_platform(platform_name, base_url)
        .ok_or_else(|| SyncError::Other(anyhow::anyhow!("Unknown platform: {}", platform_name)))?;
    let releases = platform
        .fetch_releases(owner, repo, proxy, token, &quota_tracker, timeout_seconds)
        .await?;
    let filtered = filter_releases(releases, filter);
    let mut result = SyncResult {
        files_added: 0,
        files_modified: 0,
        files_deleted: 0,
        checksum_mismatches: Vec::new(),
    };

    let mut manifest = if filter.checksum_protection {
        load_manifest(dest_dir)
    } else {
        ReleaseManifest::default()
    };

    let mut downloaded: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut mismatch_paths: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut download_tasks: Vec<AssetDownloadTask> = Vec::new();

    let total_assets: u64 = filtered.iter().map(|(_, assets)| assets.len() as u64).sum();
    let mut skipped_assets: u64 = 0;

    for (release, assets) in &filtered {
        let release_dir = dest_dir.join(&release.tag_name);
        for asset in assets {
            let asset_path = release_dir.join(&asset.name);
            let rel_key = format!("{}/{}", release.tag_name, asset.name);
            downloaded.insert(rel_key.clone());
            let need_download = match std::fs::metadata(&asset_path) {
                Ok(m) => m.len() != asset.size,
                Err(_) => true,
            };

            if !need_download {
                if filter.checksum_protection {
                    update_manifest_entry(&mut manifest, &rel_key, &asset_path).await;
                }
                skipped_assets += 1;
                if let Some(cb) = progress {
                    cb(skipped_assets, total_assets);
                }
                continue;
            }

            let temp_path = if filter.checksum_protection {
                Some(asset_path.with_extension("repoharbor_tmp"))
            } else {
                None
            };

            let old_entry = if filter.checksum_protection {
                manifest.files.iter().find(|e| e.path == rel_key).cloned()
            } else {
                None
            };

            download_tasks.push(AssetDownloadTask {
                rel_key,
                asset_path,
                temp_path,
                download_url: asset.download_url.clone(),
                asset_size: asset.size,
                release_tag: release.tag_name.clone(),
                asset_name: asset.name.clone(),
                old_entry,
            });
        }
    }

    if skipped_assets == total_assets {
        if let Some(cb) = progress {
            cb(total_assets, total_assets);
        }
    }

    if !download_tasks.is_empty() {
        let total_download_size: u64 = download_tasks.iter().map(|t| t.asset_size).sum();
        let dest_dir_buf = dest_dir.to_path_buf();
        let dest_usage =
            tokio::task::spawn_blocking(move || crate::disk_space::get_disk_usage(&dest_dir_buf))
                .await
                .unwrap_or_default();
        crate::disk_space::check_disk_space(dest_usage.available_bytes, total_download_size, 0)?;
    }

    let mut join_set = tokio::task::JoinSet::new();
    let semaphore = Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT_ASSET_DOWNLOADS));

    for task in download_tasks {
        let proxy_owned = proxy.map(|s| s.to_string());
        let token_owned = token.map(|s| s.to_string());
        let platform_name_owned = platform_name.to_string();
        let base_url_owned = base_url.map(|s| s.to_string());
        let sem = semaphore.clone();

        join_set.spawn(async move {
            let _permit = match sem.acquire().await {
                Ok(p) => p,
                Err(e) => {
                    return (
                        task,
                        Err(SyncError::Other(anyhow::anyhow!(
                            "semaphore acquire failed: {}",
                            e
                        ))),
                    )
                }
            };
            let download_path = task.temp_path.as_ref().unwrap_or(&task.asset_path);

            tracing::debug!(
                release_tag = %task.release_tag,
                asset_name = %task.asset_name,
                url = %task.download_url,
                "releases: starting parallel asset download"
            );

            let platform =
                crate::platform::create_platform(&platform_name_owned, base_url_owned.as_deref());
            let download_result = match platform {
                Some(p) => {
                    p.download_asset(
                        &task.download_url,
                        download_path,
                        proxy_owned.as_deref(),
                        token_owned.as_deref(),
                        timeout_seconds,
                    )
                    .await
                }
                None => Err(SyncError::Other(anyhow::anyhow!(
                    "Unknown platform: {}",
                    platform_name_owned
                ))),
            };

            if let Err(e) = &download_result {
                if let Some(temp_path) = &task.temp_path {
                    if let Err(rm_err) = tokio::fs::remove_file(temp_path).await {
                        tracing::warn!(
                            error = %rm_err,
                            path = %temp_path.display(),
                            release_tag = %task.release_tag,
                            asset_name = %task.asset_name,
                            "releases: failed to clean up temp file after download error"
                        );
                    }
                }
                tracing::warn!(
                    error = %e,
                    path = %task.rel_key,
                    release_tag = %task.release_tag,
                    asset_name = %task.asset_name,
                    "releases: asset download failed"
                );
            }

            (task, download_result)
        });
    }

    let mut download_errors: Vec<String> = Vec::new();
    let mut completed_assets: u64 = skipped_assets;

    while let Some(join_result) = join_set.join_next().await {
        completed_assets += 1;
        if let Some(cb) = progress {
            cb(completed_assets, total_assets);
        }
        match join_result {
            Ok((task, download_result)) => match download_result {
                Err(e) => {
                    download_errors.push(format!("{}: {}", task.rel_key, e));
                }
                Ok(()) => {
                    if filter.checksum_protection {
                        let Some(temp_path) = &task.temp_path else {
                            download_errors
                                .push(format!("{}: temp path missing for checksum", task.rel_key));
                            continue;
                        };
                        let temp_path_clone = temp_path.clone();
                        let new_hash =
                            tokio::task::spawn_blocking(move || compute_sha256(&temp_path_clone))
                                .await
                                .ok()
                                .flatten()
                                .unwrap_or_default();
                        let mut is_mismatch = false;
                        if let Some(old) = &task.old_entry {
                            if new_hash != old.sha256 {
                                is_mismatch = true;
                                result.checksum_mismatches.push(ChecksumMismatch {
                                    path: task.rel_key.clone(),
                                    old_checksum: old.sha256.clone(),
                                    new_checksum: new_hash.clone(),
                                });
                                mismatch_paths.insert(task.rel_key.clone());
                                tracing::warn!(
                                    path = %task.rel_key,
                                    old_checksum = %old.sha256,
                                    new_checksum = %new_hash,
                                    release_tag = %task.release_tag,
                                    asset_name = %task.asset_name,
                                    "releases: checksum mismatch detected during release sync"
                                );
                            }
                        }

                        let preserve_old = is_mismatch
                            && matches!(
                                action,
                                Some(ChecksumAction::KeepExisting)
                                    | Some(ChecksumAction::SkipMismatched)
                            );
                        if preserve_old {
                            if let Err(e) = tokio::fs::remove_file(temp_path).await {
                                tracing::warn!(
                                    error = %e,
                                    path = %temp_path.display(),
                                    release_tag = %task.release_tag,
                                    asset_name = %task.asset_name,
                                    "releases: failed to clean up temp file"
                                );
                            }
                        } else {
                            if let Err(e) = tokio::fs::remove_file(&task.asset_path).await {
                                tracing::warn!(
                                    error = %e,
                                    path = %task.asset_path.display(),
                                    release_tag = %task.release_tag,
                                    asset_name = %task.asset_name,
                                    "releases: failed to remove old asset file before rename"
                                );
                            }
                            if let Err(e) = tokio::fs::rename(temp_path, &task.asset_path).await {
                                if let Err(copy_err) =
                                    tokio::fs::copy(temp_path, &task.asset_path).await
                                {
                                    if let Err(rm_err) = tokio::fs::remove_file(temp_path).await {
                                        tracing::warn!(
                                            error = %rm_err,
                                            path = %temp_path.display(),
                                            release_tag = %task.release_tag,
                                            asset_name = %task.asset_name,
                                            "releases: failed to clean up temp file after copy failure"
                                        );
                                    }
                                    download_errors.push(format!(
                                        "{}: failed to move downloaded file: rename: {}, copy: {}",
                                        task.rel_key, e, copy_err
                                    ));
                                    continue;
                                }
                                if let Err(rm_err) = tokio::fs::remove_file(temp_path).await {
                                    tracing::warn!(
                                        error = %rm_err,
                                        path = %temp_path.display(),
                                        release_tag = %task.release_tag,
                                        asset_name = %task.asset_name,
                                        "releases: failed to clean up temp file after copy"
                                    );
                                }
                            }
                            if tokio::fs::metadata(&task.asset_path)
                                .await
                                .map(|m| m.len())
                                .unwrap_or(0)
                                == task.asset_size
                            {
                                result.files_added += 1;
                            } else {
                                result.files_modified += 1;
                            }
                            update_manifest_entry(&mut manifest, &task.rel_key, &task.asset_path)
                                .await;
                        }
                    } else {
                        tracing::debug!(
                            release_tag = %task.release_tag,
                            asset_name = %task.asset_name,
                            "releases: asset download completed"
                        );
                        if tokio::fs::metadata(&task.asset_path)
                            .await
                            .map(|m| m.len())
                            .unwrap_or(0)
                            == task.asset_size
                        {
                            result.files_added += 1;
                        } else {
                            result.files_modified += 1;
                        }
                    }
                }
            },
            Err(join_err) => {
                tracing::error!(error = %join_err, "releases: parallel download task panicked");
                download_errors.push(format!("task panic: {}", join_err));
            }
        }
    }

    if dest_dir.exists() {
        clean_old_releases(
            dest_dir,
            &downloaded,
            &mut result,
            &manifest,
            filter.checksum_protection,
            &mismatch_paths,
        )
        .await;
    }

    if let Some(cb) = progress {
        cb(total_assets, total_assets);
    }

    if filter.checksum_protection {
        save_manifest(dest_dir, &manifest);
    }

    if !download_errors.is_empty() {
        return Err(SyncError::Other(anyhow::anyhow!(
            "asset download failures: {}",
            download_errors.join("; ")
        )));
    }

    let latest_release_date = filtered.iter().filter_map(|(r, _)| r.published_at).max();

    Ok(ReleaseSyncResult {
        sync_result: result,
        latest_release_date,
    })
}

async fn clean_old_releases(
    dest_dir: &Path,
    keep: &std::collections::HashSet<String>,
    result: &mut SyncResult,
    manifest: &ReleaseManifest,
    checksum_protection: bool,
    mismatch_paths: &std::collections::HashSet<String>,
) {
    for entry in walkdir::WalkDir::new(dest_dir)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = entry.path().strip_prefix(dest_dir).unwrap_or(entry.path());
        let key = rel.to_string_lossy().replace('\\', "/");
        if key == ".repoharbor-manifest.json" {
            continue;
        }
        if keep.contains(&key) || mismatch_paths.contains(&key) {
            continue;
        }
        if checksum_protection {
            if let Some(me) = manifest.files.iter().find(|e| e.path == key) {
                let full_path = dest_dir.join(&me.path);
                let full_path_clone = full_path.clone();
                let file_hash =
                    tokio::task::spawn_blocking(move || compute_sha256(&full_path_clone))
                        .await
                        .ok()
                        .flatten();
                if let Some(file_hash) = file_hash {
                    if file_hash == me.sha256 {
                        if let Err(e) = std::fs::remove_file(entry.path()) {
                            tracing::warn!(
                                error = %e,
                                path = %entry.path().display(),
                                "releases: failed to remove old release file (checksum verified)"
                            );
                        }
                        result.files_deleted += 1;
                    }
                }
            }
        } else {
            if let Err(e) = std::fs::remove_file(entry.path()) {
                tracing::warn!(
                    error = %e,
                    path = %entry.path().display(),
                    "releases: failed to remove old release file (no checksum protection)"
                );
            }
            result.files_deleted += 1;
        }
    }
}

pub fn extract_owner_repo(source_url: &str) -> Option<(String, String)> {
    crate::repo_identity::extract_owner_repo(source_url)
}

#[allow(clippy::too_many_arguments)]
pub async fn plan_release_sync(
    owner: &str,
    repo: &str,
    filter: &ReleaseFilter,
    dest_dir: &Path,
    proxy: Option<&str>,
    quota_tracker: QuotaTracker,
    platform_name: &str,
    base_url: Option<&str>,
    token: Option<&str>,
) -> Result<ReleaseSyncPreview, SyncError> {
    let platform = crate::platform::create_platform(platform_name, base_url)
        .ok_or_else(|| SyncError::Other(anyhow::anyhow!("Unknown platform: {}", platform_name)))?;
    let releases = platform
        .fetch_releases(owner, repo, proxy, token, &quota_tracker, None)
        .await?;
    let filtered = filter_releases(releases, filter);

    let mut expected: std::collections::HashMap<String, u64> = std::collections::HashMap::new();
    for (release, assets) in &filtered {
        for asset in assets {
            let rel_key = format!("{}/{}", release.tag_name, asset.name);
            expected.insert(rel_key, asset.size);
        }
    }

    Ok(compute_release_diff(
        &expected,
        dest_dir,
        filter.checksum_protection,
    ))
}

pub fn compute_release_diff(
    expected: &std::collections::HashMap<String, u64>,
    dest_dir: &Path,
    checksum_protection: bool,
) -> ReleaseSyncPreview {
    let mut to_download = Vec::new();
    let mut to_delete = Vec::new();
    let mut unchanged = Vec::new();
    let mut found_local: std::collections::HashSet<String> = std::collections::HashSet::new();

    if dest_dir.exists() {
        for entry in walkdir::WalkDir::new(dest_dir)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let rel = entry.path().strip_prefix(dest_dir).unwrap_or(entry.path());
            let key = rel.to_string_lossy().replace('\\', "/");
            if key == ".repoharbor-manifest.json" {
                continue;
            }
            found_local.insert(key.clone());
            let local_size = std::fs::metadata(entry.path())
                .map(|m| m.len())
                .unwrap_or(0);
            if let Some(&remote_size) = expected.get(&key) {
                if local_size == remote_size {
                    unchanged.push(ReleaseSyncFileEntry {
                        path: key.clone(),
                        size: local_size,
                        status: ReleaseFileStatus::Unchanged,
                    });
                } else {
                    to_download.push(ReleaseSyncFileEntry {
                        path: key.clone(),
                        size: remote_size,
                        status: ReleaseFileStatus::ToDownload,
                    });
                }
            } else {
                to_delete.push(ReleaseSyncFileEntry {
                    path: key.clone(),
                    size: local_size,
                    status: ReleaseFileStatus::ToDelete,
                });
            }
        }
    }

    for (key, &size) in expected {
        if !found_local.contains(key) {
            to_download.push(ReleaseSyncFileEntry {
                path: key.clone(),
                size,
                status: ReleaseFileStatus::ToDownload,
            });
        }
    }

    let total_download_count = to_download.len();
    let total_delete_count = to_delete.len();
    let total_unchanged_count = unchanged.len();
    let total_download_size: u64 = to_download.iter().map(|e| e.size).sum();
    let total_delete_size: u64 = to_delete.iter().map(|e| e.size).sum();

    const FILE_THRESHOLD: usize = 50;
    const SIZE_THRESHOLD: u64 = 1_073_741_824;
    let requires_secondary_confirmation =
        total_delete_count > FILE_THRESHOLD || total_delete_size > SIZE_THRESHOLD;

    ReleaseSyncPreview {
        to_download,
        to_delete,
        unchanged,
        total_download_count,
        total_delete_count,
        total_unchanged_count,
        total_download_size,
        total_delete_size,
        requires_secondary_confirmation,
        checksum_protection_enabled: checksum_protection,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_download_asset_internal_with_no_auth() {
        let result = download_asset_internal(
            "http://invalid-url-test.local/file.zip",
            std::path::Path::new("/tmp/test_download"),
            None,
            None,
            None,
        )
        .await;
        assert!(result.is_err());
    }
}
