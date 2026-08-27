use repoharbor_core::releases::classifier::{classify_asset, Os, Arch};

fn classify(name: &str) -> (Option<Os>, Option<Arch>) {
    let c = classify_asset(name);
    (c.os, c.arch)
}

#[test]
fn test_extension_and_keyword_and_arch() {
    let (os, arch) = classify("rust-analyzer-x86_64-pc-windows-msi.exe");
    assert_eq!(os, Some(Os::Windows));
    assert_eq!(arch, Some(Arch::X64));
}

#[test]
fn test_keyword_and_arch_tar_gz() {
    let (os, arch) = classify("node-v20.0.0-linux-arm64.tar.gz");
    assert_eq!(os, Some(Os::Linux));
    assert_eq!(arch, Some(Arch::Arm64));
}

#[test]
fn test_extension_only_dmg() {
    let (os, arch) = classify("myapp-1.0.dmg");
    assert_eq!(os, Some(Os::MacOS));
    assert_eq!(arch, None);
}

#[test]
fn test_generic_zip_no_keyword() {
    let (os, arch) = classify("Source code.zip");
    assert_eq!(os, None);
    assert_eq!(arch, None);
}

#[test]
fn test_word_boundary_twin_viewer() {
    let (os, arch) = classify("twin-viewer.zip");
    assert_eq!(os, None);
    assert_eq!(arch, None);
}

#[test]
fn test_word_boundary_windmill_linux() {
    let (os, arch) = classify("windmill-linux.deb");
    assert_eq!(os, Some(Os::Linux));
    assert_eq!(arch, None);
}

#[test]
fn test_windows_arm64() {
    let (os, arch) = classify("tool-windows-arm64.exe");
    assert_eq!(os, Some(Os::Windows));
    assert_eq!(arch, Some(Arch::Arm64));
}

#[test]
fn test_appimage_x86_64() {
    let (os, arch) = classify("app-x86-64.AppImage");
    assert_eq!(os, Some(Os::Linux));
    assert_eq!(arch, Some(Arch::X64));
}

#[test]
fn test_darwin_apple_silicon() {
    let (os, arch) = classify("rust-analyzer-aarch64-apple-darwin.dmg");
    assert_eq!(os, Some(Os::MacOS));
    assert_eq!(arch, Some(Arch::Arm64));
}

#[test]
fn test_amd64_alias() {
    let (os, arch) = classify("go1.21.0.linux-amd64.tar.gz");
    assert_eq!(os, Some(Os::Linux));
    assert_eq!(arch, Some(Arch::X64));
}

#[test]
fn test_i386_alias() {
    let (os, arch) = classify("tool-i386-linux.deb");
    assert_eq!(os, Some(Os::Linux));
    assert_eq!(arch, Some(Arch::X86));
}

#[test]
fn test_i686_alias() {
    let (os, arch) = classify("tool-i686-pc-linux-gnu.tar.gz");
    assert_eq!(os, Some(Os::Linux));
    assert_eq!(arch, Some(Arch::X86));
}

#[test]
fn test_gnu_linux_keyword() {
    let (os, arch) = classify("tool-gnu-linux-x86_64.tar.gz");
    assert_eq!(os, Some(Os::Linux));
    assert_eq!(arch, Some(Arch::X64));
}

#[test]
fn test_win64_keyword() {
    let (os, arch) = classify("app-win64-x64.zip");
    assert_eq!(os, Some(Os::Windows));
    assert_eq!(arch, Some(Arch::X64));
}

#[test]
fn test_rpm_extension() {
    let (os, arch) = classify("tool-1.0.x86_64.rpm");
    assert_eq!(os, Some(Os::Linux));
    assert_eq!(arch, Some(Arch::X64));
}

#[test]
fn test_msi_extension() {
    let (os, arch) = classify("installer-win.msi");
    assert_eq!(os, Some(Os::Windows));
    assert_eq!(arch, None);
}

#[test]
fn test_arm_64_alias() {
    let (os, arch) = classify("tool-arm-64-linux.tar.gz");
    assert_eq!(os, Some(Os::Linux));
    assert_eq!(arch, Some(Arch::Arm64));
}

#[test]
fn test_aarch64_alias() {
    let (os, arch) = classify("tool-aarch64-apple.tar.gz");
    assert_eq!(os, Some(Os::MacOS));
    assert_eq!(arch, Some(Arch::Arm64));
}

#[test]
fn test_apple_keyword() {
    let (os, arch) = classify("myapp-apple-x64.dmg");
    assert_eq!(os, Some(Os::MacOS));
    assert_eq!(arch, Some(Arch::X64));
}

#[test]
fn test_macos_keyword() {
    let (os, arch) = classify("tool-macos-arm64.tar.gz");
    assert_eq!(os, Some(Os::MacOS));
    assert_eq!(arch, Some(Arch::Arm64));
}

#[test]
fn test_empty_name() {
    let (os, arch) = classify("");
    assert_eq!(os, None);
    assert_eq!(arch, None);
}

#[test]
fn test_extension_priority_over_keyword() {
    let c = classify_asset("linux-tool.exe");
    assert_eq!(c.os, Some(Os::Windows));
}
