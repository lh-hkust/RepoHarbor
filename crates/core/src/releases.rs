use std::path::Path;
use serde::{Deserialize, Serialize};
use crate::error::SyncError;
use crate::models::{ReleaseFilter, SyncResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubRelease {
    pub tag_name: String,
    pub name: Option<String>,
    pub assets: Vec<GitHubAsset>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubAsset {
    pub name: String,
    pub browser_download_url: String,
    pub size: u64,
}

pub fn parse_repo_url(repo_url: &str) -> Option<(String, String)> {
    let url = repo_url.trim_end_matches(".git");
    let parts: Vec<&str> = url.split('/').collect();
    if parts.len() >= 2 {
        Some((parts[parts.len() - 2].to_string(), parts[parts.len() - 1].to_string()))
    } else {
        None
    }
}

pub async fn fetch_releases(
    owner: &str,
    repo: &str,
    proxy: Option<&str>,
) -> Result<Vec<GitHubRelease>, SyncError> {
    let client = build_client(proxy)?;
    let url = format!("https://api.github.com/repos/{}/{}/releases?per_page=100", owner, repo);
    let resp = client.get(&url)
        .header("User-Agent", "RepoHarbor")
        .header("Accept", "application/vnd.github+json")
        .send().await
        .map_err(|e| SyncError::Network(format!("GitHub API request failed: {}", e)))?;
    let status = resp.status();
    if status.as_u16() == 404 {
        return Err(SyncError::NotFound(format!("Repository {}/{} not found", owner, repo)));
    }
    if status.as_u16() == 403 {
        let remaining = resp.headers().get("x-ratelimit-remaining")
            .and_then(|v| v.to_str().ok()).unwrap_or("0");
        if remaining == "0" {
            return Err(SyncError::ApiRateLimit);
        }
        return Err(SyncError::Auth(format!("GitHub API 403: {}", owner)));
    }
    if status.is_server_error() || status.as_u16() == 504 || status.as_u16() == 502 || status.as_u16() == 503 {
        return Err(SyncError::Network(format!("GitHub API server error: {}", status)));
    }
    if !status.is_success() {
        return Err(SyncError::Other(anyhow::anyhow!("GitHub API error: {}", status)));
    }
    let releases: Vec<GitHubRelease> = resp.json().await
        .map_err(|e| SyncError::Other(anyhow::anyhow!("Failed to parse releases: {}", e)))?;
    Ok(releases)
}

fn build_client(proxy: Option<&str>) -> Result<reqwest::Client, SyncError> {
    let mut builder = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30));
    if let Some(p) = proxy {
        if !p.is_empty() {
            builder = builder.proxy(reqwest::Proxy::all(p)
                .map_err(|e| SyncError::Other(anyhow::anyhow!("proxy config: {}", e)))?);
        }
    }
    builder.build().map_err(|e| SyncError::Other(anyhow::anyhow!("HTTP client build: {}", e)))
}

fn matches_platform(asset_name: &str, platforms: &[String]) -> bool {
    if platforms.is_empty() { return true; }
    let lower = asset_name.to_lowercase();
    platforms.iter().any(|p| {
        let p = p.to_lowercase();
        match p.as_str() {
            "win" | "windows" => lower.contains("win") || lower.contains("windows") || lower.contains(".exe") || lower.contains(".msi"),
            "linux" => lower.contains("linux") || lower.contains(".deb") || lower.contains(".rpm") || lower.contains(".tar.gz") && !lower.contains("darwin"),
            "macos" | "mac" | "darwin" => lower.contains("mac") || lower.contains("darwin") || lower.contains(".dmg"),
            _ => lower.contains(&p),
        }
    })
}

fn matches_format(asset_name: &str, formats: &[String]) -> bool {
    if formats.is_empty() { return true; }
    let lower = asset_name.to_lowercase();
    formats.iter().any(|f| {
        let f = f.to_lowercase();
        if f == "tar.gz" { lower.ends_with(".tar.gz") || lower.ends_with(".tgz") }
        else { lower.ends_with(&format!(".{}", f)) }
    })
}

pub fn filter_releases(
    releases: Vec<GitHubRelease>,
    filter: &ReleaseFilter,
) -> Vec<(GitHubRelease, Vec<GitHubAsset>)> {
    let limited: Vec<GitHubRelease> = if filter.keep_versions > 0 {
        releases.into_iter().take(filter.keep_versions as usize).collect()
    } else {
        releases
    };
    limited.into_iter().map(|release| {
        let GitHubRelease { tag_name, name, assets } = release;
        let filtered_assets: Vec<GitHubAsset> = assets.into_iter()
            .filter(|a| matches_platform(&a.name, &filter.platforms))
            .filter(|a| matches_format(&a.name, &filter.formats))
            .collect();
        (GitHubRelease { tag_name, name, assets: Vec::new() }, filtered_assets)
    }).collect()
}

pub async fn download_asset(
    url: &str,
    dest: &Path,
    proxy: Option<&str>,
) -> Result<(), SyncError> {
    let client = build_client(proxy)?;
    let resp = client.get(url)
        .header("User-Agent", "RepoHarbor")
        .send().await
        .map_err(|e| SyncError::Network(format!("download failed: {}", e)))?;
    if !resp.status().is_success() {
        let status = resp.status();
        if status.is_server_error() || status.as_u16() == 504 || status.as_u16() == 502 || status.as_u16() == 503 {
            return Err(SyncError::Network(format!("download server error: {}", status)));
        }
        return Err(SyncError::Other(anyhow::anyhow!("download HTTP {}", status)));
    }
    let bytes = resp.bytes().await
        .map_err(|e| SyncError::Network(format!("read body: {}", e)))?;
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| SyncError::Other(anyhow::anyhow!("mkdir: {}", e)))?;
    }
    std::fs::write(dest, &bytes)
        .map_err(|e| SyncError::Other(anyhow::anyhow!("write file: {}", e)))?;
    Ok(())
}

pub async fn sync_releases(
    owner: &str,
    repo: &str,
    filter: &ReleaseFilter,
    dest_dir: &Path,
    proxy: Option<&str>,
) -> Result<SyncResult, SyncError> {
    let releases = fetch_releases(owner, repo, proxy).await?;
    let filtered = filter_releases(releases, filter);
    let mut result = SyncResult { files_added: 0, files_modified: 0, files_deleted: 0 };

    let mut downloaded: std::collections::HashSet<String> = std::collections::HashSet::new();
    for (release, assets) in &filtered {
        let release_dir = dest_dir.join(&release.tag_name);
        for asset in assets {
            let asset_path = release_dir.join(&asset.name);
            downloaded.insert(release.tag_name.clone() + "/" + &asset.name);
            let need_download = match std::fs::metadata(&asset_path) {
                Ok(m) => m.len() != asset.size,
                Err(_) => true,
            };
            if need_download {
                download_asset(&asset.browser_download_url, &asset_path, proxy).await?;
                if std::fs::metadata(&asset_path).map(|m| m.len()).unwrap_or(0) == asset.size {
                    result.files_added += 1;
                } else {
                    result.files_modified += 1;
                }
            }
        }
    }

    if dest_dir.exists() {
        clean_old_releases(dest_dir, &downloaded, &mut result);
    }

    Ok(result)
}

fn clean_old_releases(dest_dir: &Path, keep: &std::collections::HashSet<String>, result: &mut SyncResult) {
    let _ = walkdir::WalkDir::new(dest_dir).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()).map(|entry| {
        let rel = entry.path().strip_prefix(dest_dir).unwrap_or(entry.path());
        let key = rel.to_string_lossy().replace('\\', "/");
        if !keep.contains(&key) {
            let _ = std::fs::remove_file(entry.path());
            result.files_deleted += 1;
        }
    }).collect::<Vec<_>>();
}

pub fn extract_owner_repo(source_url: &str) -> Option<(String, String)> {
    let url = source_url.trim_end_matches(".git").trim_end_matches('/');
    if let Some(rest) = url.strip_prefix("https://github.com/") {
        let parts: Vec<&str> = rest.split('/').collect();
        if parts.len() >= 2 {
            return Some((parts[0].to_string(), parts[1].to_string()));
        }
    }
    parse_repo_url(url)
}
