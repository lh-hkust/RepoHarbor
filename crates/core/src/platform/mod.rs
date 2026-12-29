use crate::error::SyncError;
use crate::quota::QuotaTracker;
use reqwest::header::HeaderMap;
use serde::{Deserialize, Serialize};

pub mod account;
pub mod detection;
pub mod github;
pub mod github_account;
pub mod gitlab;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Release {
    pub tag_name: String,
    pub name: Option<String>,
    pub assets: Vec<ReleaseAsset>,
    pub published_at: Option<chrono::DateTime<chrono::Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseAsset {
    pub name: String,
    pub download_url: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoInfo {
    pub size: u64,
    pub last_activity_at: Option<String>,
    pub default_branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BranchInfo {
    pub branches: Vec<String>,
    pub default_branch: Option<String>,
    pub truncated: bool,
    /// 1-based page number returned by the platform.
    #[serde(default = "default_page")]
    pub page: u32,
    /// True when more pages are likely available on the platform.
    #[serde(default)]
    pub has_more: bool,
}

fn default_page() -> u32 {
    1
}

#[async_trait::async_trait]
#[allow(clippy::too_many_arguments)]
pub trait GitPlatform: Send + Sync {
    fn name(&self) -> &str;
    async fn fetch_releases(
        &self,
        owner: &str,
        repo: &str,
        proxy: Option<&str>,
        token: Option<&str>,
        quota_tracker: &QuotaTracker,
        timeout_seconds: Option<i64>,
    ) -> Result<Vec<Release>, SyncError>;
    async fn fetch_repo_info(
        &self,
        _owner: &str,
        _repo: &str,
        _proxy: Option<&str>,
        _token: Option<&str>,
        _quota_tracker: &QuotaTracker,
        _timeout_seconds: Option<i64>,
    ) -> Result<RepoInfo, SyncError> {
        Err(SyncError::Other(anyhow::anyhow!(
            "fetch_repo_info not implemented"
        )))
    }
    async fn fetch_branches(
        &self,
        _owner: &str,
        _repo: &str,
        _proxy: Option<&str>,
        _token: Option<&str>,
        _quota_tracker: &QuotaTracker,
        _page: Option<u32>,
        _search: Option<&str>,
    ) -> Result<BranchInfo, SyncError> {
        Err(SyncError::Other(anyhow::anyhow!(
            "fetch_branches not implemented"
        )))
    }
    async fn fetch_rate_limit(
        &self,
        client: &reqwest::Client,
        quota_tracker: &QuotaTracker,
    ) -> Result<crate::quota::QuotaStatus, reqwest::Error>;
    fn update_from_headers(&self, quota_tracker: &QuotaTracker, headers: &HeaderMap);
    fn parse_url(&self, url: &str) -> Option<(String, String)>;
    async fn download_asset(
        &self,
        url: &str,
        dest: &std::path::Path,
        proxy: Option<&str>,
        token: Option<&str>,
        timeout_seconds: Option<i64>,
    ) -> Result<(), SyncError>;
    fn authenticate(
        &self,
        builder: reqwest::RequestBuilder,
        token: &str,
    ) -> reqwest::RequestBuilder;
}

pub fn create_platform(platform: &str, base_url: Option<&str>) -> Option<Box<dyn GitPlatform>> {
    match platform {
        "github" => Some(Box::new(github::GitHubPlatform::with_base_url(base_url))),
        "gitlab" => Some(Box::new(
            base_url
                .map(gitlab::GitLabPlatform::with_base_url)
                .unwrap_or_default(),
        )),
        _ => None,
    }
}

pub struct PlatformRegistry {
    platforms: std::collections::HashMap<String, Box<dyn GitPlatform>>,
}

impl PlatformRegistry {
    pub fn new() -> Self {
        Self {
            platforms: std::collections::HashMap::new(),
        }
    }

    pub fn register(&mut self, platform: Box<dyn GitPlatform>) {
        let name = platform.name().to_string();
        self.platforms.insert(name, platform);
    }

    pub fn get(&self, platform: &str) -> Option<&dyn GitPlatform> {
        self.platforms.get(platform).map(|p| p.as_ref())
    }

    pub fn list(&self) -> Vec<&str> {
        self.platforms.keys().map(|s| s.as_str()).collect()
    }
}

impl Default for PlatformRegistry {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct MockPlatform {
        name: String,
    }

    #[async_trait::async_trait]
    impl GitPlatform for MockPlatform {
        fn name(&self) -> &str {
            &self.name
        }
        async fn fetch_releases(
            &self,
            _: &str,
            _: &str,
            _: Option<&str>,
            _: Option<&str>,
            _: &QuotaTracker,
            _: Option<i64>,
        ) -> Result<Vec<Release>, SyncError> {
            Ok(vec![])
        }
        async fn fetch_rate_limit(
            &self,
            _: &reqwest::Client,
            _: &QuotaTracker,
        ) -> Result<crate::quota::QuotaStatus, reqwest::Error> {
            unimplemented!()
        }
        fn update_from_headers(&self, _: &QuotaTracker, _: &HeaderMap) {}
        fn parse_url(&self, _: &str) -> Option<(String, String)> {
            None
        }
        async fn download_asset(
            &self,
            _: &str,
            _: &std::path::Path,
            _: Option<&str>,
            _: Option<&str>,
            _: Option<i64>,
        ) -> Result<(), SyncError> {
            Ok(())
        }
        fn authenticate(&self, b: reqwest::RequestBuilder, _: &str) -> reqwest::RequestBuilder {
            b
        }
    }

    #[test]
    fn test_registry_register_and_get() {
        let mut registry = PlatformRegistry::new();
        registry.register(Box::new(MockPlatform {
            name: "github".to_string(),
        }));
        assert!(registry.get("github").is_some());
        assert!(registry.get("gitlab").is_none());
    }

    #[test]
    fn test_registry_list() {
        let mut registry = PlatformRegistry::new();
        registry.register(Box::new(MockPlatform {
            name: "github".to_string(),
        }));
        registry.register(Box::new(MockPlatform {
            name: "gitlab".to_string(),
        }));
        let mut names = registry.list();
        names.sort();
        assert_eq!(names, vec!["github", "gitlab"]);
    }

    #[test]
    fn test_create_platform_github() {
        let p = create_platform("github", None);
        assert!(p.is_some());
        assert_eq!(p.unwrap().name(), "github");
    }

    #[test]
    fn test_create_platform_gitlab() {
        let p = create_platform("gitlab", None);
        assert!(p.is_some());
        assert_eq!(p.unwrap().name(), "gitlab");
    }

    #[test]
    fn test_create_platform_gitlab_with_base_url() {
        let p = create_platform("gitlab", Some("https://gitlab.example.com"));
        assert!(p.is_some());
        assert_eq!(p.unwrap().name(), "gitlab");
    }

    #[test]
    fn test_create_platform_unknown() {
        assert!(create_platform("bitbucket", None).is_none());
    }
}
