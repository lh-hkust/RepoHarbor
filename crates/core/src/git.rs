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
    ) -> Result<String, SyncError> {
        let mut cmd = self.base_command(None);
        cmd.args(["clone", "--depth", "1", "--sparse"]);
        if !branch.is_empty() {
            cmd.args(["--branch", branch]);
        }
        cmd.arg(url).arg(dest);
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
