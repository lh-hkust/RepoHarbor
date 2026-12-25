<div align="center">

# ⚓ RepoHarbor

### 将 GitHub 仓库、子目录和 Release 资产镜像到本地文件夹树

**GitHub 是仓库的海洋，RepoHarbor 是你的本地港口。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.8.0-green.svg)](CHANGELOG.zh-CN.md)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-lightgrey.svg)](#)
[![Memory](https://img.shields.io/badge/memory-15--25MB%20RSS-orange.svg)](#)

**v1.8.0** · MIT 许可证 · Rust (Axum) + React + TypeScript

🏗️ Dock 分组管理 · 🔄 镜像模式 · ⏰ 定时同步 · 🛡️ 异常检测
💾 15-25MB 内存 · 🌐 中英双语 · 🧪 596 + 266 项测试全通过

[English](README.md)

</div>

---

RepoHarbor 是一个内存占用极低的跨平台工具，用于将 GitHub 仓库、仓库子目录、以及 GitHub Releases 制品镜像同步到本地选定的文件夹里。

直接使用操作系统中已有的 `git` 可执行程序和登录状态，不保存任何账号或 token。

## 为什么叫 RepoHarbor？

GitHub 是仓库的海洋，RepoHarbor 是你本地的港湾——用**渡口**分组管理、**验货**预览后确认、**海关查验** LLM 安全分析、**潮汐**定时调度。

→ 详见 [设计理念](docs/explanation/design-philosophy.zh-CN.md)

## 核心功能

- **渡口组织** — 独立根路径和命名策略
- **仓库管理** — URL 添加，去重，跨渡口共享
- **仓库列表** — 五列表格展示聚合信息（平台徽标、名称、所有者、同步项数、渡口名称、聚合状态、大小），悬停操作按钮（同步/停止、暂停/恢复、删除），点击热区（仓库名 → 抽屉、状态 → 弹窗、大小 → 弹窗），删除确认弹窗含影响预览
- **三栏 UI** — 渡口列表 | 仓库列表 | 同步项面板
- **镜像模式** — 使目标成为源的精确副本
- **GitHub Releases 同步** — 平台/格式过滤下载
- **同步调度器** — 逐项频率，渡口级开关
- **异常检测** — 批量删除、协议变更、来源不可达
- **配置导入导出** — v3 自动迁移，密钥安全排除
- **多语言界面** — 英文和中文
- **首次使用引导** — 仪表盘上的六步新手引导带新用户认识渡口、仓库、同步项与任务历史；引导只在新功能或重要更新上线时自动出现一次，可在「设置 → 常规」中重看或关闭
- **低内存** — 目标 15-25MB RSS
- **存储统计仪表盘** — 查看所有渡口的存储占用，包括文件数、总大小和缓存占用
- **磁盘空间保护** — 同步操作前检查磁盘剩余空间

→ 详见 [基本使用](docs/tutorials/basic-usage.zh-CN.md)

## 安全

同步永不未经预览即开始。镜像模式可能删除来源中不存在的文件；关闭镜像模式则保留本地额外文件。`.git`、`.DS_Store`、`node_modules` 永不被同步修改。RepoHarbor 永不删除无关的本地文件。

→ 详见 [镜像模式](docs/how-to/mirror-mode.zh-CN.md) 的安全机制

## 快速开始

1. 从 [Releases](../../releases) 下载（或[从源码构建](docs/contributing/build-from-source.zh-CN.md)）
2. 运行可执行文件
3. 打开 `http://localhost:8427`

### Windows 安装器

Windows 安装向导（`*-setup.exe`）提供：

- **Per-user 安装** — 无需 UAC 弹窗，安装到 `%LOCALAPPDATA%\Programs\RepoHarbor`
- **路径记忆** — 升级安装自动复用上次安装路径
- **安装模式自动判断** — 自动检测全新安装或升级安装
- **端口冲突检测** — 安装前检测 8427 端口是否被占用
- **安装完成选项** — "立即运行 RepoHarbor"和"查看说明文档"复选框

→ 详见 [快速开始指南](docs/tutorials/getting-started.zh-CN.md)

## 技术栈

Rust (Axum) + React + TypeScript — [技术架构](docs/explanation/architecture.zh-CN.md)

## 文档

### Tutorials（学习导向）
- [快速开始](docs/tutorials/getting-started.zh-CN.md) — 安装和系统要求
- [基本使用](docs/tutorials/basic-usage.zh-CN.md) — 创建渡口、添加仓库、同步

### How-to（任务导向）
- [Release 同步](docs/how-to/sync-releases.zh-CN.md) — GitHub Releases 同步操作
- [镜像模式](docs/how-to/mirror-mode.zh-CN.md) — 镜像模式配置
- [定时调度](docs/how-to/configure-scheduler.zh-CN.md) — 调度器设置
- [配置导入导出](docs/how-to/config-import-export.zh-CN.md) — 配置管理
- [编辑渡口](docs/how-to/edit-dock.zh-CN.md) — 渡口编辑与文件迁移
- [移动同步项](docs/how-to/move-sync-item.zh-CN.md) — 在渡口间移动同步项
- [从账号导入仓库](docs/how-to/import-repos-from-account.zh-CN.md) — 按账号的星标 / 关注列表导入仓库
- [高级同步选项](docs/how-to/advanced-sync-options.zh-CN.md) — 排除规则、路径覆盖、代理
- [故障排查](docs/how-to/troubleshooting.zh-CN.md) — 常见问题和错误参考

### Reference（参考导向）
- [API 参考](docs/reference/api.zh-CN.md) — 完整 REST API 文档
- [配置 Schema](docs/reference/config-schema.zh-CN.md) — JSON 配置格式
- [设置项](docs/reference/settings.zh-CN.md) — 设置表和数据位置
- [错误分类](docs/reference/errors.zh-CN.md) — 错误分类和同步异常

### Explanation（理解导向）
- [技术架构](docs/explanation/architecture.zh-CN.md) — 技术栈和项目结构
- [领域模型](docs/explanation/domain-model.zh-CN.md) — Dock/GitRepository/SyncItem/SyncTask
- [设计理念](docs/explanation/design-philosophy.zh-CN.md) — 名称由来和隐喻

### Contributing（贡献者文档）
- [从源码构建](docs/contributing/build-from-source.zh-CN.md) — 构建、开发、测试
- [贡献者指南](docs/contributing/contributing.zh-CN.md) — Git 规范

### Roadmap（路标）
- [路标总览](docs/roadmap/overview.zh-CN.md) — 已完成功能和未来规划
- [价值评估](docs/roadmap/value-assessment.zh-CN.md) — 评分体系
- [更新日志](docs/roadmap/changelog.zh-CN.md) — 已完成优化项

## 许可证

MIT