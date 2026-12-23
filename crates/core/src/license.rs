use crate::error::{ExceptionSeverity, SyncException};
use crate::models::{ChangeKind, PreviewChange};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum LicenseType {
    Mit,
    Apache2,
    GplV2,
    GplV3,
    Lgpl,
    Agpl,
    Bsd2Clause,
    Bsd3Clause,
    Mpl,
    Unlicense,
    Proprietary,
    Unknown,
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

/// F2: marker for the new_type of a deleted license file — "new" means the
/// file is removed, not unknown. The exact string is a cross-language
/// contract: the frontend maps it to its localized "removed" copy
/// (frontend/src/utils/syncExceptions.ts, LICENSE_REMOVED_MARK in F3).
pub const LICENSE_TYPE_REMOVED_MARK: &str = "Removed";

pub fn identify_license(content: &str) -> LicenseType {
    // F2: an SPDX declaration is the highest-confidence signal — check it
    // before any body-text keyword heuristic.
    for line in content.lines() {
        let lower = line.trim_start().to_lowercase();
        if let Some(rest) = lower.strip_prefix("spdx-license-identifier:") {
            // F2: a present but unmapped id (e.g. BSL-1.0) resolves to
            // Unknown and deliberately does NOT fall through to the body
            // heuristic: the explicit declaration outranks keyword matches.
            return spdx_id_to_type(rest.trim());
        }
    }
    let lower = content.to_lowercase();
    if lower.contains("gnu affero general public license") {
        return LicenseType::Agpl;
    }
    if lower.contains("gnu lesser general public license") {
        return LicenseType::Lgpl;
    }
    if lower.contains("gnu general public license") {
        if lower.contains("version 3") || lower.contains("v3") {
            return LicenseType::GplV3;
        }
        if lower.contains("version 2") || lower.contains("v2") {
            return LicenseType::GplV2;
        }
        return LicenseType::GplV3;
    }
    if lower.contains("apache license") && (lower.contains("version 2.0") || lower.contains("v2")) {
        return LicenseType::Apache2;
    }
    if lower.contains("mit license")
        || lower.contains("permission is hereby granted, free of charge")
    {
        return LicenseType::Mit;
    }
    if lower.contains("bsd 2-clause") || lower.contains("simplified bsd license") {
        return LicenseType::Bsd2Clause;
    }
    if lower.contains("bsd 3-clause")
        || lower.contains("new bsd license")
        || lower.contains("redistribution and use in source and binary forms")
    {
        return LicenseType::Bsd3Clause;
    }
    if lower.contains("mozilla public license") {
        return LicenseType::Mpl;
    }
    if lower.contains("public domain") || lower.contains("unlicense") {
        return LicenseType::Unlicense;
    }
    if lower.contains("all rights reserved")
        || lower.contains("proprietary")
        || lower.contains("confidential")
    {
        return LicenseType::Proprietary;
    }
    LicenseType::Unknown
}

/// F2: map the first token of an SPDX-License-Identifier value to a
/// `LicenseType`. Unmapped ids resolve to Unknown.
fn spdx_id_to_type(id: &str) -> LicenseType {
    let token = id.split_whitespace().next().unwrap_or("");
    match token {
        "mit" => LicenseType::Mit,
        "apache-2.0" => LicenseType::Apache2,
        "gpl-2.0" | "gpl-2.0-only" | "gpl-2.0-or-later" => LicenseType::GplV2,
        "gpl-3.0" | "gpl-3.0-only" | "gpl-3.0-or-later" => LicenseType::GplV3,
        "lgpl-2.1" | "lgpl-3.0" | "lgpl-2.1-only" | "lgpl-3.0-only" => LicenseType::Lgpl,
        "agpl-3.0" | "agpl-3.0-only" => LicenseType::Agpl,
        "mpl-2.0" => LicenseType::Mpl,
        "bsd-2-clause" => LicenseType::Bsd2Clause,
        "bsd-3-clause" => LicenseType::Bsd3Clause,
        "unlicense" => LicenseType::Unlicense,
        _ => LicenseType::Unknown,
    }
}

const LICENSE_FILES: &[&str] = &[
    "LICENSE",
    "LICENSE.md",
    "LICENSE.txt",
    "LICENSE-MIT",
    "COPYING",
    "COPYING.md",
    "COPYING.txt",
    "NOTICE",
    "NOTICE.md",
    "UNLICENSE",
    "LICENCE",
    "LICENCE.md",
    "LICENCE.txt",
    "LICENSE.APACHE",
    "LICENSE.APACHE-2.0",
    "COPYING.LESSER",
];

pub fn is_license_file(path: &Path) -> bool {
    let file_name = path.file_name().map(|n| n.to_string_lossy().to_uppercase());
    match file_name {
        Some(name) => LICENSE_FILES.iter().any(|lf| lf.to_uppercase() == name),
        None => false,
    }
}

pub fn detect_license_change(
    changes: &[PreviewChange],
    source_dir: &Path,
    dest_dir: &Path,
) -> Option<SyncException> {
    for change in changes {
        if !is_license_file(&change.path) {
            continue;
        }
        let file_str = change.path.to_string_lossy().to_string();
        match change.kind {
            ChangeKind::Add => {
                continue;
            }
            ChangeKind::Modify => {
                // F2: an unreadable side degrades to Unknown instead of
                // silently skipping the whole license check (the old
                // `.ok()?` amplified any read failure into complete
                // non-detection).
                let new_type = std::fs::read_to_string(source_dir.join(&change.path))
                    .map(|c| identify_license(&c))
                    .unwrap_or(LicenseType::Unknown);
                let old_type = std::fs::read_to_string(dest_dir.join(&change.path))
                    .map(|c| identify_license(&c))
                    .unwrap_or(LicenseType::Unknown);
                let severity = if new_type != old_type {
                    ExceptionSeverity::Critical
                } else {
                    ExceptionSeverity::Warning
                };
                return Some(SyncException::LicenseTypeChange {
                    old_type: old_type.to_string(),
                    new_type: new_type.to_string(),
                    file: file_str,
                    severity,
                });
            }
            ChangeKind::Delete => {
                // F2: the preview runs before anything is applied, so the
                // target side still holds the old content — read and
                // identify it instead of hardcoding two Unknowns. An
                // unreadable dest file honestly degrades to Unknown instead
                // of silently skipping the check.
                let old_type = std::fs::read_to_string(dest_dir.join(&change.path))
                    .map(|content| identify_license(&content).to_string())
                    .unwrap_or_else(|_| LicenseType::Unknown.to_string());
                return Some(SyncException::LicenseTypeChange {
                    old_type,
                    new_type: LICENSE_TYPE_REMOVED_MARK.to_string(),
                    file: file_str,
                    severity: ExceptionSeverity::Critical,
                });
            }
        }
    }
    None
}
