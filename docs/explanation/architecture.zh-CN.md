# 架构

## 技术栈

- **后端：** Rust（Axum Web 服务器，通过 sqlx 使用 SQLite，系统 git CLI）
- **前端：** React 18, TypeScript, Vite
- **架构：** 4-crate Cargo 工作区（`core` / `server` / `desktop` / `scripts`）+ 共享前端
- **内存：** 目标 15-25MB RSS
- **平台：** Windows, Linux, macOS

## 项目结构

```
crates/
  core/       同步引擎、git 操作、配置、数据库、调度、日志
  server/     Axum HTTP 服务器、嵌入前端、API 路由
  desktop/    Tauri 2 封装（阶段 5）
  scripts/    发布构建脚本
frontend/     React UI（server 和 desktop 共享）
docs/         文档
```

## 设计原则

### 低内存优先

目标 15-25MB RSS。使用系统 `git` 而非嵌入式 Git 库，以避免额外的内存开销。

### 不存储凭证

直接使用操作系统的 `git` 和现有登录状态，不存储任何账户或令牌。

### 先预览后确认

所有同步操作遵循"预览 → 确认 → 执行"流程，以防止意外数据丢失。
