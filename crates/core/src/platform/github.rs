use crate::error::SyncError;
use crate::platform::{BranchInfo, GitPlatform, Release, ReleaseAsset, RepoInfo};
use crate::quota::QuotaTracker;
use reqwest::header::HeaderMap;
use std::path::Path;

fn url_encode(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            'A'..='Z' | 'a'..='z' | '0'..='9' | '-' | '.' | '_' | '~' => c.to_string(),
            _ => format!("%{:02X}", c as u8),
        })
        .collect()
}

/// GitHub platform client.
///
/// `api_base_override` reroutes GitHub REST API calls (releases, repo info,
/// branches, rate limit) to a self-hosted API root. Production code always
/// constructs the default instance (`api_base_override: None`), which keeps
/// the canonical `https://api.github.com`; the override exists so callers
/// that already extract a non-canonical base URL from a repo URL (and
/// tests driving the API against a local mock server) can inject one.
#[derive(Debug, Default)]
pub struct GitHubPlatform {
    api_base_override: Option<String>,
}

impl GitHubPlatform {
    pub fn with_base_url(base_url: Option<&str>) -> Self {
        Self {
            api_base_override: base_url.map(|s| s.trim_end_matches('/').to_string()),
        }
    }

    fn api_base(&self) -> &str {
        self.api_base_override
            .as_deref()
            .unwrap_or("https://api.github.com")
    }
}

#[async_trait::async_trait]
impl GitPlatform for GitHubPlatform {
    fn name(&self) -> &str {
        "github"
    }

    async fn fetch_releases(
        &self,
        owner: &str,
        repo: &str,
        proxy: Option<&str>,
        token: Option<&str>,
        quota_tracker: &QuotaTracker,
        timeout_seconds: Option<i64>,
    ) -> Result<Vec<Release>, SyncError> {
        let client = build_client(proxy, timeout_seconds)?;
        let url = format!(
            "{}/repos/{}/{}/releases?per_page=100",
            self.api_base(),
            url_encode(owner),
            url_encode(repo)
        );
        let builder = client
            .get(&url)
            .header("User-Agent", "RepoHarbor")
            .header("Accept", "application/vnd.github+json");
        let builder = if let Some(t) = token {
            self.authenticate(builder, t)
        } else {
            builder
        };
        let resp = builder.send().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %url,
                owner = %owner,
                repo = %repo,
                "github: api request failed"
            );
            SyncError::Network(format!("GitHub API request failed: {}", e))
        })?;
        let status = resp.status();
        if status.as_u16() == 404 {
            return Err(SyncError::NotFound(format!(
                "Repository {}/{} not found",
                owner, repo
            )));
        }
        if status.as_u16() == 429 || (status.as_u16() == 403 && is_rate_limited(resp.headers())) {
            self.update_from_headers(quota_tracker, resp.headers());
            let reset_at = parse_reset_at_from_headers(resp.headers());
            return Err(SyncError::ApiRateLimit { reset_at });
        }
        if status.as_u16() == 403 {
            return Err(SyncError::Auth(format!(
                "GitHub API 403: {}/{}",
                owner, repo
            )));
        }
        if status.is_server_error() {
            tracing::warn!(
                status = %status,
                url = %url,
                owner = %owner,
                repo = %repo,
                "github: api server error"
            );
            return Err(SyncError::Network(format!(
                "GitHub API server error: {}",
                status
            )));
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            tracing::warn!(
                status = %status,
                url = %url,
                owner = %owner,
                repo = %repo,
                body = %body,
                "github: api error"
            );
            return Err(SyncError::Other(anyhow::anyhow!(
                "GitHub API error: {}",
                status
            )));
        }
        self.update_from_headers(quota_tracker, resp.headers());
        let github_releases: Vec<GitHubReleaseRaw> = resp.json().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %url,
                owner = %owner,
                repo = %repo,
                "github: failed to parse releases"
            );
            SyncError::Other(anyhow::anyhow!("Failed to parse releases: {}", e))
        })?;
        Ok(github_releases.into_iter().map(|r| r.into()).collect())
    }

    async fn fetch_repo_info(
        &self,
        owner: &str,
        repo: &str,
        proxy: Option<&str>,
        token: Option<&str>,
        quota_tracker: &QuotaTracker,
        timeout_seconds: Option<i64>,
    ) -> Result<RepoInfo, SyncError> {
        let client = build_client(proxy, timeout_seconds)?;
        let url = format!(
            "{}/repos/{}/{}",
            self.api_base(),
            url_encode(owner),
            url_encode(repo)
        );
        let builder = client
            .get(&url)
            .header("User-Agent", "RepoHarbor")
            .header("Accept", "application/vnd.github+json");
        let builder = if let Some(t) = token {
            self.authenticate(builder, t)
        } else {
            builder
        };
        let resp = builder.send().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %url,
                owner = %owner,
                repo = %repo,
                "github: api request failed"
            );
            SyncError::Network(format!("GitHub API request failed: {}", e))
        })?;
        let status = resp.status();
        if status.as_u16() == 404 {
            return Err(SyncError::NotFound(format!(
                "Repository {}/{} not found",
                owner, repo
            )));
        }
        if status.as_u16() == 429 || (status.as_u16() == 403 && is_rate_limited(resp.headers())) {
            self.update_from_headers(quota_tracker, resp.headers());
            let reset_at = parse_reset_at_from_headers(resp.headers());
            return Err(SyncError::ApiRateLimit { reset_at });
        }
        if status.as_u16() == 403 {
            return Err(SyncError::Auth(format!(
                "GitHub API 403: {}/{}",
                owner, repo
            )));
        }
        if status.is_server_error() {
            tracing::warn!(
                status = %status,
                url = %url,
                owner = %owner,
                repo = %repo,
                "github: api server error"
            );
            return Err(SyncError::Network(format!(
                "GitHub API server error: {}",
                status
            )));
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            tracing::warn!(
                status = %status,
                url = %url,
                owner = %owner,
                repo = %repo,
                body = %body,
                "github: api error"
            );
            return Err(SyncError::Other(anyhow::anyhow!(
                "GitHub API error: {}",
                status
            )));
        }
        self.update_from_headers(quota_tracker, resp.headers());
        let info: crate::releases::GitHubRepoInfo = resp.json().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %url,
                owner = %owner,
                repo = %repo,
                "github: failed to parse repo info"
            );
            SyncError::Other(anyhow::anyhow!("Failed to parse repo info: {}", e))
        })?;
        Ok(RepoInfo {
            size: info.size * 1024,
            last_activity_at: info.pushed_at,
            default_branch: info.default_branch,
        })
    }

    async fn fetch_branches(
        &self,
        owner: &str,
        repo: &str,
        proxy: Option<&str>,
        token: Option<&str>,
        quota_tracker: &QuotaTracker,
        page: Option<u32>,
        search: Option<&str>,
    ) -> Result<BranchInfo, SyncError> {
        let client = build_client(proxy, None)?;
        let page_num = page.unwrap_or(1).max(1);
        let url = format!(
            "{}/repos/{}/{}/branches?per_page=100&page={}",
            self.api_base(),
            url_encode(owner),
            url_encode(repo),
            page_num
        );
        let builder = client
            .get(&url)
            .header("User-Agent", "RepoHarbor")
            .header("Accept", "application/vnd.github+json");
        let builder = if let Some(t) = token {
            self.authenticate(builder, t)
        } else {
            builder
        };
        let resp = builder.send().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %url,
                owner = %owner,
                repo = %repo,
                "github: api request failed"
            );
            SyncError::Network(format!("GitHub API request failed: {}", e))
        })?;
        let status = resp.status();
        if status.as_u16() == 404 {
            return Err(SyncError::NotFound(format!(
                "Repository {}/{} not found",
                owner, repo
            )));
        }
        if status.as_u16() == 429 || (status.as_u16() == 403 && is_rate_limited(resp.headers())) {
            self.update_from_headers(quota_tracker, resp.headers());
            let reset_at = parse_reset_at_from_headers(resp.headers());
            return Err(SyncError::ApiRateLimit { reset_at });
        }
        if status.as_u16() == 403 {
            return Err(SyncError::Auth(format!(
                "GitHub API 403: {}/{}",
                owner, repo
            )));
        }
        if status.is_server_error() {
            tracing::warn!(
                status = %status,
                url = %url,
                owner = %owner,
                repo = %repo,
                "github: api server error"
            );
            return Err(SyncError::Network(format!(
                "GitHub API server error: {}",
                status
            )));
        }
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            tracing::warn!(
                status = %status,
                url = %url,
                owner = %owner,
                repo = %repo,
                body = %body,
                "github: api error"
            );
            return Err(SyncError::Other(anyhow::anyhow!(
                "GitHub API error: {}",
                status
            )));
        }
        self.update_from_headers(quota_tracker, resp.headers());
        let branches_raw: Vec<GitHubBranchRaw> = resp.json().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %url,
                owner = %owner,
                repo = %repo,
                "github: failed to parse branches"
            );
            SyncError::Other(anyhow::anyhow!("Failed to parse branches: {}", e))
        })?;
        let has_more = branches_raw.len() >= 100;
        let mut branches: Vec<String> = branches_raw.into_iter().map(|b| b.name).collect();
        if let Some(q) = search {
            let q_lower = q.to_lowercase();
            branches.retain(|name| name.to_lowercase().contains(&q_lower));
        }
        let truncated = has_more;
        Ok(BranchInfo {
            branches,
            default_branch: None,
            truncated,
            page: page_num,
            has_more,
        })
    }

    async fn fetch_rate_limit(
        &self,
        client: &reqwest::Client,
        quota_tracker: &QuotaTracker,
    ) -> Result<crate::quota::QuotaStatus, reqwest::Error> {
        let resp = client
            .head(format!("{}/rate_limit", self.api_base()))
            .header("User-Agent", "RepoHarbor")
            .send()
            .await?;
        self.update_from_headers(quota_tracker, resp.headers());
        Ok(quota_tracker.status())
    }

    fn update_from_headers(&self, quota_tracker: &QuotaTracker, headers: &HeaderMap) {
        quota_tracker.update_from_headers(headers);
    }

    fn parse_url(&self, url: &str) -> Option<(String, String)> {
        if !url.contains("github.com") {
            return None;
        }
        crate::repo_identity::parse_owner_repo(url)
    }

    async fn download_asset(
        &self,
        url: &str,
        dest: &Path,
        proxy: Option<&str>,
        token: Option<&str>,
        timeout_seconds: Option<i64>,
    ) -> Result<(), SyncError> {
        let auth_headers: Option<reqwest::header::HeaderMap> = token.and_then(|t| {
            let mut headers = reqwest::header::HeaderMap::new();
            match format!("Bearer {}", t).parse() {
                Ok(val) => {
                    headers.insert("Authorization", val);
                    Some(headers)
                }
                Err(_) => None,
            }
        });
        crate::releases::download_asset_internal(
            url,
            dest,
            proxy,
            auth_headers.as_ref(),
            timeout_seconds,
        )
        .await
    }

    fn authenticate(
        &self,
        builder: reqwest::RequestBuilder,
        token: &str,
    ) -> reqwest::RequestBuilder {
        builder
            .header("Authorization", format!("Bearer {}", token))
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "RepoHarbor")
    }
}

#[derive(serde::Deserialize)]
struct GitHubReleaseRaw {
    tag_name: String,
    name: Option<String>,
    assets: Vec<GitHubAssetRaw>,
    #[serde(default)]
    published_at: Option<String>,
}

#[derive(serde::Deserialize)]
struct GitHubAssetRaw {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(serde::Deserialize)]
struct GitHubBranchRaw {
    name: String,
}

impl From<GitHubReleaseRaw> for Release {
    fn from(r: GitHubReleaseRaw) -> Self {
        let published_at = r
            .published_at
            .as_deref()
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.with_timezone(&chrono::Utc));
        Release {
            tag_name: r.tag_name,
            name: r.name,
            assets: r.assets.into_iter().map(|a| a.into()).collect(),
            published_at,
        }
    }
}

impl From<GitHubAssetRaw> for ReleaseAsset {
    fn from(a: GitHubAssetRaw) -> Self {
        ReleaseAsset {
            name: a.name,
            download_url: a.browser_download_url,
            size: a.size,
        }
    }
}

fn is_rate_limited(headers: &HeaderMap) -> bool {
    headers
        .get("x-ratelimit-remaining")
        .and_then(|v| v.to_str().ok())
        .map(|v| v == "0")
        .unwrap_or(false)
}

fn parse_reset_at_from_headers(headers: &HeaderMap) -> Option<chrono::DateTime<chrono::Utc>> {
    headers
        .get("x-ratelimit-reset")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<i64>().ok())
        .and_then(|ts| {
            chrono::DateTime::from_timestamp(ts, 0).map(|dt| dt.with_timezone(&chrono::Utc))
        })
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_url_github() {
        let platform = GitHubPlatform::default();
        assert_eq!(
            platform.parse_url("https://github.com/rust-lang/rust"),
            Some(("rust-lang".to_string(), "rust".to_string()))
        );
    }

    #[test]
    fn test_parse_url_with_dot_git() {
        let platform = GitHubPlatform::default();
        assert_eq!(
            platform.parse_url("https://github.com/rust-lang/rust.git"),
            Some(("rust-lang".to_string(), "rust".to_string()))
        );
    }

    #[test]
    fn test_parse_url_invalid() {
        let platform = GitHubPlatform::default();
        assert_eq!(platform.parse_url("https://gitlab.com/owner/repo"), None);
    }

    #[test]
    fn test_github_download_asset_accepts_token() {
        let platform = GitHubPlatform::default();
        let _ = platform.authenticate(
            reqwest::Client::new().get("https://github.com"),
            "test-token",
        );
    }

    #[test]
    fn test_github_fetch_releases_trait_has_token_param() {
        let platform = GitHubPlatform::default();
        let qt = QuotaTracker::new();
        drop(async move {
            platform
                .fetch_releases("owner", "repo", None, Some("tok"), &qt, None)
                .await
        });
    }
}
