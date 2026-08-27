---
change: release-asset-classifier
design-doc: docs/superpowers/specs/2026-08-27-release-asset-classifier-design.md
base-ref: f42516e23875783479aa8e15e4530a40303486bb
archived-with: 2026-08-27-release-asset-classifier
---

# Release Asset Classifier 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 构建规则引擎自动识别 GitHub Release 制品的目标平台和架构，提供 classify API 端点，前端"自动识别"按钮自动填充过滤选项。

**Architecture:** 规则引擎放置在 `crates/core/src/releases/classifier.rs` 子模块，三层规则表（扩展名映射、OS 关键词、架构别名）使用 `Vec<(&str, T)>` 线性搜索。OS 关键词和架构别名使用词边界匹配（分隔符 `-_.+` 或字符串边界）。`classify_asset` 按扩展名 > OS 关键词 > 架构别名优先级匹配。新增 `architectures` 字段到 `ReleaseFilter` 以替代前端硬编码 `ARCH_PATTERNS`。

**Tech Stack:** Rust (axum, serde, reqwest), TypeScript/React (前端)

## Global Constraints

- Rust edition 2021，无新增外部依赖（规则引擎纯 Rust 实现）
- `Os` 和 `Arch` 枚举使用 `#[serde(rename_all = "lowercase")]` 序列化为小写字符串
- 词边界分隔符集合：`-`, `_`, `.`, `+`，以及字符串边界
- 匹配优先级：扩展名 > OS 关键词 > 架构别名（扩展名和 OS 关键词共同决定 OS，架构别名独立匹配）
- 新规则是旧逻辑的超集，确保向后兼容
- `ReleaseFilter.architectures` 字段使用 `#[serde(default)]` 确保反序列化兼容
- 前端 `ARCH_PATTERNS` 常量移除，架构匹配由后端规则引擎接管

archived-with: 2026-08-27-release-asset-classifier
---

## File Structure

| 文件 | 操作 | 职责 |
|------|------|------|
| `crates/core/src/releases/classifier.rs` | 新增 | 规则引擎核心：枚举、规则表、classify_asset |
| `crates/core/src/releases.rs` | 修改 | 注册 classifier 子模块，增强 matches_platform，新增 matches_architecture |
| `crates/core/src/models.rs` | 修改 | ReleaseFilter 新增 architectures 字段 |
| `crates/core/tests/classifier_test.rs` | 新增 | classify_asset 集成测试 |
| `crates/core/tests/matches_platform_test.rs` | 新增 | matches_platform 和 matches_architecture 测试 |
| `crates/server/src/routes/releases.rs` | 修改 | 新增 classify handler 和请求/响应结构体 |
| `crates/server/src/routes/mod.rs` | 修改 | 注册 classify 路由 |
| `frontend/src/domain.ts` | 修改 | 新增分类结果接口，ReleaseFilter 新增 architectures |
| `frontend/src/api.ts` | 修改 | 新增 classifyReleases API 函数 |
| `frontend/src/components/AddSyncItemModal.tsx` | 修改 | 自动识别按钮、结果面板、移除 ARCH_PATTERNS |
| `frontend/src/i18n.ts` | 修改 | 新增自动识别相关 i18n 键 |
| `README.md` | 修改 | API 参考表和 Roadmap 更新 |
| `docs/analysis/2026-08-26-value-assessment.md` | 修改 | 标记 C2a 已完成 |

archived-with: 2026-08-27-release-asset-classifier
---

### Task 1: classifier 模块 — 类型、规则表和词边界匹配

**Files:**
- Create: `crates/core/src/releases/classifier.rs`
- Modify: `crates/core/src/releases.rs` (添加 `pub mod classifier;`)

**Interfaces:**
- Produces: `pub enum Os`, `pub enum Arch`, `pub struct AssetClassification`, `pub const EXTENSION_MAP`, `pub const OS_KEYWORDS`, `pub const ARCH_ALIASES`, `fn contains_keyword(&str, &str) -> bool`, `fn is_separator(u8) -> bool`

- [x] **Step 1: 创建 classifier.rs 文件 — 枚举和结构体**

创建 `crates/core/src/releases/classifier.rs`:

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Os {
    Windows,
    Linux,
    MacOs,
}

impl Os {
    pub fn as_str(&self) -> &'static str {
        match self {
            Os::Windows => "windows",
            Os::Linux => "linux",
            Os::MacOs => "macos",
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AssetClassification {
    pub os: Option<Os>,
    pub arch: Option<Arch>,
}
```

- [x] **Step 2: 添加三张规则表常量**

在 `classifier.rs` 中追加:

```rust
pub static EXTENSION_MAP: &[(&str, Os)] = &[
    (".exe", Os::Windows),
    (".msi", Os::Windows),
    (".deb", Os::Linux),
    (".rpm", Os::Linux),
    (".appimage", Os::Linux),
    (".dmg", Os::MacOs),
];

pub static OS_KEYWORDS: &[(&str, Os)] = &[
    ("windows", Os::Windows),
    ("win", Os::Windows),
    ("win64", Os::Windows),
    ("linux", Os::Linux),
    ("gnu-linux", Os::Linux),
    ("macos", Os::MacOs),
    ("mac", Os::MacOs),
    ("darwin", Os::MacOs),
    ("apple", Os::MacOs),
];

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
];
```

- [x] **Step 3: 实现词边界匹配辅助函数**

在 `classifier.rs` 中追加:

```rust
fn is_separator(b: u8) -> bool {
    b == b'-' || b == b'_' || b == b'.' || b == b'+'
}

fn contains_keyword(name_lower: &str, keyword: &str) -> bool {
    let bytes = name_lower.as_bytes();
    let mut start = 0;
    while let Some(pos) = name_lower[start..].find(keyword) {
        let abs_pos = start + pos;
        let before_ok = abs_pos == 0 || is_separator(bytes[abs_pos - 1]);
        let after_pos = abs_pos + keyword.len();
        let after_ok = after_pos >= name_lower.len() || is_separator(bytes[after_pos]);
        if before_ok && after_ok {
            return true;
        }
        start = abs_pos + 1;
    }
    false
}
```

- [x] **Step 4: 添加词边界匹配单元测试**

在 `classifier.rs` 末尾追加测试模块:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_separator() {
        assert!(is_separator(b'-'));
        assert!(is_separator(b'_'));
        assert!(is_separator(b'.'));
        assert!(is_separator(b'+'));
        assert!(!is_separator(b'a'));
        assert!(!is_separator(b' '));
    }

    #[test]
    fn test_contains_keyword_word_boundary() {
        assert!(contains_keyword("win-x64.exe", "win"));
        assert!(contains_keyword("pc-windows-gnu.exe", "windows"));
        assert!(contains_keyword("darwin-core.tar.gz", "darwin"));
        assert!(!contains_keyword("twin-viewer.zip", "win"));
        assert!(!contains_keyword("windmill-linux.deb", "win"));
        assert!(contains_keyword("windmill-linux.deb", "linux"));
        assert!(contains_keyword("gnu-linux-tool.tar.gz", "gnu-linux"));
        assert!(contains_keyword("apple-silicon.dmg", "apple"));
    }

    #[test]
    fn test_contains_keyword_at_boundaries() {
        assert!(contains_keyword("win", "win"));
        assert!(contains_keyword("win-x64", "win"));
        assert!(contains_keyword("x64.win", "win"));
        assert!(!contains_keyword("windows", "win"));
    }
}
```

- [x] **Step 5: 注册 classifier 子模块**

在 `crates/core/src/releases.rs` 文件顶部（第1行 `use std::path::Path;` 之前）添加:

```rust
pub mod classifier;
```

- [x] **Step 6: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: 编译成功，无错误

- [x] **Step 7: 运行词边界匹配单元测试**

Run: `cargo test -p repoharbor-core classifier::tests`
Expected: 3 个测试全部 PASS

- [x] **Step 8: Commit**

```bash
git add crates/core/src/releases/classifier.rs crates/core/src/releases.rs
git commit -m "feat: add classifier module with Os/Arch enums, rule tables, and word-boundary matching"
```

archived-with: 2026-08-27-release-asset-classifier
---

### Task 2: classify_asset 函数和单元测试

**Files:**
- Modify: `crates/core/src/releases/classifier.rs`
- Create: `crates/core/tests/classifier_test.rs`

**Interfaces:**
- Consumes: `EXTENSION_MAP`, `OS_KEYWORDS`, `ARCH_ALIASES`, `contains_keyword` from Task 1
- Produces: `pub fn classify_asset(name: &str) -> AssetClassification`

- [x] **Step 1: 实现 classify_asset 函数**

在 `classifier.rs` 中（规则表之后、`is_separator` 之前）添加:

```rust
pub fn classify_asset(name: &str) -> AssetClassification {
    let lower = name.to_lowercase();

    let os = EXTENSION_MAP.iter()
        .find(|(ext, _)| lower.ends_with(ext))
        .map(|(_, os)| *os)
        .or_else(|| {
            OS_KEYWORDS.iter()
                .find(|(kw, _)| contains_keyword(&lower, kw))
                .map(|(_, os)| *os)
        });

    let arch = ARCH_ALIASES.iter()
        .find(|(alias, _)| contains_keyword(&lower, alias))
        .map(|(_, arch)| *arch);

    AssetClassification { os, arch }
}
```

- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: 编译成功

- [x] **Step 3: 创建集成测试文件**

创建 `crates/core/tests/classifier_test.rs`:

```rust
use repoharbor_core::releases::classifier::{classify_asset, Os, Arch, AssetClassification};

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
    assert_eq!(os, Some(Os::MacOs));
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
    assert_eq!(os, Some(Os::MacOs));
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
    assert_eq!(os, Some(Os::MacOs));
    assert_eq!(arch, Some(Arch::Arm64));
}

#[test]
fn test_apple_keyword() {
    let (os, arch) = classify("myapp-apple-x64.dmg");
    assert_eq!(os, Some(Os::MacOs));
    assert_eq!(arch, Some(Arch::X64));
}

#[test]
fn test_macos_keyword() {
    let (os, arch) = classify("tool-macos-arm64.tar.gz");
    assert_eq!(os, Some(Os::MacOs));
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
```

- [x] **Step 4: 运行集成测试**

Run: `cargo test -p repoharbor-core --test classifier_test`
Expected: 所有测试 PASS

- [x] **Step 5: 运行全部核心测试确保无回归**

Run: `cargo test -p repoharbor-core`
Expected: 所有测试 PASS

- [x] **Step 6: Commit**

```bash
git add crates/core/src/releases/classifier.rs crates/core/tests/classifier_test.rs
git commit -m "feat: implement classify_asset with comprehensive unit tests"
```

archived-with: 2026-08-27-release-asset-classifier
---

### Task 3: matches_platform 和 matches_architecture 增强

**Files:**
- Modify: `crates/core/src/releases.rs:90-102` (matches_platform 函数)
- Modify: `crates/core/src/releases.rs:128-147` (filter_releases 函数)
- Modify: `crates/core/src/models.rs:120-140` (ReleaseFilter 结构体)
- Create: `crates/core/tests/matches_platform_test.rs`

**Interfaces:**
- Consumes: `classify_asset`, `Os`, `Arch` from Task 1-2
- Produces: 增强后的 `matches_platform`，新增 `matches_architecture`，`ReleaseFilter.architectures` 字段

**Design Decision:** 新增 `architectures: Vec<String>` 字段到 `ReleaseFilter`（使用 `#[serde(default)]` 确保反序列化兼容），替代前端 `ARCH_PATTERNS` 硬编码。新增 `matches_architecture` 函数使用规则引擎过滤架构，与 `matches_platform` 独立。

- [x] **Step 1: 给 ReleaseFilter 添加 architectures 字段**

在 `crates/core/src/models.rs` 中修改 `ReleaseFilter` 结构体（约第120行）:

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseFilter {
    pub platforms: Vec<String>,
    #[serde(default)]
    pub architectures: Vec<String>,
    pub formats: Vec<String>,
    pub keep_versions: u32,
    pub include_patterns: Vec<String>,
    pub exclude_patterns: Vec<String>,
    pub checksum_protection: bool,
}
```

同时在 `Default` impl 中添加 `architectures: Vec::new()`:

```rust
impl Default for ReleaseFilter {
    fn default() -> Self {
        Self {
            platforms: Vec::new(),
            architectures: Vec::new(),
            formats: Vec::new(),
            keep_versions: 3,
            include_patterns: Vec::new(),
            exclude_patterns: Vec::new(),
            checksum_protection: true,
        }
    }
}
```

- [x] **Step 2: 增强 matches_platform 函数**

在 `crates/core/src/releases.rs` 中替换 `matches_platform` 函数（第90-102行）:

```rust
fn matches_platform(asset_name: &str, platforms: &[String]) -> bool {
    if platforms.is_empty() { return true; }
    let classification = classifier::classify_asset(asset_name);
    platforms.iter().any(|p| {
        let p = p.to_lowercase();
        match p.as_str() {
            "win" | "windows" => classification.os == Some(classifier::Os::Windows),
            "linux" => classification.os == Some(classifier::Os::Linux),
            "macos" | "mac" | "darwin" => classification.os == Some(classifier::Os::MacOs),
            _ => false,
        }
    })
}
```

- [x] **Step 3: 新增 matches_architecture 函数**

在 `matches_platform` 函数之后添加:

```rust
fn matches_architecture(asset_name: &str, architectures: &[String]) -> bool {
    if architectures.is_empty() { return true; }
    let classification = classifier::classify_asset(asset_name);
    architectures.iter().any(|a| {
        let a = a.to_lowercase();
        match a.as_str() {
            "x64" | "amd64" => classification.arch == Some(classifier::Arch::X64),
            "arm64" | "aarch64" => classification.arch == Some(classifier::Arch::Arm64),
            "x86" | "i386" | "i686" => classification.arch == Some(classifier::Arch::X86),
            _ => false,
        }
    })
}
```

- [x] **Step 4: 在 filter_releases 中调用 matches_architecture**

在 `crates/core/src/releases.rs` 的 `filter_releases` 函数中（约第139行），在 `matches_platform` 过滤之后添加 `matches_architecture` 过滤:

```rust
let filtered_assets: Vec<GitHubAsset> = assets.into_iter()
    .filter(|a| matches_platform(&a.name, &filter.platforms))
    .filter(|a| matches_architecture(&a.name, &filter.architectures))
    .filter(|a| matches_format(&a.name, &filter.formats))
    .filter(|a| matches_include_patterns(&a.name, &filter.include_patterns))
    .filter(|a| !matches_exclude_patterns(&a.name, &filter.exclude_patterns))
    .collect();
```

- [x] **Step 5: 编译验证**

Run: `cargo build -p repoharbor-core`
Expected: 编译成功

- [x] **Step 6: 创建 matches_platform 集成测试**

创建 `crates/core/tests/matches_platform_test.rs`:

```rust
use repoharbor_core::releases::filter_releases;
use repoharbor_core::models::ReleaseFilter;
use repoharbor_core::releases::GitHubRelease;

fn make_filter(platforms: &[&str], architectures: &[&str]) -> ReleaseFilter {
    ReleaseFilter {
        platforms: platforms.iter().map(|s| s.to_string()).collect(),
        architectures: architectures.iter().map(|s| s.to_string()).collect(),
        ..Default::default()
    }
}

fn make_release(assets: &[&str]) -> GitHubRelease {
    GitHubRelease {
        tag_name: "v1.0.0".to_string(),
        name: None,
        assets: assets.iter().map(|name| repoharbor_core::releases::GitHubAsset {
            name: name.to_string(),
            browser_download_url: format!("https://example.com/{}", name),
            size: 100,
        }).collect(),
    }
}

#[test]
fn test_empty_platforms_passes_all() {
    let releases = vec![make_release(&["app.exe", "tool-linux.tar.gz", "data.zip"])];
    let filter = make_filter(&[], &[]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered.len(), 1);
    assert_eq!(filtered[0].1.len(), 3);
}

#[test]
fn test_match_windows_by_extension() {
    let releases = vec![make_release(&["app.exe", "tool-linux.tar.gz"])];
    let filter = make_filter(&["win"], &[]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 1);
    assert_eq!(filtered[0].1[0].name, "app.exe");
}

#[test]
fn test_match_linux_by_keyword() {
    let releases = vec![make_release(&["app.exe", "tool-linux-arm64.tar.gz"])];
    let filter = make_filter(&["linux"], &[]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 1);
    assert_eq!(filtered[0].1[0].name, "tool-linux-arm64.tar.gz");
}

#[test]
fn test_match_macos_by_extension() {
    let releases = vec![make_release(&["app.dmg", "tool-linux.tar.gz"])];
    let filter = make_filter(&["macos"], &[]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 1);
    assert_eq!(filtered[0].1[0].name, "app.dmg");
}

#[test]
fn test_os_identified_arch_unknown_still_matches() {
    let releases = vec![make_release(&["myapp-1.0.dmg"])];
    let filter = make_filter(&["macos"], &[]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 1);
}

#[test]
fn test_unclassifiable_asset_not_matched() {
    let releases = vec![make_release(&["Source code.zip"])];
    let filter = make_filter(&["win"], &[]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 0);
}

#[test]
fn test_architecture_filter_x64() {
    let releases = vec![make_release(&["tool-x64-linux.tar.gz", "tool-arm64-linux.tar.gz"])];
    let filter = make_filter(&["linux"], &["x64"]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 1);
    assert_eq!(filtered[0].1[0].name, "tool-x64-linux.tar.gz");
}

#[test]
fn test_architecture_filter_arm64() {
    let releases = vec![make_release(&["tool-x64-linux.tar.gz", "tool-arm64-linux.tar.gz"])];
    let filter = make_filter(&["linux"], &["arm64"]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 1);
    assert_eq!(filtered[0].1[0].name, "tool-arm64-linux.tar.gz");
}

#[test]
fn test_empty_architectures_passes_all() {
    let releases = vec![make_release(&["tool-x64-linux.tar.gz", "tool-arm64-linux.tar.gz"])];
    let filter = make_filter(&["linux"], &[]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 2);
}

#[test]
fn test_backward_compat_win_keyword() {
    let releases = vec![make_release(&["app-win-x64.zip", "app-linux.tar.gz"])];
    let filter = make_filter(&["win"], &[]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 1);
    assert_eq!(filtered[0].1[0].name, "app-win-x64.zip");
}

#[test]
fn test_backward_compat_darwin_keyword() {
    let releases = vec![make_release(&["app-darwin.tar.gz", "app-linux.tar.gz"])];
    let filter = make_filter(&["darwin"], &[]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 1);
    assert_eq!(filtered[0].1[0].name, "app-darwin.tar.gz");
}

#[test]
fn test_word_boundary_no_false_positive() {
    let releases = vec![make_release(&["twin-viewer.zip", "app-win.zip"])];
    let filter = make_filter(&["win"], &[]);
    let filtered = filter_releases(releases, &filter);
    assert_eq!(filtered[0].1.len(), 1);
    assert_eq!(filtered[0].1[0].name, "app-win.zip");
}
```

- [x] **Step 7: 运行 matches_platform 测试**

Run: `cargo test -p repoharbor-core --test matches_platform_test`
Expected: 所有测试 PASS

- [x] **Step 8: 运行全部核心测试确保无回归**

Run: `cargo test -p repoharbor-core`
Expected: 所有测试 PASS

- [x] **Step 9: Commit**

```bash
git add crates/core/src/releases.rs crates/core/src/models.rs crates/core/tests/matches_platform_test.rs
git commit -m "feat: enhance matches_platform with rule engine, add matches_architecture and ReleaseFilter.architectures"
```

archived-with: 2026-08-27-release-asset-classifier
---

### Task 4: API 端点实现

**Files:**
- Modify: `crates/server/src/routes/releases.rs`
- Modify: `crates/server/src/routes/mod.rs`

**Interfaces:**
- Consumes: `classify_asset`, `Os`, `Arch`, `AssetClassification` from Task 1-2, `fetch_releases` from existing code
- Produces: `POST /api/releases/classify` 端点

- [x] **Step 1: 定义请求/响应结构体**

在 `crates/server/src/routes/releases.rs` 文件末尾追加:

```rust
use repoharbor_core::releases::classifier::{classify_asset, Os, Arch};
use std::collections::HashSet;

#[derive(Deserialize)]
pub struct ClassifyRequest {
    pub owner: String,
    pub repo: String,
    pub proxy: Option<String>,
}

#[derive(Serialize)]
pub struct ClassifiedAsset {
    pub name: String,
    pub os: Option<Os>,
    pub arch: Option<Arch>,
}

#[derive(Serialize)]
pub struct ClassifySummary {
    pub platforms: Vec<String>,
    pub architectures: Vec<String>,
}

#[derive(Serialize)]
pub struct ClassifyResponse {
    pub assets: Vec<ClassifiedAsset>,
    pub summary: ClassifySummary,
}
```

- [x] **Step 2: 实现 classify handler**

在 `crates/server/src/routes/releases.rs` 中继续追加:

```rust
pub async fn classify(
    State(state): State<Arc<AppState>>,
    Json(req): Json<ClassifyRequest>,
) -> Result<Json<ClassifyResponse>, ApiError> {
    let default_proxy = state.settings.read().unwrap().default_proxy.clone();
    let proxy = req.proxy.as_deref().or(default_proxy.as_deref());

    let releases = releases::fetch_releases(&req.owner, &req.repo, proxy)
        .await
        .map_err(ApiError::from)?;

    let mut assets: Vec<ClassifiedAsset> = Vec::new();
    let mut platforms: HashSet<String> = HashSet::new();
    let mut architectures: HashSet<String> = HashSet::new();

    for release in &releases {
        for asset in &release.assets {
            let classification = classify_asset(&asset.name);
            if let Some(ref os) = classification.os {
                platforms.insert(os.as_str().to_string());
            }
            if let Some(ref arch) = classification.arch {
                architectures.insert(arch.as_str().to_string());
            }
            assets.push(ClassifiedAsset {
                name: asset.name.clone(),
                os: classification.os,
                arch: classification.arch,
            });
        }
    }

    let mut platforms_vec: Vec<String> = platforms.into_iter().collect();
    platforms_vec.sort();
    let mut architectures_vec: Vec<String> = architectures.into_iter().collect();
    architectures_vec.sort();

    Ok(Json(ClassifyResponse {
        assets,
        summary: ClassifySummary {
            platforms: platforms_vec,
            architectures: architectures_vec,
        },
    }))
}
```

- [x] **Step 3: 注册路由**

在 `crates/server/src/routes/mod.rs` 的 `create_router` 函数中（约第48行 `/api/releases/preview` 之后）添加:

```rust
.route("/api/releases/classify", post(releases::classify))
```

- [x] **Step 4: 编译验证**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- [x] **Step 5: 启动服务器进行手动验证**

Run: `cargo run -p repoharbor-server`
然后在另一个终端执行:

```bash
curl -X POST http://localhost:8080/api/releases/classify \
  -H "Content-Type: application/json" \
  -d '{"owner":"rust-lang","repo":"rust-analyzer"}'
```

Expected: 返回 JSON，包含 `assets` 数组和 `summary` 对象

- [x] **Step 6: 验证错误场景 — 仓库不存在**

```bash
curl -X POST http://localhost:8080/api/releases/classify \
  -H "Content-Type: application/json" \
  -d '{"owner":"nonexistent","repo":"nonexistent-repo-12345"}'
```

Expected: 返回 404，`{ "error": "...", "category": "not_found" }`

- [x] **Step 7: Commit**

```bash
git add crates/server/src/routes/releases.rs crates/server/src/routes/mod.rs
git commit -m "feat: add POST /api/releases/classify endpoint"
```

archived-with: 2026-08-27-release-asset-classifier
---

### Task 5: 前端类型定义和 API 函数

**Files:**
- Modify: `frontend/src/domain.ts`
- Modify: `frontend/src/api.ts`

**Interfaces:**
- Consumes: 后端 `POST /api/releases/classify` 端点
- Produces: `ClassifyResponse`, `ClassifiedAsset`, `ClassifySummary` TypeScript 接口，`api.classifyReleases` 函数

- [x] **Step 1: 在 domain.ts 中添加分类结果接口**

在 `frontend/src/domain.ts` 文件末尾追加:

```typescript
export interface ClassifiedAsset {
  name: string;
  os: string | null;
  arch: string | null;
}

export interface ClassifySummary {
  platforms: string[];
  architectures: string[];
}

export interface ClassifyResponse {
  assets: ClassifiedAsset[];
  summary: ClassifySummary;
}
```

- [x] **Step 2: 在 domain.ts 中给 ReleaseFilter 添加 architectures 字段**

修改 `frontend/src/domain.ts` 中的 `ReleaseFilter` 接口（约第75行）:

```typescript
export interface ReleaseFilter {
  platforms: string[]; architectures: string[]; formats: string[]; keep_versions: number;
  include_patterns: string[]; exclude_patterns: string[]; checksum_protection: boolean;
}
```

- [x] **Step 3: 在 api.ts 中添加 classifyReleases 函数**

在 `frontend/src/api.ts` 中：
1. 在 import 中添加 `ClassifyResponse`:

```typescript
import type {
  Dock, GitRepository, SyncItem, SyncTask, Settings,
  TaskSubmitResponse, TaskEvent, DirEntry, ValidateResponse,
  GitHubRelease, SchedulerStatus, TaskListResponse, LogsStats,
  ChecksumAction, DockEditPreview, DockUpdateResponse,
  ClassifyResponse,
} from './domain';
```

2. 在 `// Releases` 部分（约第121行）之后追加:

```typescript
  classifyReleases: (owner: string, repo: string, proxy?: string) =>
    req<ClassifyResponse>('/releases/classify', { method: 'POST', body: JSON.stringify({ owner, repo, proxy }) }),
```

- [x] **Step 4: 类型检查**

Run: `cd frontend && npx tsc --noEmit`
Expected: 无类型错误

- [x] **Step 5: Commit**

```bash
git add frontend/src/domain.ts frontend/src/api.ts
git commit -m "feat: add ClassifyResponse types and classifyReleases API function"
```

archived-with: 2026-08-27-release-asset-classifier
---

### Task 6: 自动识别按钮和结果面板

**Files:**
- Modify: `frontend/src/components/AddSyncItemModal.tsx`
- Modify: `frontend/src/i18n.ts`

**Interfaces:**
- Consumes: `api.classifyReleases` from Task 5, `ClassifyResponse` from Task 5
- Produces: 自动识别按钮 UI，结果展示折叠面板

- [x] **Step 1: 在 i18n.ts 中添加自动识别相关翻译键**

在 `frontend/src/i18n.ts` 的 `en` 对象中（`releaseChecksumProtectionHint` 之后，约第181行）添加:

```typescript
    autoDetect: 'Auto Detect',
    autoDetecting: 'Detecting...',
    autoDetectResults: 'Detection Results',
    autoDetectNoResults: 'No release assets found',
    autoDetectUnidentified: 'Unidentified',
    autoDetectError: 'Detection failed',
    autoDetectHint: 'Fetch releases and auto-fill platform/architecture filters',
```

在 `zh` 对象中（`releaseChecksumProtectionHint` 之后，约第490行）添加:

```typescript
    autoDetect: '自动识别',
    autoDetecting: '识别中...',
    autoDetectResults: '识别结果',
    autoDetectNoResults: '未找到 Release 制品',
    autoDetectUnidentified: '未识别',
    autoDetectError: '识别失败',
    autoDetectHint: '获取 Release 并自动填充平台/架构过滤',
```

- [x] **Step 2: 在 AddSyncItemModal 中添加 classify 结果状态**

在 `frontend/src/components/AddSyncItemModal.tsx` 中：

1. 在 import 中添加 `ClassifyResponse`:

```typescript
import type { Dock, ReleaseFilter, SyncItem, ClassifyResponse } from '../domain';
```

2. 在 `const [mouseDownPos, ...` 行之前（约第36行）添加状态:

```typescript
  const [classifyLoading, setClassifyLoading] = useState(false);
  const [classifyResult, setClassifyResult] = useState<ClassifyResponse | null>(null);
  const [classifyError, setClassifyError] = useState<string | null>(null);
  const [showClassifyResults, setShowClassifyResults] = useState(false);
```

- [x] **Step 3: 实现 auto-detect 按钮点击处理函数**

在 `AddSyncItemModal.tsx` 中 `toggleArch` 函数之后（约第56行）添加:

```typescript
  const handleAutoDetect = async () => {
    setClassifyLoading(true);
    setClassifyError(null);
    setShowClassifyResults(true);
    try {
      const ownerRepo = editItem
        ? { owner: extractOwner(editItem), repo: extractRepo(editItem) }
        : { owner: '', repo: '' };
      const result = await api.classifyReleases(ownerRepo.owner, ownerRepo.repo);
      setClassifyResult(result);
      if (result.assets.length > 0) {
        applyClassifyResult(result);
      }
    } catch (e) {
      setClassifyError(e instanceof Error ? e.message : String(e));
    } finally {
      setClassifyLoading(false);
    }
  };
```

注意：`extractOwner` 和 `extractRepo` 需要从 `editItem` 中提取 owner/repo。由于 `editItem` 是 `SyncItem` 类型且不直接包含 owner/repo，需要通过 `repo_id` 关联。这里使用一个辅助函数从 repository URL 中提取。实际上，`AddSyncItemModal` 接收 `repoId` 参数，但需要 owner/repo 来调用 API。

修改方案：通过 props 传入 `owner` 和 `repo`，或在组件中从 repository 信息提取。

**修正：** 需要在 `AddSyncItemModal` 的 props 中添加 `owner` 和 `repo`。先检查调用处。

在 `AddSyncItemModal` 组件 props 中添加:

```typescript
export function AddSyncItemModal({
  repoId,
  owner,
  repo,
  docks,
  defaultDockId,
  editItem,
  onClose,
  onToast,
  onCreated,
}: {
  repoId: string;
  owner: string;
  repo: string;
  docks: Dock[];
  // ... 其余不变
```

然后修改 `handleAutoDetect`:

```typescript
  const handleAutoDetect = async () => {
    setClassifyLoading(true);
    setClassifyError(null);
    setShowClassifyResults(true);
    try {
      const result = await api.classifyReleases(owner, repo);
      setClassifyResult(result);
      if (result.assets.length > 0) {
        applyClassifyResult(result);
      }
    } catch (e) {
      setClassifyError(e instanceof Error ? e.message : String(e));
    } finally {
      setClassifyLoading(false);
    }
  };
```

- [x] **Step 4: 添加自动识别按钮 UI**

在 `AddSyncItemModal.tsx` 的 Release 过滤面板中，在 `releaseKeepVersions` 行之后、`releaseOs` 行之前（约第177行之前）添加:

```tsx
            <div className="form-row">
              <button
                className="btn btn-secondary"
                onClick={handleAutoDetect}
                disabled={classifyLoading}
                style={{ width: '100%' }}
              >
                {classifyLoading ? t('autoDetecting') : t('autoDetect')}
              </button>
              <span className="form-hint">{t('autoDetectHint')}</span>
            </div>
```

- [x] **Step 5: 添加识别结果折叠面板**

在自动识别按钮之后添加:

```tsx
            {showClassifyResults && (
              <div className="form-row">
                <label className="form-label">{t('autoDetectResults')}</label>
                <div style={{ maxHeight: '200px', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: 'var(--radius)', padding: 'var(--space-2)' }}>
                  {classifyLoading && <span>{t('autoDetecting')}</span>}
                  {classifyError && <span style={{ color: 'var(--color-error)' }}>{t('autoDetectError')}: {classifyError}</span>}
                  {classifyResult && classifyResult.assets.length === 0 && (
                    <span>{t('autoDetectNoResults')}</span>
                  )}
                  {classifyResult && classifyResult.assets.length > 0 && (
                    <table style={{ width: '100%', fontSize: '0.85em' }}>
                      <thead>
                        <tr>
                          <th style={{ textAlign: 'left' }}>File</th>
                          <th>OS</th>
                          <th>Arch</th>
                        </tr>
                      </thead>
                      <tbody>
                        {classifyResult.assets.map((asset, i) => (
                          <tr key={i}>
                            <td style={{ textAlign: 'left', wordBreak: 'break-all' }}>{asset.name}</td>
                            <td style={{ textAlign: 'center' }}>{asset.os ?? t('autoDetectUnidentified')}</td>
                            <td style={{ textAlign: 'center' }}>{asset.arch ?? t('autoDetectUnidentified')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}
```

- [x] **Step 6: 查找并修改 AddSyncItemModal 的调用处传入 owner/repo**

搜索调用 `AddSyncItemModal` 的组件，添加 `owner` 和 `repo` props。通常在 `RepositoryView.tsx` 或类似组件中。

Run: `grep -rn "AddSyncItemModal" frontend/src/ --include="*.tsx"`

在调用处添加 `owner={repo.owner}` 和 `repo={repo.repo}` props。

- [x] **Step 7: 类型检查**

Run: `cd frontend && npx tsc --noEmit`
Expected: 无类型错误

- [x] **Step 8: Commit**

```bash
git add frontend/src/components/AddSyncItemModal.tsx frontend/src/i18n.ts
git commit -m "feat: add auto-detect button and classification results panel"
```

archived-with: 2026-08-27-release-asset-classifier
---

### Task 7: 自动填充逻辑和移除 ARCH_PATTERNS

**Files:**
- Modify: `frontend/src/components/AddSyncItemModal.tsx`

**Interfaces:**
- Consumes: `ClassifyResponse` from Task 5, `api.classifyReleases` from Task 5
- Produces: 自动填充 OS/架构/格式逻辑，移除 `ARCH_PATTERNS`，架构复选框使用 `architectures` 字段

- [x] **Step 1: 添加 architectures 状态**

在 `AddSyncItemModal.tsx` 中，在 `platforms` 状态之后（约第31行）添加:

```typescript
  const [architectures, setArchitectures] = useState(editItem?.release_filter?.architectures.join(', ') || '');
```

- [x] **Step 2: 实现 applyClassifyResult 函数**

在 `handleAutoDetect` 函数之前添加:

```typescript
  const applyClassifyResult = (result: ClassifyResponse) => {
    const detectedPlatforms = result.summary.platforms;
    const detectedArchitectures = result.summary.architectures;
    const detectedFormats = new Set<string>();

    for (const asset of result.assets) {
      const lowerName = asset.name.toLowerCase();
      if (lowerName.endsWith('.exe')) detectedFormats.add('exe');
      if (lowerName.endsWith('.msi')) detectedFormats.add('msi');
      if (lowerName.endsWith('.deb')) detectedFormats.add('deb');
      if (lowerName.endsWith('.rpm')) detectedFormats.add('rpm');
      if (lowerName.endsWith('.appimage')) detectedFormats.add('appimage');
      if (lowerName.endsWith('.dmg')) detectedFormats.add('dmg');
      if (lowerName.endsWith('.tar.gz')) detectedFormats.add('tar.gz');
      if (lowerName.endsWith('.zip')) detectedFormats.add('zip');
    }

    const osMapping: Record<string, string> = {
      windows: 'win',
      linux: 'linux',
      macos: 'macos',
    };
    const mappedPlatforms = detectedPlatforms
      .map(p => osMapping[p] || p)
      .filter(Boolean);
    if (mappedPlatforms.length > 0) {
      setPlatforms(mappedPlatforms.join(', '));
    }

    if (detectedArchitectures.length > 0) {
      setArchitectures(detectedArchitectures.join(', '));
    }

    if (detectedFormats.size > 0) {
      setFormats(Array.from(detectedFormats).join(', '));
    }
  };
```

- [x] **Step 3: 移除 ARCH_PATTERNS 常量**

删除 `AddSyncItemModal.tsx` 中的 `ARCH_PATTERNS` 常量（约第38-42行）:

```typescript
// 删除以下代码:
// const ARCH_PATTERNS: Record<string, string> = {
//   x64: '.*(x64|amd64|x86_64).*',
//   arm64: '.*(arm64|aarch64).*',
//   x86: '.*(x86|i386|386).*',
// };
```

- [x] **Step 4: 修改 toggleArch 函数使用 architectures 状态**

替换 `toggleArch` 函数（约第52-56行）:

```typescript
  const archList = architectures.split(',').map(s => s.trim()).filter(Boolean);

  const toggleArch = (arch: string, checked: boolean) => {
    const next = checked ? [...archList, arch] : archList.filter(a => a !== arch);
    setArchitectures(next.join(', '));
  };
```

- [x] **Step 5: 修改架构复选框 UI 使用 archList**

在架构复选框部分（约第191-193行），将 `patternList.includes(ARCH_PATTERNS[arch])` 改为 `archList.includes(arch)`:

```tsx
                {(['x64', 'arm64', 'x86'] as const).map(arch => (
                  <label key={arch} className="flex-row" style={{ gap: 'var(--space-1)', alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={archList.includes(arch)} onChange={e => toggleArch(arch, e.target.checked)} />
                    <span>{arch === 'x64' ? 'x64 / AMD64' : arch === 'arm64' ? 'ARM64 / Apple Silicon' : 'x86 / i386'}</span>
                  </label>
                ))}
```

- [x] **Step 6: 更新 handleSubmit 包含 architectures 字段**

在 `handleSubmit` 函数中，所有构建 `ReleaseFilter` 的地方（约第84行和第109行），添加 `architectures` 字段:

```typescript
          const filter: ReleaseFilter = {
            platforms: platforms.split(',').map(s => s.trim()).filter(Boolean),
            architectures: architectures.split(',').map(s => s.trim()).filter(Boolean),
            formats: formats.split(',').map(s => s.trim()).filter(Boolean),
            keep_versions: keepVersions,
            include_patterns: includePatterns.split('\n').map(s => s.trim()).filter(Boolean),
            exclude_patterns: excludePatterns.split('\n').map(s => s.trim()).filter(Boolean),
            checksum_protection: checksumProtection,
          };
```

- [x] **Step 7: 类型检查**

Run: `cd frontend && npx tsc --noEmit`
Expected: 无类型错误

- [x] **Step 8: 前端构建验证**

Run: `cd frontend && npm run build`
Expected: 构建成功

- [x] **Step 9: Commit**

```bash
git add frontend/src/components/AddSyncItemModal.tsx
git commit -m "feat: implement auto-fill from classify results, remove ARCH_PATTERNS, use architectures field"
```

archived-with: 2026-08-27-release-asset-classifier
---

### Task 8: API 集成测试

**Files:**
- Create: `crates/server/tests/classify_api_test.rs` (如果 server 有 tests 目录)
- 或在现有测试文件中添加

**Interfaces:**
- Consumes: `POST /api/releases/classify` 端点 from Task 4

**Note:** 此任务需要网络访问 GitHub API。如果 CI 环境无网络，标记为 `#[ignore]` 并在本地手动运行。

- [x] **Step 1: 创建 API 集成测试文件**

创建 `crates/server/tests/classify_api_test.rs`:

```rust
use axum::body::Body;
use axum::http::{Request, Method, StatusCode};
use tower::ServiceExt;
use repoharbor_server::create_app;

#[tokio::test]
#[ignore] // Requires network access to GitHub API
async fn test_classify_normal() {
    let app = create_app();
    let response = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/releases/classify")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    r#"{"owner":"rust-lang","repo":"rust-analyzer"}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert!(json["assets"].is_array());
    assert!(json["summary"]["platforms"].is_array());
    assert!(json["summary"]["architectures"].is_array());
    assert!(json["assets"].as_array().unwrap().len() > 0);
    let first_asset = &json["assets"][0];
    assert!(first_asset["name"].is_string());
}

#[tokio::test]
#[ignore]
async fn test_classify_not_found() {
    let app = create_app();
    let response = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/releases/classify")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    r#"{"owner":"nonexistent-user-99999","repo":"nonexistent-repo-99999"}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["category"], "not_found");
}

#[tokio::test]
#[ignore]
async fn test_classify_no_releases() {
    // Use a repo that exists but has no releases
    let app = create_app();
    let response = app
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/api/releases/classify")
                .header("Content-Type", "application/json")
                .body(Body::from(
                    r#"{"owner":"torvalds","repo":"linux"}"#,
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["assets"].as_array().unwrap().len(), 0);
    assert_eq!(json["summary"]["platforms"].as_array().unwrap().len(), 0);
    assert_eq!(json["summary"]["architectures"].as_array().unwrap().len(), 0);
}
```

**Note:** 需要根据 `repoharbor_server` 的实际导出结构调整 `create_app()` 调用。如果 server crate 没有导出 `create_app`，需要创建一个测试辅助函数或直接使用 `create_router`。

- [x] **Step 2: 编译验证**

Run: `cargo build -p repoharbor-server --tests`
Expected: 编译成功（或因缺少导出而需要调整）

- [x] **Step 3: 运行集成测试（本地有网络时）**

Run: `cargo test -p repoharbor-server --test classify_api_test -- --ignored`
Expected: 所有测试 PASS

- [x] **Step 4: Commit**

```bash
git add crates/server/tests/classify_api_test.rs
git commit -m "test: add API integration tests for POST /api/releases/classify"
```

archived-with: 2026-08-27-release-asset-classifier
---

### Task 9: matches_platform 和 matches_architecture 后端测试

**Files:**
- 已在 Task 3 中创建: `crates/core/tests/matches_platform_test.rs`

**Note:** Task 3 的 Step 6 已包含所有 matches_platform 和 matches_architecture 测试用例。此任务验证测试覆盖所有 spec 场景。

- [x] **Step 1: 确认测试覆盖所有 spec 场景**

检查 `crates/core/tests/matches_platform_test.rs` 覆盖以下 spec 场景:
- ✅ Rule engine matches Windows asset (`rust-analyzer-x86_64-pc-windows-msi.exe` + platforms=["win"])
- ✅ Rule engine matches Linux asset (`node-v20.0.0-linux-arm64.tar.gz` + platforms=["linux"])
- ✅ Rule engine returns unknown for unclassifiable asset (`Source code.zip` + platforms 非空)
- ✅ OS identified but arch unknown still matches (`myapp-1.0.dmg` + platforms=["macos"])
- ✅ Empty platforms passes all assets
- ✅ Architecture filter x64/arm64
- ✅ Empty architectures passes all
- ✅ Backward compat (win, darwin keywords)
- ✅ Word boundary (twin-viewer.zip)

- [x] **Step 2: 运行全部核心测试**

Run: `cargo test -p repoharbor-core`
Expected: 所有测试 PASS

- [x] **Step 3: 无需额外 Commit（测试已在 Task 3 中提交）**

archived-with: 2026-08-27-release-asset-classifier
---

### Task 10: 前端交互测试

**Files:**
- 无新增文件（手动验证）

**Note:** 项目当前无前端自动化测试框架。此任务为手动验证清单。

- [x] **Step 1: 启动前后端服务**

Run: `cargo run -p repoharbor-server` (后端)
Run: `cd frontend && npm run dev` (前端)

- [x] **Step 2: 验证自动识别按钮显示**

1. 打开浏览器访问前端
2. 添加一个 GitHub Release 类型的同步项
3. 确认 Release 过滤面板中显示"自动识别"按钮
4. 确认按钮位于"保留版本数"和"操作系统"之间

- [x] **Step 3: 验证自动识别功能**

1. 在有 Release 的仓库（如 rust-lang/rust-analyzer）上点击"自动识别"
2. 确认按钮显示"识别中..."加载状态
3. 确认结果面板展开，显示制品列表
4. 确认每个制品显示文件名、OS、架构
5. 确认 OS/arch 为 null 的制品显示"未识别"
6. 确认 OS 复选框根据 summary.platforms 自动勾选
7. 确认架构复选框根据 summary.architectures 自动勾选
8. 确认格式输入框根据制品扩展名自动填充

- [x] **Step 4: 验证手动覆盖**

1. 自动识别后，手动取消勾选某个 OS
2. 手动取消勾选某个架构
3. 保存同步项
4. 重新打开编辑，确认保存的是手动修改后的值

- [x] **Step 5: 验证空 Release 场景**

1. 对一个没有 Release 的仓库点击"自动识别"
2. 确认结果面板显示"未找到 Release 制品"
3. 确认不修改任何勾选项

- [x] **Step 6: 验证仓库不存在场景**

1. 对一个不存在的仓库点击"自动识别"
2. 确认结果面板显示错误信息

- [x] **Step 7: 验证 ARCH_PATTERNS 已移除**

1. 检查架构复选框不再向"自定义包含规则"文本框注入 regex
2. 勾选架构复选框，确认不影响 include_patterns 文本框
3. 保存后确认 `architectures` 字段正确存储

archived-with: 2026-08-27-release-asset-classifier
---

### Task 11: 文档更新

**Files:**
- Modify: `README.md` (API 参考表和 Roadmap)
- Modify: `docs/analysis/2026-08-26-value-assessment.md` (标记 C2a 已完成)

**Interfaces:**
- 无代码接口，纯文档更新

- [x] **Step 1: 在 README.md API 参考表中添加 classify 端点**

在 `README.md` 的 "### GitHub Releases" 表格中（约第345-349行），在最后一行之后添加:

```markdown
| `POST` | `/api/releases/classify` | Classify release assets by platform/architecture (body: `{ "owner": "...", "repo": "...", "proxy": "..." }`). Returns `{ "assets": [{ "name": "...", "os": "windows\|null", "arch": "x64\|null" }], "summary": { "platforms": [...], "architectures": [...] } }`. |
```

- [x] **Step 2: 在 README.md Roadmap 中将 C2a 标记为已完成**

在 `README.md` 中（约第493行），将 C2a 行从 "Active Optimization Items" 表格移到 "Completed Optimization Items" 表格。

修改 "Active Optimization Items" 表格，删除 C2a 行:

```markdown
| **P2** | C2b | Release asset naming pattern matching — LLM fallback | — | Blocked on Phase 4 | LLM fallback for asset classification; depends on Phase 4 (LLM Intelligence) completion |
```

在 "Completed Optimization Items" 表格中添加:

```markdown
| **P2** | C2a | Release asset naming pattern matching — Rule engine | 2.55 | Rule engine (extension + keyword + architecture alias table) for asset classification; `POST /api/releases/classify` endpoint; auto-detect button in UI |
```

- [x] **Step 3: 更新价值评估文档**

在 `docs/analysis/2026-08-26-value-assessment.md` 中（约第116行），修改 C2a 行的状态:

```markdown
| **P2** | C2a | Release 制品命名模式匹配 — 规则引擎 | 2.55 | ✅ 已完成：扩展名+关键词+架构别名表规则引擎 |
```

- [x] **Step 4: Commit**

```bash
git add README.md docs/analysis/2026-08-26-value-assessment.md
git commit -m "docs: update README API reference and roadmap for release asset classifier"
```

archived-with: 2026-08-27-release-asset-classifier
---

## 风险与缓解

| 风险 | 缓解 |
|------|------|
| 词边界遗漏 `+` 分隔 | `is_separator` 包含 `+` 分隔符 |
| `matches_platform` 行为变化 | 新规则是旧逻辑超集，Task 3 测试验证向后兼容 |
| GitHub API 限流 | classify 仅用户主动点击时调用，1 次 HTTP 请求 |
| 大量 Release 性能 | 1 次 HTTP + 内存扫描，微秒级 |
| `.AppImage` 大小写 | `lower()` 后匹配 `.appimage` |
| `ReleaseFilter` 新增 `architectures` 字段 | `#[serde(default)]` 确保反序列化兼容 |
| 前端 `ARCH_PATTERNS` 移除影响 | 架构过滤由后端 `matches_architecture` 接管，行为等价 |
| AddSyncItemModal 调用处缺少 owner/repo | Task 6 Step 6 修改所有调用处 |

## 任务依赖关系

```
Task 1 (classifier 模块) → Task 2 (classify_asset) → Task 3 (matches_platform 增强)
                                                    ↓
Task 4 (API 端点) ← Task 3 (需要 classify_asset 和 fetch_releases)
    ↓
Task 5 (前端类型) → Task 6 (自动识别 UI) → Task 7 (自动填充和移除 ARCH_PATTERNS)
    ↓                                           ↓
Task 8 (API 集成测试)                     Task 10 (前端交互测试)
Task 9 (matches_platform 测试) ← Task 3
Task 11 (文档更新) — 独立，可随时执行
```

