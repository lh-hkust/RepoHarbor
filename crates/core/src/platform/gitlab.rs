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

fn gitlab_project_id(owner: &str, repo: &str) -> String {
    format!("{}%2F{}", url_encode(owner), url_encode(repo))
}

fn parse_reset_at_from_headers(headers: &HeaderMap) -> Option<chrono::DateTime<chrono::Utc>> {
    headers
        .get("ratelimit-reset")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<i64>().ok())
        .and_then(|ts| {
            chrono::DateTime::from_timestamp(ts, 0).map(|dt| dt.with_timezone(&chrono::Utc))
        })
}

pub struct GitLabPlatform {
    base_url: String,
}

impl GitLabPlatform {
    pub fn new() -> Self {
        Self {
            base_url: "https://gitlab.com".to_string(),
        }
    }

    pub fn with_base_url(base_url: &str) -> Self {
        Self {
            base_url: base_url.trim_end_matches('/').to_string(),
        }
    }
}

impl Default for GitLabPlatform {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait::async_trait]
impl GitPlatform for GitLabPlatform {
    fn name(&self) -> &str {
        "gitlab"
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
        let project_id = gitlab_project_id(owner, repo);
        let url = format!(
            "{}/api/v4/projects/{}/releases?per_page=100",
            self.base_url, project_id
        );
        let builder = client.get(&url).header("Accept", "application/json");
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
                "gitlab: api request failed"
            );
            SyncError::Network(format!("GitLab API request failed: {}", e))
        })?;
        let status = resp.status();
        if status.as_u16() == 404 {
            return Err(SyncError::NotFound(format!(
                "Project {}/{} not found",
                owner, repo
            )));
        }
        if status.as_u16() == 429 {
            self.update_from_headers(quota_tracker, resp.headers());
            let reset_at = parse_reset_at_from_headers(resp.headers());
            return Err(SyncError::ApiRateLimit { reset_at });
        }
        if status.as_u16() == 403 {
            self.update_from_headers(quota_tracker, resp.headers());
            return Err(SyncError::Auth(format!(
                "GitLab API 403: {}/{}",
                owner, repo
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
                "gitlab: api error"
            );
            return Err(SyncError::Other(anyhow::anyhow!(
                "GitLab API error: {}",
                status
            )));
        }
        self.update_from_headers(quota_tracker, resp.headers());
        let gl_releases: Vec<GitLabReleaseRaw> = resp.json().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %url,
                owner = %owner,
                repo = %repo,
                "gitlab: failed to parse releases"
            );
            SyncError::Other(anyhow::anyhow!("Failed to parse GitLab releases: {}", e))
        })?;
        Ok(gl_releases.into_iter().map(|r| r.into()).collect())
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
        let project_id = gitlab_project_id(owner, repo);
        let url = format!("{}/api/v4/projects/{}", self.base_url, project_id);
        let builder = client.get(&url).header("Accept", "application/json");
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
                "gitlab: api request failed"
            );
            SyncError::Network(format!("GitLab API request failed: {}", e))
        })?;
        let status = resp.status();
        if status.as_u16() == 404 {
            return Err(SyncError::NotFound(format!(
                "Project {}/{} not found",
                owner, repo
            )));
        }
        if status.as_u16() == 429 {
            self.update_from_headers(quota_tracker, resp.headers());
            let reset_at = parse_reset_at_from_headers(resp.headers());
            return Err(SyncError::ApiRateLimit { reset_at });
        }
        if status.as_u16() == 403 {
            self.update_from_headers(quota_tracker, resp.headers());
            return Err(SyncError::Auth(format!(
                "GitLab API 403: {}/{}",
                owner, repo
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
                "gitlab: api error"
            );
            return Err(SyncError::Other(anyhow::anyhow!(
                "GitLab API error: {}",
                status
            )));
        }
        self.update_from_headers(quota_tracker, resp.headers());
        let info: GitLabProjectInfo = resp.json().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %url,
                owner = %owner,
                repo = %repo,
                "gitlab: failed to parse project info"
            );
            SyncError::Other(anyhow::anyhow!("Failed to parse project info: {}", e))
        })?;
        Ok(RepoInfo {
            size: info.size * 1024,
            last_activity_at: info.last_activity_at,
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
        let project_id = gitlab_project_id(owner, repo);
        let page_num = page.unwrap_or(1).max(1);
        let url = format!(
            "{}/api/v4/projects/{}/repository/branches?per_page=100&page={}",
            self.base_url, project_id, page_num
        );
        let builder = client.get(&url).header("Accept", "application/json");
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
                "gitlab: api request failed"
            );
            SyncError::Network(format!("GitLab API request failed: {}", e))
        })?;
        let status = resp.status();
        if status.as_u16() == 404 {
            return Err(SyncError::NotFound(format!(
                "Project {}/{} not found",
                owner, repo
            )));
        }
        if status.as_u16() == 429 {
            self.update_from_headers(quota_tracker, resp.headers());
            let reset_at = parse_reset_at_from_headers(resp.headers());
            return Err(SyncError::ApiRateLimit { reset_at });
        }
        if status.as_u16() == 403 {
            self.update_from_headers(quota_tracker, resp.headers());
            return Err(SyncError::Auth(format!(
                "GitLab API 403: {}/{}",
                owner, repo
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
                "gitlab: api error"
            );
            return Err(SyncError::Other(anyhow::anyhow!(
                "GitLab API error: {}",
                status
            )));
        }
        self.update_from_headers(quota_tracker, resp.headers());
        let branches_raw: Vec<GitLabBranchRaw> = resp.json().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %url,
                owner = %owner,
                repo = %repo,
                "gitlab: failed to parse branches"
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
        let url = format!("{}/api/v4/projects", self.base_url);
        let resp = client
            .head(&url)
            .header("User-Agent", "RepoHarbor")
            .send()
            .await?;
        self.update_from_headers(quota_tracker, resp.headers());
        Ok(quota_tracker.status())
    }

    fn update_from_headers(&self, quota_tracker: &QuotaTracker, headers: &HeaderMap) {
        let remaining = headers
            .get("ratelimit-remaining")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u32>().ok());
        let limit = headers
            .get("ratelimit-limit")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u32>().ok());
        let reset_at = headers
            .get("ratelimit-reset")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<i64>().ok())
            .and_then(|ts| {
                chrono::DateTime::from_timestamp(ts, 0).map(|dt| dt.with_timezone(&chrono::Utc))
            });
        if remaining.is_some() || limit.is_some() || reset_at.is_some() {
            quota_tracker.update_state(remaining, limit, reset_at);
        }
    }

    fn parse_url(&self, url: &str) -> Option<(String, String)> {
        let base_host = self
            .base_url
            .strip_prefix("https://")
            .or_else(|| self.base_url.strip_prefix("http://"))
            .unwrap_or(&self.base_url)
            .split('/')
            .next()
            .unwrap_or("");
        if !url.contains(base_host) {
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
        let auth_headers: Option<reqwest::header::HeaderMap> = token.map(|t| {
            let mut headers = reqwest::header::HeaderMap::new();
            headers.insert(
                "PRIVATE-TOKEN",
                t.parse().unwrap_or_else(|_| "".parse().unwrap()),
            );
            headers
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
            .header("PRIVATE-TOKEN", token)
            .header("Accept", "application/json")
    }
}

#[derive(serde::Deserialize)]
struct GitLabReleaseRaw {
    tag_name: String,
    name: Option<String>,
    assets: GitLabAssetsRaw,
    #[serde(default)]
    released_at: Option<String>,
}

#[derive(serde::Deserialize)]
struct GitLabAssetsRaw {
    links: Vec<GitLabLinkRaw>,
}

#[derive(serde::Deserialize)]
struct GitLabLinkRaw {
    name: String,
    direct_asset_url: String,
    size: Option<u64>,
}

#[derive(serde::Deserialize)]
struct GitLabProjectInfo {
    #[serde(default)]
    size: u64,
    #[serde(default)]
    last_activity_at: Option<String>,
    #[serde(default)]
    default_branch: Option<String>,
}

#[derive(serde::Deserialize)]
struct GitLabBranchRaw {
    name: String,
}

impl From<GitLabReleaseRaw> for Release {
    fn from(r: GitLabReleaseRaw) -> Self {
        let published_at = r
            .released_at
            .as_deref()
            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.with_timezone(&chrono::Utc));
        Release {
            tag_name: r.tag_name,
            name: r.name,
            assets: r
                .assets
                .links
                .into_iter()
                .map(|l| ReleaseAsset {
                    name: l.name,
                    download_url: l.direct_asset_url,
                    size: l.size.unwrap_or(0),
                })
                .collect(),
            published_at,
        }
    }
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
    fn test_parse_url_gitlab() {
        let platform = GitLabPlatform::new();
        assert_eq!(
            platform.parse_url("https://gitlab.com/owner/repo"),
            Some(("owner".to_string(), "repo".to_string()))
        );
    }

    #[test]
    fn test_parse_url_self_hosted() {
        let platform = GitLabPlatform::with_base_url("https://gitlab.example.com");
        assert_eq!(
            platform.parse_url("https://gitlab.example.com/owner/repo"),
            Some(("owner".to_string(), "repo".to_string()))
        );
    }

    #[test]
    fn test_parse_url_github_returns_none() {
        let platform = GitLabPlatform::new();
        assert_eq!(platform.parse_url("https://github.com/owner/repo"), None);
    }

    #[test]
    fn test_download_asset_accepts_token() {
        let platform = GitLabPlatform::new();
        let _ = platform.authenticate(
            reqwest::Client::new().get("https://gitlab.com"),
            "test-token",
        );
    }

    #[test]
    fn test_gitlab_fetch_releases_trait_has_token_param() {
        let platform = GitLabPlatform::new();
        let qt = QuotaTracker::new();
        drop(async move {
            platform
                .fetch_releases("owner", "repo", None, Some("tok"), &qt, None)
                .await
        });
    }

    #[test]
    fn test_gitlab_fetch_rate_limit_uses_client() {
        let platform = GitLabPlatform::new();
        let qt = QuotaTracker::new();
        let client = reqwest::Client::new();
        drop(async move { platform.fetch_rate_limit(&client, &qt).await });
    }

    #[test]
    fn test_gitlab_release_size_populated() {
        let json = r#"[{"tag_name":"v1.0","name":"Release 1.0","assets":{"links":[{"name":"binary","direct_asset_url":"https://gitlab.com/test/-/releases/v1.0/downloads/binary","size":12345}]}}]"#;
        let releases: Vec<GitLabReleaseRaw> = serde_json::from_str(json).unwrap();
        let release: Release = releases.into_iter().next().unwrap().into();
        assert_eq!(release.assets[0].size, 12345);
    }

    #[test]
    fn test_gitlab_link_raw_deserializes_size() {
        let json = r#"{"name":"test","direct_asset_url":"https://example.com/test","size":9999}"#;
        let link: GitLabLinkRaw = serde_json::from_str(json).unwrap();
        assert_eq!(link.size, Some(9999));
    }

    #[test]
    fn test_gitlab_link_raw_size_null_defaults_to_zero() {
        let json = r#"{"name":"test","direct_asset_url":"https://example.com/test","size":null}"#;
        let link: GitLabLinkRaw = serde_json::from_str(json).unwrap();
        assert_eq!(link.size, None);
        let release = GitLabReleaseRaw {
            tag_name: "v1".to_string(),
            name: None,
            assets: GitLabAssetsRaw { links: vec![link] },
            released_at: None,
        };
        let r: Release = release.into();
        assert_eq!(r.assets[0].size, 0);
    }
}
