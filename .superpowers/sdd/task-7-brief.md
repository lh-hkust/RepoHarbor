# Task 7: Git CLI Wrapper

## Context
Git CLI wrapper provides a safe interface to the system `git` executable for shallow clone, sparse-checkout, and rev-parse operations. It sets `GIT_TERMINAL_PROMPT=0` to prevent interactive credential prompts.

## Files
- Create: `crates/core/src/git.rs`

## Interfaces
- Produces: `GitCommand` struct with `clone_shallow()`, `sparse_checkout_set()`, `rev_parse_head()`

## TDD Notes
This task defines a CLI wrapper — TDD verification is compilation: `cargo build` must succeed. No separate test file is needed for this task (git operations require real git repos and network access, which are tested in Task 8's sync tests).

## Step 1: Write git.rs

Create `crates/core/src/git.rs`:

```rust
use std::path::Path;
use std::process::Command;
use crate::error::SyncError;

pub struct GitCommand { git_path: String }

impl GitCommand {
    pub fn new(git_path: Option<&str>) -> Self {
        Self { git_path: git_path.unwrap_or("git").to_string() }
    }

    fn base_command(&self, dir: Option<&Path>) -> Command {
        let mut cmd = Command::new(&self.git_path);
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        if let Some(d) = dir { cmd.current_dir(d); }
        cmd
    }

    pub fn clone_shallow(&self, url: &str, branch: &str, dest: &Path, proxy: Option<&str>) -> Result<String, SyncError> {
        let mut cmd = self.base_command(None);
        cmd.args(["clone", "--depth", "1", "--filter=blob:none", "--sparse"]);
        if !branch.is_empty() { cmd.args(["--branch", branch]); }
        cmd.arg(url).arg(dest);
        if let Some(p) = proxy { cmd.arg("-c").arg(format!("http.proxy={}", p)); }
        let output = cmd.output().map_err(|e| SyncError::Other(anyhow::anyhow!("git failed: {}", e)))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(SyncError::from_git_stderr(&stderr, output.status.code().unwrap_or(-1)));
        }
        self.rev_parse_head(dest)
    }

    pub fn sparse_checkout_set(&self, repo_dir: &Path, path: &str) -> Result<(), SyncError> {
        let mut cmd = self.base_command(Some(repo_dir));
        cmd.args(["sparse-checkout", "set", "--no-cone", path]);
        let output = cmd.output().map_err(|e| SyncError::Other(anyhow::anyhow!("git failed: {}", e)))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(SyncError::from_git_stderr(&stderr, output.status.code().unwrap_or(-1)));
        }
        Ok(())
    }

    pub fn rev_parse_head(&self, repo_dir: &Path) -> Result<String, SyncError> {
        let mut cmd = self.base_command(Some(repo_dir));
        cmd.args(["rev-parse", "HEAD"]);
        let output = cmd.output().map_err(|e| SyncError::Other(anyhow::anyhow!("git failed: {}", e)))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(SyncError::from_git_stderr(&stderr, output.status.code().unwrap_or(-1)));
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    }
}
```

**Important:** Ensure `pub mod git;` is declared in `crates/core/src/lib.rs`. It should already be there from Task 1 scaffolding, but verify.

## Step 2: Verify compilation

Run: `cargo build`
Expected: Compiles successfully (no errors)

Also run: `cargo test -p repomirror-core`
Expected: All existing tests still pass (37 tests)

## Step 3: Commit

```bash
git add crates/core/src/git.rs
git commit -m "feat: add git CLI wrapper with shallow clone and sparse checkout"
```

## Risk Signals to Self-Report
After completing, report whether any of these apply:
- Cross-module changes (changes files outside git.rs)
- Security-sensitive surface (API keys, credentials, auth)
- Concurrency/lock/shared mutable state
- Data/schema migration
- Public API contract change (new public types/functions)
- Single-task diff > 200 lines

## Constraints
- Do not modify existing files unless necessary (lib.rs module declaration may already exist)
- Ensure `cargo build` and `cargo test -p repomirror-core` pass before committing
- The `GIT_TERMINAL_PROMPT=0` environment variable is critical for preventing hangs
- The `clone_shallow` method chains `rev_parse_head` to return the commit hash
- Error handling uses `SyncError::from_git_stderr()` for classified errors
