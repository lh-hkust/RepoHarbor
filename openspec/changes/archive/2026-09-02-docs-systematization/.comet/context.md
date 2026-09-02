# Comet Design Handoff

- Change: docs-systematization
- Phase: design
- Mode: compact
- Context hash: 93986f8e8603b8b74f8b045ee4f9daedc54053164fd20cd249f75d6914a766d0

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/docs-systematization/proposal.md

- Source: openspec/changes/docs-systematization/proposal.md
- Lines: 1-51
- SHA256: 1281421b47d9c8f9d8fc0b7b9d56212839b37954fe2f5158e2ee5053fdca8552

```md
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

```

## openspec/changes/docs-systematization/design.md

- Source: openspec/changes/docs-systematization/design.md
- Lines: 1-130
- SHA256: 66cc97caee256e97868c76a0fba6f352ffc94c46fa8390425ac80f7dcbbe048e

[TRUNCATED]

```md
## Context

当前项目文档由以下部分组成：

- `README.md`（537 行 EN）和 `README.zh-CN.md`（533 行 ZH）— 单体文件，包含项目简介、领域模型、功能清单、用户指南、开发者指南、完整 API 参考、配置 Schema、路标
- `CONTRIBUTING.md`（418 行）— Git 提交、分支、代码注释规范
- `docs/` 目录 — 混合了分析文档（`analysis/`）、计划文档（`plans/`）、SIT 测试（`sit/`）、测试报告（`test-reports/`）、集成测试（`integration-tests/`）、Comet 工作流产物（`superpowers/`）
- `openspec/specs/` — 16 个能力 spec 目录

约束：不修改代码功能；不修改 OpenSpec specs 内容；不修改 Comet/Superpowers 工作流产物。

## Goals / Non-Goals

**Goals:**
- 建立 Diátaxis 框架文档结构：`docs/tutorials/`、`docs/how-to/`、`docs/reference/`、`docs/explanation/`，加上 `docs/contributing/`、`docs/roadmap/`、`docs/internal/`
- README 精简为 ~80-100 行的入口文档，只保留项目第一印象和导航链接
- 每个文档文件面向单一受众，详略得当
- 路标从功能角度分层描述，再展开技术实现层面
- 保留双语（EN + ZH）README，其他文档以中文为主（与 `.comet/config.yaml` 的 `language: zh-CN` 一致）

**Non-Goals:**
- 不修改任何源代码（Rust/TypeScript）
- 不修改 API 接口或行为
- 不修改 OpenSpec specs 或 Comet 工作流产物
- 不自动化文档生成（如从代码注释生成 API 文档）
- 不创建独立文档站点（如 GitBook/Docusaurus）— 本次仅重组 Markdown 文件结构

## Decisions

### D1: 文档目录结构（Diátaxis 框架）

**决策**：采用 Diátaxis 框架按内容类型划分顶层目录，贡献者文档和路标独立目录，保留 Comet 工作流产物目录

```
docs/
├── tutorials/                  # 学习导向 — 通过引导步骤教授概念
│   ├── getting-started.md      # 下载、安装、系统要求、各平台差异、首次同步
│   └── basic-usage.md          # 基本使用流程（渡口→仓库→同步→镜像→Release→设置）
├── how-to/                     # 任务导向 — 解决特定问题
│   ├── sync-releases.md        # 如何同步 GitHub Releases
│   ├── mirror-mode.md          # 如何配置镜像模式
│   ├── configure-scheduler.md  # 如何设置定时调度
│   ├── config-import-export.md  # 如何导入导出配置
│   └── troubleshooting.md      # 常见问题与故障排查（新建）
├── reference/                  # 参考导向 — 技术参考
│   ├── api.md                  # 完整 REST API 文档
│   ├── config-schema.md        # 配置 JSON Schema、v3→v4 迁移
│   ├── settings.md             # 设置项表格、数据路径、端口
│   └── errors.md               # 错误分类、同步异常
├── explanation/                # 理解导向 — 概念理解
│   ├── architecture.md         # 技术栈、项目结构、crate 布局
│   ├── domain-model.md         # 领域模型（Dock/GitRepository/SyncItem/SyncTask）
│   └── design-philosophy.md    # 设计理念、名称释义（RepoHarbor 隐喻）
├── contributing/               # 贡献者文档
│   ├── build-from-source.md    # 前置条件、手动构建、开发模式、构建发行包
│   └── contributing.md         # Git 规范（从根目录 CONTRIBUTING.md 迁移）
├── roadmap/                    # 项目路标
│   ├── overview.md             # 分层路标：功能视角 → 技术实现
│   ├── value-assessment.md     # 价值评估体系
│   └── changelog.md            # 已完成优化项清单
├── internal/                   # 面向项目内/开发团队
│   ├── analysis/               # 从 docs/analysis/ 迁移
│   ├── plans/                  # 从 docs/plans/ 迁移
│   ├── sit/                    # 从 docs/sit/ 迁移
│   └── test-reports/           # 从 docs/test-reports/ 迁移
├── superpowers/                # Comet 工作流产物（不变）
└── integration-tests/          # 集成测试文档（不变）
```

**理由**：Diátaxis 框架是当前行业趋势（Django、Gatsby、Cloudflare 等采用），按内容类型而非受众类型划分，更符合用户寻找文档时的心智模型——用户找"怎么做"去 how-to/，找"为什么这样设计"去 explanation/，查 API 去 reference/。贡献者文档和路标独立于 Diátaxis 四分类，因为它们有独立的关注点。

**备选方案**：
- 按受众划分（user/、developer/）— 否决，用户不一定自我归类为"普通用户"或"开发者"，可能同时需要 how-to 和 reference
- 按功能模块划分（sync/、releases/、scheduler/）— 否决，用户不按功能模块找文档
- 单层 docs/ 扁平结构 — 否决，文件数量已超过扁平结构的可管理阈值

### D2: README 内容保留策略

**决策**：README 只保留以下内容（~80-100 行）：


```

Full source: openspec/changes/docs-systematization/design.md

## openspec/changes/docs-systematization/tasks.md

- Source: openspec/changes/docs-systematization/tasks.md
- Lines: 1-55
- SHA256: 4d0062c4947bcedb673739ffa987d6c3eb367f5649105122605322977005c576

```md
## 1. 目录结构创建

- [ ] 1.1 创建 `docs/tutorials/`、`docs/how-to/`、`docs/reference/`、`docs/explanation/`、`docs/contributing/`、`docs/roadmap/`、`docs/internal/` 目录，验证目录结构存在
- [ ] 1.2 使用 `git mv` 将 `docs/analysis/`、`docs/plans/`、`docs/sit/`、`docs/test-reports/` 迁移到 `docs/internal/`，验证 `git status` 显示 rename 而非 delete+add
- [ ] 1.3 使用 `git mv` 将 `docs/e2e-test-cases.md` 和 `docs/e2e-manual-test-cases.md` 迁移到 `docs/internal/`，验证文件在新位置存在

## 2. Tutorials 文档创建（学习导向）

- [ ] 2.1 创建 `docs/tutorials/getting-started.md`：从 README 提取"下载与安装"和"系统要求"章节，验证文档包含各平台安装步骤和制品说明
- [ ] 2.2 创建 `docs/tutorials/basic-usage.md`：从 README 提取"基本使用"章节（步骤 1-6），验证文档包含创建渡口→添加仓库→同步→镜像模式→Release→设置的完整流程

## 3. How-to 文档创建（任务导向）

- [ ] 3.1 创建 `docs/how-to/sync-releases.md`：从 README 提取 Release 相关功能说明，验证文档包含 Release 同步、校验和保护、清理确认流程
- [ ] 3.2 创建 `docs/how-to/mirror-mode.md`：从 README 提取镜像模式说明，验证文档包含镜像模式启用方法和安全注意事项
- [ ] 3.3 创建 `docs/how-to/configure-scheduler.md`：从 README 提取调度器说明，验证文档包含定时同步配置和渡口级开关说明
- [ ] 3.4 创建 `docs/how-to/config-import-export.md`：从 README 提取配置导入导出说明，验证文档包含 v3→v4 迁移和 llm_api_key 排除说明
- [ ] 3.5 创建 `docs/how-to/troubleshooting.md`：新建常见问题文档，验证文档包含错误分类表、同步异常说明和排查指引

## 4. Reference 文档创建（参考导向）

- [ ] 4.1 创建 `docs/reference/api.md`：从 README 提取"API 参考"章节（全部端点表格、SSE 事件、错误分类、同步异常、并发控制），验证文档包含所有 API 端点表格
- [ ] 4.2 创建 `docs/reference/config-schema.md`：从 README 提取"配置 JSON 格式"章节，验证文档包含 v4+ Schema 示例和 v3→v4 迁移说明
- [ ] 4.3 创建 `docs/reference/settings.md`：从 README 提取设置项表格和数据位置表，验证文档包含完整设置项表格和各平台数据路径
- [ ] 4.4 创建 `docs/reference/errors.md`：从 README 提取错误分类和同步异常说明，验证文档包含错误分类表和异常类型表

## 5. Explanation 文档创建（理解导向）

- [ ] 5.1 创建 `docs/explanation/architecture.md`：从 README 提取"技术栈"和"项目结构"章节，验证文档包含技术栈说明和 crate 结构
- [ ] 5.2 创建 `docs/explanation/domain-model.md`：从 README 提取"领域模型"章节，验证文档包含 Dock/GitRepository/SyncItem/SyncTask 定义
- [ ] 5.3 创建 `docs/explanation/design-philosophy.md`：从 README 提取"为什么叫 RepoHarbor"章节，验证文档包含隐喻表和设计理念说明

## 6. Contributing 文档创建

- [ ] 6.1 创建 `docs/contributing/build-from-source.md`：从 README 提取"从源码构建"章节，验证文档包含前置条件、手动构建、开发模式、构建发行包
- [ ] 6.2 使用 `git mv` 将 `CONTRIBUTING.md` 迁移到 `docs/contributing/contributing.md`，在根目录创建精简版 `CONTRIBUTING.md` 指向新位置，验证根目录文件包含重定向链接

## 7. Roadmap 文档创建

- [ ] 7.1 创建 `docs/roadmap/overview.md`：从 README 提取路标内容，按功能角度重新组织（已完成功能→活跃优化项→未来规划），验证文档不包含技术实现细节（如 `Arc<Semaphore>`）
- [ ] 7.2 创建 `docs/roadmap/value-assessment.md`：从 README 提取价值评估体系说明，验证文档包含 5 维度评分说明和指向 `docs/internal/analysis/2026-08-26-value-assessment.md` 的链接
- [ ] 7.3 创建 `docs/roadmap/changelog.md`：从 README 提取已完成优化项表格，验证文档包含所有已完成阶段的特性清单

## 8. README 精简

- [ ] 8.1 重写 `README.md`（英文版）：精简为 ~80-100 行，只保留项目简介、名称释义简表、核心功能概述（8-10 条）、快速开始链接、文档导航表（按 Diátaxis 分类）、许可证，验证行数 ≤100 且包含指向 docs/ 下各文件的链接
- [ ] 8.2 重写 `README.zh-CN.md`（中文版）：与英文版对应，验证行数 ≤100 且包含指向 docs/ 下各文件的链接
- [ ] 8.3 验证 README 中的所有内部链接指向正确的文件路径

## 9. 最终验证

- [ ] 9.1 验证 `docs/` 目录结构符合 design.md 中的 Diátaxis 设计，所有文件在正确位置
- [ ] 9.2 验证原 README 中的所有内容都已迁移到对应文档中，无信息丢失（对比检查关键章节）
- [ ] 9.3 验证根目录 `CONTRIBUTING.md` 包含指向 `docs/contributing/contributing.md` 的链接
- [ ] 9.4 运行 `cargo test` 确认无代码变更导致的测试失败（纯文档变更不应影响测试）

```
