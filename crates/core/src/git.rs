use crate::error::SyncError;
use crate::process::{hidden_command, hidden_command_tokio};
use std::path::Path;
use std::sync::Arc;
use tokio::process::Command;

pub use crate::utils::redact_credentials;

#[derive(Debug, Clone)]
pub struct ProgressEvent {
    pub task_id: String,
    pub item_id: String,
    pub phase: String,
    pub percent: u8,
    pub current: u64,
    pub total: u64,
}

pub type ProgressCallback = Arc<dyn Fn(ProgressEvent) + Send + Sync>;

#[async_trait::async_trait]
pub trait GitBackend: Send + Sync {
    async fn clone_shallow(
        &self,
        url: &str,
        branch: &str,
        dest: &Path,
        proxy: Option<&str>,
        token: Option<&str>,
        platform: &str,
    ) -> Result<String, SyncError>;

    #[allow(clippy::too_many_arguments)]
    async fn clone_shallow_with_progress(
        &self,
        url: &str,
        branch: &str,
        dest: &Path,
        proxy: Option<&str>,
        token: Option<&str>,
        platform: &str,
        progress: Option<ProgressCallback>,
    ) -> Result<String, SyncError>;

    async fn sparse_checkout_set(&self, repo_dir: &Path, path: &str) -> Result<(), SyncError>;

    async fn sparse_checkout_disable(&self, repo_dir: &Path) -> Result<(), SyncError>;

    async fn rev_parse_head(&self, repo_dir: &Path) -> Result<String, SyncError>;

    fn log_commit_date(&self, repo_path: &Path) -> Result<String, SyncError>;
}

pub struct CliGitBackend {
    git_path: String,
}

impl CliGitBackend {
    pub fn new(git_path: Option<&str>) -> Self {
        Self {
            git_path: git_path.unwrap_or("git").to_string(),
        }
    }

    fn base_command(&self, dir: Option<&Path>) -> Command {
        #[cfg(windows)]
        let mut cmd = hidden_command_tokio(&self.git_path);
        #[cfg(not(windows))]
        let mut cmd = match command_mode() {
            CommandMode::IoniceNice => {
                let mut c = hidden_command_tokio("ionice");
                c.args([
                    "-c",
                    "2",
                    "-n",
                    "7",
                    "nice",
                    "-n",
                    "10",
                    self.git_path.as_str(),
                ]);
                c
            }
            CommandMode::NiceOnly => {
                let mut c = hidden_command_tokio("nice");
                c.args(["-n", "10", self.git_path.as_str()]);
                c
            }
            CommandMode::Direct => hidden_command_tokio(&self.git_path),
        };

        cmd.env("GIT_TERMINAL_PROMPT", "0");
        cmd.kill_on_drop(true);
        set_low_priority(&mut cmd);
        if let Some(d) = dir {
            cmd.current_dir(d);
        }
        cmd
    }

    fn base_command_sync(&self, dir: Option<&Path>) -> std::process::Command {
        #[cfg(windows)]
        let mut cmd = hidden_command(&self.git_path);
        #[cfg(not(windows))]
        let mut cmd = match command_mode() {
            CommandMode::IoniceNice => {
                let mut c = hidden_command("ionice");
                c.args([
                    "-c",
                    "2",
                    "-n",
                    "7",
                    "nice",
                    "-n",
                    "10",
                    self.git_path.as_str(),
                ]);
                c
            }
            CommandMode::NiceOnly => {
                let mut c = hidden_command("nice");
                c.args(["-n", "10", self.git_path.as_str()]);
                c
            }
            CommandMode::Direct => hidden_command(&self.git_path),
        };

        cmd.env("GIT_TERMINAL_PROMPT", "0");
        set_low_priority_sync(&mut cmd);
        if let Some(d) = dir {
            cmd.current_dir(d);
        }
        cmd
    }
}

fn set_low_priority(cmd: &mut Command) {
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW is already applied by `hidden_command_tokio`; here
        // we only add the priority class. We re-set both flags together
        // because `creation_flags` overwrites the previous value.
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x00004000;
        cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

fn set_low_priority_sync(cmd: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW is already applied by `hidden_command`; here we
        // only add the priority class. `creation_flags` overwrites, so we
        // set both together.
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x00004000;
        cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

#[cfg(not(windows))]
fn command_available(cmd: &str) -> bool {
    hidden_command(cmd)
        .arg("--version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok()
}

#[cfg(not(windows))]
#[derive(Clone, Copy)]
enum CommandMode {
    IoniceNice,
    NiceOnly,
    Direct,
}

#[cfg(not(windows))]
fn command_mode() -> CommandMode {
    static MODE: std::sync::OnceLock<CommandMode> = std::sync::OnceLock::new();
    *MODE.get_or_init(|| {
        let ionice_ok = command_available("ionice");
        let nice_ok = command_available("nice");
        match (ionice_ok, nice_ok) {
            (true, true) => CommandMode::IoniceNice,
            (false, true) => {
                tracing::warn!("git: ionice not available, falling back to nice only");
                CommandMode::NiceOnly
            }
            _ => {
                tracing::warn!(
                    "git: nice/ionice not available, falling back to direct git execution"
                );
                CommandMode::Direct
            }
        }
    })
}

fn progress_regex() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(
            r"(Counting objects|Receiving objects|Resolving deltas):\s+(\d+)%\s*\((\d+)/(\d+)\)",
        )
        .unwrap()
    })
}

fn parse_progress_line(line: &str) -> Option<ProgressEvent> {
    let re = progress_regex();
    let caps = re.captures(line)?;
    let phase = match &caps[1] {
        "Counting objects" => "counting",
        "Receiving objects" => "receiving",
        "Resolving deltas" => "resolving",
        _ => return None,
    };
    Some(ProgressEvent {
        task_id: String::new(),
        item_id: String::new(),
        phase: phase.to_string(),
        percent: caps[2].parse().unwrap_or(0),
        current: caps[3].parse().unwrap_or(0),
        total: caps[4].parse().unwrap_or(0),
    })
}

#[async_trait::async_trait]
impl GitBackend for CliGitBackend {
    async fn clone_shallow(
        &self,
        url: &str,
        branch: &str,
        dest: &Path,
        proxy: Option<&str>,
        token: Option<&str>,
        platform: &str,
    ) -> Result<String, SyncError> {
        self.clone_shallow_with_progress(url, branch, dest, proxy, token, platform, None)
            .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn clone_shallow_with_progress(
        &self,
        url: &str,
        branch: &str,
        dest: &Path,
        proxy: Option<&str>,
        token: Option<&str>,
        platform: &str,
        progress: Option<ProgressCallback>,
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
        cmd.stderr(std::process::Stdio::piped());
        cmd.stdout(std::process::Stdio::null());

        let mut child = cmd.spawn().map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %redact_credentials(&final_url),
                branch = %branch,
                dest = %dest.display(),
                "git: failed to spawn clone process"
            );
            SyncError::Other(anyhow::anyhow!("git failed: {}", e))
        })?;

        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| SyncError::Other(anyhow::anyhow!("git: failed to capture stderr")))?;
        use tokio::io::AsyncBufReadExt;
        let mut reader = tokio::io::BufReader::new(stderr);
        let mut buf = String::new();
        let mut non_progress_lines = Vec::new();
        let mut last_progress_time = std::time::Instant::now() - std::time::Duration::from_secs(2);

        loop {
            buf.clear();
            match reader.read_line(&mut buf).await {
                Ok(0) => break,
                Ok(_) => {
                    let line = buf.trim_end();
                    if line.is_empty() {
                        continue;
                    }
                    if let Some(pe) = parse_progress_line(line) {
                        if last_progress_time.elapsed() >= std::time::Duration::from_secs(1) {
                            if let Some(cb) = &progress {
                                cb(pe);
                            }
                            last_progress_time = std::time::Instant::now();
                        }
                    } else {
                        non_progress_lines.push(line.to_string());
                    }
                }
                Err(_) => break,
            }
        }

        let status = child.wait().await.map_err(|e| {
            tracing::warn!(
                error = %e,
                url = %redact_credentials(&final_url),
                branch = %branch,
                dest = %dest.display(),
                "git: failed to wait for clone process"
            );
            SyncError::Other(anyhow::anyhow!("git wait failed: {}", e))
        })?;

        if !status.success() {
            let stderr = non_progress_lines.join("\n");
            let stderr = crate::utils::redact_credentials(&stderr);
            return Err(SyncError::from_git_stderr(
                &stderr,
                status.code().unwrap_or(-1),
            ));
        }
        self.rev_parse_head(dest).await
    }

    async fn sparse_checkout_set(&self, repo_dir: &Path, path: &str) -> Result<(), SyncError> {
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

    async fn sparse_checkout_disable(&self, repo_dir: &Path) -> Result<(), SyncError> {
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

    async fn rev_parse_head(&self, repo_dir: &Path) -> Result<String, SyncError> {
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

    fn log_commit_date(&self, repo_path: &Path) -> Result<String, SyncError> {
        tracing::debug!(
            repo_path = %repo_path.display(),
            "git: starting log commit date"
        );
        let mut cmd = self.base_command_sync(Some(repo_path));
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

    #[test]
    fn parse_progress_receiving() {
        let line = "Receiving objects:  45% (115/256)";
        let pe = super::parse_progress_line(line).unwrap();
        assert_eq!(pe.phase, "receiving");
        assert_eq!(pe.percent, 45);
        assert_eq!(pe.current, 115);
        assert_eq!(pe.total, 256);
    }

    #[test]
    fn parse_progress_counting() {
        let line = "Counting objects: 100% (256/256), done.";
        let pe = super::parse_progress_line(line).unwrap();
        assert_eq!(pe.phase, "counting");
        assert_eq!(pe.percent, 100);
        assert_eq!(pe.current, 256);
        assert_eq!(pe.total, 256);
    }

    #[test]
    fn parse_progress_resolving() {
        let line = "Resolving deltas:  30% (15/50)";
        let pe = super::parse_progress_line(line).unwrap();
        assert_eq!(pe.phase, "resolving");
        assert_eq!(pe.percent, 30);
        assert_eq!(pe.current, 15);
        assert_eq!(pe.total, 50);
    }

    #[test]
    fn parse_progress_non_progress_line() {
        let line = "remote: Enumerating objects: 42, done.";
        assert!(super::parse_progress_line(line).is_none());
    }

    #[test]
    fn parse_progress_empty_line() {
        assert!(super::parse_progress_line("").is_none());
    }
}
