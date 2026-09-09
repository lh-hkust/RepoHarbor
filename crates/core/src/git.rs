use crate::error::SyncError;
use std::path::Path;
use std::process::Command;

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
        if let Some(d) = dir {
            cmd.current_dir(d);
        }
        cmd
    }

    pub fn clone_shallow(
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
        let mut cmd = self.base_command(None);
        cmd.args(["clone", "--depth", "1", "--sparse"]);
        if !branch.is_empty() {
            cmd.args(["--branch", branch]);
        }
        cmd.arg(&final_url).arg(dest);
        if let Some(p) = proxy {
            cmd.arg("-c").arg(format!("http.proxy={}", p));
        }
        let output = cmd
            .output()
            .map_err(|e| SyncError::Other(anyhow::anyhow!("git failed: {}", e)))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(SyncError::from_git_stderr(
                &stderr,
                output.status.code().unwrap_or(-1),
            ));
        }
        self.rev_parse_head(dest)
    }

    pub fn sparse_checkout_set(&self, repo_dir: &Path, path: &str) -> Result<(), SyncError> {
        let mut cmd = self.base_command(Some(repo_dir));
        cmd.args(["sparse-checkout", "set", "--no-cone", path]);
        let output = cmd
            .output()
            .map_err(|e| SyncError::Other(anyhow::anyhow!("git failed: {}", e)))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(SyncError::from_git_stderr(
                &stderr,
                output.status.code().unwrap_or(-1),
            ));
        }
        Ok(())
    }

    pub fn sparse_checkout_disable(&self, repo_dir: &Path) -> Result<(), SyncError> {
        let mut cmd = self.base_command(Some(repo_dir));
        cmd.args(["sparse-checkout", "disable"]);
        let output = cmd
            .output()
            .map_err(|e| SyncError::Other(anyhow::anyhow!("git failed: {}", e)))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(SyncError::from_git_stderr(
                &stderr,
                output.status.code().unwrap_or(-1),
            ));
        }
        Ok(())
    }

    pub fn rev_parse_head(&self, repo_dir: &Path) -> Result<String, SyncError> {
        let mut cmd = self.base_command(Some(repo_dir));
        cmd.args(["rev-parse", "HEAD"]);
        let output = cmd
            .output()
            .map_err(|e| SyncError::Other(anyhow::anyhow!("git failed: {}", e)))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(SyncError::from_git_stderr(
                &stderr,
                output.status.code().unwrap_or(-1),
            ));
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }
}

fn inject_token(url: &str, token: &str, platform: &str) -> String {
    if platform == "gitlab" {
        url.replacen("https://", &format!("https://oauth2:{}@", token), 1)
    } else {
        url.replacen("https://", &format!("https://{}@", token), 1)
    }
}

#[cfg(test)]
mod tests {
    use super::inject_token;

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
        assert_eq!(result, "https://oauth2:glpat_token@gitlab.com/owner/repo.git");
    }

    #[test]
    fn inject_token_non_https_unchanged() {
        let url = "http://example.com/repo.git";
        let result = inject_token(url, "token", "github");
        assert_eq!(result, "http://example.com/repo.git");
    }
}
