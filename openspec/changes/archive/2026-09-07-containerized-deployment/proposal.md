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
