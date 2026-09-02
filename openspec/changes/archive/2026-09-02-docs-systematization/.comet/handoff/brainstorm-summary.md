# Brainstorm Summary

- Change: docs-systematization
- Date: 2026-09-02

## 确认的技术方案

采用方案 A（顺序提取 + 搬移改写 + Diátaxis 导航）：

1. **内容迁移策略**：搬移 + 改写。从 README 提取内容时重新组织语言和结构，使每个文档面向其受众。API 参考和配置 Schema 重组结构；tutorials 和 how-to 指南面向特定受众改写；explanation 文档面向概念理解改写。

2. **README 结构**（~80-100 行）：
   - 项目名称 + 一句话描述
   - 名称释义简表（指向 explanation/design-philosophy.md）
   - 核心功能概述（8-10 条，指向 tutorials/basic-usage.md）
   - 快速开始链接（指向 tutorials/getting-started.md）
   - 文档导航表（按 Diátaxis 分类：Tutorials / How-to / Reference / Explanation + Contributing + Roadmap）
   - 许可证

3. **实施顺序**：
   - Step 1: 创建目录结构 + git mv 内部文档
   - Step 2-5: 按 Diátaxis 分类创建文档（tutorials → how-to → reference → explanation）
   - Step 6: 创建 contributing 文档
   - Step 7: 创建 roadmap 文档
   - Step 8: 精简 README
   - Step 9: 最终验证

4. **导航表格式**：按 Diátaxis 分类分组列出链接，每组下列出该分类的文档。

## 关键取舍与风险

- **[改写质量风险]** → 改写可能引入信息偏差或遗漏。缓解：改写后逐章节对比原 README 确认无信息丢失。
- **[Git 历史断裂]** → 文件移动 + 内容改写。缓解：git mv 保留移动记录，内容改写在移动后的文件中进行。
- **[双语同步]** → 英文 README 和中文 README 需同步精简。缓解：英文 README 仅作入口，变更频率低。
- **[CONTRIBUTING.md 兼容性]** → GitHub 平台识别根目录文件。缓解：根目录保留精简版指向新位置。

## 测试策略

- 逐章节对比原 README 和新文档，确认所有内容已迁移
- 验证 README 中所有内部链接指向正确路径
- 运行 `cargo test` 确认无代码变更影响
- 验证 `docs/` 目录结构符合 Diátaxis 设计

## Spec Patch

无。本次变更为纯文档重构，不涉及 spec 级别需求变更，skip_specs: true。
