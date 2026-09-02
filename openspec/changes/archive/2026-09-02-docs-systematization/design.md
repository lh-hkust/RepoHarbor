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

1. 项目名称 + 一句话描述
2. 名称释义（简表，指向 explanation/design-philosophy.md 获取详细领域模型）
3. 核心功能概述（8-10 条，每条一行，指向 tutorials/basic-usage.md 获取详细使用说明）
4. 快速开始链接（指向 tutorials/getting-started.md）
5. 文档导航表（按 Diátaxis 分类，链接到 docs/ 下各文件）
6. 许可证

**理由**：README 是项目的"门面"，应让不同群体在 30 秒内找到入口。当前 537 行的 README 违反了"详略得当"原则。

**备选方案**：
- 保留功能列表在 README 中 — 否决，功能列表已有 30+ 条，继续增长会使 README 持续膨胀
- 将 API 参考保留在 README 中 — 否决，API 参考占 150+ 行，且开发者有专门的 reference/api.md

### D3: 双语策略

**决策**：
- `README.md`（英文）和 `README.zh-CN.md`（中文）都精简为入口文档，互相链接
- `docs/` 下的详细文档以中文为主（与项目配置 `language: zh-CN` 一致）
- API 参考、配置 Schema 等技术文档使用中英混合（表格头英文，说明中文），与当前 README.zh-CN.md 风格一致

**理由**：双语 README 确保国际用户和中文用户都有入口；详细文档以中文为主降低维护成本；技术术语保持英文确保准确性。

### D4: CONTRIBUTING.md 迁移

**决策**：将根目录 `CONTRIBUTING.md` 迁移至 `docs/contributing/contributing.md`，根目录保留一个简短的 `CONTRIBUTING.md` 指向新位置。

**理由**：GitHub 等平台会自动识别根目录 `CONTRIBUTING.md`，但完整内容属于开发者文档体系。保留根目录文件作为指针，既兼容平台惯例，又纳入文档体系。

### D5: 路标分层策略

**决策**：路标从功能角度分层描述：

1. **已完成功能阶段**：从用户视角描述（"你可以镜像仓库、同步 Release、定时调度..."），不暴露技术实现细节
2. **未来规划**：从用户期望角度描述（"智能安全检查、桌面应用、浏览器扩展"），再展开技术实现方向
3. **技术实现细节**（领域模型、crate 结构等）放在 `explanation/architecture.md` 和 `explanation/domain-model.md` 中

**理由**：当前路标混合了功能描述和技术实现细节（如 `Arc<Semaphore>`、`CancellationToken`），普通用户不关心这些。

### D6: 内部文档迁移

**决策**：将 `docs/analysis/`、`docs/plans/`、`docs/sit/`、`docs/test-reports/` 迁移到 `docs/internal/` 子目录。`docs/e2e-test-cases.md` 和 `docs/e2e-manual-test-cases.md` 也移入 `docs/internal/`。

**理由**：这些文档面向项目内部追踪和验收，不应与面向用户的文档混在同一层级。

## Risks / Trade-offs

- **[外部链接失效]** → README 中的内部链接路径变更后，外部引用（如博客、论坛）可能失效。缓解：在旧路径放置重定向说明。实际上当前 README 的内部链接较少，风险可控。
- **[文档同步维护]** → 双语 README 需要同步更新。缓解：详细文档以中文为主，英文 README 仅作入口，变更频率低。
- **[Git 历史断裂]** → 文件移动 + 内容修改在同一 commit 中，`git log --follow` 可能丢失部分历史。缓解：使用 `git mv` 保留移动记录，内容修改在后续 commit 中进行。
- **[CONTRIBUTING.md 兼容性]** → GitHub 平台可能不识别 `docs/contributing/contributing.md`。缓解：根目录保留精简版 `CONTRIBUTING.md` 指向新位置。
