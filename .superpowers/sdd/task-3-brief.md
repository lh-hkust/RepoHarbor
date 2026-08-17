# Task 3: Paths and License Identification

**Files:**
- Create: `crates/core/src/paths.rs`
- Create: `crates/core/src/license.rs`
- Test: `crates/core/tests/license_test.rs`

**Interfaces:**
- Produces: `default_data_dir()`, `resolve_db_path()`, `resolve_cache_dir()`
- Produces: `LicenseType` enum, `identify_license()`, `detect_license_change()`, `is_license_file()`

- [ ] **Step 1: Write paths.rs**

```rust
use std::path::PathBuf;
use crate::models::Settings;

pub fn default_data_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("repomirror")
    } else if cfg!(target_os = "macos") {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("repomirror")
    } else {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from("~/.local/share")).join("repomirror")
    }
}

pub fn resolve_db_path(settings: &Settings) -> PathBuf {
    let data_dir = settings.db_path.as_ref().map(PathBuf::from).unwrap_or_else(default_data_dir);
    data_dir.join("repomirror.db")
}

pub fn resolve_cache_dir(settings: &Settings) -> PathBuf {
    let data_dir = settings.db_path.as_ref().map(PathBuf::from).unwrap_or_else(default_data_dir);
    data_dir.join("cache")
}
```

- [ ] **Step 2: Write license.rs**

```rust
use std::path::Path;
use serde::{Deserialize, Serialize};
use crate::error::{ExceptionSeverity, SyncException};
use crate::models::{ChangeKind, PreviewChange};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum LicenseType {
    Mit, Apache2, GplV2, GplV3, Lgpl, Agpl,
    Bsd2Clause, Bsd3Clause, Mpl, Unlicense, Proprietary, Unknown,
}

impl std::fmt::Display for LicenseType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LicenseType::Mit => write!(f, "MIT"),
            LicenseType::Apache2 => write!(f, "Apache-2.0"),
            LicenseType::GplV2 => write!(f, "GPL-2.0"),
            LicenseType::GplV3 => write!(f, "GPL-3.0"),
            LicenseType::Lgpl => write!(f, "LGPL"),
            LicenseType::Agpl => write!(f, "AGPL"),
            LicenseType::Bsd2Clause => write!(f, "BSD-2-Clause"),
            LicenseType::Bsd3Clause => write!(f, "BSD-3-Clause"),
            LicenseType::Mpl => write!(f, "MPL"),
            LicenseType::Unlicense => write!(f, "Unlicense"),
            LicenseType::Proprietary => write!(f, "Proprietary"),
            LicenseType::Unknown => write!(f, "Unknown"),
        }
    }
}

pub fn identify_license(content: &str) -> LicenseType {
    let lower = content.to_lowercase();
    if lower.contains("gnu affero general public license") { return LicenseType::Agpl; }
    if lower.contains("gnu lesser general public license") { return LicenseType::Lgpl; }
    if lower.contains("gnu general public license") {
        if lower.contains("version 3") || lower.contains("v3") { return LicenseType::GplV3; }
        if lower.contains("version 2") || lower.contains("v2") { return LicenseType::GplV2; }
        return LicenseType::GplV3;
    }
    if lower.contains("apache license") && (lower.contains("version 2.0") || lower.contains("v2")) {
        return LicenseType::Apache2;
    }
    if lower.contains("mit license") || lower.contains("permission is hereby granted, free of charge") {
        return LicenseType::Mit;
    }
    if lower.contains("bsd 2-clause") || lower.contains("simplified bsd license") { return LicenseType::Bsd2Clause; }
    if lower.contains("bsd 3-clause") || lower.contains("new bsd license")
        || lower.contains("redistribution and use in source and binary forms") { return LicenseType::Bsd3Clause; }
    if lower.contains("mozilla public license") || lower.contains("mpl") { return LicenseType::Mpl; }
    if lower.contains("public domain") || lower.contains("unlicense") { return LicenseType::Unlicense; }
    if lower.contains("all rights reserved") || lower.contains("proprietary") || lower.contains("confidential") {
        return LicenseType::Proprietary;
    }
    LicenseType::Unknown
}

const LICENSE_FILES: &[&str] = &[
    "LICENSE", "LICENSE.md", "LICENSE.txt", "LICENSE-MIT",
    "COPYING", "COPYING.md", "COPYING.txt",
    "NOTICE", "NOTICE.md", "UNLICENSE",
];

pub fn is_license_file(path: &Path) -> bool {
    let file_name = path.file_name().map(|n| n.to_string_lossy().to_uppercase());
    match file_name {
        Some(name) => LICENSE_FILES.iter().any(|lf| lf.to_uppercase() == name),
        None => false,
    }
}

pub fn detect_license_change(
    changes: &[PreviewChange], source_dir: &Path, dest_dir: &Path,
) -> Option<SyncException> {
    for change in changes {
        if !is_license_file(&change.path) { continue; }
        let file_str = change.path.to_string_lossy().to_string();
        match change.kind {
            ChangeKind::Add => {
                let source_content = std::fs::read_to_string(source_dir.join(&change.path)).ok()?;
                let new_type = identify_license(&source_content);
                return Some(SyncException::LicenseTypeChange {
                    old_type: LicenseType::Unknown.to_string(),
                    new_type: new_type.to_string(), file: file_str,
                    severity: ExceptionSeverity::Warning,
                });
            }
            ChangeKind::Modify => {
                let source_content = std::fs::read_to_string(source_dir.join(&change.path)).ok()?;
                let dest_content = std::fs::read_to_string(dest_dir.join(&change.path)).ok()?;
                let new_type = identify_license(&source_content);
                let old_type = identify_license(&dest_content);
                let severity = if new_type != old_type { ExceptionSeverity::Critical } else { ExceptionSeverity::Warning };
                return Some(SyncException::LicenseTypeChange {
                    old_type: old_type.to_string(), new_type: new_type.to_string(),
                    file: file_str, severity,
                });
            }
            ChangeKind::Delete => {
                return Some(SyncException::LicenseTypeChange {
                    old_type: LicenseType::Unknown.to_string(),
                    new_type: LicenseType::Unknown.to_string(),
                    file: file_str, severity: ExceptionSeverity::Critical,
                });
            }
        }
    }
    None
}
```

- [ ] **Step 3: Write failing tests for license identification**

```rust
use repomirror_core::license::{identify_license, LicenseType};

#[test] fn test_mit() {
    assert_eq!(identify_license("MIT License\n\nPermission is hereby granted, free of charge"), LicenseType::Mit);
}
#[test] fn test_apache2() {
    assert_eq!(identify_license("Apache License\nVersion 2.0"), LicenseType::Apache2);
}
#[test] fn test_gplv3() {
    assert_eq!(identify_license("GNU General Public License\nVersion 3"), LicenseType::GplV3);
}
#[test] fn test_gplv2() {
    assert_eq!(identify_license("GNU General Public License\nVersion 2"), LicenseType::GplV2);
}
#[test] fn test_lgpl() {
    assert_eq!(identify_license("GNU Lesser General Public License"), LicenseType::Lgpl);
}
#[test] fn test_agpl() {
    assert_eq!(identify_license("GNU Affero General Public License"), LicenseType::Agpl);
}
#[test] fn test_bsd3() {
    assert_eq!(identify_license("Redistribution and use in source and binary forms"), LicenseType::Bsd3Clause);
}
#[test] fn test_bsd2() {
    assert_eq!(identify_license("Simplified BSD License"), LicenseType::Bsd2Clause);
}
#[test] fn test_mpl() {
    assert_eq!(identify_license("Mozilla Public License (MPL)"), LicenseType::Mpl);
}
#[test] fn test_unlicense() {
    assert_eq!(identify_license("This is free and unencumbered software released into the public domain."), LicenseType::Unlicense);
}
#[test] fn test_proprietary() {
    assert_eq!(identify_license("All rights reserved. Proprietary and confidential."), LicenseType::Proprietary);
}
#[test] fn test_unknown() {
    assert_eq!(identify_license("Some random text"), LicenseType::Unknown);
}
```

- [ ] **Step 4: Run tests**

Run: `cargo test --package repomirror-core --test license_test`
Expected: All 12 tests PASS

- [ ] **Step 5: Commit**

```bash
git add crates/core/src/paths.rs crates/core/src/license.rs crates/core/tests/license_test.rs
git commit -m "feat: add path resolution and license type identification"
```
