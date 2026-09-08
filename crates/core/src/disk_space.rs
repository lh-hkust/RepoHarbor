use crate::error::SyncError;
use crate::models::{ChangeKind, PreviewChange};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize)]
pub struct DiskUsage {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
}

impl Default for DiskUsage {
    fn default() -> Self {
        Self { total_bytes: 0, used_bytes: 0, available_bytes: 0 }
    }
}

pub fn get_disk_usage(path: &Path) -> DiskUsage {
    let total = fs2::total_space(path).unwrap_or(0);
    let available = fs2::available_space(path).unwrap_or(0);
    let used = total.saturating_sub(available);
    DiskUsage { total_bytes: total, used_bytes: used, available_bytes: available }
}

pub fn check_disk_space(
    available: u64,
    required: u64,
    threshold: u64,
) -> Result<(), SyncError> {
    let needed = required.saturating_add(threshold);
    if available >= needed {
        Ok(())
    } else {
        Err(SyncError::DiskSpace {
            required_space: needed,
            available_space: available,
        })
    }
}

pub fn calculate_changes_size(
    source: &Path,
    changes: &[PreviewChange],
) -> u64 {
    changes.iter()
        .filter(|c| matches!(c.kind, ChangeKind::Add | ChangeKind::Modify))
        .filter_map(|c| std::fs::metadata(source.join(&c.path)).ok())
        .map(|m| m.len())
        .sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::ChangeKind;
    use std::path::PathBuf;

    #[test]
    fn test_check_disk_space_sufficient() {
        assert!(check_disk_space(10_000, 5_000, 1_000).is_ok());
    }

    #[test]
    fn test_check_disk_space_insufficient() {
        let result = check_disk_space(3_000, 5_000, 1_000);
        assert!(result.is_err());
        if let Err(SyncError::DiskSpace { required_space, available_space }) = result {
            assert_eq!(required_space, 6_000);
            assert_eq!(available_space, 3_000);
        } else {
            panic!("expected DiskSpace error");
        }
    }

    #[test]
    fn test_check_disk_space_boundary() {
        assert!(check_disk_space(6_000, 5_000, 1_000).is_ok());
    }

    #[test]
    fn test_check_disk_space_zero_required() {
        assert!(check_disk_space(0, 0, 0).is_ok());
    }

    #[test]
    fn test_calculate_changes_size_empty() {
        let result = calculate_changes_size(Path::new("/tmp"), &[]);
        assert_eq!(result, 0);
    }

    #[test]
    fn test_calculate_changes_size_with_files() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("test.txt");
        std::fs::write(&file_path, "hello world").unwrap();
        let changes = vec![
            PreviewChange { path: PathBuf::from("test.txt"), kind: ChangeKind::Add },
        ];
        let size = calculate_changes_size(dir.path(), &changes);
        assert_eq!(size, 11); // "hello world" = 11 bytes
    }

    #[test]
    fn test_calculate_changes_size_skips_delete() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("test.txt");
        std::fs::write(&file_path, "hello").unwrap();
        let changes = vec![
            PreviewChange { path: PathBuf::from("test.txt"), kind: ChangeKind::Delete },
        ];
        let size = calculate_changes_size(dir.path(), &changes);
        assert_eq!(size, 0);
    }

    #[test]
    fn test_get_disk_usage_tempdir() {
        let dir = tempfile::tempdir().unwrap();
        let usage = get_disk_usage(dir.path());
        assert!(usage.total_bytes > 0);
        assert!(usage.available_bytes > 0);
    }
}
