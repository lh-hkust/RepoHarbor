> **Note:** This archived spec references port 8080, which has since been changed to 8427.

## 1. Cargo.toml Headless Feature 配置

- [x] 1.1 在 `crates/server/Cargo.toml` 新增 `[features]` 段，定义 `headless` feature，将 `tray-icon`、`webbrowser`、`image`、`windows-sys` 改为 `optional = true`，并设置 `default = ["tray-icon", "webbrowser", "image", "windows-sys"]`。验证：`cargo check` 默认编译通过
- [x] 1.2 验证 `cargo check --no-default-features --features headless` 编译通过（此时 headless 模式下 GUI 依赖被排除）

## 2. main.rs 条件编译

- [x] 2.1 将 `main.rs` 中 `tray::spawn_tray_thread` 调用、`webbrowser::open` 调用、tray 相关 tokio::spawn 块用 `#[cfg(not(feature = "headless"))]` 包裹。headless 模式下创建空通道替代。验证：`cargo check --no-default-features --features headless` 编译通过
- [x] 2.2 在 headless 模式下移除 `icon_dir` 相关路径解析代码（`std::env::current_exe()?.parent()` 段），用 `#[cfg(not(feature = "headless"))]` 包裹。验证：headless 编译无 unused variable 警告
- [x] 2.3 将 `tray::shutdown_signal` 在 headless 模式下替换为直接监听 `tokio::signal::ctrl_c()` 的 shutdown 逻辑。验证：headless 模式下 Ctrl+C 能触发优雅关闭
- [x] 2.4 扩展 `resolve_port()` 函数，增加 `REPOHARBOR_PORT` 环境变量支持（优先级：CLI > env > settings > 8080）。添加单元测试验证优先级。验证：测试通过

## 3. state.rs 环境变量数据目录

- [x] 3.1 在 `AppState::new()` 开头添加 `REPOHARBOR_DATA_DIR` 环境变量检查：若存在则直接用作数据目录路径，跳过 `paths::read_location_file()` 迁移逻辑。验证：设置环境变量启动时数据写入指定目录
- [x] 3.2 添加单元测试验证环境变量优先级：`REPOHARBOR_DATA_DIR` > settings.db_path > default。验证：测试通过

## 4. tray.rs Headless 适配

- [x] 4.1 将 `tray.rs` 中 `use tray_icon::*`、`use windows_sys::*` 等 import 用 `#[cfg(not(feature = "headless"))]` 包裹。`shutdown_signal` 函数保持公开（headless 模式 main.rs 不调用它）。验证：`cargo check --no-default-features --features headless` 编译通过

## 5. Dockerfile 多阶段构建

- [x] 5.1 创建 `.dockerignore` 文件，排除 `target/`、`node_modules/`、`.git/`、`dist/`、`.worktrees/`、`*.log`、`.comet/`。验证：文件存在且内容正确
- [x] 5.2 创建 `Dockerfile`，三阶段构建：Stage 1 前端构建（`node:20-bookworm-slim`，`npm ci && npm run build`）；Stage 2 Rust 编译（`rust:1.94-bookworm`，复制前端 dist/ 到源码，`cargo build --no-default-features --features headless --release`）；Stage 3 运行镜像（`debian:bookworm-slim`，安装 `git` 和 `curl`，创建非 root 用户，复制二进制）。验证：`docker build -t repoharbor .` 构建成功
- [x] 5.3 验证 Docker 镜像运行：`docker run -p 8080:8080 -e REPOHARBOR_DATA_DIR=/data -v repoharbor-data:/data repoharbor` 启动后 `curl http://localhost:8080/api/docks` 返回 200

## 6. docker-compose.yml 编排

- [x] 6.1 创建 `docker-compose.yml`，定义 `repoharbor` 服务：镜像 `repoharbor`、端口映射 `${REPOHARBOR_PORT:-8080}:8080`、环境变量 `REPOHARBOR_DATA_DIR=/data/repoharbor`、数据卷 `repoharbor-data:/data/repoharbor`、健康检查 `curl -f http://localhost:8080/api/docks`、非 root 用户。验证：文件存在且 YAML 语法正确
- [x] 6.2 验证 `docker compose up -d` 启动成功，`docker compose ps` 显示 healthy 状态，`docker compose down` 后数据卷保留

## 7. 构建验证

- [x] 7.1 验证默认模式（桌面模式）编译通过：`cargo build --release` 成功，现有功能不受影响
- [x] 7.2 验证 headless 模式编译通过：`cargo build --no-default-features --features headless --release` 成功
- [x] 7.3 运行现有测试套件确保无回归：`cargo test --workspace` 全部通过
- [x] 7.4 运行 headless 模式测试：`cargo test --workspace --no-default-features --features headless` 全部通过
