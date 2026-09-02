---
comet_change: docs-systematization
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-02-docs-systematization
status: final
---

# 技术设计文档：文档体系化重构

## 概述

将项目文档从单体 537 行 README 重构为基于 Diátaxis 框架的体系化文档系统，按内容类型组织面向不同受众的文档。

## 上下文

动机和范围见 `openspec/changes/docs-systematization/proposal.md`。

当前状态：
- `README.md`（537 行 EN）+ `README.zh-CN.md`（533 行 ZH）— 单体文件
- `CONTRIBUTING.md`（418 行）— 根目录 Git 规范文档
- `docs/` — 混合了分析文档、计划文档、SIT 测试、测试报告、Comet 工作流产物、集成测试
- 16 个 OpenSpec spec 目录（本次变更不涉及）

## 设计决策

### D1：Diátaxis 框架目录结构

```
docs/
├── tutorials/                  # 学习导向
│   ├── getting-started.md      # 安装、系统要求、首次同步
│   └── basic-usage.md          # 渡口→仓库→同步→镜像→Release→设置
├── how-to/                     # 任务导向
│   ├── sync-releases.md        # GitHub Releases 同步操作
│   ├── mirror-mode.md          # 镜像模式配置
│   ├── configure-scheduler.md  # 定时调度设置
│   ├── config-import-export.md  # 配置导入导出
│   └── troubleshooting.md      # 常见问题与故障排查（新建）
├── reference/                  # 参考导向
│   ├── api.md                  # 完整 REST API 文档
│   ├── config-schema.md        # 配置 JSON Schema、v3→v4 迁移
│   ├── settings.md             # 设置项表格、数据路径
│   └── errors.md               # 错误分类、同步异常
├── explanation/                # 理解导向
│   ├── architecture.md         # 技术栈、项目结构
│   ├── domain-model.md         # 领域模型定义
│   └── design-philosophy.md    # 名称释义、隐喻、设计理念
├── contributing/               # 贡献者文档
│   ├── build-from-source.md    # 前置条件、构建、开发模式、发行包
│   └── contributing.md         # Git 规范（从根目录 CONTRIBUTING.md 迁移）
├── roadmap/                    # 项目路标
│   ├── overview.md             # 功能→技术分层路标
│   ├── value-assessment.md     # 价值评估体系
│   └── changelog.md            # 已完成优化项清单
├── internal/                   # 内部追踪
│   ├── analysis/               # 从 docs/analysis/ 迁移
│   ├── plans/                  # 从 docs/plans/ 迁移
│   ├── sit/                    # 从 docs/sit/ 迁移
│   └── test-reports/           # 从 docs/test-reports/ 迁移
├── superpowers/                # Comet 工作流产物（不变）
└── integration-tests/          # 集成测试文档（不变）
```

### D2：内容迁移策略 — 搬移 + 改写

从 README 提取内容时重新组织语言和结构，面向目标受众改写：
- **参考文档**（API、配置 Schema、设置项、错误）：重组结构，保留所有技术细节
- **教程文档**：改写为引导式学习路径，而非功能堆砌
- **操作指南**：改写为面向任务的操作说明，而非 API 描述
- **理解文档**：面向概念理解改写，移除实现细节

### D3：README 结构（~80-100 行）

```
# RepoHarbor
[中文文档](README.zh-CN.md)

一句话描述。

## 为什么叫 RepoHarbor？
简短隐喻表（4 行）→ 指向 explanation/design-philosophy.md

## 核心功能
8-10 条要点 → 指向 tutorials/basic-usage.md 获取详情

## 快速开始
指向 tutorials/getting-started.md

## 文档
### Tutorials
- [Getting Started](docs/tutorials/getting-started.md)
- [Basic Usage](docs/tutorials/basic-usage.md)

### How-to Guides
- [Sync Releases](docs/how-to/sync-releases.md)
- [Mirror Mode](docs/how-to/mirror-mode.md)
- ...

### Reference
- [API Reference](docs/reference/api.md)
- [Config Schema](docs/reference/config-schema.md)
- ...

### Explanation
- [Architecture](docs/explanation/architecture.md)
- [Domain Model](docs/explanation/domain-model.md)
- ...

### Contributing
- [Build from Source](docs/contributing/build-from-source.md)
- [Contributing Guide](docs/contributing/contributing.md)

### Roadmap
- [Overview](docs/roadmap/overview.md)
- [Changelog](docs/roadmap/changelog.md)

## License
MIT
```

### D4：实施顺序（顺序提取）

1. 创建目录结构 + git mv 内部文档
2. 创建 tutorials 文档（从 README 提取 + 改写）
3. 创建 how-to 文档（从 README 提取 + 改写）
4. 创建 reference 文档（从 README 提取 + 重组）
5. 创建 explanation 文档（从 README 提取 + 改写）
6. 创建 contributing 文档（提取 + git mv CONTRIBUTING.md）
7. 创建 roadmap 文档（从 README 提取 + 重组）
8. 重写 README（精简为 ~80-100 行）
9. 最终验证

### D5：双语策略

- `README.md`（英文）和 `README.zh-CN.md`（中文）都精简为入口文档
- `docs/` 下的详细文档以中文为主（与项目配置 `language: zh-CN` 一致）
- 技术文档使用中英混合（表格头英文，说明中文）

### D6：CONTRIBUTING.md 迁移

- `git mv CONTRIBUTING.md docs/contributing/contributing.md`
- 根目录创建精简版 `CONTRIBUTING.md` 指向新位置
- 保留 GitHub 平台兼容性

## 风险与取舍

| 风险 | 缓解措施 |
|------|---------|
| 改写导致信息丢失 | 迁移后逐章节对比原 README 确认无信息丢失 |
| Git 历史断裂 | 使用 `git mv` 保留移动记录；内容改写在移动后的文件中进行 |
| 双语同步维护负担 | 英文 README 仅作入口，变更频率低 |
| 外部链接失效 | 当前 README 内部链接较少，风险可控 |
| CONTRIBUTING.md 平台识别 | 根目录保留精简版作为指针 |

## 测试策略

1. **内容完整性**：逐章节对比原 README 和新文档，确认所有内容已迁移
2. **链接验证**：README 中所有内部链接指向正确路径
3. **结构验证**：`docs/` 目录符合 Diátaxis 设计
4. **无代码影响**：`cargo test` 通过（纯文档变更）
5. **CONTRIBUTING.md**：根目录文件包含重定向链接

## 待定问题

无 — 所有设计决策已由用户确认。
