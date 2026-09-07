# Brainstorm Summary

- Change: containerized-deployment
- Date: 2026-09-07

## 确认的技术方案

- **条件编译**: Approach A — inline `#[cfg(not(feature = "headless"))]` 包裹 main.rs 中 5 个 GUI 代码块
- **REPOHARBOR_PORT**: 扩展 `resolve_port()` 增加环境变量优先级 CLI > env > settings > 8080
- **REPOHARBOR_DATA_DIR**: 在 `AppState::new()` 开头检查，存在则跳过 location file 迁移逻辑
- **Dockerfile**: 三阶段构建 (node:20 前端 → rust:1.94 编译 → debian-slim 运行)，非 root 用户 repoharbor(UID 1000)
- **Rust 版本修正**: rust-toolchain.toml 指定 1.94.0，Dockerfile 使用 rust:1.94-bookworm
- **rust-embed**: `#[folder = "../../frontend/dist/"]` 要求 Dockerfile 中前端阶段先于 Rust 编译阶段

## 关键取舍与风险

- **inline cfg vs 模块分离**: 选择 inline cfg，改动量小风险低，GUI 代码集中在 main.rs 几个块
- **非 root 用户卷权限**: Dockerfile 中 `chown -R repoharbor:repoharbor /data` 或 entrypoint 脚本处理
- **Rust 编译时间 5-10min**: Docker BuildKit 缓存 `~/.cargo/registry` 和 `target/`
- **debian-slim vs alpine**: 选 debian-slim 避免 musl 兼容性问题，体积 ~150-200MB 可接受

## 测试策略

- 单元测试: `resolve_port()` 环境变量优先级、`AppState` 环境变量数据目录
- 编译测试: `cargo check` + `cargo check --features headless` 双路径
- 集成测试: `cargo test --workspace` + `cargo test --workspace --features headless`
- Docker 测试: `docker build` + `docker run` + `curl` 健康检查

## Spec Patch

- 在 `headless-mode/spec.md` 新增 Requirement: `REPOHARBOR_PORT` 环境变量支持
- 新增 Scenario: 环境变量指定端口
