## Context

当前 Release 制品过滤系统分为两层：

- **后端** (`crates/core/src/releases.rs`): `matches_platform` 使用硬编码关键词（win/linux/macos/darwin + 扩展名 .exe/.msi/.deb/.rpm/.dmg/.tar.gz），`matches_format` 使用简单后缀匹配
- **前端** (`AddSyncItemModal.tsx`): `ARCH_PATTERNS` 硬编码 3 条 regex（x64/amd64/x86_64, arm64/aarch64, x86/i386/386），注入 `include_patterns` 字段

痛点：用户每次创建/编辑 Release 同步项都需手动勾选 OS 和架构，规则覆盖面窄，无法自动分类。

## Goals / Non-Goals

**Goals:**

- 构建可扩展的规则引擎，基于扩展名映射表 + 关键词匹配 + 架构别名表自动识别制品平台和架构
- 提供 API 端点供前端调用获取分类结果
- 前端"自动识别"按钮，识别结果自动填充勾选项，用户可手动覆盖
- OS 可识别但架构不可识别时仅按 OS 匹配

**Non-Goals:**

- LLM 兜底分类（C2b，待 Phase 4）
- 规则表用户自定义 UI
- 规则表热加载/动态配置
- 移除 include/exclude regex 过滤（保留，职责不同）

## Decisions

### 决策 1：规则引擎放置在 `crates/core/src/releases.rs` 内

**选择**: 在 `releases.rs` 中新增 `classifier` 模块（或独立文件 `releases/classifier.rs`）

**理由**: 规则引擎与 `matches_platform`/`matches_format` 紧密关联，放在同一模块便于复用和测试

**替代方案**: 独立 crate — 过度设计，规则引擎仅被 releases 模块使用

### 决策 2：规则表结构

**选择**: 三层规则表，均为静态常量

```
EXTENSION_MAP: { ".exe" → windows, ".msi" → windows, ".deb" → linux, ... }
OS_KEYWORDS:   { "windows" → windows, "win" → windows, "linux" → linux, ... }
ARCH_ALIASES:  { "x64" → x64, "amd64" → x64, "x86_64" → x64, "arm64" → arm64, "aarch64" → arm64, ... }
```

**匹配优先级**: 扩展名 > OS 关键词 > 架构别名

**理由**: 静态常量零开销，结构化设计便于未来配置化。扩展名优先因为确定性最高（.exe 必为 Windows）

**替代方案**: 单一正则表 — 可读性差，维护困难

### 决策 3：分类结果数据结构

**选择**:

```rust
pub struct AssetClassification {
    pub os: Option<Os>,
    pub arch: Option<Arch>,
}

pub enum Os { Windows, Linux, MacOS }
pub enum Arch { X64, Arm64, X86 }
```

使用 `Option` 区分"识别为 unknown"（`None`）和"未尝试分类"（不调用时无值）

**替代方案**: 返回置信度分数 — 不需要，规则引擎是确定性匹配，非概率匹配

### 决策 4：API 端点设计

**选择**: `POST /api/releases/classify`

```json
请求: { "owner": "rust-lang", "repo": "rust-analyzer" }
响应: { "assets": [{ "name": "rust-analyzer-x86_64-pc-windows-msi.exe", "os": "windows", "arch": "x64" }, ...] }
```

后端自动 fetch 最新 release 并分类，前端无需提供文件名列表

**替代方案**: 接收文件名列表 — 前端需先调用 list_releases 获取文件名再调用 classify，两步操作不如一步

### 决策 5：前端交互方式

**选择**: "自动识别"按钮 + 结果展示面板

- 点击按钮 → 调用 classify API → 展示每个制品的分类结果
- 根据识别结果自动勾选 OS/架构/格式
- unknown 制品标注，用户可手动归类
- 用户可修改勾选项后保存

**替代方案**: 自动填充不可修改 — 灵活性不足，用户可能需要微调

### 决策 6：matches_platform 增强策略

**选择**: `matches_platform` 内部调用规则引擎的分类函数

```rust
fn matches_platform(asset_name: &str, platforms: &[String]) -> bool {
    if platforms.is_empty() { return true; }
    let classification = classify_asset(asset_name);
    platforms.iter().any(|p| classification.os == Some(parse_os(p)))
}
```

**理由**: 统一匹配逻辑，消除前后端规则不一致

## Risks / Trade-offs

- **[规则覆盖不全]** → 规则表基于常见命名约定，冷门命名模式可能漏判。缓解：unknown 制品展示给用户手动归类，且保留 include/exclude regex 作为兜底
- **[GitHub API 限流]** → classify API 调用 fetch_releases 消耗 GitHub API 配额。缓解：复用已有 fetch_releases 缓存逻辑，前端仅在用户主动点击时调用
- **[向后兼容]** → `matches_platform` 行为变化可能影响已有 ReleaseFilter。缓解：新规则引擎是旧逻辑的超集（旧规则匹配的制品新规则也能匹配），不会缩小匹配范围
