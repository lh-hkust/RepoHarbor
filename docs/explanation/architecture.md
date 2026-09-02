# 技术架构

## 技术栈

- **后端：** Rust（Axum Web 服务器，SQLite via sqlx，系统 git CLI）
- **前端：** React 18、TypeScript、Vite
- **架构：** 3-crate Cargo 工作空间（`core` / `server` / `desktop`）+ 共享前端
- **内存：** 目标 15-25MB RSS
- **平台：** Windows、Linux、macOS

## 项目结构

```
crates/
  core/       同步引擎、git 操作、配置、数据库、调度、日志
  server/     Axum HTTP 服务器、内嵌前端、API 路由
  desktop/    Tauri 2 封装（Phase 5）
frontend/     React 界面（server 和 desktop 共用）
scripts/     发行包构建脚本
docs/         文档
```

## 设计原则

### 低内存优先

目标 15-25MB RSS。使用系统 `git` 而非内嵌 Git 库，避免额外内存开销。

### 无凭据存储

直接使用操作系统的 `git` 和已有登录状态，不保存任何账号或 token。

### 预览后确认

所有同步操作遵循"预览 → 确认 → 执行"流程，防止意外数据丢失。
