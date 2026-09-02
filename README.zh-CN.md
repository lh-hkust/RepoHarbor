# RepoHarbor

[English](README.md)

RepoHarbor 是一个内存占用极低的跨平台工具，用于将 GitHub 仓库、仓库子目录、以及 GitHub Releases 制品镜像同步到本地选定的文件夹里。

直接使用操作系统中已有的 `git` 可执行程序和登录状态，不保存任何账号或 token。

## 为什么叫 RepoHarbor？

GitHub 是仓库的海洋，RepoHarbor 是你本地的港湾。

| 隐喻 | 功能 |
|------|------|
| **港湾** (Harbor) | 本地存储 |
| **渡口** (Docks) | 分组级港湾 |
| **验货** (Cargo inspection) | 预览确认同步 |
| **海关查验** (Customs check) | LLM 智能代理 |
| **潮汐** (Tides) | 定时调度 |

→ 详见 [设计理念](docs/explanation/design-philosophy.md)

## 核心功能

- **渡口组织** — 多渡口，独立根路径和命名策略
- **仓库管理** — URL 添加，去重，跨渡口共享
- **三栏 UI** — 渡口列表 | 仓库列表 | 同步项面板
- **镜像模式** — 逐文件预览；可选删除来源不存在的文件
- **GitHub Releases 同步** — 平台/格式过滤
- **同步调度器** — 逐项频率，渡口级开关
- **异常检测** — 批量删除、协议变更、来源不可达
- **配置导入导出** — v3 自动迁移到 v4+
- **多语言界面** — 英文和中文
- **低内存** — 目标 15-25MB RSS

→ 详见 [基本使用](docs/tutorials/basic-usage.md)

## 快速开始

→ 详见 [快速开始指南](docs/tutorials/getting-started.md)

## 文档

### Tutorials（学习导向）
- [快速开始](docs/tutorials/getting-started.md) — 安装和系统要求
- [基本使用](docs/tutorials/basic-usage.md) — 创建渡口、添加仓库、同步

### How-to（任务导向）
- [Release 同步](docs/how-to/sync-releases.md) — GitHub Releases 同步操作
- [镜像模式](docs/how-to/mirror-mode.md) — 镜像模式配置
- [定时调度](docs/how-to/configure-scheduler.md) — 调度器设置
- [配置导入导出](docs/how-to/config-import-export.md) — 配置管理
- [编辑渡口](docs/how-to/edit-dock.md) — 渡口编辑与文件迁移
- [移动同步项](docs/how-to/move-sync-item.md) — 在渡口间移动同步项
- [高级同步选项](docs/how-to/advanced-sync-options.md) — 排除规则、路径覆盖、代理
- [故障排查](docs/how-to/troubleshooting.md) — 常见问题和错误参考

### Reference（参考导向）
- [API 参考](docs/reference/api.md) — 完整 REST API 文档
- [配置 Schema](docs/reference/config-schema.md) — JSON 配置格式
- [设置项](docs/reference/settings.md) — 设置表和数据位置
- [错误分类](docs/reference/errors.md) — 错误分类和同步异常

### Explanation（理解导向）
- [技术架构](docs/explanation/architecture.md) — 技术栈和项目结构
- [领域模型](docs/explanation/domain-model.md) — Dock/GitRepository/SyncItem/SyncTask
- [设计理念](docs/explanation/design-philosophy.md) — 名称由来和隐喻

### Contributing（贡献者文档）
- [从源码构建](docs/contributing/build-from-source.md) — 构建、开发、测试
- [贡献者指南](docs/contributing/contributing.md) — Git 规范

### Roadmap（路标）
- [路标总览](docs/roadmap/overview.md) — 已完成功能和未来规划
- [价值评估](docs/roadmap/value-assessment.md) — 评分体系
- [更新日志](docs/roadmap/changelog.md) — 已完成优化项

## 许可证

MIT
