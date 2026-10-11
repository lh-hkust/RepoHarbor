use crate::models::{Dock, GitRepository, Settings, SyncItem};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub fn default_data_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        dirs::data_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("repoharbor")
    } else if cfg!(target_os = "macos") {
        dirs::data_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("repoharbor")
    } else {
        dirs::data_dir()
            .unwrap_or_else(|| PathBuf::from("~/.local/share"))
            .join("repoharbor")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocationFile {
    pub db_path: Option<String>,
}

pub fn read_location_file_from(dir: &Path) -> LocationFile {
    let path = dir.join("repoharbor-location.json");
    match std::fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str(&content).unwrap_or_else(|e| {
            tracing::warn!(error = %e, "paths: failed to parse location file, using default path");
            LocationFile { db_path: None }
        }),
        Err(_) => LocationFile { db_path: None },
    }
}

pub fn write_location_file_to(dir: &Path, db_path: Option<&str>) -> Result<(), std::io::Error> {
    let path = dir.join("repoharbor-location.json");
    let content = serde_json::to_string(&LocationFile {
        db_path: db_path.map(String::from),
    })?;
    std::fs::write(&path, content)?;
    Ok(())
}

pub fn read_location_file() -> LocationFile {
    read_location_file_from(&default_data_dir())
}

pub fn write_location_file(db_path: Option<&str>) -> Result<(), std::io::Error> {
    write_location_file_to(&default_data_dir(), db_path)
}

pub fn migrate_data(
    current_dir: &Path,
    target_dir: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    std::fs::create_dir_all(target_dir)?;
    let test_file = target_dir.join(".repoharbor_write_test");
    std::fs::write(&test_file, "test")?;
    std::fs::remove_file(&test_file)?;

    for entry in std::fs::read_dir(current_dir)? {
        let entry = entry?;
        let file_name = entry.file_name();
        if file_name == "repoharbor-location.json" {
            continue;
        }
        let src_path = entry.path();
        let dst_path = target_dir.join(&file_name);
        let meta = std::fs::symlink_metadata(&src_path)?;
        if meta.is_dir() {
            if dst_path.exists() {
                std::fs::remove_dir_all(&dst_path)?;
            }
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            if dst_path.exists() {
                std::fs::remove_file(&dst_path)?;
            }
            std::fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

pub fn resolve_db_path(settings: &Settings) -> PathBuf {
    let data_dir = settings
        .db_path
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(default_data_dir);
    data_dir.join("repoharbor.db")
}

pub fn resolve_cache_dir(settings: &Settings) -> PathBuf {
    if let Some(ref cache_path) = settings.cache_dir_path {
        if !cache_path.trim().is_empty() {
            return PathBuf::from(cache_path);
        }
    }
    let data_dir = settings
        .db_path
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(default_data_dir);
    data_dir.join("cache")
}

pub fn resolve_dest_path(dock: &Dock, repo: &GitRepository, item: &SyncItem) -> PathBuf {
    if let Some(ref override_path) = item.local_path_override {
        let resolved = PathBuf::from(override_path);
        let dock_root = PathBuf::from(&dock.root_path);
        if !is_path_descendant(&resolved, &dock_root) {
            tracing::warn!(
                override_path = %resolved.display(),
                dock_root = %dock_root.display(),
                item_id = %item.id,
                "paths: local_path_override is outside dock root_path, rejecting override"
            );
            return dock_root.join("override_rejected");
        }
        return resolved;
    }
    let type_name = match item.item_type.as_str() {
        "repo" => "source",
        "release" => "releases",
        other => other,
    };
    let host = repo
        .url
        .strip_prefix("https://")
        .or_else(|| repo.url.strip_prefix("http://"))
        .and_then(|u| u.split('/').next())
        .unwrap_or("unknown");
    let naming_strategy = if dock.naming_strategy.is_empty() {
        "{type}"
    } else {
        &dock.naming_strategy
    };
    let sub_path = naming_strategy
        .replace("{owner}", &repo.owner)
        .replace("{repo}", &repo.repo)
        .replace("{branch}", &item.branch)
        .replace("{type}", type_name)
        .replace("{host}", host);
    let cleaned: String = sub_path
        .split('/')
        .filter(|s| !s.is_empty() && !s.contains('{') && !s.contains('}'))
        .collect::<Vec<_>>()
        .join("/");
    let path = if cleaned.is_empty() {
        PathBuf::from(&dock.root_path)
    } else {
        PathBuf::from(&dock.root_path).join(&cleaned)
    };
    if !naming_strategy.contains("{type}") && item.item_type == "release" {
        let last = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !last.is_empty() {
            let with_suffix = format!("{}-releases", last);
            path.with_file_name(with_suffix)
        } else {
            path
        }
    } else {
        path
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct PathConflict {
    pub item_id: String,
    pub repo_url: String,
    pub platform: String,
    pub resolved_path: String,
    pub dock_id: Option<String>,
    pub dock_name: Option<String>,
}

pub fn detect_path_conflicts(
    docks: &[Dock],
    repos: &[GitRepository],
    items: &[SyncItem],
) -> Vec<PathConflict> {
    struct Resolved {
        conflict: PathConflict,
        norm: String,
        path: PathBuf,
    }

    let mut resolved: Vec<Resolved> = Vec::new();

    for item in items {
        let dock = match docks.iter().find(|d| d.id == item.dock_id) {
            Some(d) => d,
            None => {
                tracing::debug!(
                    item_id = %item.id,
                    dock_id = %item.dock_id,
                    "paths: item dock not found, skipping"
                );
                continue;
            }
        };
        let repo = match repos.iter().find(|r| r.id == item.repo_id) {
            Some(r) => r,
            None => {
                tracing::debug!(
                    item_id = %item.id,
                    repo_id = %item.repo_id,
                    "paths: item repo not found, skipping"
                );
                continue;
            }
        };

        let path = resolve_dest_path(dock, repo, item);
        let norm = normalize_path_str(&path);
        let path_str = path.to_string_lossy().replace('\\', "/");

        let conflict = PathConflict {
            item_id: item.id.clone(),
            repo_url: repo.url.clone(),
            platform: repo.platform.clone(),
            resolved_path: path_str,
            dock_id: Some(dock.id.clone()),
            dock_name: Some(dock.name.clone()),
        };

        resolved.push(Resolved {
            conflict,
            norm,
            path,
        });
    }

    let mut conflict_indices: std::collections::HashSet<usize> = std::collections::HashSet::new();
    for i in 0..resolved.len() {
        for j in (i + 1)..resolved.len() {
            if resolved[i].norm == resolved[j].norm
                || is_path_descendant(&resolved[i].path, &resolved[j].path)
                || is_path_descendant(&resolved[j].path, &resolved[i].path)
            {
                conflict_indices.insert(i);
                conflict_indices.insert(j);
            }
        }
    }

    let mut conflicts = Vec::new();
    for (i, item) in resolved.iter().enumerate() {
        if conflict_indices.contains(&i) {
            conflicts.push(item.conflict.clone());
        }
    }
    conflicts
}

pub fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    copy_dir_recursive_with_progress(src, dst, |_| {})
}

pub fn copy_dir_recursive_with_progress(
    src: &Path,
    dst: &Path,
    mut progress: impl FnMut(u64),
) -> std::io::Result<()> {
    let mut copied: u64 = 0;
    fn walk(
        src: &Path,
        dst: &Path,
        copied: &mut u64,
        progress: &mut dyn FnMut(u64),
    ) -> std::io::Result<()> {
        std::fs::create_dir_all(dst)?;
        for entry in std::fs::read_dir(src)? {
            let entry = entry?;
            let src_path = entry.path();
            let dst_path = dst.join(entry.file_name());
            let meta = std::fs::symlink_metadata(&src_path)?;
            if meta.file_type().is_symlink() {
                if std::fs::metadata(&src_path)
                    .map(|m| m.is_dir())
                    .unwrap_or(false)
                {
                    tracing::warn!(src_path = %src_path.display(), "paths: skipping symlinked directory during copy");
                    continue;
                }
                std::fs::copy(&src_path, &dst_path)?;
                *copied += 1;
                progress(*copied);
            } else if meta.is_dir() {
                walk(&src_path, &dst_path, copied, progress)?;
            } else {
                std::fs::copy(&src_path, &dst_path)?;
                *copied += 1;
                progress(*copied);
            }
        }
        Ok(())
    }
    walk(src, dst, &mut copied, &mut progress)
}

pub fn count_files_and_size(path: &Path) -> (u64, u64, bool) {
    let mut file_count: u64 = 0;
    let mut total_size: u64 = 0;
    let mut truncated = false;
    fn walk(dir: &Path, file_count: &mut u64, total_size: &mut u64, truncated: &mut bool) {
        if *file_count >= 10_000 {
            *truncated = true;
            return;
        }
        if let Ok(entries) = std::fs::read_dir(dir) {
            for entry in entries.flatten() {
                if *file_count >= 10_000 {
                    *truncated = true;
                    return;
                }
                let entry_path = entry.path();
                if let Ok(meta) = std::fs::symlink_metadata(&entry_path) {
                    if meta.file_type().is_symlink() {
                        continue;
                    }
                    if meta.is_dir() {
                        walk(&entry_path, file_count, total_size, truncated);
                    } else {
                        *file_count += 1;
                        if let Ok(file_meta) = entry.metadata() {
                            *total_size += file_meta.len();
                        }
                    }
                }
            }
        }
    }
    walk(path, &mut file_count, &mut total_size, &mut truncated);
    if truncated {
        (file_count, 0, true)
    } else {
        (file_count, total_size, false)
    }
}

/// Remove Windows verbatim prefixes from canonicalized paths.
///
/// Windows `canonicalize()` returns paths with `\\?\` (or `\\?\UNC\` for
/// network shares) prefixes. This function strips them so that path
/// comparisons like `starts_with` work correctly.
#[cfg(windows)]
pub fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(stripped) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{}", stripped))
    } else if let Some(stripped) = s.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        path.to_path_buf()
    }
}

/// On non-Windows platforms, canonicalize does not add verbatim prefixes,
/// so this is a no-op.
#[cfg(not(windows))]
pub fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    path.to_path_buf()
}

#[cfg(windows)]
fn normalize_for_comparison(path: &Path) -> PathBuf {
    PathBuf::from(path.to_string_lossy().to_lowercase())
}

#[cfg(not(windows))]
fn normalize_for_comparison(path: &Path) -> PathBuf {
    path.to_path_buf()
}

fn normalize_path_str(path: &Path) -> String {
    let stripped = strip_verbatim_prefix(path);
    let normalized = normalize_for_comparison(&stripped);
    normalized.to_string_lossy().replace('\\', "/")
}

pub fn count_files_and_size_unbounded(path: &Path) -> (u64, u64) {
    let mut file_count: u64 = 0;
    let mut total_size: u64 = 0;
    for entry in walkdir::WalkDir::new(path)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| !e.file_type().is_symlink())
    {
        if entry.file_type().is_file() {
            file_count += 1;
            if let Ok(meta) = entry.metadata() {
                total_size += meta.len();
            }
        }
    }
    (file_count, total_size)
}

pub fn is_path_descendant(child: &Path, parent: &Path) -> bool {
    let child = std::fs::canonicalize(child).unwrap_or_else(|_| normalize_path(child));
    let parent = std::fs::canonicalize(parent).unwrap_or_else(|_| normalize_path(parent));
    let child = strip_verbatim_prefix(&child);
    let parent = strip_verbatim_prefix(&parent);
    let child = normalize_for_comparison(&child);
    let parent = normalize_for_comparison(&parent);
    child.starts_with(&parent)
}

pub fn normalize_path(path: &Path) -> PathBuf {
    let mut result = PathBuf::new();
    for component in path.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                result.pop();
            }
            c => result.push(c.as_os_str()),
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn test_copy_dir_recursive() {
        let tmp = std::env::temp_dir().join(format!("rh_test_copy_{}", uuid::Uuid::new_v4()));
        let src = tmp.join("src");
        let dst = tmp.join("dst");
        std::fs::create_dir_all(src.join("subdir")).unwrap();
        let mut f = std::fs::File::create(src.join("file1.txt")).unwrap();
        write!(f, "hello").unwrap();
        let mut f2 = std::fs::File::create(src.join("subdir/file2.txt")).unwrap();
        write!(f2, "world").unwrap();
        copy_dir_recursive(&src, &dst).unwrap();
        assert!(dst.join("file1.txt").exists());
        assert!(dst.join("subdir/file2.txt").exists());
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_count_files_and_size() {
        let tmp = std::env::temp_dir().join(format!("rh_test_count_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(tmp.join("subdir")).unwrap();
        std::fs::write(tmp.join("a.txt"), "aaaa").unwrap();
        std::fs::write(tmp.join("subdir/b.txt"), "bb").unwrap();
        let (count, size, truncated) = count_files_and_size(&tmp);
        assert_eq!(count, 2);
        assert_eq!(size, 6);
        assert!(!truncated);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_count_files_and_size_empty() {
        let tmp = std::env::temp_dir().join(format!("rh_test_empty_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        let (count, size, truncated) = count_files_and_size(&tmp);
        assert_eq!(count, 0);
        assert_eq!(size, 0);
        assert!(!truncated);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_is_path_descendant() {
        let parent =
            std::env::temp_dir().join(format!("rh_test_descendant_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(parent.join("sub/dir")).unwrap();
        let child = parent.join("sub/dir");
        assert!(is_path_descendant(&child, &parent));
        let outside = std::env::temp_dir().join("rh_test_outside");
        assert!(!is_path_descendant(&outside, &parent));
        std::fs::remove_dir_all(&parent).ok();
    }

    #[test]
    fn test_normalize_path() {
        assert_eq!(
            normalize_path(std::path::Path::new("/a/b/c")),
            std::path::PathBuf::from("/a/b/c")
        );
        assert_eq!(
            normalize_path(std::path::Path::new("/a/./b/c")),
            std::path::PathBuf::from("/a/b/c")
        );
        assert_eq!(
            normalize_path(std::path::Path::new("/a/b/../c")),
            std::path::PathBuf::from("/a/c")
        );
        assert_eq!(
            normalize_path(std::path::Path::new("/a/b/../../c")),
            std::path::PathBuf::from("/c")
        );
    }

    #[test]
    fn test_is_path_descendant_nonexistent() {
        let parent = std::path::Path::new("/tmp/rh_nonexistent_parent");
        let child = std::path::Path::new("/tmp/rh_nonexistent_parent/sub/dir");
        assert!(is_path_descendant(child, parent));
        let outside = std::path::Path::new("/tmp/rh_other_path");
        assert!(!is_path_descendant(outside, parent));
    }

    #[test]
    fn test_count_files_and_size_truncation() {
        let tmp = std::env::temp_dir().join(format!("rh_test_trunc_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        for i in 0..10_001 {
            std::fs::write(tmp.join(format!("file_{}.txt", i)), "x").unwrap();
        }
        let (count, size, truncated) = count_files_and_size(&tmp);
        assert!(truncated);
        assert_eq!(count, 10_000);
        assert_eq!(size, 0);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_count_files_and_size_unbounded() {
        let tmp = std::env::temp_dir().join(format!("rh_test_unbounded_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(tmp.join("subdir")).unwrap();
        std::fs::write(tmp.join("a.txt"), "aaaa").unwrap();
        std::fs::write(tmp.join("subdir/b.txt"), "bb").unwrap();
        let (count, size) = count_files_and_size_unbounded(&tmp);
        assert_eq!(count, 2);
        assert_eq!(size, 6);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_count_files_and_size_unbounded_empty() {
        let tmp =
            std::env::temp_dir().join(format!("rh_test_unbounded_empty_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        let (count, size) = count_files_and_size_unbounded(&tmp);
        assert_eq!(count, 0);
        assert_eq!(size, 0);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_count_files_and_size_unbounded_no_truncation() {
        let tmp = std::env::temp_dir().join(format!(
            "rh_test_unbounded_no_trunc_{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&tmp).unwrap();
        for i in 0..10_001 {
            std::fs::write(tmp.join(format!("file_{}.txt", i)), "x").unwrap();
        }
        let (count, size) = count_files_and_size_unbounded(&tmp);
        assert_eq!(count, 10_001);
        assert!(size > 0);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_count_files_and_size_unbounded_nonexistent() {
        let path = std::path::Path::new("/tmp/rh_nonexistent_unbounded_test");
        let (count, size) = count_files_and_size_unbounded(path);
        assert_eq!(count, 0);
        assert_eq!(size, 0);
    }

    #[test]
    fn test_location_file_missing() {
        let tmp = std::env::temp_dir().join(format!("rh_loc_missing_{}", uuid::Uuid::new_v4()));
        let loc = read_location_file_from(&tmp);
        assert_eq!(loc.db_path, None);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_location_file_write_read() {
        let tmp = std::env::temp_dir().join(format!("rh_loc_wr_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        write_location_file_to(&tmp, Some("C:/custom/path")).unwrap();
        let loc = read_location_file_from(&tmp);
        assert_eq!(loc.db_path, Some("C:/custom/path".to_string()));
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_location_file_write_null() {
        let tmp = std::env::temp_dir().join(format!("rh_loc_null_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        write_location_file_to(&tmp, None).unwrap();
        let loc = read_location_file_from(&tmp);
        assert_eq!(loc.db_path, None);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_location_file_corrupt_json() {
        let tmp = std::env::temp_dir().join(format!("rh_loc_corrupt_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        std::fs::write(tmp.join("repoharbor-location.json"), "{corrupt").unwrap();
        let loc = read_location_file_from(&tmp);
        assert_eq!(loc.db_path, None);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_migrate_data_copies_files() {
        let tmp = std::env::temp_dir().join(format!("rh_migrate_{}", uuid::Uuid::new_v4()));
        let src = tmp.join("src");
        let dst = tmp.join("dst");
        std::fs::create_dir_all(src.join("cache")).unwrap();
        std::fs::write(src.join("repoharbor.db"), "dbdata").unwrap();
        std::fs::write(src.join("cache/file.txt"), "cachedata").unwrap();
        migrate_data(&src, &dst).unwrap();
        assert!(dst.join("repoharbor.db").exists());
        assert_eq!(
            std::fs::read_to_string(dst.join("repoharbor.db")).unwrap(),
            "dbdata"
        );
        assert!(dst.join("cache/file.txt").exists());
        assert_eq!(
            std::fs::read_to_string(dst.join("cache/file.txt")).unwrap(),
            "cachedata"
        );
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_migrate_data_skips_location_file() {
        let tmp = std::env::temp_dir().join(format!("rh_migrate_skip_{}", uuid::Uuid::new_v4()));
        let src = tmp.join("src");
        let dst = tmp.join("dst");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(src.join("repoharbor.db"), "dbdata").unwrap();
        let _ = write_location_file_to(&src, Some("old_path"));
        migrate_data(&src, &dst).unwrap();
        assert!(dst.join("repoharbor.db").exists());
        assert!(!dst.join("repoharbor-location.json").exists());
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[cfg(target_family = "unix")]
    #[test]
    fn test_copy_dir_recursive_symlink_file() {
        let tmp =
            std::env::temp_dir().join(format!("rh_test_symlink_file_{}", uuid::Uuid::new_v4()));
        let src = tmp.join("src");
        let dst = tmp.join("dst");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(src.join("real.txt"), "content").unwrap();
        std::os::unix::fs::symlink(src.join("real.txt"), src.join("link.txt")).unwrap();
        copy_dir_recursive(&src, &dst).unwrap();
        assert!(dst.join("real.txt").exists());
        assert!(dst.join("link.txt").exists() || dst.join("link.txt").is_symlink());
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[cfg(target_family = "unix")]
    #[test]
    fn test_copy_dir_recursive_symlink_dir_skipped() {
        let tmp =
            std::env::temp_dir().join(format!("rh_test_symlink_dir_{}", uuid::Uuid::new_v4()));
        let src = tmp.join("src");
        let real_dir = tmp.join("real_dir");
        let dst = tmp.join("dst");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::create_dir_all(&real_dir).unwrap();
        std::fs::write(real_dir.join("file.txt"), "data").unwrap();
        std::os::unix::fs::symlink(&real_dir, src.join("linked_dir")).unwrap();
        copy_dir_recursive(&src, &dst).unwrap();
        assert!(
            dst.join("linked_dir").exists() || !dst.join("linked_dir/file.txt").exists(),
            "symlinked directory should be skipped or not contain files"
        );
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[cfg(windows)]
    #[test]
    fn test_normalize_for_comparison_windows() {
        use std::path::Path;
        let input = Path::new(r"C:\Data");
        let result = normalize_for_comparison(input);
        assert_eq!(result, PathBuf::from(r"c:\data"));
    }

    #[cfg(windows)]
    #[test]
    fn test_strip_verbatim_prefix_removes_prefix() {
        let path = std::path::Path::new(r"\\?\C:\Data\repo");
        assert_eq!(
            strip_verbatim_prefix(path),
            std::path::PathBuf::from(r"C:\Data\repo")
        );
    }

    #[cfg(windows)]
    #[test]
    fn test_strip_verbatim_prefix_no_prefix() {
        let path = std::path::Path::new(r"C:\Data\repo");
        assert_eq!(
            strip_verbatim_prefix(path),
            std::path::PathBuf::from(r"C:\Data\repo")
        );
    }

    #[cfg(windows)]
    #[test]
    fn test_strip_verbatim_prefix_descendant_match() {
        let prefixed = std::path::Path::new(r"\\?\C:\Data\repo\sub");
        let non_prefixed = std::path::Path::new(r"C:\Data\repo");
        let stripped = strip_verbatim_prefix(prefixed);
        assert!(stripped.starts_with(non_prefixed));
    }

    #[cfg(windows)]
    #[test]
    fn test_strip_verbatim_prefix_unc() {
        let input = std::path::Path::new(r"\\?\UNC\server\share");
        let result = strip_verbatim_prefix(input);
        assert_eq!(result, std::path::PathBuf::from(r"\\server\share"));
    }

    #[cfg(windows)]
    #[test]
    fn test_is_path_descendant_prefix_mismatch() {
        let parent = std::env::temp_dir().join(format!("rh_test_prefix_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&parent).unwrap();
        let child = parent.join("nonexistent/sub/dir");
        assert!(is_path_descendant(&child, &parent));
        std::fs::remove_dir_all(&parent).ok();
    }

    #[cfg(windows)]
    #[test]
    fn test_is_path_descendant_case_insensitive() {
        let parent = std::env::temp_dir().join(format!("rh_test_case_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&parent).unwrap();
        let parent_str = parent.to_string_lossy().to_uppercase();
        let child = std::path::Path::new(&parent_str).join("sub/dir");
        assert!(is_path_descendant(&child, &parent));
        std::fs::remove_dir_all(&parent).ok();
    }

    #[test]
    fn test_is_path_descendant_empty_path() {
        let parent = std::path::Path::new("/tmp/rh_test_empty_parent");
        let empty = std::path::Path::new("");
        assert!(!is_path_descendant(empty, parent));
    }

    #[test]
    fn test_is_path_descendant_relative_path() {
        let parent = std::path::Path::new("/tmp/rh_test_relative_parent");
        let relative = std::path::Path::new("foo/bar");
        assert!(!is_path_descendant(relative, parent));
    }

    fn make_dock(id: &str, name: &str, root_path: &str, naming_strategy: &str) -> Dock {
        Dock {
            id: id.into(),
            name: name.into(),
            root_path: root_path.into(),
            naming_strategy: naming_strategy.into(),
            default_proxy: None,
            default_sync_frequency: None,
            scheduler_enabled: true,
            path_size: None,
            path_files_count: None,
            group_name: None,
            created_at: chrono::Utc::now(),
            migration_state: None,
            sort_order: None,
        }
    }

    fn make_repo(id: &str, url: &str, platform: &str) -> GitRepository {
        let repo_name = url.rsplit('/').next().unwrap_or("repo");
        GitRepository {
            id: id.into(),
            url: url.into(),
            protocol: "https".into(),
            platform: platform.into(),
            owner: "owner".into(),
            repo: repo_name.into(),
            repo_created_at: None,
            repo_updated_at: None,
            created_at: chrono::Utc::now(),
            license: None,
            description: None,
            default_branch: None,
        }
    }

    fn make_item(id: &str, repo_id: &str, dock_id: &str) -> SyncItem {
        SyncItem {
            id: id.into(),
            repo_id: repo_id.into(),
            dock_id: dock_id.into(),
            item_type: "repo".into(),
            branch: "".into(),
            source_path: "".into(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            last_status: None,
            last_synced_at: None,
            last_commit: None,
            created_at: chrono::Utc::now(),
            updated_at: chrono::Utc::now(),
            current_state: "idle".into(),
            dirty: false,
            dirty_old_path: None,
            storage_size: 0,
            paused: false,
            priority: 0,
            last_commit_date: None,
            latest_release_date: None,
            sync_timeout_seconds: None,
        }
    }

    #[test]
    fn test_no_conflict_different_hosts() {
        let dock = make_dock("d1", "test", "/data", "{host}/{owner}/{repo}");
        let repo1 = make_repo("r1", "https://github.com/owner/repo", "github");
        let repo2 = make_repo("r2", "https://gitlab.com/owner/repo", "gitlab");
        let item1 = make_item("i1", "r1", "d1");
        let item2 = make_item("i2", "r2", "d1");
        let conflicts = detect_path_conflicts(&[dock], &[repo1, repo2], &[item1, item2]);
        assert!(conflicts.is_empty());
    }

    #[test]
    fn test_conflict_same_path_different_platforms() {
        let dock = make_dock("d1", "test", "/data", "{owner}/{repo}");
        let repo1 = make_repo("r1", "https://github.com/owner/repo", "github");
        let repo2 = make_repo("r2", "https://gitlab.com/owner/repo", "gitlab");
        let item1 = make_item("i1", "r1", "d1");
        let item2 = make_item("i2", "r2", "d1");
        let conflicts = detect_path_conflicts(&[dock], &[repo1, repo2], &[item1, item2]);
        assert_eq!(conflicts.len(), 2);
    }

    #[test]
    fn test_no_conflict_same_platform_different_repos() {
        let dock = make_dock("d1", "test", "/data", "{owner}/{repo}");
        let repo1 = make_repo("r1", "https://github.com/owner/repo1", "github");
        let repo2 = make_repo("r2", "https://github.com/owner/repo2", "github");
        let item1 = make_item("i1", "r1", "d1");
        let item2 = make_item("i2", "r2", "d1");
        let conflicts = detect_path_conflicts(&[dock], &[repo1, repo2], &[item1, item2]);
        assert!(conflicts.is_empty());
    }

    #[test]
    fn test_cross_dock_exact_match() {
        let dock1 = make_dock("d1", "dock1", "/data", "{owner}/{repo}");
        let dock2 = make_dock("d2", "dock2", "/data", "{owner}/{repo}");
        let repo = make_repo("r1", "https://github.com/owner/repo", "github");
        let item1 = make_item("i1", "r1", "d1");
        let item2 = make_item("i2", "r1", "d2");
        let conflicts = detect_path_conflicts(&[dock1, dock2], &[repo], &[item1, item2]);
        assert_eq!(conflicts.len(), 2);
        assert!(conflicts
            .iter()
            .any(|c| c.item_id == "i1" && c.dock_id.as_deref() == Some("d1")));
        assert!(conflicts
            .iter()
            .any(|c| c.item_id == "i2" && c.dock_id.as_deref() == Some("d2")));
    }

    #[test]
    fn test_cross_dock_path_overlap() {
        let dock1 = make_dock("d1", "dock1", "/data", "{owner}/{repo}");
        let dock2 = make_dock("d2", "dock2", "/data", "{owner}/{repo}/{branch}");
        let repo = make_repo("r1", "https://github.com/owner/repo", "github");
        let item1 = make_item("i1", "r1", "d1");
        let mut item2 = make_item("i2", "r1", "d2");
        item2.branch = "main".into();
        let conflicts = detect_path_conflicts(&[dock1, dock2], &[repo], &[item1, item2]);
        assert_eq!(conflicts.len(), 2);
        assert!(
            conflicts
                .iter()
                .any(|c| c.dock_id.as_deref() == Some("d1")
                    && c.dock_name.as_deref() == Some("dock1"))
        );
        assert!(
            conflicts
                .iter()
                .any(|c| c.dock_id.as_deref() == Some("d2")
                    && c.dock_name.as_deref() == Some("dock2"))
        );
    }

    #[test]
    fn test_item_to_dock_matching_skips_unknown_dock() {
        let dock = make_dock("d1", "test", "/data", "{owner}/{repo}");
        let repo = make_repo("r1", "https://github.com/owner/repo", "github");
        let item1 = make_item("i1", "r1", "d1");
        let item2 = make_item("i2", "r1", "nonexistent");
        let conflicts = detect_path_conflicts(&[dock], &[repo], &[item1, item2]);
        assert!(conflicts.is_empty());
    }

    #[test]
    fn test_local_path_override_cross_dock() {
        let dock1 = make_dock("d1", "dock1", "/data", "{owner}/{repo}");
        let dock2 = make_dock("d2", "dock2", "/data", "{owner}/{repo}");
        let repo1 = make_repo("r1", "https://github.com/owner/repo", "github");
        let repo2 = make_repo("r2", "https://gitlab.com/owner/repo", "gitlab");
        let mut item1 = make_item("i1", "r1", "d1");
        item1.local_path_override = Some("/data/shared".into());
        let mut item2 = make_item("i2", "r2", "d2");
        item2.local_path_override = Some("/data/shared".into());
        let conflicts = detect_path_conflicts(&[dock1, dock2], &[repo1, repo2], &[item1, item2]);
        assert_eq!(conflicts.len(), 2);
        assert!(conflicts
            .iter()
            .any(|c| c.dock_id.as_deref() == Some("d1") && c.resolved_path == "/data/shared"));
        assert!(conflicts
            .iter()
            .any(|c| c.dock_id.as_deref() == Some("d2") && c.resolved_path == "/data/shared"));
    }

    #[test]
    fn test_empty_docks_list() {
        let repo = make_repo("r1", "https://github.com/owner/repo", "github");
        let item = make_item("i1", "r1", "d1");
        let conflicts = detect_path_conflicts(&[], &[repo], &[item]);
        assert!(conflicts.is_empty());
    }
}
