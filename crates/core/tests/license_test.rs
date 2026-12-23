use repoharbor_core::error::{ExceptionSeverity, SyncException};
use repoharbor_core::license::{
    detect_license_change, identify_license, is_license_file, LicenseType,
    LICENSE_TYPE_REMOVED_MARK,
};
use repoharbor_core::models::{ChangeKind, PreviewChange};
use std::path::{Path, PathBuf};

#[test]
fn test_mit() {
    assert_eq!(
        identify_license("MIT License\n\nPermission is hereby granted, free of charge"),
        LicenseType::Mit
    );
}
#[test]
fn test_apache2() {
    assert_eq!(
        identify_license("Apache License\nVersion 2.0"),
        LicenseType::Apache2
    );
}
#[test]
fn test_gplv3() {
    assert_eq!(
        identify_license("GNU General Public License\nVersion 3"),
        LicenseType::GplV3
    );
}
#[test]
fn test_gplv2() {
    assert_eq!(
        identify_license("GNU General Public License\nVersion 2"),
        LicenseType::GplV2
    );
}
#[test]
fn test_lgpl() {
    assert_eq!(
        identify_license("GNU Lesser General Public License"),
        LicenseType::Lgpl
    );
}
#[test]
fn test_agpl() {
    assert_eq!(
        identify_license("GNU Affero General Public License"),
        LicenseType::Agpl
    );
}
#[test]
fn test_bsd3() {
    assert_eq!(
        identify_license("Redistribution and use in source and binary forms"),
        LicenseType::Bsd3Clause
    );
}
#[test]
fn test_bsd2() {
    assert_eq!(
        identify_license("Simplified BSD License"),
        LicenseType::Bsd2Clause
    );
}
#[test]
fn test_mpl() {
    assert_eq!(
        identify_license("Mozilla Public License (MPL)"),
        LicenseType::Mpl
    );
}
#[test]
fn test_unlicense() {
    assert_eq!(
        identify_license("This is free and unencumbered software released into the public domain."),
        LicenseType::Unlicense
    );
}
#[test]
fn test_proprietary() {
    assert_eq!(
        identify_license("All rights reserved. Proprietary and confidential."),
        LicenseType::Proprietary
    );
}
#[test]
fn test_unknown() {
    assert_eq!(identify_license("Some random text"), LicenseType::Unknown);
}

/// Unique self-cleaning temp root for `detect_license_change` cases (F2).
struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let path = std::env::temp_dir().join(format!(
            "repoharbor-f2-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock after epoch")
                .as_nanos()
        ));
        std::fs::create_dir_all(&path).expect("create temp dir");
        Self(path)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

const MIT_CONTENT: &str = "MIT License\n\nPermission is hereby granted, free of charge";

/// F2: the removed marker is a cross-language contract with the frontend
/// (F3 maps it to localized "removed" copy) — pin the exact string.
#[test]
fn removed_mark_contract_is_stable() {
    assert_eq!(LICENSE_TYPE_REMOVED_MARK, "Removed");
}

/// F2-V1: deleting a license file must report the real old type read from
/// the target side (still present at preview time), not two Unknowns.
#[test]
fn delete_license_reads_target_side_old_type() {
    let root = TempDir::new("v1");
    let source = root.path().join("source");
    let dest = root.path().join("dest");
    std::fs::create_dir_all(&source).unwrap();
    std::fs::create_dir_all(&dest).unwrap();
    std::fs::write(dest.join("LICENSE"), MIT_CONTENT).unwrap();

    let changes = vec![PreviewChange {
        path: PathBuf::from("LICENSE"),
        kind: ChangeKind::Delete,
    }];
    let exception =
        detect_license_change(&changes, &source, &dest).expect("delete must raise an exception");
    match exception {
        SyncException::LicenseTypeChange {
            old_type,
            new_type,
            file,
            severity,
        } => {
            assert_eq!(old_type, "MIT");
            assert_eq!(new_type, LICENSE_TYPE_REMOVED_MARK);
            assert_eq!(file, "LICENSE");
            assert!(matches!(severity, ExceptionSeverity::Critical));
        }
        other => panic!("unexpected exception variant: {other:?}"),
    }
}

/// F2-V2: deleting a license whose target side cannot be read degrades the
/// old type to Unknown honestly — the exception is still raised.
#[test]
fn delete_license_unreadable_target_degrades_to_unknown() {
    let root = TempDir::new("v2");
    let source = root.path().join("source");
    std::fs::create_dir_all(&source).unwrap();
    // dest intentionally not created: unreadable target side.
    let dest = root.path().join("dest");

    let changes = vec![PreviewChange {
        path: PathBuf::from("LICENSE"),
        kind: ChangeKind::Delete,
    }];
    let exception = detect_license_change(&changes, &source, &dest)
        .expect("delete must still raise an exception");
    match exception {
        SyncException::LicenseTypeChange {
            old_type, new_type, ..
        } => {
            assert_eq!(old_type, "Unknown");
            assert_eq!(new_type, LICENSE_TYPE_REMOVED_MARK);
        }
        other => panic!("unexpected exception variant: {other:?}"),
    }
}

/// F2-V3: a Modify whose source side cannot be read must still be detected
/// (the unreadable side degrades to Unknown) instead of silently returning
/// None and dropping the whole license check.
#[test]
fn modify_license_missing_source_still_detects() {
    let root = TempDir::new("v3");
    let source = root.path().join("source");
    let dest = root.path().join("dest");
    std::fs::create_dir_all(&source).unwrap();
    std::fs::create_dir_all(&dest).unwrap();
    std::fs::write(dest.join("LICENSE"), MIT_CONTENT).unwrap();
    // source LICENSE intentionally not written: unreadable source side.

    let changes = vec![PreviewChange {
        path: PathBuf::from("LICENSE"),
        kind: ChangeKind::Modify,
    }];
    let exception = detect_license_change(&changes, &source, &dest)
        .expect("modify with unreadable source must not be silently skipped");
    match exception {
        SyncException::LicenseTypeChange {
            old_type,
            new_type,
            severity,
            ..
        } => {
            assert_eq!(old_type, "MIT");
            assert_eq!(new_type, "Unknown");
            assert!(matches!(severity, ExceptionSeverity::Critical));
        }
        other => panic!("unexpected exception variant: {other:?}"),
    }
}

/// F2-V4: an SPDX-License-Identifier header is the highest-confidence
/// signal and must win over any body-text heuristic.
#[test]
fn spdx_header_overrides_body_heuristics() {
    assert_eq!(
        identify_license("SPDX-License-Identifier: MIT\nsome text"),
        LicenseType::Mit
    );
    assert_eq!(
        identify_license("SPDX-License-Identifier: Apache-2.0\n"),
        LicenseType::Apache2
    );
    assert_eq!(
        identify_license("SPDX-License-Identifier: MPL-2.0\n"),
        LicenseType::Mpl
    );
    // leading whitespace and mixed case are tolerated
    assert_eq!(
        identify_license("  spdx-license-identifier:   gpl-3.0-only\nbody"),
        LicenseType::GplV3
    );
}

/// F2-V4: a present but unmapped SPDX id resolves to Unknown and does NOT
/// fall through to body-text matching — the explicit declaration outranks
/// keyword heuristics even when it conflicts with them.
#[test]
fn spdx_header_unmapped_id_falls_to_unknown_not_body() {
    assert_eq!(
        identify_license("SPDX-License-Identifier: BSL-1.0\nMIT License\nPermission is hereby granted, free of charge"),
        LicenseType::Unknown
    );
}

/// F2-V5: the bare `contains("mpl")` substring match misclassified texts
/// that merely contain "example". Only the full MPL name may match.
#[test]
fn mpl_substring_no_longer_mismatches() {
    assert_eq!(
        identify_license("Example project\nAll example content"),
        LicenseType::Unknown
    );
}

/// F2-V5: the full "mozilla public license" name still matches after the
/// substring match is removed.
#[test]
fn mpl_full_name_still_matches() {
    assert_eq!(
        identify_license("Mozilla Public License\n2.0"),
        LicenseType::Mpl
    );
}

/// F2-V6: common license file name variants must be recognized.
#[test]
fn license_file_name_variants_are_recognized() {
    for name in [
        "LICENCE",
        "LICENCE.md",
        "LICENCE.txt",
        "LICENSE.APACHE",
        "LICENSE.APACHE-2.0",
        "COPYING.LESSER",
    ] {
        assert!(
            is_license_file(Path::new(name)),
            "{name} should be recognized as a license file"
        );
    }
}
