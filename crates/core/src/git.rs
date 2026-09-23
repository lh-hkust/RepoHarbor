use crate::error::SyncError;
use std::path::Path;
use tokio::process::Command;

pub use crate::utils::redact_credentials;

pub struct GitCommand {
    git_path: String,
}

impl GitCommand {
    pub fn new(git_path: Option<&str>) -> Self {
        Self {
            git_path: git_path.unwrap_or("git").to_string(),
        }
    }

    fn base_command(&self, dir: Option<&Path>) -> Command {
        let mut cmd = Command::new(&self.git_path);
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        cmd.kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x08000000);
        if let Some(d) = dir {
            cmd.current_dir(d);
        }
        cmd
    }

    pub async fn clone_shallow(
        &self,
        url: &str,
        branch: &str,
        dest: &Path,
        proxy: Option<&str>,
        token: Option<&str>,
        platform: &str,
    ) -> Result<String, SyncError> {
        let final_url = match token {
            Some(t) => inject_token(url, t, platform),
            None => url.to_string(),
        };
        tracing::debug!(
            url = %redact_credentials(&final_url),
            branch = %branch,
            dest = %dest.display(),
            "git: starting shallow clone"
        );
        let mut cmd = self.base_command(None);
        cmd.args(["clone", "--depth", "1", "--sparse"]);
        if !branch.is_empty() {
            cmd.args(["--branch", branch]);
        }
        cmd.arg(&final_url).arg(dest);
        if let Some(p) = proxy {
            cmd.arg("-c").arg(format!("http.proxy={}", p));
        }
        let output = cmd.output().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %redact_credentials(&final_url),
                branch = %branch,
                dest = %dest.display(),
                "git: failed to spawn clone process"
            );
            SyncError::Other(anyhow::anyhow!("git failed: {}", e))
        })?;
        if !output.status.success() {
            let stderr = crate::utils::redact_credentials(&String::from_utf8_lossy(&output.stderr));
            return Err(SyncError::from_git_stderr(
                &stderr,
                output.status.code().unwrap_or(-1),
            ));
        }
        self.rev_parse_head(dest).await
    }

    pub async fn sparse_checkout_set(&self, repo_dir: &Path, path: &str) -> Result<(), SyncError> {
        tracing::debug!(
            repo_dir = %repo_dir.display(),
            path = %path,
            "git: starting sparse-checkout set"
        );
        let mut cmd = self.base_command(Some(repo_dir));
        cmd.args(["sparse-checkout", "set", "--no-cone", path]);
        let output = cmd.output().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                repo_dir = %repo_dir.display(),
                path = %path,
                "git: failed to spawn sparse-checkout set process"
            );
            SyncError::Other(anyhow::anyhow!("git failed: {}", e))
        })?;
        if !output.status.success() {
            let stderr = crate::utils::redact_credentials(&String::from_utf8_lossy(&output.stderr));
            return Err(SyncError::from_git_stderr(
                &stderr,
                output.status.code().unwrap_or(-1),
            ));
        }
        Ok(())
    }

    pub async fn sparse_checkout_disable(&self, repo_dir: &Path) -> Result<(), SyncError> {
        tracing::debug!(
            repo_dir = %repo_dir.display(),
            "git: starting sparse-checkout disable"
        );
        let mut cmd = self.base_command(Some(repo_dir));
        cmd.args(["sparse-checkout", "disable"]);
        let output = cmd.output().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                repo_dir = %repo_dir.display(),
                "git: failed to spawn sparse-checkout disable process"
            );
            SyncError::Other(anyhow::anyhow!("git failed: {}", e))
        })?;
        if !output.status.success() {
            let stderr = crate::utils::redact_credentials(&String::from_utf8_lossy(&output.stderr));
            return Err(SyncError::from_git_stderr(
                &stderr,
                output.status.code().unwrap_or(-1),
            ));
        }
        Ok(())
    }

    pub async fn rev_parse_head(&self, repo_dir: &Path) -> Result<String, SyncError> {
        tracing::debug!(
            repo_dir = %repo_dir.display(),
            "git: starting rev-parse HEAD"
        );
        let mut cmd = self.base_command(Some(repo_dir));
        cmd.args(["rev-parse", "HEAD"]);
        let output = cmd.output().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                repo_dir = %repo_dir.display(),
                "git: failed to spawn rev-parse process"
            );
            SyncError::Other(anyhow::anyhow!("git failed: {}", e))
        })?;
        if !output.status.success() {
            let stderr = crate::utils::redact_credentials(&String::from_utf8_lossy(&output.stderr));
            return Err(SyncError::from_git_stderr(
                &stderr,
                output.status.code().unwrap_or(-1),
            ));
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }

    pub fn log_commit_date(&self, repo_path: &Path) -> Result<String, SyncError> {
        tracing::debug!(
            repo_path = %repo_path.display(),
            "git: starting log commit date"
        );
        let mut cmd = std::process::Command::new(&self.git_path);
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.current_dir(repo_path);
        cmd.args(["log", "-1", "--format=%cI"]);
        let output = cmd.output().map_err(|e| {
            tracing::warn!(
                error = %e,
                repo_path = %repo_path.display(),
                "git: failed to spawn log process"
            );
            SyncError::Other(anyhow::anyhow!("git log failed: {}", e))
        })?;
        if !output.status.success() {
            return Err(SyncError::Other(anyhow::anyhow!(
                "git log exit code: {}",
                output.status.code().unwrap_or(-1)
            )));
        }
        String::from_utf8(output.stdout)
            .map(|s| s.trim().to_string())
            .map_err(|e| SyncError::Other(anyhow::anyhow!("invalid utf8: {}", e)))
    }
}

fn inject_token(url: &str, token: &str, platform: &str) -> String {
    if !url.starts_with("https://") {
        tracing::warn!(url = %url, "git: token injection skipped: URL is not HTTPS");
        return url.to_string();
    }
    if platform == "gitlab" {
        url.replacen("https://", &format!("https://oauth2:{}@", token), 1)
    } else {
        url.replacen("https://", &format!("https://{}@", token), 1)
    }
}

#[cfg(test)]
mod tests {
    use super::inject_token;
    use crate::utils::redact_credentials;

    #[test]
    fn inject_token_github() {
        let url = "https://github.com/owner/repo.git";
        let result = inject_token(url, "ghp_token", "github");
        assert_eq!(result, "https://ghp_token@github.com/owner/repo.git");
    }

    #[test]
    fn inject_token_gitlab() {
        let url = "https://gitlab.com/owner/repo.git";
        let result = inject_token(url, "glpat_token", "gitlab");
        assert_eq!(
            result,
            "https://oauth2:glpat_token@gitlab.com/owner/repo.git"
        );
    }

    #[test]
    fn inject_token_non_https_unchanged() {
        let url = "http://example.com/repo.git";
        let result = inject_token(url, "token", "github");
        assert_eq!(result, "http://example.com/repo.git");
    }

    #[test]
    fn redact_credentials_removes_token() {
        let stderr = "fatal: could not read from https://ghp_token@github.com/owner/repo.git";
        let redacted = redact_credentials(stderr);
        assert!(!redacted.contains("ghp_token"));
        assert!(redacted.contains("https://***@github.com"));
    }

    #[test]
    fn redact_credentials_handles_gitlab_url() {
        let stderr = "error: https://oauth2:glpat_token@gitlab.com/owner/repo.git not found";
        let redacted = redact_credentials(stderr);
        assert!(!redacted.contains("glpat_token"));
        assert!(redacted.contains("https://***@gitlab.com"));
    }

    #[test]
    fn redact_credentials_no_url_unchanged() {
        let stderr = "fatal: not a git repository";
        let redacted = redact_credentials(stderr);
        assert_eq!(redacted, stderr);
    }
}
