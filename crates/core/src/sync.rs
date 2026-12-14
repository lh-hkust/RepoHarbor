use crate::error::{SyncError, SyncException};
use crate::git::GitBackend;
use crate::license::detect_license_change;
use crate::models::{ChangeKind, PreviewChange, SyncItem, SyncResult};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use walkdir::WalkDir;

const HARDCODED_EXCLUSIONS: &[&str] = &["node_modules", ".DS_Store"];

pub type ProgressCallback = Box<dyn Fn(u64, u64) + Send + Sync>;

pub struct PrepareSourceParams<'a> {
    pub item: &'a SyncItem,
    pub repo_url: &'a str,
    pub cache_dir: &'a Path,
    pub proxy: Option<&'a str>,
    pub reuse_cache: bool,
    pub token: Option<&'a str>,
    pub platform: &'a str,
    pub git_backend: &'a Arc<dyn GitBackend>,
    pub progress: Option<crate::git::ProgressCallback>,
}

pub async fn prepare_source(
    params: &PrepareSourceParams<'_>,
) -> Result<(PathBuf, String), SyncError> {
    let item_cache_dir = params.cache_dir.join(&params.item.id);
    if params.reuse_cache && tokio::fs::metadata(&item_cache_dir).await.is_ok() {
        let git = params.git_backend;
        let commit = git.rev_parse_head(&item_cache_dir).await?;
        let source_dir = if params.item.source_path.is_empty() {
            item_cache_dir
        } else {
            item_cache_dir.join(&params.item.source_path)
        };
        return Ok((source_dir, commit));
    }
    if tokio::fs::metadata(&item_cache_dir).await.is_ok() {
        tokio::fs::remove_dir_all(&item_cache_dir)
            .await
            .map_err(|e| {
                tracing::warn!(
                    error = %e,
                    item_id = %params.item.id,
                    path = %item_cache_dir.display(),
                    "sync: failed to clean up cache dir"
                );
                SyncError::Other(anyhow::anyhow!(
                    "cache dir cleanup failed for item {}: {}",
                    params.item.id,
                    e
                ))
            })?;
    }
    tokio::fs::create_dir_all(&item_cache_dir)
        .await
        .map_err(|e| {
            tracing::warn!(
                error = %e,
                item_id = %params.item.id,
                path = %item_cache_dir.display(),
                "sync: failed to create cache dir"
            );
            SyncError::Other(anyhow::anyhow!("create cache dir: {}", e))
        })?;
    let git = params.git_backend;
    let commit = git
        .clone_shallow_with_progress(
            params.repo_url,
            &params.item.branch,
            &item_cache_dir,
            params.proxy,
            params.token,
            params.platform,
            params.progress.clone(),
        )
        .await?;
    if params.item.source_path.is_empty() {
        git.sparse_checkout_disable(&item_cache_dir).await?;
    } else {
        git.sparse_checkout_set(&item_cache_dir, &params.item.source_path)
            .await?;
    }
    let source_dir = if params.item.source_path.is_empty() {
        item_cache_dir
    } else {
        item_cache_dir.join(&params.item.source_path)
    };
    Ok((source_dir, commit))
}

pub fn collect_files(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let hardcoded: HashSet<&str> = HARDCODED_EXCLUSIONS.iter().cloned().collect();
    for entry in WalkDir::new(dir).into_iter().filter_map(|e| e.ok()) {
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = entry.path().strip_prefix(dir).unwrap_or(entry.path());
        let top = rel.iter().next().and_then(|c| c.to_str()).unwrap_or("");
        if hardcoded.contains(top) {
            continue;
        }
        files.push(rel.to_path_buf());
    }
    files.sort();
    files
}

fn is_excluded(path: &Path, excludes: &[String]) -> bool {
    if excludes.is_empty() {
        return false;
    }
    let path_str = path.to_string_lossy();
    let path_str = path_str.replace('\\', "/");
    excludes.iter().any(|pattern| {
        if let Ok(glob_pat) = glob::Pattern::new(pattern) {
            glob_pat.matches(&path_str) || glob_pat.matches_path(path)
        } else {
            path_str.contains(pattern)
        }
    })
}

fn files_equal(a: &Path, b: &Path) -> bool {
    match (std::fs::metadata(a), std::fs::metadata(b)) {
        (Ok(ma), Ok(mb)) => {
            if ma.len() != mb.len() {
                return false;
            }
            match (ma.modified(), mb.modified()) {
                (Ok(ta), Ok(tb)) if ta == tb => return true,
                _ => {}
            }
            match (std::fs::File::open(a), std::fs::File::open(b)) {
                (Ok(mut fa), Ok(mut fb)) => {
                    use std::io::Read;
                    let mut buf_a = [0u8; 65536];
                    let mut buf_b = [0u8; 65536];
                    loop {
                        let na = match fa.read(&mut buf_a) {
                            Ok(n) => n,
                            Err(e) => {
                                tracing::warn!(
                                    error = %e,
                                    file_a = %a.display(),
                                    file_b = %b.display(),
                                    "sync: failed to read file for comparison"
                                );
                                return false;
                            }
                        };
                        let nb = match fb.read(&mut buf_b) {
                            Ok(n) => n,
                            Err(e) => {
                                tracing::warn!(
                                    error = %e,
                                    file_a = %a.display(),
                                    file_b = %b.display(),
                                    "sync: failed to read file for comparison"
                                );
                                return false;
                            }
                        };
                        if na == 0 && nb == 0 {
                            return true;
                        }
                        if na != nb {
                            return false;
                        }
                        if buf_a[..na] != buf_b[..nb] {
                            return false;
                        }
                    }
                }
                _ => false,
            }
        }
        _ => false,
    }
}

pub fn compare_trees(
    source: &Path,
    dest: &Path,
    excludes: &[String],
    progress: Option<&ProgressCallback>,
) -> Vec<PreviewChange> {
    let source_files = collect_files(source);
    let dest_files = if dest.exists() {
        collect_files(dest)
    } else {
        Vec::new()
    };
    let total_files = source_files.len() as u64;
    let source_set: HashSet<PathBuf> = source_files.iter().cloned().collect();
    let dest_set: HashSet<PathBuf> = dest_files.iter().cloned().collect();
    let mut changes = Vec::new();
    let mut processed: u64 = 0;
    let step = progress_step(total_files);
    for f in &source_files {
        if is_excluded(f, excludes) {
            processed += 1;
            continue;
        }
        if !dest_set.contains(f) {
            changes.push(PreviewChange {
                path: f.clone(),
                kind: ChangeKind::Add,
            });
        } else if !files_equal(&source.join(f), &dest.join(f)) {
            changes.push(PreviewChange {
                path: f.clone(),
                kind: ChangeKind::Modify,
            });
        }
        processed += 1;
        if let Some(cb) = progress {
            if processed.is_multiple_of(step) || processed == total_files {
                cb(processed, total_files);
            }
        }
    }
    for f in &dest_files {
        if is_excluded(f, excludes) {
            continue;
        }
        if !source_set.contains(f) {
            changes.push(PreviewChange {
                path: f.clone(),
                kind: ChangeKind::Delete,
            });
        }
    }
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    changes
}

pub fn apply_sync(
    source: &Path,
    dest: &Path,
    mirror: bool,
    excludes: &[String],
    progress: Option<&ProgressCallback>,
) -> Result<SyncResult, SyncError> {
    let changes = compare_trees(source, dest, excludes, progress);
    let total_ops = changes.len() as u64;
    let mut result = SyncResult {
        files_added: 0,
        files_modified: 0,
        files_deleted: 0,
        checksum_mismatches: Vec::new(),
    };
    let step = progress_step(total_ops);
    let mut processed: u64 = 0;
    for change in &changes {
        match change.kind {
            ChangeKind::Add | ChangeKind::Modify => {
                let src_file = source.join(&change.path);
                let dest_file = dest.join(&change.path);
                if let Some(parent) = dest_file.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| {
                        tracing::warn!(
                            error = %e,
                            path = %parent.display(),
                            "sync: failed to create parent directory"
                        );
                        SyncError::Other(anyhow::anyhow!("mkdir: {}", e))
                    })?;
                }
                std::fs::copy(&src_file, &dest_file).map_err(|e| {
                    tracing::warn!(
                        error = %e,
                        src = %src_file.display(),
                        dest = %dest_file.display(),
                        "sync: failed to copy file"
                    );
                    SyncError::Other(anyhow::anyhow!("copy: {}", e))
                })?;
                if let Ok(metadata) = std::fs::metadata(&src_file) {
                    if let Ok(mtime) = metadata.modified() {
                        let _ =
                            filetime::set_file_mtime(&dest_file, filetime::FileTime::from(mtime));
                    }
                }
                if matches!(change.kind, ChangeKind::Add) {
                    result.files_added += 1;
                } else {
                    result.files_modified += 1;
                }
            }
            ChangeKind::Delete => {
                if mirror {
                    let delete_path = dest.join(&change.path);
                    std::fs::remove_file(&delete_path).map_err(|e| {
                        tracing::warn!(
                            error = %e,
                            path = %delete_path.display(),
                            "sync: failed to delete file"
                        );
                        SyncError::Other(anyhow::anyhow!("delete: {}", e))
                    })?;
                    result.files_deleted += 1;
                }
            }
        }
        processed += 1;
        if let Some(cb) = progress {
            if processed.is_multiple_of(step) || processed == total_ops {
                cb(processed, total_ops);
            }
        }
    }
    if mirror {
        clean_empty_dirs(dest);
    }
    Ok(result)
}

fn clean_empty_dirs(dir: &Path) {
    let mut dirs: Vec<PathBuf> = WalkDir::new(dir)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_dir())
        .map(|e| e.path().to_path_buf())
        .collect();
    dirs.sort_by(|a, b| b.cmp(a));
    for d in dirs {
        if d == dir {
            continue;
        }
        let _ = std::fs::remove_dir(&d);
    }
}

fn progress_step(total: u64) -> u64 {
    if total == 0 {
        return 1;
    }
    let one_percent = (total / 100).max(1);
    one_percent.max(10)
}

/// Detect preview exceptions: a mass deletion is flagged when the deleted
/// ratio strictly exceeds `threshold_percent` (1-100, callers pass the
/// settings-resolved value), and a license file type change is flagged from
/// the changed files themselves.
pub fn detect_exceptions(
    changes: &[PreviewChange],
    source: &Path,
    dest: &Path,
    threshold_percent: u32,
) -> Vec<SyncException> {
    let mut exceptions = Vec::new();
    let deleted_count = changes
        .iter()
        .filter(|c| matches!(c.kind, ChangeKind::Delete))
        .count();
    let total_count = changes.len();
    if total_count > 0 {
        let ratio = deleted_count as f64 / total_count as f64;
        let threshold = threshold_percent as f64 / 100.0;
        if ratio > threshold {
            let deleted_files: Vec<String> = changes
                .iter()
                .filter(|c| matches!(c.kind, ChangeKind::Delete))
                .map(|c| c.path.to_string_lossy().to_string())
                .collect();
            exceptions.push(SyncException::MassDeletion {
                deleted_count,
                total_count,
                ratio,
                files: deleted_files,
            });
        }
    }
    if let Some(exc) = detect_license_change(changes, source, dest) {
        exceptions.push(exc);
    }
    exceptions
}

fn count_files(path: &Path) -> u64 {
    let mut count: u64 = 0;
    match std::fs::read_dir(path) {
        Ok(entries) => {
            for entry in entries {
                match entry {
                    Ok(e) => match e.file_type() {
                        Ok(ft) if ft.is_dir() => {
                            count += count_files(&e.path());
                        }
                        Ok(_) => {
                            count += 1;
                        }
                        Err(err) => {
                            tracing::warn!(error = %err, path = %e.path().display(), "count_files: cannot determine file type");
                        }
                    },
                    Err(e) => {
                        tracing::warn!(error = %e, "count_files: read_dir entry error");
                    }
                }
            }
        }
        Err(e) => {
            tracing::warn!(error = %e, path = %path.display(), "count_files: cannot read directory");
        }
    }
    count
}

/// Apply sync to secondary destinations with optional progress tracking.
///
/// This is infrastructure for multi-destination sync (e.g., copying to a backup location
/// after primary sync completes). It is not yet wired into `execute_sync_phases` in
/// `task_manager.rs`. The progress callback supports throttled reporting (every 100 files
/// or 500ms) with total file count pre-computed via `count_files`.
#[allow(dead_code)]
pub fn apply_multi_destination(
    primary_dest: &Path,
    secondary_dests: &[(std::path::PathBuf, String)],
    progress: Option<&ProgressCallback>,
) -> Vec<(String, Result<(), SyncError>)> {
    let mut results = Vec::new();
    for (dest_path, mode) in secondary_dests {
        let result = match mode.as_str() {
            "copy" => {
                if let Some(cb) = progress {
                    let total = count_files(primary_dest);
                    let mut last_count: u64 = 0;
                    let mut last_time = std::time::Instant::now();
                    copy_dir_recursive_with_progress(primary_dest, dest_path, move |count: u64| {
                        if count.saturating_sub(last_count) >= 100
                            || last_time.elapsed() >= std::time::Duration::from_millis(500)
                        {
                            cb(count, total);
                            last_count = count;
                            last_time = std::time::Instant::now();
                        }
                    })
                } else {
                    copy_dir_recursive(primary_dest, dest_path)
                }
            }
            "symlink" => create_symlink(primary_dest, dest_path),
            _ => Ok(()),
        };
        let mode_label = if mode == "symlink" {
            "symlink".to_string()
        } else {
            "copy".to_string()
        };
        results.push((mode_label, result));
    }
    results
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), SyncError> {
    copy_dir_recursive_with_progress(src, dst, |_| {})
}

fn copy_dir_recursive_with_progress(
    src: &Path,
    dst: &Path,
    progress: impl FnMut(u64),
) -> Result<(), SyncError> {
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            tracing::warn!(
                error = %e,
                path = %parent.display(),
                "sync: failed to create parent directory"
            );
            SyncError::Other(anyhow::anyhow!("mkdir: {}", e))
        })?;
    }
    if dst.exists() {
        std::fs::remove_dir_all(dst).map_err(|e| {
            tracing::warn!(
                error = %e,
                path = %dst.display(),
                "sync: failed to remove old copy"
            );
            SyncError::Other(anyhow::anyhow!("remove old copy: {}", e))
        })?;
    }
    crate::paths::copy_dir_recursive_with_progress(src, dst, progress).map_err(|e| {
        tracing::warn!(
            error = %e,
            src = %src.display(),
            dst = %dst.display(),
            "sync: copy_dir_recursive failed"
        );
        SyncError::Other(anyhow::anyhow!("copy_dir_recursive: {}", e))
    })?;
    Ok(())
}

fn create_symlink(src: &Path, dst: &Path) -> Result<(), SyncError> {
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            tracing::warn!(
                error = %e,
                path = %parent.display(),
                "sync: failed to create parent directory"
            );
            SyncError::Other(anyhow::anyhow!("mkdir: {}", e))
        })?;
    }
    if dst.exists() || dst.symlink_metadata().is_ok() {
        #[cfg(windows)]
        {
            if dst.is_dir() {
                let _ = std::fs::remove_dir_all(dst);
            } else {
                let _ = std::fs::remove_file(dst);
            }
        }
        #[cfg(not(windows))]
        {
            let _ = std::fs::remove_file(dst);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs;
        fs::symlink_dir(src, dst).map_err(|e| {
            tracing::warn!(
                error = %e,
                src = %src.display(),
                dest = %dst.display(),
                "sync: failed to create symlink (junction)"
            );
            SyncError::Other(anyhow::anyhow!("symlink (junction): {}", e))
        })?;
    }
    #[cfg(not(windows))]
    {
        std::os::unix::fs::symlink(src, dst).map_err(|e| {
            tracing::warn!(
                error = %e,
                src = %src.display(),
                dest = %dst.display(),
                "sync: failed to create symlink"
            );
            SyncError::Other(anyhow::anyhow!("symlink: {}", e))
        })?;
    }
    Ok(())
}
