## 1. 目录结构创建

- [x] 1.1 创建 `docs/tutorials/`、`docs/how-to/`、`docs/reference/`、`docs/explanation/`、`docs/contributing/`、`docs/roadmap/`、`docs/internal/` 目录，验证目录结构存在
- [x] 1.2 使用 `git mv` 将 `docs/analysis/`、`docs/plans/`、`docs/sit/`、`docs/test-reports/` 迁移到 `docs/internal/`，验证 `git status` 显示 rename 而非 delete+add
- [x] 1.3 使用 `git mv` 将 `docs/e2e-test-cases.md` 和 `docs/e2e-manual-test-cases.md` 迁移到 `docs/internal/`，验证文件在新位置存在

## 2. Tutorials 文档创建（学习导向）

- [x] 2.1 创建 `docs/tutorials/getting-started.md`：从 README 提取"下载与安装"和"系统要求"章节，验证文档包含各平台安装步骤和制品说明
- [x] 2.2 创建 `docs/tutorials/basic-usage.md`：从 README 提取"基本使用"章节（步骤 1-6），验证文档包含创建渡口→添加仓库→同步→镜像模式→Release→设置的完整流程

## 3. How-to 文档创建（任务导向）

- [x] 3.1 创建 `docs/how-to/sync-releases.md`：从 README 提取 Release 相关功能说明，验证文档包含 Release 同步、校验和保护、清理确认流程
- [x] 3.2 创建 `docs/how-to/mirror-mode.md`：从 README 提取镜像模式说明，验证文档包含镜像模式启用方法和安全注意事项
- [x] 3.3 创建 `docs/how-to/configure-scheduler.md`：从 README 提取调度器说明，验证文档包含定时同步配置和渡口级开关说明
- [x] 3.4 创建 `docs/how-to/config-import-export.md`：从 README 提取配置导入导出说明，验证文档包含 v3→v4 迁移和 llm_api_key 排除说明
- [x] 3.5 创建 `docs/how-to/troubleshooting.md`：新建常见问题文档，验证文档包含错误分类表、同步异常说明和排查指引

## 4. Reference 文档创建（参考导向）

- [x] 4.1 创建 `docs/reference/api.md`：从 README 提取"API 参考"章节（全部端点表格、SSE 事件、错误分类、同步异常、并发控制），验证文档包含所有 API 端点表格
- [x] 4.2 创建 `docs/reference/config-schema.md`：从 README 提取"配置 JSON 格式"章节，验证文档包含 v4+ Schema 示例和 v3→v4 迁移说明
- [x] 4.3 创建 `docs/reference/settings.md`：从 README 提取设置项表格和数据位置表，验证文档包含完整设置项表格和各平台数据路径
- [x] 4.4 创建 `docs/reference/errors.md`：从 README 提取错误分类和同步异常说明，验证文档包含错误分类表和异常类型表

## 5. Explanation 文档创建（理解导向）

- [x] 5.1 创建 `docs/explanation/architecture.md`：从 README 提取"技术栈"和"项目结构"章节，验证文档包含技术栈说明和 crate 结构
- [x] 5.2 创建 `docs/explanation/domain-model.md`：从 README 提取"领域模型"章节，验证文档包含 Dock/GitRepository/SyncItem/SyncTask 定义
- [x] 5.3 创建 `docs/explanation/design-philosophy.md`：从 README 提取"为什么叫 RepoHarbor"章节，验证文档包含隐喻表和设计理念说明

## 6. Contributing 文档创建

- [x] 6.1 创建 `docs/contributing/build-from-source.md`：从 README 提取"从源码构建"章节，验证文档包含前置条件、手动构建、开发模式、构建发行包
- [x] 6.2 使用 `git mv` 将 `CONTRIBUTING.md` 迁移到 `docs/contributing/contributing.md`，在根目录创建精简版 `CONTRIBUTING.md` 指向新位置，验证根目录文件包含重定向链接

## 7. Roadmap 文档创建

- [x] 7.1 创建 `docs/roadmap/overview.md`：从 README 提取路标内容，按功能角度重新组织（已完成功能→活跃优化项→未来规划），验证文档不包含技术实现细节（如 `Arc<Semaphore>`）
- [x] 7.2 创建 `docs/roadmap/value-assessment.md`：从 README 提取价值评估体系说明，验证文档包含 5 维度评分说明和指向 `docs/internal/analysis/2026-08-26-value-assessment.md` 的链接
- [x] 7.3 创建 `docs/roadmap/changelog.md`：从 README 提取已完成优化项表格，验证文档包含所有已完成阶段的特性清单

## 8. README 精简

- [x] 8.1 重写 `README.md`（英文版）：精简为 ~80-100 行，只保留项目简介、名称释义简表、核心功能概述（8-10 条）、快速开始链接、文档导航表（按 Diátaxis 分类）、许可证，验证行数 ≤100 且包含指向 docs/ 下各文件的链接
- [x] 8.2 重写 `README.zh-CN.md`（中文版）：与英文版对应，验证行数 ≤100 且包含指向 docs/ 下各文件的链接
- [x] 8.3 验证 README 中的所有内部链接指向正确的文件路径

## 9. 最终验证

- [x] 9.1 验证 `docs/` 目录结构符合 design.md 中的 Diátaxis 设计，所有文件在正确位置
- [x] 9.2 验证原 README 中的所有内容都已迁移到对应文档中，无信息丢失（对比检查关键章节）
- [x] 9.3 验证根目录 `CONTRIBUTING.md` 包含指向 `docs/contributing/contributing.md` 的链接
- [x] 9.4 运行 `cargo test` 确认无代码变更导致的测试失败（纯文档变更不应影响测试）

## 10. 验证修复 — 补充信息丢失

- [x] 10.1 创建 `docs/how-to/edit-dock.md`：渡口编辑与文件迁移操作指南，包含预览、执行、安全机制
- [x] 10.2 创建 `docs/how-to/move-sync-item.md`：同步项移动操作指南，包含仅移动配置和移动文件两种模式
- [x] 10.3 创建 `docs/how-to/advanced-sync-options.md`：Glob 排除规则、本地路径覆盖、逐项代理配置
- [x] 10.4 更新 `docs/tutorials/basic-usage.md`：添加 UI 功能章节（设置向导、拖拽仓库、任务历史、日志清理、交互区域管理）
- [x] 10.5 更新 `README.md` 和 `README.zh-CN.md`：添加新 how-to 指南链接
