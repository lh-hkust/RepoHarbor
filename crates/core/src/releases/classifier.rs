use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Os {
    Windows,
    Linux,
    MacOS,
}

impl Os {
    pub fn as_str(&self) -> &'static str {
        match self {
            Os::Windows => "windows",
            Os::Linux => "linux",
            Os::MacOS => "macos",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Arch {
    X64,
    Arm64,
    X86,
}

impl Arch {
    pub fn as_str(&self) -> &'static str {
        match self {
            Arch::X64 => "x64",
            Arch::Arm64 => "arm64",
            Arch::X86 => "x86",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AssetClassification {
    pub os: Option<Os>,
    pub arch: Option<Arch>,
}

pub static EXTENSION_MAP: &[(&str, Os)] = &[
    (".exe", Os::Windows),
    (".msi", Os::Windows),
    (".deb", Os::Linux),
    (".rpm", Os::Linux),
    (".appimage", Os::Linux),
    (".dmg", Os::MacOS),
];

pub static OS_KEYWORDS: &[(&str, Os)] = &[
    ("windows", Os::Windows),
    ("win", Os::Windows),
    ("win64", Os::Windows),
    ("pc-windows", Os::Windows),
    ("linux", Os::Linux),
    ("gnu-linux", Os::Linux),
    ("unknown-linux", Os::Linux),
    ("macos", Os::MacOS),
    ("mac", Os::MacOS),
    ("darwin", Os::MacOS),
    ("apple", Os::MacOS),
];

// IMPORTANT: Longer/more-specific aliases must precede shorter ones
// (e.g., "x86_64" before "x86") because classify_asset uses linear search
// and returns the first match.
pub static ARCH_ALIASES: &[(&str, Arch)] = &[
    ("x64", Arch::X64),
    ("amd64", Arch::X64),
    ("x86_64", Arch::X64),
    ("x86-64", Arch::X64),
    ("arm64", Arch::Arm64),
    ("aarch64", Arch::Arm64),
    ("arm-64", Arch::Arm64),
    ("x86", Arch::X86),
    ("i386", Arch::X86),
    ("i686", Arch::X86),
    ("386", Arch::X86),
];

pub fn classify_asset(name: &str) -> AssetClassification {
    let lower = name.to_lowercase();

    let os = EXTENSION_MAP
        .iter()
        .find(|(ext, _)| lower.ends_with(ext))
        .map(|(_, os)| *os)
        .or_else(|| {
            OS_KEYWORDS
                .iter()
                .find(|(kw, _)| contains_keyword(&lower, kw))
                .map(|(_, os)| *os)
        });

    let arch = ARCH_ALIASES
        .iter()
        .find(|(alias, _)| contains_keyword(&lower, alias))
        .map(|(_, arch)| *arch);

    AssetClassification { os, arch }
}

pub fn is_separator(c: char) -> bool {
    !c.is_ascii_alphanumeric()
}

pub fn contains_keyword(name: &str, keyword: &str) -> bool {
    if keyword.is_empty() {
        return false;
    }
    let name_lower = name.to_lowercase();
    let keyword_lower = keyword.to_lowercase();
    let name_bytes = name_lower.as_bytes();
    let kw_bytes = keyword_lower.as_bytes();
    let kw_len = kw_bytes.len();

    if kw_len > name_bytes.len() {
        return false;
    }

    for i in 0..=(name_bytes.len() - kw_len) {
        if &name_bytes[i..i + kw_len] == kw_bytes {
            let before_ok = i == 0 || is_separator(name_bytes[i - 1] as char);
            let after_ok =
                i + kw_len == name_bytes.len() || is_separator(name_bytes[i + kw_len] as char);
            if before_ok && after_ok {
                return true;
            }
        }
    }

    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_separator_hyphen() {
        assert!(is_separator('-'));
    }

    #[test]
    fn test_is_separator_underscore() {
        assert!(is_separator('_'));
    }

    #[test]
    fn test_is_separator_dot() {
        assert!(is_separator('.'));
    }

    #[test]
    fn test_is_separator_alphanumeric_false() {
        assert!(!is_separator('a'));
        assert!(!is_separator('0'));
        assert!(!is_separator('Z'));
    }

    #[test]
    fn test_contains_keyword_exact_match() {
        assert!(contains_keyword(
            "rust-analyzer-x86_64-pc-windows-msi.exe",
            "windows"
        ));
    }

    #[test]
    fn test_contains_keyword_word_boundary_prevents_false_positive() {
        assert!(!contains_keyword("darwin-x64.dmg", "win"));
    }

    #[test]
    fn test_contains_keyword_at_start() {
        assert!(contains_keyword("windows-x64.exe", "windows"));
    }

    #[test]
    fn test_contains_keyword_at_end() {
        assert!(contains_keyword("tool-linux", "linux"));
    }

    #[test]
    fn test_contains_keyword_no_match() {
        assert!(!contains_keyword("myapp.dmg", "linux"));
    }

    #[test]
    fn test_contains_keyword_darwin_not_win() {
        assert!(!contains_keyword("darwin", "win"));
    }

    #[test]
    fn test_contains_keyword_mac_in_darwin_false() {
        assert!(!contains_keyword("darwin", "mac"));
    }
}
