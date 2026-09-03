use repoharbor_core::license::{identify_license, LicenseType};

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
