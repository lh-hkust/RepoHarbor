---
archived-with: 2026-09-07-containerized-deployment
status: final
---
# 容器化部署实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**目标：** 使 RepoHarbor 能够通过 headless 模式、多阶段 Dockerfile 和 docker-compose 编排在 Docker 容器中运行。

**架构：** Cargo feature flag `headless` 条件编译去除 GUI 依赖（tray-icon、webbrowser、windows-sys）。环境变量 `REPOHARBOR_DATA_DIR` 和 `REPOHARBOR_PORT` 配置容器运行时。多阶段 Dockerfile 先构建前端（Node）再编译 Rust，生成包含 git 的 debian-slim 运行镜像，以非 root 用户运行。

**技术栈：** Rust 1.94.0, Cargo features, tokio, axum, rust-embed, Docker 多阶段构建, docker-compose

## 全局约束

- Rust 版本：1.94.0（来自 `rust-toolchain.toml`）
- Headless 编译命令：`cargo build --no-default-features --features headless --release`（Cargo `--features headless` 不会自动禁用 `default` features）
- 前端嵌入路径：`#[folder = "../../frontend/dist/"]`（相对于 `crates/server/`）
- 前端构建：`npm ci && npm run build`（产出 `frontend/dist/`）
- 语言：zh-CN

---

## 文件结构

| 文件 | 操作 | 职责 |
|------|------|------|
| `crates/server/Cargo.toml` | 修改 | 新增 `[features]` 段，GUI 依赖改为 optional |
| `crates/server/src/main.rs` | 修改 | GUI 代码块条件编译，新增 REPOHARBOR_PORT 环境变量 |
| `crates/server/src/tray.rs` | 修改 | tray_icon/windows_sys import 条件编译 |
| `crates/server/src/state.rs` | 修改 | 新增 REPOHARBOR_DATA_DIR 环境变量支持 |
| `Dockerfile` | 新建 | 多阶段构建（前端 → Rust → 运行时） |
| `.dockerignore` | 新建 | 排除构建产物 |
| `docker-compose.yml` | 新建 | 服务编排，含数据卷、端口、健康检查 |

---

### Task 1: Cargo.toml Headless Feature 配置

**文件：**
- 修改：`crates/server/Cargo.toml`

**接口：**
- 产出：`headless` Cargo feature，optional 依赖 `tray-icon`、`webbrowser`、`image`、`windows-sys`

- [x] **Step 1: 新增 features 段，将 GUI 依赖改为 optional**

在 `crates/server/Cargo.toml` 中替换依赖段：

```toml
[dependencies]
repoharbor-core = { path = "../core" }
tokio = { workspace = true }
serde = { workspace = true }
serde_json = { workspace = true }
sqlx = { workspace = true }
axum = { workspace = true }
tower = { workspace = true }
tower-http = { workspace = true }
thiserror = { workspace = true }
anyhow = { workspace = true }
uuid = { workspace = true }
chrono = { workspace = true }
rust-embed = { workspace = true }
mime_guess = { workspace = true }
async-trait = { workspace = true }
tracing = { workspace = true }
tracing-subscriber = { workspace = true }
sea-orm = { workspace = true }
sea-orm-migration = { workspace = true }
cron = { workspace = true }
async-stream = "0.3"
tokio-stream = "0.1"
tray-icon = { version = "0.24", optional = true }
webbrowser = { version = "1", optional = true }
image = { version = "0.25.5", default-features = false, features = ["ico", "png", "bmp"], optional = true }
windows-sys = { version = "0.61", features = ["Win32_Foundation", "Win32_UI_WindowsAndMessaging"], optional = true }

[features]
default = ["tray-icon", "webbrowser", "image", "windows-sys"]
headless = []
```

- [x] **Step 2: 验证默认编译通过**

运行：`cargo check`
预期：PASS（无错误，现有行为保持不变）

- [x] **Step 3: 验证 headless 编译通过**

运行：`cargo check --no-default-features --features headless`
预期：PASS（可能有 tray.rs 中 unused imports 警告 — 将在 Task 4 修复）

- [x] **Step 4: 提交**

```bash
git add crates/server/Cargo.toml
git commit -m "feat(containerized): add headless Cargo feature, make GUI deps optional"
```

---

### Task 2: main.rs 条件编译

**文件：**
- 修改：`crates/server/src/main.rs`

**接口：**
- 消费：Task 1 的 `headless` feature
- 产出：headless 模式 main()，无 tray icon 运行，支持 REPOHARBOR_PORT 环境变量

- [x] **Step 1: 在 resolve_port 中新增 REPOHARBOR_PORT 环境变量**

在 `crates/server/src/main.rs` 中修改 `resolve_port`：

```rust
fn resolve_port(cli_port: Option<u16>, settings_port: Option<u16>) -> u16 {
    cli_port
        .or_else(|| std::env::var("REPOHARBOR_PORT").ok().and_then(|s| s.parse().ok()))
        .or(settings_port)
        .filter(|&p| p > 0)
        .unwrap_or(8427)
}
```

- [x] **Step 2: 新增 REPOHARBOR_PORT 单元测试**

在 main.rs 的 `#[cfg(test)] mod tests` 中添加：

```rust
#[test]
fn test_resolve_port_env_var() {
    std::env::set_var("REPOHARBOR_PORT", "9090");
    assert_eq!(resolve_port(None, None), 9090);
    std::env::remove_var("REPOHARBOR_PORT");
}

#[test]
fn test_resolve_port_cli_over_env() {
    std::env::set_var("REPOHARBOR_PORT", "9090");
    assert_eq!(resolve_port(Some(8427), None), 8427);
    std::env::remove_var("REPOHARBOR_PORT");
}

#[test]
fn test_resolve_port_env_over_settings() {
    std::env::set_var("REPOHARBOR_PORT", "9090");
    assert_eq!(resolve_port(None, Some(8427)), 9090);
    std::env::remove_var("REPOHARBOR_PORT");
}
```

- [x] **Step 3: 运行测试验证通过**

运行：`cargo test --test '*' -- main.rs::tests::test_resolve_port`
预期：PASS

- [x] **Step 4: 用 cfg 包裹 icon_dir**

在 main.rs 中包裹 `icon_dir` 块：

```rust
#[cfg(not(feature = "headless"))]
let icon_dir = std::env::current_exe()?
    .parent()
    .ok_or("Cannot determine exe directory")?
    .to_path_buf();
```

- [x] **Step 5: 用 cfg 包裹 tray spawn**

在 main.rs 中包裹 tray spawn 块：

```rust
#[cfg(not(feature = "headless"))]
let (tray_cmd_tx, mut tray_action_rx) = match tray::spawn_tray_thread(&icon_dir) {
    Ok(result) => result,
    Err(e) => {
        tracing::warn!("Failed to spawn tray icon: {}. Running without tray.", e);
        let (cmd_tx, _) = tokio::sync::mpsc::channel::<TrayCommand>(1);
        let (_, action_rx) = tokio::sync::mpsc::channel::<TrayAction>(1);
        (cmd_tx, action_rx)
    }
};

#[cfg(feature = "headless")]
let (tray_cmd_tx, mut tray_action_rx) = {
    let (cmd_tx, _) = tokio::sync::mpsc::channel::<TrayCommand>(1);
    let (_, action_rx) = tokio::sync::mpsc::channel::<TrayAction>(1);
    (cmd_tx, action_rx)
};
```

- [x] **Step 6: 用 cfg 包裹 tray action handler**

在 main.rs 中包裹 tray action handler tokio::spawn 块：

```rust
#[cfg(not(feature = "headless"))]
tokio::spawn(async move {
    while let Some(action) = tray_action_rx.recv().await {
        match action {
            TrayAction::OpenBrowser => {
                let url = format!("http://localhost:{}", port);
                let _ = webbrowser::open(&url);
            }
            TrayAction::Stop => {
                shutdown_clone.store(true, Ordering::Seqcst);
            }
            TrayAction::Restart => {
                shutdown_clone.store(true, Ordering::Seqcst);
                if let Ok(exe) = std::env::current_exe() {
                    let _ = std::process::Command::new(exe).spawn();
                }
            }
        }
    }
});
```

- [x] **Step 7: 用 cfg 包裹 scheduler tray 状态更新**

在 scheduler tick tokio::spawn 块中，包裹 tray 状态更新行：

```rust
#[cfg(not(feature = "headless"))]
{
    let _ = sched_tray_tx.send(TrayCommand::UpdateStatus(status)).await;
}
```

- [x] **Step 8: 用 cfg 包裹 webbrowser::open**

在 main.rs 中包裹：

```rust
#[cfg(not(feature = "headless"))]
let _ = webbrowser::open(&url);
```

- [x] **Step 9: headless 模式替换 shutdown_signal**

在 main.rs 中替换 `axum::serve` 调用的 shutdown handler：

```rust
let app = routes::create_router(state.clone())
    .layer(CorsLayer::permissive())
    .layer(TraceLayer::new_for_http());
let addr = format!("0.0.0.0:{}", port);
tracing::info!("listening on {}", addr);

#[cfg(not(feature = "headless"))]
{
    axum::serve(listener, app)
        .with_graceful_shutdown(tray::shutdown_signal(shutdown_flag.clone()))
        .await?;
}

#[cfg(feature = "headless")]
{
    let shutdown_flag_headless = shutdown_flag.clone();
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            let _ = tokio::signal::ctrl_c().await;
            shutdown_flag_headless.store(true, Ordering::Seqcst);
        })
        .await?;
}
```

- [x] **Step 10: 用 cfg 包裹 tray shutdown send**

在 main.rs 中包裹最终的 tray shutdown send：

```rust
#[cfg(not(feature = "headless"))]
let _ = tray_cmd_tx.send(TrayCommand::Shutdown).await;
```

- [x] **Step 11: 验证两种编译路径**

运行：`cargo check`
预期：PASS

运行：`cargo check --no-default-features --features headless`
预期：PASS（无错误）

- [x] **Step 12: 提交**

```bash
git add crates/server/src/main.rs
git commit -m "feat(containerized): conditional compilation for headless mode, add REPOHARBOR_PORT"
```

---

### Task 3: state.rs 环境变量数据目录

**文件：**
- 修改：`crates/server/src/state.rs`

**接口：**
- 消费：`REPOHARBOR_DATA_DIR` 环境变量
- 产出：AppState 在环境变量设置时使用指定数据目录，跳过 location file 迁移

- [x] **Step 1: 在 AppState::new() 中添加 REPOHARBOR_DATA_DIR 检查**

在 `crates/server/src/state.rs` 的 `AppState::new()` 开头（在 `let location = paths::read_location_file()` 之前）添加：

```rust
if let Ok(data_dir) = std::env::var("REPOHARBOR_DATA_DIR") {
    let data_dir = PathBuf::from(&data_dir);
    std::fs::create_dir_all(&data_dir)?;
    let db_file = data_dir.join("repoharbor.db");
    let db_conn = create_db_connection(&db_file).await?;
    let (
        dock_repo, git_repo, sync_item_repo, sync_task_repo,
        config_repo, destination_repo, settings_repo,
    ) = create_repos(db_conn);

    let settings_map = settings_repo.get_all().await?;
    let settings = Settings {
        default_proxy: settings_map.get("default_proxy").cloned(),
        cache_ttl_days: settings_map.get("cache_ttl_days").and_then(|v| v.parse().ok()).unwrap_or(7),
        db_path: settings_map.get("db_path").cloned(),
        pause_timeout_hours: settings_map.get("pause_timeout_hours").and_then(|v| v.parse().ok()).unwrap_or(24),
        git_path: settings_map.get("git_path").cloned(),
        theme: settings_map.get("theme").cloned(),
        llm_api_key: settings_map.get("llm_api_key").cloned(),
        llm_model: settings_map.get("llm_model").cloned(),
        llm_endpoint: settings_map.get("llm_endpoint").cloned(),
        llm_api_format: settings_map.get("llm_api_format").cloned(),
        language: settings_map.get("language").cloned(),
        font_size: settings_map.get("font_size").cloned(),
        log_retention_days: settings_map.get("log_retention_days").and_then(|v| v.parse().ok()).unwrap_or(30),
        log_retention_count: settings_map.get("log_retention_count").and_then(|v| v.parse().ok()).unwrap_or(1000),
        log_auto_cleanup_interval: settings_map.get("log_auto_cleanup_interval").and_then(|v| v.parse().ok()).unwrap_or(300),
        wizard_completed: settings_map.get("wizard_completed").cloned(),
        scheduled_checksum_action: settings_map.get("scheduled_checksum_action").cloned().or_else(|| Some("skip_mismatched".to_string())),
        listen_port: settings_map.get("listen_port").and_then(|v| v.parse().ok()),
        auto_start: settings_map.get("auto_start").map(|v| v == "true"),
    };

    let cache_dir = data_dir.join("cache");
    std::fs::create_dir_all(&cache_dir)?;
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let settings_arc = Arc::new(RwLock::new(settings));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(HashSet::new()));
    let task_manager: Arc<dyn TaskManager> = Arc::new(InMemoryTaskManager::new(
        sync_item_repo.clone(), sync_task_repo.clone(), dock_repo.clone(),
        git_repo.clone(), cache_dir.clone(), settings_arc.clone(),
        preview_cache.clone(), 4, dock_migration_locks.clone(),
    ));

    return Ok(Self {
        dock_repo, git_repo, sync_item_repo, sync_task_repo,
        config_repo, destination_repo, settings_repo,
        preview_cache, settings: settings_arc, cache_dir,
        scheduler_enabled: Arc::new(RwLock::new(
            settings_map.get("scheduler_enabled").map(|v| v == "true").unwrap_or(true),
        )),
        task_manager, dock_migration_locks, shutdown_flag,
        last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
    });
}
```

- [x] **Step 2: 验证编译**

运行：`cargo check`
预期：PASS

- [x] **Step 3: 验证 headless 编译**

运行：`cargo check --no-default-features --features headless`
预期：PASS

- [x] **Step 4: 提交**

```bash
git add crates/server/src/state.rs
git commit -m "feat(containerized): add REPOHARBOR_DATA_DIR environment variable support"
```

---

### Task 4: tray.rs Headless 适配

**文件：**
- 修改：`crates/server/src/tray.rs`

**接口：**
- 消费：Task 1 的 `headless` feature
- 产出：tray.rs 在 headless 模式下无需 tray_icon/windows_sys 即可编译

- [x] **Step 1: 用 cfg 包裹 GUI imports**

在 `crates/server/src/tray.rs` 中用 cfg 包裹 GUI 专属 imports：

```rust
#[cfg(not(feature = "headless"))]
use std::time::Duration;
#[cfg(not(feature = "headless"))]
use tokio::sync::mpsc;
#[cfg(not(feature = "headless"))]
use tray_icon::menu::{Menu, MenuEvent, MenuItem};
#[cfg(not(feature = "headless"))]
use tray_icon::TrayIconBuilder;
#[cfg(not(feature = "headless"))]
use windows_sys::Win32::UI::WindowsAndMessaging::*;
```

- [x] **Step 2: 用 cfg 包裹 load_icon 和 status_to_icon_path**

```rust
#[cfg(not(feature = "headless"))]
pub fn status_to_icon_path(status: ServiceStatus, icon_dir: &Path) -> PathBuf {
    // ... 现有函数体不变 ...
}

#[cfg(not(feature = "headless"))]
pub fn load_icon(path: &Path) -> Result<tray_icon::Icon, Box<dyn std::error::Error>> {
    // ... 现有函数体不变 ...
}
```

- [x] **Step 3: 用 cfg 包裹 spawn_tray_thread 实现**

Windows 实现已有 `#[cfg(target_os = "windows")]`，添加 feature 门控：

```rust
#[cfg(all(target_os = "windows", not(feature = "headless")))]
pub fn spawn_tray_thread(
    icon_dir: &Path,
) -> Result<(mpsc::Sender<TrayCommand>, mpsc::Receiver<TrayAction>), Box<dyn std::error::Error>> {
    // ... 现有函数体不变 ...
}

#[cfg(any(not(target_os = "windows"), feature = "headless"))]
pub fn spawn_tray_thread(
    _icon_dir: &Path,
) -> Result<(mpsc::Sender<TrayCommand>, mpsc::Receiver<TrayAction>), Box<dyn std::error::Error>> {
    let (cmd_tx, _) = mpsc::channel::<TrayCommand>(1);
    let (_, action_rx) = mpsc::channel::<TrayAction>(1);
    Ok((cmd_tx, action_rx))
}
```

- [x] **Step 4: 验证两种编译路径**

运行：`cargo check`
预期：PASS

运行：`cargo check --no-default-features --features headless`
预期：PASS

- [x] **Step 5: 提交**

```bash
git add crates/server/src/tray.rs
git commit -m "feat(containerized): conditional compilation for tray.rs GUI imports"
```

---

### Task 5: Dockerfile 和 .dockerignore

**文件：**
- 新建：`Dockerfile`
- 新建：`.dockerignore`

**接口：**
- 产出：Docker 镜像 `repoharbor`，包含 git、非 root 用户、headless 二进制

- [x] **Step 1: 创建 .dockerignore**

创建文件 `.dockerignore`：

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

- [x] **Step 2: 创建 Dockerfile**

创建文件 `Dockerfile`：

```dockerfile
# Stage 1: Frontend build
FROM node:20-bookworm-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Rust compilation
FROM rust:1.94-bookworm AS rust-builder
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates/ ./crates/
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist
RUN cargo build --no-default-features --features headless --release --bin repoharbor-server

# Stage 3: Runtime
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
EXPOSE 8427
CMD ["./repoharbor-server", "--port", "8427"]
```

- [x] **Step 3: 提交**

```bash
git add Dockerfile .dockerignore
git commit -m "feat(containerized): add multi-stage Dockerfile and .dockerignore"
```

---

### Task 6: docker-compose.yml

**文件：**
- 新建：`docker-compose.yml`

**接口：**
- 产出：docker-compose 服务，含数据卷、端口、健康检查

- [x] **Step 1: 创建 docker-compose.yml**

创建文件 `docker-compose.yml`：

```yaml
services:
  repoharbor:
    build: .
    ports:
      - "${REPOHARBOR_PORT:-8427}:8427"
    environment:
      - REPOHARBOR_DATA_DIR=${REPOHARBOR_DATA_DIR:-/data/repoharbor}
    volumes:
      - repoharbor-data:${REPOHARBOR_DATA_DIR:-/data/repoharbor}
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8427/api/docks"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s
    restart: unless-stopped

volumes:
  repoharbor-data:
```

- [x] **Step 2: 提交**

```bash
git add docker-compose.yml
git commit -m "feat(containerized): add docker-compose.yml with healthcheck and non-root user"
```

---

### Task 7: 构建验证

**文件：**
- 无文件变更 — 仅验证

- [x] **Step 1: 验证默认模式编译**

运行：`cargo build --release`
预期：PASS

- [x] **Step 2: 验证 headless 模式编译**

运行：`cargo build --no-default-features --features headless --release`
预期：PASS

- [x] **Step 3: 运行默认模式测试**

运行：`cargo test --workspace`
预期：全部测试 PASS

- [x] **Step 4: 运行 headless 模式测试**

运行：`cargo test --workspace --no-default-features --features headless`
预期：全部测试 PASS

- [x] **Step 5: 记录构建证据**

```bash
comet state record-check containerized-deployment build --command "cargo build --no-default-features --features headless --release" --exit-code 0
```
