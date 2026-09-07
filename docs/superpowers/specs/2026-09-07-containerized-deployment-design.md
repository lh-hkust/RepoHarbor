---
comet_change: containerized-deployment
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-07-containerized-deployment
status: final
---

# Containerized Deployment — 深度技术设计

## 1. 条件编译结构 (main.rs)

### 1.1 Cargo.toml Feature 配置

`crates/server/Cargo.toml` 新增 `[features]` 段：

```toml
[features]
default = ["tray-icon", "webbrowser", "image", "windows-sys"]
headless = []
```

将 `tray-icon`、`webbrowser`、`image`、`windows-sys` 改为 `optional = true`。`winreg` 保持 `cfg(windows)` 条件不变（已是平台限定）。

`headless` feature 本身不引入任何依赖，仅作为编译开关。当 `--features headless` 时，`default` 中的依赖不会被启用（Cargo 的 `default-features = false` 语义）。

### 1.2 main.rs 条件编译块

在 `main.rs` 中用 `#[cfg(not(feature = "headless"))]` 包裹以下 5 个代码块：

| 代码块 | 行号 | headless 替代 |
|--------|------|---------------|
| `icon_dir` 路径解析 | L37-40 | 不需要 |
| `tray::spawn_tray_thread` 调用 | L42-50 | 创建空通道 `(cmd_tx, action_rx)` |
| tray action handler `tokio::spawn` | L53-71 | 不启动 |
| `webbrowser::open` | L127 | 不调用 |
| `tray::shutdown_signal` | L130 | `async { tokio::signal::ctrl_c().await.ok(); }` |

headless 模式下 scheduler tick 中的 `tray_cmd_tx.send(TrayCommand::UpdateStatus)` 调用也需用 cfg 包裹，因为空通道的 `send` 会失败但不影响逻辑。

### 1.3 tray.rs 适配

`tray.rs` 中 `use tray_icon::*`、`use windows_sys::*`、`use tray_icon::menu::*` 等 import 用 `#[cfg(not(feature = "headless"))]` 包裹。`shutdown_signal` 函数保持公开（headless 模式不调用它，但 Rust 编译器需要看到函数签名）。`load_icon`、`status_to_icon_path` 函数也用 cfg 包裹。

## 2. 环境变量支持

### 2.1 REPOHARBOR_PORT

扩展 `resolve_port()` 函数：

```rust
fn resolve_port(cli_port: Option<u16>, settings_port: Option<u16>) -> u16 {
    cli_port
        .or_else(|| std::env::var("REPOHARBOR_PORT").ok().and_then(|s| s.parse().ok()))
        .or(settings_port)
        .filter(|&p| p > 0)
        .unwrap_or(8080)
}
```

优先级：CLI `--port` > `REPOHARBOR_PORT` 环境变量 > settings `listen_port` > 默认 8080。

### 2.2 REPOHARBOR_DATA_DIR

在 `AppState::new()` 开头（L83 之前）添加环境变量检查：

```rust
if let Ok(data_dir) = std::env::var("REPOHARBOR_DATA_DIR") {
    let data_dir = PathBuf::from(data_dir);
    std::fs::create_dir_all(&data_dir)?;
    let db_file = data_dir.join("repoharbor.db");
    // 直接使用此路径，跳过 location file 迁移逻辑
    // ... 创建 db_conn, repos, settings ...
} else {
    // 现有逻辑：read_location_file() → 迁移 → ...
}
```

为避免重复代码，将 `create_db_connection` + `create_repos` + settings 加载逻辑提取为辅助函数，两条路径共用。

### 2.3 单元测试

- `test_resolve_port_env_var`: 设置 `REPOHARBOR_PORT=9090`，验证 `resolve_port(None, None)` 返回 9090
- `test_resolve_port_cli_over_env`: CLI 参数优先于环境变量
- `test_resolve_port_env_over_settings`: 环境变量优先于 settings

注意：环境变量测试需在测试前设置、测试后清理（`std::env::set_var` / `std::env::remove_var`），避免影响其他测试。由于 Rust 测试默认并行执行，环境变量测试应使用 `#[serial]` 或放在单独的测试模块中串行执行。

## 3. Dockerfile 多阶段构建

### 3.1 阶段结构

```dockerfile
# Stage 1: 前端构建
FROM node:20-bookworm-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Rust 编译
FROM rust:1.94-bookworm AS rust-builder
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates/ ./crates/
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist
RUN cargo build --features headless --release --bin repoharbor-server

# Stage 3: 运行镜像
FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    git curl ca-certificates && \
    rm -rf /var/lib/apt/lists/*
RUN groupadd -r repoharbor -g 1000 && \
    useradd -r -g repoharbor -u 1000 -m -d /home/repoharbor repoharbor
WORKDIR /app
COPY --from=rust-builder /app/target/release/repoharbor-server ./
RUN mkdir -p /data/repoharbor && chown -R repoharbor:repoharbor /data /app
USER repoharbor
ENV REPOHARBOR_DATA_DIR=/data/repoharbor
EXPOSE 8080
CMD ["./repoharbor-server", "--port", "8080"]
```

### 3.2 关键设计点

- **Rust 版本**: `rust:1.94-bookworm` 匹配 `rust-toolchain.toml` 的 `channel = "1.94.0"`
- **前端先于 Rust**: `rust-embed` 的 `#[folder = "../../frontend/dist/"]` 在编译时嵌入文件，因此 `COPY --from=frontend-builder` 必须在 `cargo build` 之前
- **非 root 用户**: 创建 `repoharbor` 用户 (UID 1000)，`chown` 数据目录，`USER repoharbor` 切换
- **CMD**: 显式指定 `--port 8080`，容器内端口固定，宿主机通过 docker-compose 端口映射
- **BuildKit 缓存**: 可通过 `--mount=type=cache` 缓存 `~/.cargo/registry` 和 `target/`，但首次构建仍需 5-10 分钟

### 3.3 .dockerignore

```
target/
node_modules/
.git/
dist/
.worktrees/
*.log
.comet/
openspec/
docs/
*.md
!frontend/package.json
!frontend/package-lock.json
```

## 4. docker-compose.yml

```yaml
services:
  repoharbor:
    build: .
    ports:
      - "${REPOHARBOR_PORT:-8080}:8080"
    environment:
      - REPOHARBOR_DATA_DIR=/data/repoharbor
    volumes:
      - repoharbor-data:/data/repoharbor
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8080/api/docks"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s
    restart: unless-stopped

volumes:
  repoharbor-data:
```

### 4.1 设计点

- **端口映射**: `${REPOHARBOR_PORT:-8080}:8080` 支持环境变量覆盖宿主机端口
- **数据目录**: 容器内固定 `/data/repoharbor`，通过命名卷持久化
- **健康检查**: `curl -f http://localhost:8080/api/docks`，`start_period: 10s` 给启动留时间
- **restart**: `unless-stopped` 确保服务异常时自动重启

## 5. 测试策略

### 5.1 单元测试

| 测试 | 验证点 |
|------|--------|
| `test_resolve_port_env_var` | `REPOHARBOR_PORT` 环境变量生效 |
| `test_resolve_port_cli_over_env` | CLI 参数优先于环境变量 |
| `test_resolve_port_env_over_settings` | 环境变量优先于 settings |
| `test_app_state_env_data_dir` | `REPOHARBOR_DATA_DIR` 指定数据目录 |

环境变量测试需串行执行避免并行污染。

### 5.2 编译测试

- `cargo check` — 默认模式编译通过
- `cargo check --features headless` — headless 模式编译通过

### 5.3 集成测试

- `cargo test --workspace` — 默认模式全部测试通过
- `cargo test --workspace --features headless` — headless 模式全部测试通过

### 5.4 Docker 测试

- `docker build -t repoharbor .` — 镜像构建成功
- `docker run -p 8080:8080 repoharbor` — 容器启动，`curl` 返回 200
- `docker run --entrypoint git repoharbor --version` — git 可用
- `docker compose up -d` + `docker compose ps` — healthy 状态

## 6. 风险与缓解

| 风险 | 缓解 |
|------|------|
| Rust 编译时间 5-10 分钟 | Docker BuildKit `--mount=type=cache` 缓存 |
| 非 root 用户卷权限 | Dockerfile 中 `chown -R repoharbor:repoharbor /data` |
| rust-embed 编译时嵌入 | Dockerfile 中 frontend 阶段先于 Rust 编译阶段 |
| 环境变量测试并行污染 | 串行执行或使用 `std::env::set_var` 前后清理 |
| Cargo `default` feature 语义 | `--features headless` 不自动禁用 `default`，需用 `--no-default-features --features headless` |

### 6.1 Cargo Feature 语义修正

重要发现：Cargo 的 `--features headless` 不会自动禁用 `default` features。正确的编译命令应为：

```bash
cargo build --no-default-features --features headless --release
```

Dockerfile 和 tasks.md 中的所有 `--features headless` 命令都应改为 `--no-default-features --features headless`。
