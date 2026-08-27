# Comet Design Handoff

- Change: release-asset-classifier
- Phase: design
- Mode: compact
- Context hash: 39ff78e74409e13cede34979dc05b307428a1b70a814f62d9c20ffbe3a8bb1f5

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/release-asset-classifier/proposal.md

- Source: openspec/changes/release-asset-classifier/proposal.md
- Lines: 1-36
- SHA256: 0e5aab4e2fff2fdee2442ab72210b03a915d3c2bdeda8060faecb50bba18d371

```md
## Why

当前 Release 制品过滤依赖用户手动勾选 OS 和架构，每次创建/编辑 Release 同步项都需重复操作。后端 `matches_platform` 关键词匹配简陋（仅 win/linux/macos/darwin + 5 个扩展名），架构匹配靠前端硬编码 3 条 regex 注入 `include_patterns`，覆盖面窄、不可扩展，且无法自动分类未知命名模式的制品。

构建规则引擎可以自动识别制品的目标平台和架构，减少手动操作，为未来 LLM 兜底（C2b）奠定基础。

## What Changes

- 新增规则引擎核心：扩展名映射表 + 关键词匹配规则 + 架构别名表
- 新增 API 端点 `POST /api/releases/classify`：输入制品文件名列表，返回每个制品的 `{ os, arch }` 或 `unknown`
- 后端 `matches_platform` 增强为规则引擎驱动，替换原有硬编码关键词匹配
- 前端新增"自动识别"按钮：点击后调用 classify API，根据识别结果自动填充 OS/架构/格式勾选项
- 识别结果展示：列出每个制品的分类结果，unknown 制品标注供用户手动归类
- 保留 `include_patterns`/`exclude_patterns` regex 过滤（职责不同：分类 vs 自定义过滤）
- OS 可识别但架构不可识别时，仅按 OS 匹配（不要求架构同时命中）

## Capabilities

### New Capabilities

- `release-asset-classifier`: Release 制品规则引擎，基于扩展名映射表、关键词匹配规则和架构别名表，自动识别 GitHub Release 制品的目标平台（OS）和架构

### Modified Capabilities

- `rest-api`: 新增 `POST /api/releases/classify` 端点，接收制品文件名列表返回分类结果
- `web-ui`: Release 过滤面板新增"自动识别"按钮和识别结果展示，识别结果自动填充 OS/架构/格式勾选项
- `sync-engine`: `matches_platform` 增强为规则引擎驱动，替换原有硬编码关键词匹配逻辑

## Impact

- **后端核心**: `crates/core/src/releases.rs` — 新增规则引擎模块，增强 `matches_platform`
- **后端模型**: `crates/core/src/models.rs` — 可能新增分类结果结构体
- **后端路由**: `crates/server/src/routes/releases.rs` — 新增 classify 端点
- **前端**: `frontend/src/components/AddSyncItemModal.tsx` — 新增自动识别按钮和结果展示
- **前端域类型**: `frontend/src/domain.ts` — 可能新增分类结果接口
- **依赖**: 无新增外部依赖，规则引擎纯 Rust 实现

```

## openspec/changes/release-asset-classifier/design.md

- Source: openspec/changes/release-asset-classifier/design.md
- Lines: 1-112
- SHA256: 7c57ece5a11509a07278ef3c1249a6f871df4e4f97672615a930b8064fedf2ce

[TRUNCATED]

```md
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


```

Full source: openspec/changes/release-asset-classifier/design.md

## openspec/changes/release-asset-classifier/tasks.md

- Source: openspec/changes/release-asset-classifier/tasks.md
- Lines: 1-44
- SHA256: ebda28e6695ac09f68c9175371358ea6f5b89a485d604a3255d6dd38ab6a5dc4

```md
## 1. 规则引擎核心

- [ ] 1.1 定义 `Os` 和 `Arch` 枚举类型（`crates/core/src/releases.rs` 或独立模块）
- [ ] 1.2 定义 `AssetClassification` 结构体（`os: Option<Os>`, `arch: Option<Arch>`）
- [ ] 1.3 实现扩展名映射表 `EXTENSION_MAP`（.exe/.msi→Windows, .deb/.rpm/.AppImage→Linux, .dmg→macOS）
- [ ] 1.4 实现 OS 关键词表 `OS_KEYWORDS`（windows/win/win64→Windows, linux/gnu-linux→Linux, macos/mac/darwin/apple→macOS）
- [ ] 1.5 实现架构别名表 `ARCH_ALIASES`（x64/amd64/x86_64→x64, arm64/aarch64→arm64, x86/i386/i686/386→x86）
- [ ] 1.6 实现 `classify_asset(name: &str) -> AssetClassification` 函数，按扩展名 > OS 关键词 > 架构别名优先级匹配
- [ ] 1.7 编写单元测试覆盖所有 spec 场景（rust-analyzer-x86_64-pc-windows-msi.exe, node-v20-linux-arm64.tar.gz, Source code.zip, myapp.dmg 等）

## 2. 后端 matches_platform 增强

- [ ] 2.1 修改 `matches_platform` 调用规则引擎 `classify_asset` 替换原有硬编码关键词匹配
- [ ] 2.2 确保空 platforms 时对所有制品返回 true（保持原有行为）
- [ ] 2.3 确保 OS 可识别但架构不可识别时仅按 OS 匹配（不要求架构同时命中）
- [ ] 2.4 验证向后兼容：旧逻辑匹配的制品新规则也能匹配

## 3. API 端点

- [ ] 3.1 定义 `POST /api/releases/classify` 请求/响应结构体（`ClassifyRequest { owner, repo, proxy? }`, `ClassifyResponse { assets: Vec<ClassifiedAsset> }`）
- [ ] 3.2 实现 classify handler：调用 `fetch_releases` 获取制品列表 → 逐个 `classify_asset` → 返回分类结果
- [ ] 3.3 注册路由 `POST /api/releases/classify` 到 `crates/server/src/routes/mod.rs`
- [ ] 3.4 处理错误场景：仓库不存在返回 404 not_found，无 Release 返回空列表

## 4. 前端自动识别

- [ ] 4.1 在 `AddSyncItemModal.tsx` Release 过滤面板新增"自动识别"按钮
- [ ] 4.2 实现 classify API 调用函数（`frontend/src/api.ts` 或 domain 层）
- [ ] 4.3 实现识别结果展示面板：列出每个制品的文件名、OS、架构，unknown 标注"未识别"
- [ ] 4.4 根据识别结果自动勾选 OS/架构复选框和填充格式输入框
- [ ] 4.5 移除前端 `ARCH_PATTERNS` 硬编码（后端规则引擎接管架构匹配）
- [ ] 4.6 用户手动修改勾选项后以用户修改为准保存

## 5. 集成测试

- [ ] 5.1 API 集成测试：`POST /api/releases/classify` 正常分类、空 Release、仓库不存在
- [ ] 5.2 后端匹配测试：`matches_platform` 使用规则引擎后的行为验证
- [ ] 5.3 前端交互测试：自动识别按钮点击 → 结果展示 → 自动填充 → 手动覆盖

## 6. 文档更新

- [ ] 6.1 更新 README.md API 参考表：新增 `POST /api/releases/classify` 端点说明
- [ ] 6.2 更新 README.md Roadmap：将 C2a 从"Not started"改为"Completed"
- [ ] 6.3 更新价值评估文档：标记 C2a 为已完成

```

## openspec/changes/release-asset-classifier/specs/release-asset-classifier/spec.md

- Source: openspec/changes/release-asset-classifier/specs/release-asset-classifier/spec.md
- Lines: 1-104
- SHA256: d436cbd7e77b0efea68ac26d7d2fd0ec01eba601d721c807527d969cc09187c1

[TRUNCATED]

```md
## ADDED Requirements

### Requirement: Asset classification by extension mapping

系统 SHALL 通过扩展名映射表识别 Release 制品的目标平台。映射表覆盖常见平台特定扩展名。

#### Scenario: Windows extension mapping

- **WHEN** 制品文件名以 `.exe` 或 `.msi` 结尾
- **THEN** 系统识别目标平台为 Windows

#### Scenario: Linux extension mapping

- **WHEN** 制品文件名以 `.deb` 或 `.rpm` 或 `.AppImage` 结尾
- **THEN** 系统识别目标平台为 Linux

#### Scenario: macOS extension mapping

- **WHEN** 制品文件名以 `.dmg` 结尾
- **THEN** 系统识别目标平台为 macOS

#### Scenario: Generic extension no mapping

- **WHEN** 制品文件名以 `.zip` 或 `.tar.gz` 或 `.tgz` 结尾
- **THEN** 系统不通过扩展名判定平台，继续尝试关键词匹配

### Requirement: Asset classification by OS keyword matching

系统 SHALL 通过文件名中的 OS 关键词识别目标平台。关键词匹配不区分大小写。

#### Scenario: Windows keyword

- **WHEN** 制品文件名（小写化后）包含 `windows`、`win`、`pc-windows` 或 `win64`
- **THEN** 系统识别目标平台为 Windows

#### Scenario: Linux keyword

- **WHEN** 制品文件名（小写化后）包含 `linux`、`gnu-linux` 或 `unknown-linux`
- **THEN** 系统识别目标平台为 Linux

#### Scenario: macOS keyword

- **WHEN** 制品文件名（小写化后）包含 `macos`、`mac`、`darwin` 或 `apple`
- **THEN** 系统识别目标平台为 macOS

### Requirement: Asset classification by architecture alias table

系统 SHALL 通过架构别名表识别制品的目标架构。别名表覆盖常见架构命名变体。

#### Scenario: x64 architecture aliases

- **WHEN** 制品文件名（小写化后）包含 `x64`、`amd64`、`x86_64` 或 `x86-64`
- **THEN** 系统识别目标架构为 x64

#### Scenario: ARM64 architecture aliases

- **WHEN** 制品文件名（小写化后）包含 `arm64`、`aarch64` 或 `arm-64`
- **THEN** 系统识别目标架构为 ARM64

#### Scenario: x86 architecture aliases

- **WHEN** 制品文件名（小写化后）包含 `x86`、`i386`、`i686` 或 `386`
- **THEN** 系统识别目标架构为 x86

#### Scenario: No architecture alias match

- **WHEN** 制品文件名不包含任何已知架构别名
- **THEN** 系统将架构标记为 unknown（`None`）

### Requirement: Classification result structure

系统 SHALL 返回包含 OS 和架构的分类结果，两者独立判定，可分别 为 identified 或 unknown。

#### Scenario: Both OS and architecture identified

- **WHEN** 制品文件名为 `rust-analyzer-x86_64-pc-windows-msi.exe`
- **THEN** 系统返回 `{ os: "windows", arch: "x64" }`

#### Scenario: OS identified, architecture unknown


```

Full source: openspec/changes/release-asset-classifier/specs/release-asset-classifier/spec.md

## openspec/changes/release-asset-classifier/specs/rest-api/spec.md

- Source: openspec/changes/release-asset-classifier/specs/rest-api/spec.md
- Lines: 1-28
- SHA256: 1e30ba5d3c56c43a1a67b31783c069f7533e0ee1df91b1bc5c1222ace6d70ca0

```md
## ADDED Requirements

### Requirement: Release asset classification endpoint

系统 SHALL 提供 `POST /api/releases/classify` 端点，接收 GitHub 仓库 owner 和 repo，自动获取最新 Release 制品列表并返回每个制品的分类结果。

#### Scenario: Classify release assets

- **WHEN** 客户端发送 `POST /api/releases/classify`，body 包含 `{ "owner": "rust-lang", "repo": "rust-analyzer" }`
- **THEN** 系统获取该仓库最新 Release 的制品列表
- **AND** 对每个制品执行规则引擎分类
- **AND** 返回 `{ "assets": [{ "name": "...", "os": "windows", "arch": "x64" }, ...] }`
- **AND** 无法识别的 os 或 arch 字段值为 `null`

#### Scenario: Classify with proxy

- **WHEN** 客户端发送 `POST /api/releases/classify`，body 包含 `{ "owner": "...", "repo": "...", "proxy": "http://127.0.0.1:7890" }`
- **THEN** 系统使用指定代理获取 Release 制品列表

#### Scenario: Repository not found

- **WHEN** 客户端发送 `POST /api/releases/classify`，但 owner/repo 不存在
- **THEN** 系统返回 HTTP 404，错误 category 为 `not_found`

#### Scenario: No releases available

- **WHEN** 客户端发送 `POST /api/releases/classify`，但该仓库没有 Release
- **THEN** 系统返回 `{ "assets": [] }`

```

## openspec/changes/release-asset-classifier/specs/sync-engine/spec.md

- Source: openspec/changes/release-asset-classifier/specs/sync-engine/spec.md
- Lines: 1-53
- SHA256: 9b2fdb7ba06c1beb63285e7ca02e1fa89e676035ddc129fde71565d621cb17c0

```md
## MODIFIED Requirements

### Requirement: Mirror mode deletion

系统 SHALL 在镜像模式（mirror=true）下自动删除目标目录中不存在于源仓库的文件。

#### Scenario: Mirror mode removes absent files

- **WHEN** 同步项 mirror 设置为 true
- **AND** 源仓库中某文件已被删除
- **AND** 该文件存在于目标目录
- **AND** 不在排除列表中
- **THEN** 系统在 apply_sync 阶段删除目标目录中的该文件
- **AND** 清理空目录

## ADDED Requirements

### Requirement: Rule engine driven platform matching

系统 SHALL 使用规则引擎（扩展名映射表 + OS 关键词表 + 架构别名表）驱动 `matches_platform` 函数，替换原有硬编码关键词匹配逻辑。规则引擎是旧逻辑的超集，确保向后兼容。

#### Scenario: Rule engine matches Windows asset

- **WHEN** Release 制品文件名为 `rust-analyzer-x86_64-pc-windows-msi.exe`
- **AND** ReleaseFilter 的 platforms 包含 `"win"`
- **THEN** 规则引擎识别 OS 为 Windows
- **AND** `matches_platform` 返回 true

#### Scenario: Rule engine matches Linux asset

- **WHEN** Release 制品文件名为 `node-v20.0.0-linux-arm64.tar.gz`
- **AND** ReleaseFilter 的 platforms 包含 `"linux"`
- **THEN** 规则引擎识别 OS 为 Linux
- **AND** `matches_platform` 返回 true

#### Scenario: Rule engine returns unknown for unclassifiable asset

- **WHEN** Release 制品文件名为 `Source code.zip`
- **AND** ReleaseFilter 的 platforms 非空
- **THEN** 规则引擎无法识别 OS
- **AND** `matches_platform` 返回 false

#### Scenario: OS identified but arch unknown still matches

- **WHEN** Release 制品文件名为 `myapp-1.0.dmg`
- **AND** ReleaseFilter 的 platforms 包含 `"macos"`
- **THEN** 规则引擎识别 OS 为 macOS，架构为 unknown
- **AND** `matches_platform` 返回 true（仅按 OS 匹配，不要求架构同时命中）

#### Scenario: Empty platforms passes all assets

- **WHEN** ReleaseFilter 的 platforms 为空
- **THEN** `matches_platform` 对所有制品返回 true（保持原有行为）

```

## openspec/changes/release-asset-classifier/specs/web-ui/spec.md

- Source: openspec/changes/release-asset-classifier/specs/web-ui/spec.md
- Lines: 1-33
- SHA256: 762bb06940f4f77e12f7e7321429e497efd553816dd71f4ec3cc073da3bd4859

```md
## ADDED Requirements

### Requirement: Release asset auto-detect button

系统 SHALL 在 Release 过滤面板中提供"自动识别"按钮，点击后调用 classify API 获取制品分类结果，并根据结果自动填充 OS、架构和格式勾选项。

#### Scenario: Auto-detect fills OS and architecture

- **WHEN** 用户点击"自动识别"按钮
- **THEN** 前端调用 `POST /api/releases/classify` 获取分类结果
- **AND** 根据识别到的 OS 自动勾选对应 OS 复选框
- **AND** 根据识别到的架构自动勾选对应架构复选框
- **AND** 根据制品扩展名自动填充格式输入框

#### Scenario: Auto-detect shows classification results

- **WHEN** 自动识别 API 返回结果
- **THEN** 前端展示每个制品的分类结果列表
- **AND** 每个制品显示文件名、识别的 OS 和架构
- **AND** OS 或架构为 unknown 的制品标注"未识别"

#### Scenario: User overrides auto-detected selections

- **WHEN** 自动识别填充勾选项后
- **AND** 用户手动修改了 OS 或架构的勾选状态
- **THEN** 以用户手动修改为准保存

#### Scenario: Auto-detect with no releases

- **WHEN** 用户点击"自动识别"按钮
- **AND** API 返回空制品列表
- **THEN** 前端显示"未找到 Release 制品"提示
- **AND** 不修改任何勾选项

```
