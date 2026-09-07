## Context

RepoHarbor 当前架构为 Windows 桌面应用模式：`main.rs` 启动时创建系统托盘图标（`tray-icon` crate）、自动打开浏览器（`webbrowser` crate）、依赖 Windows API（`windows-sys`、`winreg`）。`tray.rs` 已有 `#[cfg(not(target_os = "windows"))]` 分支返回空通道，说明已有跨平台意识但未完整支持无头模式。

数据目录通过 `paths::read_location_file()` → `default_data_dir()` → `dirs::data_dir()` 解析，在 Linux 上回退到 `~/.local/share/repoharbor`。容器场景需要通过环境变量显式指定数据路径（如 `/data`），而非依赖用户 home 目录。

前端资源通过 `rust-embed` 嵌入二进制文件，容器构建时需先完成前端编译再编译 Rust。

## Goals / Non-Goals

**Goals:**

- 通过 Cargo feature flag `headless` 实现条件编译，去除 GUI 依赖
- 支持 `REPOHARBOR_DATA_DIR` 环境变量指定数据目录
- 提供多阶段 Dockerfile，生成包含 git 的精简运行镜像
- 提供 docker-compose.yml 一键部署配置

**Non-Goals:**

- 不涉及 Kubernetes 部署编排
- 不修改前端代码或 API 接口
- 不改变现有桌面模式的行为和用户体验
- 不实现容器内自动更新机制

## Decisions

### D1: Cargo feature flag 而非单独 crate

**选择**: 在 `crates/server/Cargo.toml` 新增 `headless` feature，通过 `#[cfg(not(feature = "headless"))]` 条件编译控制 GUI 代码。

**替代方案**: 将 server 拆分为 `repoharbor-server-core` 和 `repoharbor-server-desktop` 两个 crate。

**理由**: 拆分 crate 需大幅重构模块边界，当前 GUI 代码集中在 `main.rs` 和 `tray.rs`，条件编译改动量小、风险低。feature flag 是 Rust 生态中处理平台/模式差异的惯用做法。

### D2: 可选依赖而非 target_os 条件

**选择**: 将 `tray-icon`、`webbrowser`、`image`、`windows-sys` 改为可选依赖（`optional = true`），通过 `headless` feature 控制是否启用。`winreg` 保持 `cfg(windows)` 条件。

**替代方案**: 使用 `#[cfg(target_os = "windows")]` 按平台条件编译。

**理由**: headless 模式可能在 Windows 上也需要使用（如 CI 环境或 Windows Server Core），按 feature flag 控制比按 target_os 更灵活。`tray.rs` 已有的 `cfg(not(target_os = "windows"))` 分支保持不变作为 fallback。

### D3: 环境变量优先级

**选择**: 数据目录解析优先级为 `REPOHARBOR_DATA_DIR` 环境变量 > settings 中的 `db_path` > location file > `default_data_dir()`。

**替代方案**: 仅在 `state.rs` 中读取环境变量，不改 `paths.rs`。

**理由**: 将环境变量读取放在 `state.rs::AppState::new()` 中，在调用 `paths::read_location_file()` 之前检查环境变量。这样不影响现有桌面模式逻辑，且环境变量只在容器场景设置。

### D4: Dockerfile 多阶段构建

**选择**: 三阶段构建：
1. **Rust 编译阶段**: 基于 `rust:1.85-bookworm`，编译 `--features headless` 的 release 二进制
2. **前端构建阶段**: 基于 `node:20-bookworm-slim`，执行 `npm ci && npm run build`
3. **运行阶段**: 基于 `debian:bookworm-slim`，安装 `git`，复制二进制和前端静态资源

**替代方案**: 使用 `alpine` 基础镜像减小体积。

**理由**: Alpine 需 musl 目标编译，可能与现有依赖（如 `sea-orm`/`sqlx`）存在兼容性问题。debian-slim 体积可接受（~150MB），且 git 有预编译 deb 包。Rust 编译阶段和前端构建阶段可并行（Dockerfile 中使用 `--target` 多阶段）。

### D5: 前端资源处理

**选择**: 在 Dockerfile 前端构建阶段产出 `dist/`，复制到运行阶段。Rust 编译阶段通过 `rust-embed` 嵌入前端资源，因此前端构建必须在 Rust 编译之前或同时完成。

**实现**: Dockerfile 中先执行前端构建阶段，再在 Rust 编译阶段将前端 `dist/` 复制到源码对应位置，然后执行 `cargo build --features headless --release`。

### D6: docker-compose 健康检查

**选择**: 使用 `curl` 访问 `/api/docks` 端点作为健康检查，间隔 30s，超时 5s，重试 3 次。

**替代方案**: 使用内置的 `wget`。

**理由**: debian-slim 默认不含 curl/wget，需在 Dockerfile 中安装 `curl`。选择 curl 因其更通用。健康检查端点 `/api/docks` 返回 JSON 列表，HTTP 200 即表示服务正常。

### D7: .dockerignore 范围

**选择**: 排除 `target/`、`node_modules/`、`.git/`、`dist/`、`.worktrees/`、`*.log`、`.comet/` 等。

**理由**: `target/` 和 `node_modules/` 体积大且会在容器内重新生成。`.git/` 和 `.comet/` 不影响构建。排除这些可将构建上下文从 GB 级降至 MB 级。

## Risks / Trade-offs

- **[Rust 编译时间]** Docker 内 Rust 编译需 5-10 分钟 → 使用 BuildKit 缓存 `~/.cargo/registry` 和 `target/` 目录
- **[镜像体积]** debian-slim + git 约 150-200MB → 可接受，未来可考虑 distroless 或 Alpine + musl
- **[headless feature 测试覆盖]** CI 需同时测试 `--features headless` 和默认构建 → 在 tasks 中明确两种构建路径
- **[环境变量覆盖行为]** `REPOHARBOR_DATA_DIR` 会跳过 location file 迁移逻辑 → 这是有意设计，容器场景数据目录固定，无需迁移
- **[前端嵌入时机]** `rust-embed` 在编译时嵌入文件，Dockerfile 必须确保前端 `dist/` 在 Rust 编译前就位 → Dockerfile 阶段顺序已处理
