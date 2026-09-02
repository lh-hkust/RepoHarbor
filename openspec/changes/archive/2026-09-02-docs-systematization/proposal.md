## Why

项目文档存在两个核心问题：

1. **README 臃肿**：`README.md`（537 行）和 `README.zh-CN.md`（533 行）将项目简介、领域模型、功能清单、用户指南、开发者指南、完整 API 参考、配置 Schema 和路标全部塞在一个文件中。不同受众（普通用户、二次开发者、运维人员）无法快速定位到自己需要的内容。
2. **文档目录缺少受众划分**：`docs/` 目录将用户文档、开发文档、内部追踪文档（analysis、plans、SIT、test-reports）混在一起，没有清晰的面向用户 / 面向贡献者 / 面向项目内部的分层结构。

现在重构是因为项目已完成多个功能阶段（Phase 1-3 + 优化项），文档量已达到需要体系化管理的临界点。

## What Changes

- **瘦身 README**：将 `README.md` 和 `README.zh-CN.md` 精简为 ~80-100 行的入口文档，只保留项目简介（名称释义、设计理念、解决什么问题）、核心功能概述（指向详细文档）、快速链接（用户指南、开发者指南、API 参考、路标）、许可证
- **创建 `docs/user/` 目录**：面向不想了解技术细节的终端用户
  - `getting-started.md`：下载安装、系统要求、各平台差异说明
  - `guide.md`：基本使用流程（创建渡口→添加仓库→同步→镜像模式→Release 同步）
  - `configuration.md`：设置项说明、数据路径、端口、配置导入导出
  - `release-sync.md`：GitHub Releases 同步专题指南
  - `troubleshooting.md`：常见问题与故障排查
- **创建 `docs/developer/` 目录**：面向二次开发者和贡献者
  - `build-from-source.md`：前置条件、手动构建、开发模式、构建发行包
  - `architecture.md`：技术栈、项目结构、领域模型、设计理念
  - `api-reference.md`：完整 REST API 文档（从 README 中提取）
  - `config-schema.md`：配置 JSON Schema、v3→v4 迁移说明
  - `contributing.md`：Git 规范、提交约定、PR 流程（从根目录 `CONTRIBUTING.md` 迁移）
- **创建 `docs/roadmap/` 目录**：分层路标
  - `overview.md`：从功能角度描述已完成阶段和未来规划
  - `value-assessment.md`：价值评估体系说明
  - `changelog.md`：已完成优化项清单
- **重组 `docs/internal/` 目录**：面向项目内/开发团队的追踪文档
  - 将 `docs/analysis/`、`docs/plans/`、`docs/sit/`、`docs/test-reports/` 移入 `docs/internal/`
- **保持不变**：`docs/superpowers/`（Comet 工作流产物）、`docs/integration-tests/`（集成测试文档）、`openspec/` 目录结构
- **删除根目录 `CONTRIBUTING.md`**：内容迁移至 `docs/developer/contributing.md`，根目录保留指向链接

## Capabilities

### New Capabilities

无。本次变更为纯文档重构，不引入新的行为能力，不修改任何 spec 级别的需求。

### Modified Capabilities

无。不修改任何现有 spec 的需求。

## Impact

- **文件变更**：`README.md`、`README.zh-CN.md` 大幅精简；`CONTRIBUTING.md` 迁移至 `docs/developer/contributing.md`；`docs/` 目录结构重组
- **新增文件**：约 12-15 个新的 Markdown 文档文件
- **代码影响**：无 — 不修改任何 Rust/TypeScript 源代码
- **API 影响**：无 — API 接口不变，仅文档位置迁移
- **依赖影响**：无
- **CI/CD**：无影响 — 构建流程不依赖文档文件位置
