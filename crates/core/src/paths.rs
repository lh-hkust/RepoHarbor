use std::path::{Path, PathBuf};
use crate::models::{Dock, GitRepository, Settings, SyncItem};

pub fn default_data_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("repoharbor")
    } else if cfg!(target_os = "macos") {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("repoharbor")
    } else {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from("~/.local/share")).join("repoharbor")
    }
}

pub fn resolve_db_path(settings: &Settings) -> PathBuf {
    let data_dir = settings.db_path.as_ref().map(PathBuf::from).unwrap_or_else(default_data_dir);
    data_dir.join("repoharbor.db")
}

pub fn resolve_cache_dir(settings: &Settings) -> PathBuf {
    let data_dir = settings.db_path.as_ref().map(PathBuf::from).unwrap_or_else(default_data_dir);
    data_dir.join("cache")
}

pub fn resolve_dest_path(dock: &Dock, repo: &GitRepository, item: &SyncItem) -> PathBuf {
    if let Some(ref override_path) = item.local_path_override {
        return PathBuf::from(override_path);
    }
    let type_name = match item.item_type.as_str() {
        "repo" => "source",
        "release" => "releases",
        other => other,
    };
    let host = repo.url.strip_prefix("https://")
        .or_else(|| repo.url.strip_prefix("http://"))
        .and_then(|u| u.split('/').next())
        .unwrap_or("github.com");
    let sub_path = dock.naming_strategy
        .replace("{owner}", &repo.owner)
        .replace("{repo}", &repo.repo)
        .replace("{branch}", &item.branch)
        .replace("{type}", type_name)
        .replace("{host}", host);
    let path = PathBuf::from(&dock.root_path).join(&sub_path);
    if !dock.naming_strategy.contains("{type}") && item.item_type == "release" {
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

pub fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        let meta = std::fs::symlink_metadata(&src_path)?;
        if meta.file_type().is_symlink() {
            if std::fs::metadata(&src_path).map(|m| m.is_dir()).unwrap_or(false) {
                tracing::warn!(?src_path, "skipping symlinked directory during copy");
                continue;
            }
            std::fs::copy(&src_path, &dst_path)?;
        } else if meta.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            std::fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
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

pub fn is_path_descendant(child: &Path, parent: &Path) -> bool {
    let child = std::fs::canonicalize(child).unwrap_or_else(|_| normalize_path(child));
    let parent = std::fs::canonicalize(parent).unwrap_or_else(|_| normalize_path(parent));
    child.starts_with(&parent)
}

fn normalize_path(path: &Path) -> PathBuf {
    let mut result = PathBuf::new();
    for component in path.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => { result.pop(); }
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
        let parent = std::env::temp_dir().join(format!("rh_test_descendant_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(parent.join("sub/dir")).unwrap();
        let child = parent.join("sub/dir");
        assert!(is_path_descendant(&child, &parent));
        let outside = std::env::temp_dir().join("rh_test_outside");
        assert!(!is_path_descendant(&outside, &parent));
        std::fs::remove_dir_all(&parent).ok();
    }

    #[test]
    fn test_normalize_path() {
        assert_eq!(normalize_path(std::path::Path::new("/a/b/c")), std::path::PathBuf::from("/a/b/c"));
        assert_eq!(normalize_path(std::path::Path::new("/a/./b/c")), std::path::PathBuf::from("/a/b/c"));
        assert_eq!(normalize_path(std::path::Path::new("/a/b/../c")), std::path::PathBuf::from("/a/c"));
        assert_eq!(normalize_path(std::path::Path::new("/a/b/../../c")), std::path::PathBuf::from("/c"));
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
}
