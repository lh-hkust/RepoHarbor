use crate::error::SyncError;
use crate::models::{ChangeKind, PreviewChange};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Default)]
pub struct DiskUsage {
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
}

pub fn get_disk_usage(path: &Path) -> DiskUsage {
    let total = fs2::total_space(path).unwrap_or(0);
    let available = fs2::available_space(path).unwrap_or(0);
    let used = total.saturating_sub(available);
    DiskUsage {
        total_bytes: total,
        used_bytes: used,
        available_bytes: available,
    }
}

pub fn check_disk_space(available: u64, required: u64, threshold: u64) -> Result<(), SyncError> {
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

pub fn calculate_changes_size(source: &Path, changes: &[PreviewChange]) -> u64 {
    changes
        .iter()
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
        if let Err(SyncError::DiskSpace {
            required_space,
            available_space,
        }) = result
        {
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
        let changes = vec![PreviewChange {
            path: PathBuf::from("test.txt"),
            kind: ChangeKind::Add,
        }];
        let size = calculate_changes_size(dir.path(), &changes);
        assert_eq!(size, 11); // "hello world" = 11 bytes
    }

    #[test]
    fn test_calculate_changes_size_skips_delete() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("test.txt");
        std::fs::write(&file_path, "hello").unwrap();
        let changes = vec![PreviewChange {
            path: PathBuf::from("test.txt"),
            kind: ChangeKind::Delete,
        }];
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

    #[test]
    fn test_integration_disk_space_sufficient_sync_proceeds() {
        let available = 10_000_000u64;
        let required = 5_000_000u64;
        let threshold = 1_000_000u64;
        let result = check_disk_space(available, required, threshold);
        assert!(
            result.is_ok(),
            "sync should proceed when disk space is sufficient"
        );
    }

    #[test]
    fn test_integration_disk_space_insufficient_returns_error() {
        let available = 3_000_000u64;
        let required = 5_000_000u64;
        let threshold = 1_000_000u64;
        let result = check_disk_space(available, required, threshold);
        assert!(
            result.is_err(),
            "sync should fail when disk space is insufficient"
        );
        if let Err(SyncError::DiskSpace {
            required_space,
            available_space,
        }) = result
        {
            assert_eq!(required_space, 6_000_000);
            assert_eq!(available_space, 3_000_000);
        } else {
            panic!("expected DiskSpace error variant");
        }
    }

    #[test]
    fn test_integration_disk_space_exact_boundary_proceeds() {
        let available = 6_000_000u64;
        let required = 5_000_000u64;
        let threshold = 1_000_000u64;
        let result = check_disk_space(available, required, threshold);
        assert!(
            result.is_ok(),
            "sync should proceed at exact boundary (available == required + threshold)"
        );
    }

    #[test]
    fn test_integration_disk_space_just_below_boundary_fails() {
        let available = 5_999_999u64;
        let required = 5_000_000u64;
        let threshold = 1_000_000u64;
        let result = check_disk_space(available, required, threshold);
        assert!(result.is_err(), "sync should fail just below boundary");
    }

    #[test]
    fn test_integration_calculate_changes_size_and_check_space() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("large_file.bin");
        std::fs::write(&file_path, vec![0u8; 4096]).unwrap();
        let changes = vec![PreviewChange {
            path: PathBuf::from("large_file.bin"),
            kind: ChangeKind::Add,
        }];
        let size = calculate_changes_size(dir.path(), &changes);
        assert_eq!(size, 4096);
        let threshold = 1_000u64;
        assert!(check_disk_space(10_000, size, threshold).is_ok());
        assert!(check_disk_space(1_000, size, threshold).is_err());
    }
}
