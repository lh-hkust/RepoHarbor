# Comet Design Handoff

- Change: containerized-deployment
- Phase: design
- Mode: compact
- Context hash: a6cfd82d299c723db239881d9880da4d6f0b5dee9aecad90957b75eaf9036f84

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/containerized-deployment/proposal.md

- Source: openspec/changes/containerized-deployment/proposal.md
- Lines: 1-30
- SHA256: 6094c2979f9bf429c2de150e49f66054a3528793c52ae13310ba262a4e679158

```md
## Why

RepoHarbor 当前仅支持 Windows 桌面模式部署（tray-icon + webbrowser），无法在 Linux 服务器或容器环境中运行。用户需要一种轻量化的容器化部署方式，以便在服务器上一键运行 RepoHarbor 服务，无需桌面环境。

## What Changes

- 新增 **无头模式（headless）**：通过条件编译在非 Windows 或 headless feature 下去除 tray-icon、webbrowser、windows-sys 等 GUI 依赖，使 repoharbor-server 可在无 GUI 环境运行
- 新增 **Dockerfile**：多阶段构建（Rust 编译 + 前端构建 → 精简运行镜像），基础镜像包含 git
- 新增 **docker-compose.yml**：服务定义、数据卷挂载、端口映射、环境变量配置
- 新增 **数据目录环境变量**：支持通过 `REPOHARBOR_DATA_DIR` 环境变量指定数据存储路径，适配容器卷挂载
- 新增 **.dockerignore**：排除 target/、node_modules/、.git/ 等不必要文件，优化构建上下文

## Capabilities

### New Capabilities

- `headless-mode`: 无头运行模式 — 条件编译去除 GUI 依赖，支持纯命令行启动
- `docker-image`: Docker 镜像构建 — 多阶段 Dockerfile，生成包含 git 的精简运行镜像
- `docker-compose`: Docker Compose 编排 — 一键部署配置，含数据卷、端口、环境变量

### Modified Capabilities

（无现有 capability 的需求变更）

## Impact

- **代码变更**：`crates/server/Cargo.toml` 新增 `headless` feature；`crates/server/src/main.rs` 条件编译 tray-icon 相关代码；`crates/server/src/state.rs` 支持环境变量数据目录
- **新增文件**：`Dockerfile`、`docker-compose.yml`、`.dockerignore`
- **依赖变更**：`tray-icon`、`webbrowser`、`windows-sys`、`winreg` 改为可选依赖（仅在非 headless 模式下引入）
- **构建流程**：Docker 多阶段构建使用 Rust official image 编译，前端使用 Node image 构建，运行镜像基于 alpine 或 debian-slim

```

## openspec/changes/containerized-deployment/design.md

- Source: openspec/changes/containerized-deployment/design.md
- Lines: 1-88
- SHA256: cff1a60b357d8196c99cdefe453fe1a036917fdc39ec029954ef09da228b5c24

[TRUNCATED]

```md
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

```

Full source: openspec/changes/containerized-deployment/design.md

## openspec/changes/containerized-deployment/tasks.md

- Source: openspec/changes/containerized-deployment/tasks.md
- Lines: 1-38
- SHA256: b04245a9acb182e6ddd6c88d5268478321f190776d4af1d21e1493d83fd3a542

```md
## 1. Cargo.toml Headless Feature 配置

- [ ] 1.1 在 `crates/server/Cargo.toml` 新增 `[features]` 段，定义 `headless` feature，将 `tray-icon`、`webbrowser`、`image`、`windows-sys` 改为 `optional = true`，并设置 `default = ["tray-icon", "webbrowser", "image", "windows-sys"]`。验证：`cargo check` 默认编译通过
- [ ] 1.2 验证 `cargo check --no-default-features --features headless` 编译通过（此时 headless 模式下 GUI 依赖被排除）

## 2. main.rs 条件编译

- [ ] 2.1 将 `main.rs` 中 `tray::spawn_tray_thread` 调用、`webbrowser::open` 调用、tray 相关 tokio::spawn 块用 `#[cfg(not(feature = "headless"))]` 包裹。headless 模式下创建空通道替代。验证：`cargo check --no-default-features --features headless` 编译通过
- [ ] 2.2 在 headless 模式下移除 `icon_dir` 相关路径解析代码（`std::env::current_exe()?.parent()` 段），用 `#[cfg(not(feature = "headless"))]` 包裹。验证：headless 编译无 unused variable 警告
- [ ] 2.3 将 `tray::shutdown_signal` 在 headless 模式下替换为直接监听 `tokio::signal::ctrl_c()` 的 shutdown 逻辑。验证：headless 模式下 Ctrl+C 能触发优雅关闭
- [ ] 2.4 扩展 `resolve_port()` 函数，增加 `REPOHARBOR_PORT` 环境变量支持（优先级：CLI > env > settings > 8080）。添加单元测试验证优先级。验证：测试通过

## 3. state.rs 环境变量数据目录

- [ ] 3.1 在 `AppState::new()` 开头添加 `REPOHARBOR_DATA_DIR` 环境变量检查：若存在则直接用作数据目录路径，跳过 `paths::read_location_file()` 迁移逻辑。验证：设置环境变量启动时数据写入指定目录
- [ ] 3.2 添加单元测试验证环境变量优先级：`REPOHARBOR_DATA_DIR` > settings.db_path > default。验证：测试通过

## 4. tray.rs Headless 适配

- [ ] 4.1 将 `tray.rs` 中 `use tray_icon::*`、`use windows_sys::*` 等 import 用 `#[cfg(not(feature = "headless"))]` 包裹。`shutdown_signal` 函数保持公开（headless 模式 main.rs 不调用它）。验证：`cargo check --no-default-features --features headless` 编译通过

## 5. Dockerfile 多阶段构建

- [ ] 5.1 创建 `.dockerignore` 文件，排除 `target/`、`node_modules/`、`.git/`、`dist/`、`.worktrees/`、`*.log`、`.comet/`。验证：文件存在且内容正确
- [ ] 5.2 创建 `Dockerfile`，三阶段构建：Stage 1 前端构建（`node:20-bookworm-slim`，`npm ci && npm run build`）；Stage 2 Rust 编译（`rust:1.94-bookworm`，复制前端 dist/ 到源码，`cargo build --no-default-features --features headless --release`）；Stage 3 运行镜像（`debian:bookworm-slim`，安装 `git` 和 `curl`，创建非 root 用户，复制二进制）。验证：`docker build -t repoharbor .` 构建成功
- [ ] 5.3 验证 Docker 镜像运行：`docker run -p 8080:8080 -e REPOHARBOR_DATA_DIR=/data -v repoharbor-data:/data repoharbor` 启动后 `curl http://localhost:8080/api/docks` 返回 200

## 6. docker-compose.yml 编排

- [ ] 6.1 创建 `docker-compose.yml`，定义 `repoharbor` 服务：镜像 `repoharbor`、端口映射 `${REPOHARBOR_PORT:-8080}:8080`、环境变量 `REPOHARBOR_DATA_DIR=/data/repoharbor`、数据卷 `repoharbor-data:/data/repoharbor`、健康检查 `curl -f http://localhost:8080/api/docks`、非 root 用户。验证：文件存在且 YAML 语法正确
- [ ] 6.2 验证 `docker compose up -d` 启动成功，`docker compose ps` 显示 healthy 状态，`docker compose down` 后数据卷保留

## 7. 构建验证

- [ ] 7.1 验证默认模式（桌面模式）编译通过：`cargo build --release` 成功，现有功能不受影响
- [ ] 7.2 验证 headless 模式编译通过：`cargo build --no-default-features --features headless --release` 成功
- [ ] 7.3 运行现有测试套件确保无回归：`cargo test --workspace` 全部通过
- [ ] 7.4 运行 headless 模式测试：`cargo test --workspace --no-default-features --features headless` 全部通过

```

## openspec/changes/containerized-deployment/specs/docker-compose/spec.md

- Source: openspec/changes/containerized-deployment/specs/docker-compose/spec.md
- Lines: 1-53
- SHA256: 014b334b4919de9c7355acb0a90bbe9fcbbdd81e800c2729c32eb608d81b3bad

```md
## Purpose

Docker Compose 编排能力提供 `docker-compose.yml`，实现一键启动 RepoHarbor 服务，含数据卷、端口映射和环境变量配置。

## ADDED Requirements

### Requirement: docker-compose.yml 服务定义

项目根目录 SHALL 包含 `docker-compose.yml`，定义 `repoharbor` 服务：
- 使用本地构建的镜像（`build: .`）
- 映射端口 8080:8080
- 挂载命名卷 `repoharbor-data` 到 `/data/repoharbor`
- 设置环境变量 `REPOHARBOR_DATA_DIR=/data/repoharbor`

#### Scenario: docker compose up 启动服务

 WHEN 运行 `docker compose up -d`
 THEN repoharbor 服务 SHALL 启动，端口 8080 可访问

#### Scenario: docker compose down 保留数据

 WHEN 运行 `docker compose down` 后再 `docker compose up -d`
 THEN 之前创建的数据 SHALL 仍然存在（命名卷未被删除）

### Requirement: 环境变量可配置

`docker-compose.yml` SHALL 支持通过 `.env` 文件或环境变量覆盖以下配置：
- `REPOHARBOR_PORT`：映射端口（默认 8080）
- `REPOHARBOR_DATA_DIR`：数据目录（默认 /data/repoharbor）

#### Scenario: 自定义端口

 WHEN 设置 `REPOHARBOR_PORT=9090` 并运行 `docker compose up -d`
 THEN 服务 SHALL 在宿主机 9090 端口可访问

#### Scenario: 自定义数据目录

 WHEN 设置 `REPOHARBOR_DATA_DIR=/custom/data` 并运行 `docker compose up -d`
 THEN 服务 SHALL 将数据存储在 `/custom/data/` 路径

### Requirement: 健康检查配置

`docker-compose.yml` SHALL 为 repoharbor 服务配置健康检查，定期请求 `/api/docks` 端点验证服务可用性。

#### Scenario: 服务健康状态

 WHEN repoharbor 服务正常启动并运行
 THEN `docker compose ps` SHALL 显示服务状态为 healthy

#### Scenario: 服务异常时标记 unhealthy

 WHEN repoharbor 服务无法响应 HTTP 请求
 THEN `docker compose ps` SHALL 在超时后显示服务状态为 unhealthy

```

## openspec/changes/containerized-deployment/specs/docker-image/spec.md

- Source: openspec/changes/containerized-deployment/specs/docker-image/spec.md
- Lines: 1-49
- SHA256: 2e6abca268f4b67fc87588f030b464914446c4eae756b61029ff2dfdf83dc3d4

```md
## Purpose

Docker 镜像构建能力提供多阶段 Dockerfile，将 RepoHarbor 编译为包含 git 的精简 Linux 运行镜像，支持 `docker build` 一键构建。

## ADDED Requirements

### Requirement: 多阶段 Dockerfile

项目根目录 SHALL 包含 `Dockerfile`，使用多阶段构建：
1. **构建阶段**：使用 Rust official image 编译 repoharbor-server（启用 headless feature），使用 Node image 构建前端
2. **运行阶段**：基于精简镜像（alpine 或 debian-slim），安装 git，复制编译产物

#### Scenario: docker build 成功

 WHEN 在项目根目录运行 `docker build -t repoharbor .`
 THEN 构建 SHALL 成功完成，生成可运行的 Docker 镜像

#### Scenario: 镜像包含 git

 WHEN 在生成的镜像中运行 `git --version`
 THEN git SHALL 可用，返回版本信息

#### Scenario: 镜像包含 repoharbor-server 二进制

 WHEN 在生成的镜像中运行 `repoharbor-server --port 8080`
 THEN 服务 SHALL 在容器内 8080 端口监听

### Requirement: .dockerignore 优化构建上下文

项目根目录 SHALL 包含 `.dockerignore` 文件，排除 `target/`、`node_modules/`、`.git/`、`dist/`、`.worktrees/` 等不必要文件，减少构建上下文大小。

#### Scenario: 构建上下文不包含 target 目录

 WHEN 运行 `docker build` 并检查构建上下文
 THEN `target/`、`node_modules/`、`.git/` 目录 SHALL NOT 被发送到 Docker 守护进程

### Requirement: 镜像默认以 headless 模式运行

Dockerfile 的 `CMD` 指令 SHALL 默认以 headless 模式启动 repoharbor-server，监听 8080 端口，数据目录设为 `/data/repoharbor`。

#### Scenario: 容器默认启动

 WHEN 运行 `docker run -p 8080:8080 repoharbor`
 THEN 容器 SHALL 启动 repoharbor-server，监听 8080 端口，数据存储在 `/data/repoharbor/`

#### Scenario: 容器数据持久化

 WHEN 运行 `docker run -p 8080:8080 -v repoharbor-data:/data/repoharbor repoharbor`，创建数据后重启容器
 THEN 之前创建的数据 SHALL 仍然存在

```

## openspec/changes/containerized-deployment/specs/headless-mode/spec.md

- Source: openspec/changes/containerized-deployment/specs/headless-mode/spec.md
- Lines: 1-66
- SHA256: 0c319882e0238b1e63120a1be97cfce28fec480fc22055ccbe8d86c194d43fc8

```md
## Purpose

无头运行模式使 RepoHarbor 服务端能在无 GUI 环境（Linux 服务器、Docker 容器）中运行，通过条件编译去除 tray-icon、webbrowser 等桌面专有依赖。

## ADDED Requirements

### Requirement: headless feature flag 控制 GUI 依赖

`repoharbor-server` crate SHALL 提供 `headless` Cargo feature。启用该 feature 时，`tray-icon`、`webbrowser`、`windows-sys`、`winreg` 等 GUI/平台专有依赖 SHALL NOT 被编译。未启用时，现有行为保持不变。

#### Scenario: headless 模式编译成功

 WHEN 使用 `cargo build --no-default-features --features headless` 编译 repoharbor-server
 THEN 编译 SHALL 成功完成，不引入 tray-icon 或 webbrowser 依赖

#### Scenario: 默认模式编译成功

 WHEN 使用 `cargo build`（不带 headless feature）编译 repoharbor-server
 THEN 编译 SHALL 成功完成，tray-icon 和 webbrowser 依赖正常引入

### Requirement: headless 模式下无 tray 启动

当 headless feature 启用时，`main.rs` SHALL 跳过 tray-icon 初始化和 `webbrowser::open` 调用，直接启动 HTTP 服务。服务 SHALL 通过 `--port` CLI 参数或环境变量配置监听端口。

#### Scenario: headless 模式启动服务

 WHEN 以 headless 模式启动 `repoharbor-server --port 8080`
 THEN 服务 SHALL 在指定端口监听 HTTP 请求，不尝试创建系统托盘图标，不尝试打开浏览器

#### Scenario: headless 模式优雅关闭

 WHEN headless 模式服务收到 Ctrl+C 信号
 THEN 服务 SHALL 优雅关闭，等待进行中的任务完成后再退出

### Requirement: 环境变量配置数据目录

服务 SHALL 支持通过 `REPOHARBOR_DATA_DIR` 环境变量指定数据存储目录（包含 SQLite 数据库和缓存）。未设置时使用默认路径（`dirs::data_dir()` 返回值）。

#### Scenario: 环境变量指定数据目录

 WHEN 设置 `REPOHARBOR_DATA_DIR=/data/repoharbor` 并启动服务
 THEN SQLite 数据库 SHALL 创建在 `/data/repoharbor/repoharbor.db`，缓存目录 SHALL 为 `/data/repoharbor/cache/`

#### Scenario: 未设置环境变量使用默认路径

 WHEN 未设置 `REPOHARBOR_DATA_DIR` 环境变量并启动服务
 THEN 数据目录 SHALL 使用 `dirs::data_dir()` 返回的默认路径

### Requirement: REPOHARBOR_PORT 环境变量配置监听端口

服务 SHALL 支持通过 `REPOHARBOR_PORT` 环境变量指定监听端口。优先级为：CLI `--port` 参数 > `REPOHARBOR_PORT` 环境变量 > settings `listen_port` > 默认 8080。未设置环境变量时使用 CLI 参数或 settings 中的配置。

#### Scenario: 环境变量指定端口

 WHEN 设置 `REPOHARBOR_PORT=9090` 并启动服务（未提供 `--port` CLI 参数）
 THEN 服务 SHALL 在 9090 端口监听 HTTP 请求

#### Scenario: CLI 参数优先于环境变量

 WHEN 设置 `REPOHARBOR_PORT=9090` 并以 `repoharbor-server --port 8080` 启动
 THEN 服务 SHALL 在 8080 端口监听（CLI 参数优先于环境变量）

#### Scenario: 环境变量优先于 settings

 WHEN 设置 `REPOHARBOR_PORT=9090`，settings 中 `listen_port=8080`，未提供 `--port` CLI 参数
 THEN 服务 SHALL 在 9090 端口监听（环境变量优先于 settings）

```
