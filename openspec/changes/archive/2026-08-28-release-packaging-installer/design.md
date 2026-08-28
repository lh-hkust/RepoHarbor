## Context

RepoHarbor 当前的构建流程（`scripts/build-release.ps1`）产出单一 ZIP 包，包含 `repoharbor-server.exe`（内嵌前端静态资源）、`start.bat` 和 `README.txt`。前端通过 `rust-embed` 编译时嵌入，数据库迁移通过 `sqlx::migrate!` 编译时嵌入，运行时数据存储在 `%APPDATA%\repoharbor\`。无外部 DLL 依赖，无独立静态资源文件。

当前编译配置未启用 `strip`、`lto` 或体积优化 profile，制品体积偏大。无安装向导，用户需手动创建快捷方式和配置自启动。

## Goals / Non-Goals

**Goals:**
- 提供 Inno Setup 安装向导，支持自定义安装路径、快捷方式、自启动、协议关联、卸载清理
- 提供 ZIP 便携版（可含多文件）和 exe 便携版两种便携分发格式
- 覆盖 Windows x64 和 Linux x64 平台
- 通过 `strip` + `lto` + `opt-level="z"` 减小制品体积约 50%
- 建立统一制品命名规范：`repoharbor-v{version}-{platform}-{arch}.{ext}`
- 构建脚本参数化，预留 ARM64 和 macOS 扩展

**Non-Goals:**
- 不做 macOS 打包（留到 Phase 5 Tauri）
- 不做 .deb/.rpm 包（Linux 先用 .tar.gz）
- 不引入 Tauri 依赖
- 不做代码签名（预留 Inno Setup 签名配置段）
- 不做自动更新机制
- 不做 ARM64 构建（命名方案兼容，未来扩展）

## Decisions

### D1: 安装向导技术 — Inno Setup

**选择**: Inno Setup
**理由**: 免费轻量、Pascal 脚本灵活、Windows 原生安装体验、社区成熟、生成单文件 `.exe` 安装包。支持自定义安装路径（含 OS 文件浏览器选择）、快捷方式、注册表写入、协议关联、卸载逻辑。
**备选方案**:
- NSIS：脚本语法古老，可定制性高但开发效率低
- WiX/cargo-wix：生成 MSI 但配置复杂、体积大
- Tauri bundler：需引入 Tauri 依赖，与 Phase 5 绑定过早

### D2: 制品命名规范 — `repoharbor-v{version}-{platform}-{arch}.{ext}`

**选择**: `repoharbor-v{version}-{platform}-{arch}.{ext}`
**理由**: 版本号前缀 `v` 符合 GitHub Releases 惯例，`platform` 和 `arch` 使用小写短名（`windows`/`linux`、`x64`/`arm64`），与 Terraform、Node.js 等主流开源项目一致。可排序、可解析、简洁。
**备选方案**:
- Rust target triple 命名（`x86_64-pc-windows-msvc`）：过于冗长
- 下划线分隔（`repoharbor_0.2.0_windows_x64`）：与项目现有连字符风格不一致

### D3: 体积优化 — strip + LTO + opt-level=z

**选择**: 在 `Cargo.toml` 新增 `[profile.release]` 段配置 `strip=true`、`lto=true`、`opt-level="z"`、`codegen-units=1`
**理由**: 预期减小约 50% 体积，无运行时副作用。`codegen-units=1` 牺牲编译速度换取更好的体积优化。
**备选方案**:
- UPX 压缩：进一步减小 50% 但可能触发杀毒软件误报，不采用
- 仅 strip：减小约 40% 但不够充分

### D4: Linux 打包 — .tar.gz + .desktop 文件

**选择**: `.tar.gz` 压缩包 + `.desktop` 桌面文件模板
**理由**: `.tar.gz` 是 Linux 通用格式，无需依赖特定包管理器。`.desktop` 文件提供快捷方式、协议关联和自启动支持。不选 .deb/.rpm 是因为当前 Linux 用户基数小，跨发行版维护成本高。
**备选方案**:
- .deb/.rpm：需分别构建，维护成本高
- AppImage：可行但体积偏大，且与本项目"工具而非平台"定位不完全匹配

### D5: 构建脚本架构 — 参数化单脚本多制品输出

**选择**: 重构 `build-release.ps1` 为参数化脚本，单次执行产出所有 Windows 制品（安装包 + 便携 ZIP + 便携 exe）。新增 `build-release.sh` 处理 Linux 构建。两个脚本共享相同的制品命名规范和目录结构逻辑。
**理由**: 避免维护多个独立脚本，单次构建产出全部制品减少重复编译。参数化 `--target` 预留跨架构扩展。
**备选方案**:
- Makefile/justfile：跨平台但 Windows 用户体验差
- 独立脚本 per 制品：维护成本高

### D6: 便携版 exe — 自解压 7z

**选择**: 使用 7z 自解压格式（`7z -sfx`）生成 exe 便携版
**理由**: 用户双击即可解压到指定目录，比 ZIP 更友好。7z 压缩率优于 ZIP。自解压 exe 不需要安装软件即可使用。
**备选方案**:
- 仅 ZIP：用户需自行解压
- Inno Setup 生成的"便携安装"：与安装向导界限模糊

## Risks / Trade-offs

- **[Inno Setup 仅 Windows]** → Linux 使用 .tar.gz + .desktop 替代，功能等价但用户体验不同
- **[LTO 编译时间增加]** → `codegen-units=1` 和 `lto=true` 会显著增加编译时间（2-3x），仅在 release 构建时启用
- **[`repoharbor://` 协议关联]** → 需在 Inno Setup 脚本中写注册表，Linux 需在 .desktop 文件配置 `MimeType`。当前无浏览器扩展消费此协议，仅预留注册
- **[自启动注册]** → Windows 通过注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`，Linux 通过 `~/.config/autostart/repoharbor.desktop`。需提供卸载时清理逻辑
- **[制品体积差异]** → 实际减小比例取决于依赖链，50% 为预估值

## Implementation Divergence

### D6: 便携版 exe — 从 7z 自解压改为直接运行二进制

**原设计**: 使用 7z 自解压格式（`7z -sfx`）生成 exe 便携版。
**实际实现**: exe 便携版为 `repoharbor-server.exe` 的重命名副本，用户直接双击运行即启动服务。
**变更原因**: Brainstorming 阶段用户澄清"当前形式就是 exe 便携版——运行它不会解压释放，而是直接启动服务"。由于前端静态资源已通过 `rust-embed` 编译时嵌入二进制，数据库迁移通过 `sqlx::migrate!` 编译时嵌入，无外部 DLL 或独立静态资源文件，因此无需自解压。直接运行的二进制更简洁、体积更小。
**影响**: spec 已同步修改（exe 便携版需求从"7z 自解压"改为"直接运行的服务器二进制"），实现与 spec 一致。
