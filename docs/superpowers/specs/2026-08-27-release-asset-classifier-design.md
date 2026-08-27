---
comet_change: release-asset-classifier
role: technical-design
canonical_spec: openspec
archived-with: 2026-08-27-release-asset-classifier
status: final
---

# Release Asset Classifier — 技术设计文档

## 1. 概述

构建规则引擎，基于扩展名映射表、OS 关键词匹配和架构别名表，自动识别 GitHub Release 制品的目标平台和架构。减少用户手动勾选 OS/架构的操作，为未来 LLM 兜底（C2b）奠定基础。

## 2. 模块结构

```
crates/core/src/
├── releases.rs              (修改: matches_platform 调用规则引擎)
├── releases/
│   └── classifier.rs         (新增: 规则引擎核心)
```

`classifier.rs` 作为 `releases` 模块的子模块，导出：

- `Os` 枚举: `Windows`, `Linux`, `MacOs`
- `Arch` 枚举: `X64`, `Arm64`, `X86`
- `AssetClassification` 结构体: `{ os: Option<Os>, arch: Option<Arch> }`
- `classify_asset(name: &str) -> AssetClassification`
- 三张规则表常量

## 3. 词边界匹配

OS 关键词和架构别名使用词边界匹配，避免子串误判。分隔符集合：`-`, `_`, `.`, `+`，以及字符串边界。

```rust
fn contains_keyword(name_lower: &str, keyword: &str) -> bool {
    let bytes = name_lower.as_bytes();
    let mut start = 0;
    while let Some(pos) = name_lower[start..].find(keyword) {
        let abs_pos = start + pos;
        let before_ok = abs_pos == 0
            || is_separator(bytes[abs_pos - 1]);
        let after_pos = abs_pos + keyword.len();
        let after_ok = after_pos >= name_lower.len()
            || is_separator(bytes[after_pos]);
        if before_ok && after_ok { return true; }
        start = abs_pos + 1;
    }
    false
}

fn is_separator(b: u8) -> bool {
    b == b'-' || b == b'_' || b == b'.' || b == b'+'
}
```

**验证用例：**

| 文件名 | 关键词 | 前字符 | 后字符 | 结果 |
|--------|--------|--------|--------|------|
| `twin-viewer.zip` | win | t (非分隔) | - | 不匹配 ✓ |
| `win-x64.exe` | win | (开头) | - | 匹配 ✓ |
| `pc-windows-gnu.exe` | windows | - | - | 匹配 ✓ |
| `darwin-core.tar.gz` | darwin | (开头) | - | 匹配 ✓ |
| `windmill-linux.deb` | win | (开头) | d (非分隔) | 不匹配 ✓ |

## 4. 规则表

### 4.1 扩展名映射表 EXTENSION_MAP

后缀匹配，不需要词边界检查。

| 扩展名 | 平台 |
|--------|------|
| `.exe` | Windows |
| `.msi` | Windows |
| `.deb` | Linux |
| `.rpm` | Linux |
| `.appimage` | Linux |
| `.dmg` | macOS |

通用扩展名（`.zip`, `.tar.gz`, `.tgz`）不映射平台，回退到关键词匹配。

### 4.2 OS 关键词表 OS_KEYWORDS

词边界匹配，不区分大小写。

| 关键词 | 平台 |
|--------|------|
| `windows` | Windows |
| `win` | Windows |
| `win64` | Windows |
| `linux` | Linux |
| `gnu-linux` | Linux |
| `macos` | macOS |
| `mac` | macOS |
| `darwin` | macOS |
| `apple` | macOS |

### 4.3 架构别名表 ARCH_ALIASES

词边界匹配，不区分大小写。

| 别名 | 架构 |
|------|------|
| `x64` | X64 |
| `amd64` | X64 |
| `x86_64` | X64 |
| `x86-64` | X64 |
| `arm64` | Arm64 |
| `aarch64` | Arm64 |
| `arm-64` | Arm64 |
| `x86` | X86 |
| `i386` | X86 |
| `i686` | X86 |

## 5. classify_asset 函数

```rust
pub fn classify_asset(name: &str) -> AssetClassification {
    let lower = name.to_lowercase();

    // 1. 扩展名匹配（后缀检查）
    let os = EXTENSION_MAP.iter()
        .find(|(ext, _)| lower.ends_with(ext))
        .map(|(_, os)| *os)
        .or_else(|| {
            // 2. OS 关键词匹配（词边界）
            OS_KEYWORDS.iter()
                .find(|(kw, _)| contains_keyword(&lower, kw))
                .map(|(_, os)| *os)
        });

    // 3. 架构别名匹配（词边界）
    let arch = ARCH_ALIASES.iter()
        .find(|(alias, _)| contains_keyword(&lower, alias))
        .map(|(_, arch)| *arch);

    AssetClassification { os, arch }
}
```

**匹配优先级**: 扩展名 > OS 关键词 > 架构别名。扩展名和 OS 关键词共同决定 OS（扩展名优先，未命中时回退到关键词）。架构别名独立匹配，与 OS 无依赖关系。

## 6. matches_platform 增强

```rust
fn matches_platform(asset_name: &str, platforms: &[String]) -> bool {
    if platforms.is_empty() { return true; }
    let classification = classify_asset(asset_name);
    platforms.iter().any(|p| {
        let p = p.to_lowercase();
        match p.as_str() {
            "win" | "windows" => classification.os == Some(Os::Windows),
            "linux" => classification.os == Some(Os::Linux),
            "macos" | "mac" | "darwin" => classification.os == Some(Os::MacOs),
            _ => false,
        }
    })
}
```

**向后兼容**: 新规则是旧逻辑的超集。旧逻辑匹配的关键词（win, linux, mac, darwin）和扩展名（.exe, .msi, .deb, .rpm, .dmg）在新规则中全部保留。新规则额外覆盖 win64, gnu-linux, apple, AppImage 等变体。

## 7. API 端点

### POST /api/releases/classify

**请求：**
```json
{
    "owner": "rust-lang",
    "repo": "rust-analyzer",
    "proxy": "http://127.0.0.1:7890"
}
```

**响应：**
```json
{
    "assets": [
        {
            "name": "rust-analyzer-x86_64-pc-windows-msi.exe",
            "os": "windows",
            "arch": "x64"
        },
        {
            "name": "rust-analyzer-aarch64-apple-darwin.dmg",
            "os": "macos",
            "arch": "arm64"
        },
        {
            "name": "Source code.zip",
            "os": null,
            "arch": null
        }
    ],
    "summary": {
        "platforms": ["windows", "macos"],
        "architectures": ["x64", "arm64"]
    }
}
```

**实现流程：**
1. 调用 `fetch_releases(owner, repo, proxy)` 获取全部 Release（1 次 HTTP，最多 100 个）
2. 遍历所有 Release 的所有制品
3. 对每个制品调用 `classify_asset`
4. 构建 `assets` 列表和去重后的 `summary`
5. 仓库不存在返回 404 `not_found`，无 Release 返回空列表

## 8. 前端交互

### 8.1 自动识别按钮

在 `AddSyncItemModal.tsx` Release 过滤面板中，OS/架构复选框上方新增"自动识别"按钮。

点击后：
1. 调用 `POST /api/releases/classify`
2. 展示加载状态
3. 返回后展示结果折叠面板
4. 根据 `summary.platforms` 自动勾选 OS 复选框
5. 根据 `summary.architectures` 自动勾选架构复选框
6. 根据 `assets` 中出现的扩展名自动填充格式输入框

### 8.2 识别结果面板

折叠面板展示在按钮下方，包含：
- 每个制品的文件名、识别的 OS、识别的架构
- OS 或架构为 null 的制品标注"未识别"
- 空列表显示"未找到 Release 制品"

### 8.3 手动覆盖

自动填充后用户可修改勾选项。保存时以用户最终勾选状态为准。

### 8.4 移除 ARCH_PATTERNS

前端 `ARCH_PATTERNS` 常量移除。架构匹配由后端规则引擎通过 `matches_platform` 和 classify API 接管。`include_patterns` 仍保留用于自定义 regex 过滤。

## 9. 测试策略

### 9.1 单元测试

`classify_asset` 测试用例：

| 文件名 | 期望 OS | 期望 Arch | 说明 |
|--------|---------|-----------|------|
| `rust-analyzer-x86_64-pc-windows-msi.exe` | Windows | X64 | 扩展名+关键词+架构 |
| `node-v20.0.0-linux-arm64.tar.gz` | Linux | Arm64 | 关键词+架构 |
| `myapp-1.0.dmg` | MacOS | None | 扩展名 only |
| `Source code.zip` | None | None | 通用扩展名+无关键词 |
| `twin-viewer.zip` | None | None | 词边界误判防护 |
| `windmill-linux.deb` | Linux | None | "win" 不误判，"linux" 匹配 |
| `tool-windows-arm64.exe` | Windows | Arm64 | Windows ARM64 |
| `app-x86-64.AppImage` | Linux | X64 | AppImage + x86-64 |

### 9.2 API 集成测试

- `POST /api/releases/classify` 正常分类
- 空 Release 返回 `{ assets: [], summary: { platforms: [], architectures: [] } }`
- 仓库不存在返回 404

### 9.3 后端匹配测试

- `matches_platform` 使用规则引擎后的行为验证
- 空 platforms 对所有制品返回 true
- OS 可识别但架构不可识别时仅按 OS 匹配

## 10. 边界条件与风险

| 风险 | 缓解 |
|------|------|
| 词边界遗漏 `+` 分隔 | `is_separator` 包含 `+` |
| `matches_platform` 行为变化 | 新规则是旧逻辑超集 |
| GitHub API 限流 | classify 仅用户主动点击时调用 |
| 大量 Release 性能 | 1 次 HTTP + 内存扫描，微秒级 |
| `.AppImage` 大小写 | `lower()` 后匹配 `.appimage` |

