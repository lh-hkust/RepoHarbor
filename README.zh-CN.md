<div align="center">

<picture>
 <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
 <source media="(prefers-color-scheme: light)" srcset="docs/assets/logo-light.svg">
 <img alt="RepoHarbor 锚 logo" src="docs/assets/logo-light.svg" height="120">
</picture>

# ⚓ RepoHarbor

## 将 GitHub 仓库、子目录和 Release 资产镜像到本地文件夹树

**GitHub 是仓库的海洋，RepoHarbor 是你的本地港口。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.10.0-green.svg)](CHANGELOG.zh-CN.md)
[![Rust](https://img.shields.io/badge/Rust-1.97-orange.svg)](https://www.rust-lang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey.svg)](#系统要求)
[![Memory](https://img.shields.io/badge/memory-15--25MB%20RSS-orange.svg)](#设计原则)

`Rust (Axum)` · `React + TypeScript` · `15-25MB 内存` · `跨平台`

**v1.10.0** · MIT 许可证

🏗️ 渡口分组管理 · 🔄 镜像模式 · ⏰ 定时同步 · 🛡️ 异常检测 · 🌐 中英双语

[English](README.md) · [中文文档](README.zh-CN.md)

</div>

---

RepoHarbor 是一个内存占用极低的跨平台工具，用于将 GitHub 仓库、仓库子目录、以及 GitHub Releases 制品镜像同步到本地选定的文件夹里。

直接使用操作系统中已有的 `git` 可执行程序和登录状态，**不保存任何账号或 token**。

## 为什么叫 RepoHarbor？

GitHub 是仓库的海洋，RepoHarbor 是你本地的港湾——整个产品建立在航海隐喻之上：

| 隐喻 | 在 RepoHarbor 中的含义 |
|---|---|
| 🏗️ **渡口（Docks）** | 分组级港口——每个渡口有独立的根路径和命名策略 |
| 📦 **验货（Cargo inspection）** | 预览确认——每次同步前逐文件展示变更供审阅 |
| 🛃 **海关查验（Customs check）** | 可选的 LLM 预同步分析，检测批量删除、协议变更、可疑制品 |
| 🌊 **潮汐（Tides）** | 调度——仓库按你设定的节奏同步，如潮汐准时到来 |
| 📜 **港口日志（Harbor log）** | 每次同步的运行日志：状态、文件数、失败分类 |

→ 详见 [设计理念](docs/explanation/design-philosophy.zh-CN.md) 与 [8427 端口号由来](docs/explanation/design-philosophy.zh-CN.md#端口号-8427)。

## 核心功能

### 核心

- **渡口组织** — 独立根路径和命名策略
- **船队** — 可嵌套、多对多的仓库分组，永不移动文件
- **仓库管理** — URL 添加，去重，跨渡口共享
- **三栏 UI** — 渡口列表 · 仓库列表 · 同步项面板
- **镜像模式** — 使目标成为源的精确副本
- **GitHub Releases 同步** — 平台/格式过滤下载
- **同步调度器** — 逐项频率，渡口级开关
- **配置导入导出** — v3 自动迁移，密钥安全排除
- **多语言界面** — 英文和中文

### 安全与洞察

- **异常检测** — 批量删除、协议变更、来源不可达
- **存储统计仪表盘** — 跨渡口的文件数、总大小、缓存占用
- **磁盘空间保护** — 同步操作前检查磁盘剩余空间
- **首次使用引导** — 六步新手引导，可在「设置 → 常规」重看

### 仓库列表

五列表格展示聚合信息（平台徽标、名称、所有者、同步项数、渡口名称、聚合状态、大小），悬停操作按钮（同步/停止、暂停/恢复、删除），点击热区（仓库名 → 抽屉、状态 → 弹窗、大小 → 弹窗），删除确认弹窗含影响预览。

→ 详见 [基本使用](docs/tutorials/basic-usage.zh-CN.md)。

## 安全

同步永不未经预览即开始。镜像模式可能删除来源中不存在的文件；关闭镜像模式则保留本地额外文件。`.git`、`.DS_Store`、`node_modules` 永不被同步修改。RepoHarbor 永不删除无关的本地文件。

→ 详见 [镜像模式](docs/how-to/mirror-mode.zh-CN.md) 的安全机制。

## 快速开始

### 方式 A — 下载发行版

1. 前往 [Releases 页面](../../releases) 下载对应平台的制品。
2. 运行可执行文件（或解压便携版压缩包后运行 `start.bat` / `start.sh`）。
3. 在浏览器打开 <http://localhost:8427>。

### 方式 B — 从源码构建

```bash
# 前置：Rust 1.97+（含 cargo）、Node.js 22+（含 npm）、git 在 PATH 中

# 1. 构建前端（输出到 frontend/dist/）
cd frontend && npm ci && npm run build && cd ..

# 2. 构建服务端（前端通过 rust-embed 内嵌）
cargo build --release -p repoharbor-server

# 3. 运行（默认端口 8427）
cargo run --release -p repoharbor-server

# 或指定自定义端口：
cargo run --release -p repoharbor-server -- --port 3000
```

### 方式 C — 使用 Docker 运行

```bash
docker compose up        # 使用 docker-compose.yml + Dockerfile
```

<details>
<summary><b>Windows 安装器详情</b></summary>

Windows 安装向导（`*-setup.exe`）提供：

- **Per-user 安装** — 无需 UAC 弹窗，安装到 `%LOCALAPPDATA%\Programs\RepoHarbor`
- **路径记忆** — 升级安装自动复用上次安装路径
- **安装模式自动判断** — 自动检测全新安装或升级安装
- **端口冲突检测** — 安装前检测 8427 端口是否被占用
- **安装完成选项** — "立即运行 RepoHarbor" 和 "查看说明文档" 复选框

</details>

### 系统要求

| 要求 | 详情 |
|---|---|
| **操作系统** | Windows 10+（64 位）、Linux（x64/arm64）或 macOS（x64/arm64） |
| **Git** | 已安装并在 `PATH` 中 |
| **网络** | 可访问 `github.com` |
| **磁盘** | 应用约 20MB + 镜像仓库所需空间 |

→ 详见 [快速开始指南](docs/tutorials/getting-started.zh-CN.md)。

## 技术架构

```mermaid
graph LR
    subgraph Frontend["前端（经 rust-embed 内嵌）"]
        UI["React 18 + TypeScript<br/>Vite"]
    end
    subgraph Backend["Rust (Axum)"]
        API["HTTP API + SSE"]
        Engine["同步引擎"]
        Sched["调度器"]
        Git["Git CLI<br/>(系统 git)"]
        DB[("SQLite<br/>(sqlx)")]
    end
    GH[("GitHub")]

    UI <-->|localhost:8427| API
    API --> Engine
    Engine --> Sched
    Engine --> Git --> GH
    Engine --> DB
    Sched --> DB
```

- **后端：** Rust（Axum Web 服务器、sqlx 操作 SQLite、系统 `git` CLI）— 4 个 Cargo 工作区 crate（`core` / `server` / `scripts`）
- **前端：** React 18、TypeScript、Vite — 通过 `rust-embed` 内嵌进服务端二进制
- **不存凭证：** 使用系统已有的 git 和登录态，不存储 token
- **低内存：** 目标 15-25MB RSS，适合长期后台运行

→ 详见 [技术架构](docs/explanation/architecture.zh-CN.md) 与 [领域模型](docs/explanation/domain-model.zh-CN.md)。

### 设计原则

1. **安全第一** — 所有同步操作需预览确认；镜像模式有内置保护
2. **不存凭证** — 使用系统已有的 Git 认证，不存储 token
3. **低资源** — 目标 15-25MB 内存，适合长期后台运行
4. **跨平台** — 全面支持 Windows、Linux、macOS
5. **可选功能** — 非核心功能可在运行时关闭 — 见 [功能分级](docs/explanation/design-philosophy.zh-CN.md#功能分级)

## 文档

### 学习导向
| 指南 | 内容 |
|---|---|
| [快速开始](docs/tutorials/getting-started.zh-CN.md) | 安装和系统要求 |
| [基本使用](docs/tutorials/basic-usage.zh-CN.md) | 创建渡口、添加仓库、同步 |

### 任务导向
| 指南 | 内容 |
|---|---|
| [Release 同步](docs/how-to/sync-releases.zh-CN.md) | GitHub Releases 同步操作 |
| [镜像模式](docs/how-to/mirror-mode.zh-CN.md) | 镜像模式配置 |
| [定时调度](docs/how-to/configure-scheduler.zh-CN.md) | 调度器设置 |
| [配置导入导出](docs/how-to/config-import-export.zh-CN.md) | 配置管理 |
| [编辑渡口](docs/how-to/edit-dock.zh-CN.md) | 渡口编辑与文件迁移 |
| [移动同步项](docs/how-to/move-sync-item.zh-CN.md) | 在渡口间移动同步项 |
| [从账号导入仓库](docs/how-to/import-repos-from-account.zh-CN.md) | 按星标 / 关注列表导入 |
| [管理船队](docs/how-to/manage-collections.zh-CN.md) | 按主题归组仓库而不移动文件 |
| [高级同步选项](docs/how-to/advanced-sync-options.zh-CN.md) | 排除规则、路径覆盖、代理 |
| [故障排查](docs/how-to/troubleshooting.zh-CN.md) | 常见问题和错误参考 |

### 参考导向
| 指南 | 内容 |
|---|---|
| [API 参考](docs/reference/api.zh-CN.md) | 完整 REST API 文档 |
| [配置 Schema](docs/reference/config-schema.zh-CN.md) | JSON 配置格式 |
| [设置项](docs/reference/settings.zh-CN.md) | 设置表和数据位置 |
| [错误分类](docs/reference/errors.zh-CN.md) | 错误分类和同步异常 |

### 理解导向与贡献
| 指南 | 内容 |
|---|---|
| [技术架构](docs/explanation/architecture.zh-CN.md) | 技术栈和项目结构 |
| [领域模型](docs/explanation/domain-model.zh-CN.md) | Dock / GitRepository / SyncItem / SyncTask / Collection |
| [设计理念](docs/explanation/design-philosophy.zh-CN.md) | 名称由来、隐喻、功能分级 |
| [从源码构建](docs/contributing/build-from-source.zh-CN.md) | 构建、开发、测试 |
| [贡献者指南](docs/contributing/contributing.zh-CN.md) | Git 规范 |

### 路标
- [路标总览](docs/roadmap/overview.zh-CN.md) — 已完成功能和未来规划
- [价值评估](docs/roadmap/value-assessment.zh-CN.md) — 评分体系
- [更新日志](CHANGELOG.zh-CN.md) — 版本历史

## 贡献

欢迎贡献！请阅读 [贡献者指南](docs/contributing/contributing.zh-CN.md) 了解 Git 规范、分支管理和提交前检查清单。

速查：

- 提交格式：`<type>(<scope>): <subject>`（约定式提交）
- 提交前：`cargo fmt --check && cargo clippy -- -D warnings`（PR 前再跑 `cargo test`）
- 一键检查：`./scripts/check.sh`

## 致谢

RepoHarbor 由 **[@lh-hkust](https://codehub-dg-g.huawei.com/l00511986)** 开发，并感谢社区的贡献。

## 许可证

[MIT](LICENSE) © lh-hkust
