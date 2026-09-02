---
archived-with: 2026-09-02-docs-systematization
status: final
---
# 文档体系化重构实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 将 537 行单体 README 重构为基于 Diátaxis 框架的体系化文档系统

**Architecture:** 从 README.md / README.zh-CN.md 提取内容，按 Diátaxis 四象限（Tutorials / How-to / Reference / Explanation）+ Contributing + Roadmap + Internal 重新组织为独立文档。使用 `git mv` 保留内部文档的 Git 历史。README 精简为 ~80-100 行入口文档。

**Tech Stack:** Markdown 文档、Git（`git mv` 保留历史）、Diátaxis 文档框架

**Base ref:** `18c4c697739cfa2aa18b5ecfec215b121a05e241`

## Global Constraints

- 产物语言：`zh-CN`（`docs/` 下详细文档以中文为主，技术术语保留英文）
- `README.md`（英文）和 `README.zh-CN.md`（中文）都精简为入口文档
- 使用 `git mv` 迁移文件以保留 Git 历史
- 内容迁移策略：搬移 + 改写（不是原样搬移）
- `docs/superpowers/` 和 `docs/integration-tests/` 目录不变
- 纯文档变更，不应影响 `cargo test`

---

## 文件结构总览

### 新建文件

| 文件路径 | 职责 | 源内容 |
|---------|------|--------|
| `docs/tutorials/getting-started.md` | 安装与首次使用教程 | README.md L76-108（Download and Install） |
| `docs/tutorials/basic-usage.md` | 基本使用流程教程 | README.md L109-143（Basic Usage Step 1-6） |
| `docs/how-to/sync-releases.md` | Release 同步操作指南 | README.md L132-134 + L362-369 |
| `docs/how-to/mirror-mode.md` | 镜像模式配置指南 | README.md L128-130 + L66-70 |
| `docs/how-to/configure-scheduler.md` | 定时调度配置指南 | README.md L56（scheduler feature） |
| `docs/how-to/config-import-export.md` | 配置导入导出指南 | README.md L172-176 + L371-377 |
| `docs/how-to/troubleshooting.md` | 常见问题与故障排查 | README.md L409-431（Error Categories + Sync Exceptions） |
| `docs/reference/api.md` | 完整 REST API 参考 | README.md L288-407（全部 API 端点表格） |
| `docs/reference/config-schema.md` | 配置 JSON Schema | README.md L434-490（Config JSON Schema） |
| `docs/reference/settings.md` | 设置项与数据路径 | README.md L146-171（Settings + Data Locations） |
| `docs/reference/errors.md` | 错误分类与同步异常 | README.md L409-431（Error Categories + Sync Exceptions） |
| `docs/explanation/architecture.md` | 技术栈与项目结构 | README.md L268-286（Tech Stack + Project Layout） |
| `docs/explanation/domain-model.md` | 领域模型定义 | README.md L24-32（Domain Model） |
| `docs/explanation/design-philosophy.md` | 名称释义与设计理念 | README.md L9-21（Why RepoHarbor） |
| `docs/contributing/build-from-source.md` | 从源码构建指南 | README.md L182-265（Build from Source） |
| `docs/roadmap/overview.md` | 功能路标总览 | README.md L492-534（Roadmap） |
| `docs/roadmap/value-assessment.md` | 价值评估体系 | README.md L493-496 |
| `docs/roadmap/changelog.md` | 已完成优化项清单 | README.md L498-525 |

### 迁移文件（`git mv`）

| 源路径 | 目标路径 |
|--------|---------|
| `docs/analysis/` | `docs/internal/analysis/` |
| `docs/plans/` | `docs/internal/plans/` |
| `docs/sit/` | `docs/internal/sit/` |
| `docs/test-reports/` | `docs/internal/test-reports/` |
| `docs/e2e-test-cases.md` | `docs/internal/e2e-test-cases.md` |
| `docs/e2e-manual-test-cases.md` | `docs/internal/e2e-manual-test-cases.md` |
| `docs/test-report-20260820.md` | `docs/internal/test-report-20260820.md` |
| `CONTRIBUTING.md` | `docs/contributing/contributing.md` |

### 重写文件

| 文件路径 | 变更 |
|---------|------|
| `README.md` | 从 537 行精简为 ~80-100 行入口文档 |
| `README.zh-CN.md` | 从 533 行精简为 ~80-100 行入口文档 |
| `CONTRIBUTING.md` | 替换为精简版指针文件，指向 `docs/contributing/contributing.md` |

---

### Task 1: 目录结构创建与内部文档迁移

**Files:**
- Create: `docs/tutorials/`, `docs/how-to/`, `docs/reference/`, `docs/explanation/`, `docs/contributing/`, `docs/roadmap/`, `docs/internal/`
- Move: `docs/analysis/` → `docs/internal/analysis/`, `docs/plans/` → `docs/internal/plans/`, `docs/sit/` → `docs/internal/sit/`, `docs/test-reports/` → `docs/internal/test-reports/`
- Move: `docs/e2e-test-cases.md` → `docs/internal/e2e-test-cases.md`, `docs/e2e-manual-test-cases.md` → `docs/internal/e2e-manual-test-cases.md`, `docs/test-report-20260820.md` → `docs/internal/test-report-20260820.md`

**Interfaces:**
- Produces: 空目录结构，后续 Task 2-7 在此结构中创建文档

- [x] **Step 1: 创建 Diátaxis 目录结构**

```bash
mkdir -p docs/tutorials docs/how-to docs/reference docs/explanation docs/contributing docs/roadmap docs/internal
```

验证：`ls docs/` 显示 `tutorials how-to reference explanation contributing roadmap internal superpowers integration-tests`

- [x] **Step 2: 使用 git mv 迁移内部文档目录**

```bash
git mv docs/analysis docs/internal/analysis
git mv docs/plans docs/internal/plans
git mv docs/sit docs/internal/sit
git mv docs/test-reports docs/internal/test-reports
```

验证：`git status` 显示 4 个 rename 而非 delete+add

- [x] **Step 3: 使用 git mv 迁移散落的测试文档**

```bash
git mv docs/e2e-test-cases.md docs/internal/e2e-test-cases.md
git mv docs/e2e-manual-test-cases.md docs/internal/e2e-manual-test-cases.md
git mv docs/test-report-20260820.md docs/internal/test-report-20260820.md
```

验证：`ls docs/internal/` 显示 `analysis e2e-manual-test-cases.md e2e-test-cases.md plans sit test-report-20260820.md test-reports`

- [x] **Step 4: 验证 docs/superpowers/ 和 docs/integration-tests/ 未被移动**

```bash
ls docs/superpowers/
ls docs/integration-tests/
```

验证：两个目录仍在原位置，内容完整

- [x] **Step 5: 提交**

```bash
git add docs/
git commit -m "docs: create Diátaxis directory structure and migrate internal docs"
```

---

### Task 2: Tutorials 文档创建（学习导向）

**Files:**
- Create: `docs/tutorials/getting-started.md`
- Create: `docs/tutorials/basic-usage.md`

**Interfaces:**
- Consumes: README.md L76-108（Download and Install）、README.md L109-143（Basic Usage）
- Produces: 两个教程文档，README 精简后指向这些文件

- [x] **Step 1: 创建 docs/tutorials/getting-started.md**

从 README.md L76-108 提取"Download and Install"章节，改写为引导式教程。文档结构：

```markdown
# 快速开始

## 系统要求

| 要求 | 详情 |
|------|------|
| **操作系统** | Windows 10+（64 位）、Linux（x64/arm64）、或 macOS（x64/arm64） |
| **Git** | 必须已安装并在 `PATH` 中可用 |
| **网络** | 能访问 `github.com` |
| **磁盘** | 应用约 20MB + 镜像仓库所需空间 |

## 下载安装

### Windows

三种制品选择：
- `repoharbor-v0.2.0-windows-x64-setup.exe` — 安装向导，含快捷方式、协议关联、开机自启动
- `repoharbor-v0.2.0-windows-x64-portable.exe` — 单文件可执行，双击即用
- `repoharbor-v0.2.0-windows-x64-portable.zip` — ZIP 压缩包，含启动脚本

**安装版：** 运行 setup.exe 按向导安装。
**便携版：** 解压 ZIP 运行 `start.bat`，或直接运行便携版 `.exe`。

### Linux

两种制品选择：
- `repoharbor-v0.2.0-linux-x64.tar.gz` — 压缩包，含二进制、启动脚本和 .desktop 桌面文件
- `repoharbor-v0.2.0-linux-x64-portable.zip` — ZIP 压缩包，含二进制和启动脚本

解压后运行 `./start.sh`。

## 启动

在浏览器中打开 `http://localhost:8080`。

## 私有仓库配置

确保本机 Git 已能认证（SSH 密钥或凭据助手）。RepoHarbor 不存储任何 token。

## 下一步

- [基本使用](basic-usage.md) — 学习创建渡口、添加仓库、同步的完整流程
```

验证：文档包含系统要求表、Windows/Linux 安装步骤、私有仓库说明

- [x] **Step 2: 创建 docs/tutorials/basic-usage.md**

从 README.md L109-143 提取"Basic Usage"章节（Step 1-6），改写为引导式学习路径。文档结构：

```markdown
# 基本使用

本教程带你完成从创建渡口到同步仓库的完整流程。

## 第 1 步：创建渡口

在工具栏点击 **+ 渡口**。输入名称、根路径（如 `D:\mirrors`）和命名策略（默认：`{owner}/{repo}`）。

命名策略决定渡口根路径下的子文件夹结构。

## 第 2 步：添加仓库

在左栏选择一个渡口，然后点击 **+ 仓库**。粘贴 GitHub URL（如 `https://github.com/octocat/Hello-World`）。

仓库会被解析（owner/repo）并添加到所选渡口。默认同步项会自动创建。

## 第 3 步：同步

在中栏选择一个仓库，在右侧面板查看其同步项。点击 **立即同步** 触发同步：

1. RepoHarbor 获取源（git clone/pull 到缓存）。
2. 比较源和目标文件树。
3. 如无异常，自动执行同步。
4. 如检测到异常（批量删除、协议变更），同步暂停并弹出通知。

## 第 4 步：镜像模式（可选）

通过 API 更新同步项（`PATCH /api/sync-items/:id` 设置 `mirror: true`）启用镜像模式。

镜像模式下，来源中已不存在的文件会从目标**删除**。

> ⚠️ 镜像模式会删除目标中来源不存在的文件，请谨慎使用。

## 第 5 步：GitHub Releases（可选）

创建 Release 类型同步项（`POST /api/sync-items` 设置 `item_type: "release"`）下载 GitHub Release 制品。

通过 API 配置制品过滤（`PATCH /api/sync-items/:id` 设置 `release_filter`）。

详见 [Release 同步指南](../how-to/sync-releases.md)。

## 第 6 步：设置

点击工具栏的 **设置** 打开四标签页设置页：

- **程序：** 默认代理、缓存 TTL、暂停超时、git 可执行程序路径。
- **渡口：** 创建、编辑和删除渡口。
- **外观：** 主题、界面语言、字体大小。
- **高级：** LLM 配置、导入导出。

详见 [设置参考](../reference/settings.md)。
```

验证：文档包含 Step 1-6 完整流程，包含指向 how-to 和 reference 的交叉链接

- [x] **Step 3: 提交**

```bash
git add docs/tutorials/
git commit -m "docs: add tutorial documents (getting-started, basic-usage)"
```

---

### Task 3: How-to 文档创建（任务导向）

**Files:**
- Create: `docs/how-to/sync-releases.md`, `docs/how-to/mirror-mode.md`, `docs/how-to/configure-scheduler.md`, `docs/how-to/config-import-export.md`, `docs/how-to/troubleshooting.md`

**Interfaces:**
- Consumes: README.md L128-134（Mirror Mode + Releases）、L56（scheduler）、L172-176（Config Import/Export）、L409-431（Errors + Exceptions）
- Produces: 5 个任务导向操作指南

- [x] **Step 1: 创建 docs/how-to/sync-releases.md**

从 README.md L132-134（Step 5）+ L362-369（GitHub Releases API）提取，改写为任务导向操作指南。文档结构：

```markdown
# 同步 GitHub Releases

本指南介绍如何下载和管理 GitHub Release 制品。

## 创建 Release 同步项

通过 API 创建：
\`\`\`bash
curl -X POST http://localhost:8080/api/sync-items \
  -H "Content-Type: application/json" \
  -d '{"repo_id": "...", "dock_id": "...", "item_type": "release"}'
\`\`\`

## 配置制品过滤

通过 API 更新 `release_filter`，支持：
- **平台过滤：** win / linux / macos
- **格式过滤：** exe / msi / dmg / zip / tar.gz / rpm / deb
- **版本保留：** 控制保留的版本数量

\`\`\`bash
curl -X PATCH http://localhost:8080/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"release_filter": {"platforms": ["win"], "formats": ["exe", "msi"]}}'
\`\`\`

## 校验和保护

Release 资产启用 SHA256 校验和验证：
- 检测同步间的文件内容变化
- 不匹配时弹出决策模态框（覆盖 / 保留本地 / 跳过）
- `scheduled_checksum_action` 设置项控制定时同步的默认行为（默认 `skip_mismatched`）

## 清理确认

两阶段同步流程（预览 → 确认 → 执行）：
- 文件级 diff 显示待下载、待删除、未变更文件
- 删除 >50 个文件或 >1GB 需二次确认
- `.repoharbor-manifest.json` 排除删除

## 相关 API

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/releases/list?owner=...&repo=...` | 列出最近 Release |
| `POST` | `/api/releases/preview` | 预览 Release 同步变更 |
| `POST` | `/api/releases/sync` | 执行 Release 同步 |
| `POST` | `/api/releases/classify` | 按平台/架构分类资产 |
```

验证：文档包含 Release 创建、过滤配置、校验和保护、清理确认、相关 API 表

- [x] **Step 2: 创建 docs/how-to/mirror-mode.md**

从 README.md L128-130（Step 4）+ L66-70（Safety）提取。文档结构：

```markdown
# 镜像模式

镜像模式使目标目录成为源的精确副本——源中不存在的文件会被删除。

## 启用镜像模式

通过 API 更新同步项：
\`\`\`bash
curl -X PATCH http://localhost:8080/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"mirror": true}'
\`\`\`

## 安全机制

- 每次同步前逐文件预览，确认后才写入
- `.git`、`.DS_Store`、`node_modules` 永远不被同步修改
- 删除渡口只移除配置，可选删除托管文件
- RepoHarbor 永不删除无关的本地文件

## 关闭镜像模式

设置 `mirror: false` 即可。关闭后本地额外文件会被保留。

## 注意事项

> ⚠️ 镜像模式会删除目标中来源不存在的文件。首次启用时请仔细检查预览中的删除列表。
```

验证：文档包含启用方法、安全机制、关闭方法、注意事项

- [x] **Step 3: 创建 docs/how-to/configure-scheduler.md**

从 README.md L56（scheduler feature）提取并扩展。文档结构：

```markdown
# 配置定时调度

后台调度器自动按设定的频率同步仓库。

## 全局开关

通过 API 或设置页控制：
\`\`\`bash
# 查看调度器状态
curl http://localhost:8080/api/scheduler/status

# 开启/关闭
curl -X POST http://localhost:8080/api/scheduler/toggle \
  -H "Content-Type: application/json" \
  -d '{"enabled": true}'
\`\`\`

## 逐项频率

为每个同步项设置同步频率：
- 支持格式：`1d`、`12h`、`30m`、`1h30m`
- 最小间隔 1 分钟
- 轮询周期 60 秒

\`\`\`bash
curl -X PATCH http://localhost:8080/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"sync_frequency": "1h30m"}'
\`\`\`

## 渡口级开关

每个渡口可独立暂停所有定时同步：
\`\`\`bash
curl -X PATCH http://localhost:8080/api/docks/:id \
  -H "Content-Type: application/json" \
  -d '{"scheduler_enabled": false}'
\`\`\`

关闭渡口调度器会取消该渡口下正在运行的同步任务。

## 设置项

| 设置项 | 默认值 | 说明 |
|--------|--------|------|
| `scheduler_enabled` | `true` | 全局调度器开关 |
| 渡口 `scheduler_enabled` | `true` | 渡口级开关 |
| 同步项 `sync_frequency` | `null` | 逐项频率（null 表示不自动同步） |
```

验证：文档包含全局开关、逐项频率、渡口级开关、设置项表

- [x] **Step 4: 创建 docs/how-to/config-import-export.md**

从 README.md L172-176 + L371-377 提取。文档结构：

```markdown
# 配置导入导出

## 导出配置

\`\`\`bash
curl http://localhost:8080/api/config/export -o config.json
\`\`\`

或在设置页点击 **导出配置**。

> 🔒 `llm_api_key` 始终被排除在导出之外，确保安全。

## 导入配置

\`\`\`bash
curl -X POST http://localhost:8080/api/config/import \
  -H "Content-Type: application/json" \
  -d '{"json": "..."}'
\`\`\`

或在设置页点击 **导入配置**，粘贴 JSON。

## v3 → v4 迁移

v3 配置会自动迁移到 v4+：
- `rootId` / `folderGroup` / `destinationName` 映射到渡口
- `llm.apiKey` 始终被丢弃
- Release 项导出干净（无 `branch` / `source_path`）

## 配置格式

详见 [配置 Schema 参考](../reference/config-schema.md)。
```

验证：文档包含导出、导入、v3→v4 迁移说明、指向 config-schema 的链接

- [x] **Step 5: 创建 docs/how-to/troubleshooting.md**

从 README.md L409-431 提取并扩展为故障排查指南。文档结构：

```markdown
# 常见问题与故障排查

## 错误分类

| 分类 | HTTP 状态码 | 说明 | 排查方向 |
|------|------------|------|---------|
| `validation` | 400 | 输入或路径无效 | 检查请求参数和路径格式 |
| `not_found` | 404 | 资源未找到 | 确认 ID 是否正确 |
| `conflict` | 409 | 冲突 | 等待正在进行的同步完成 |
| `network` | 502 | Git 网络错误 | 检查网络连接和代理设置 |
| `auth` | 401 | 认证失败 | 检查 Git 凭据（SSH 密钥或 token） |
| `git_error` | 502 | Git 操作失败 | 查看 `cargo run` 终端输出 |
| `api_rate_limit` | 429 | GitHub API 限流 | 等待限制重置或使用 token |
| `database` | 500 | 数据库错误 | 检查磁盘空间和数据库文件 |

## 同步异常

同步过程中可能检测到以下异常：

| 类型 | 说明 | 处理方式 |
|------|------|---------|
| `MassDeletion` | 删除比例超过 50% | 查看删除列表，确认后强制同步或跳过 |
| `LicenseTypeChange` | LICENSE 文件类型变更 | 确认协议变更是否符合预期 |
| `SourceUnavailable` | 源仓库不可达 | 检查网络和仓库是否存在 |

## 常见问题

### 同步提示 "正在同步中" (409)

同一同步项不能并发同步。等待当前任务完成或通过 `POST /api/tasks/:id/cancel` 取消。

### 私有仓库无法同步

确保本机 Git 已能认证（SSH 密钥或凭据助手）。RepoHarbor 不存储 token。

### 调度器不工作

1. 检查 `scheduler_enabled` 是否为 `true`
2. 检查渡口级 `scheduler_enabled`
3. 检查同步项的 `sync_frequency` 是否已设置

### Release 资产校验和不匹配

选择处理方式：
- `overwrite` — 覆盖本地文件
- `keep_existing` — 保留本地文件
- `skip_mismatched` — 跳过不匹配的文件（默认）
```

验证：文档包含错误分类表（含排查方向）、同步异常表（含处理方式）、常见问题 FAQ

- [x] **Step 6: 提交**

```bash
git add docs/how-to/
git commit -m "docs: add how-to guides (sync-releases, mirror-mode, scheduler, config, troubleshooting)"
```

---

### Task 4: Reference 文档创建（参考导向）

**Files:**
- Create: `docs/reference/api.md`, `docs/reference/config-schema.md`, `docs/reference/settings.md`, `docs/reference/errors.md`

**Interfaces:**
- Consumes: README.md L288-407（API Reference）、L434-490（Config Schema）、L146-171（Settings）、L409-431（Errors）
- Produces: 4 个参考文档

- [x] **Step 1: 创建 docs/reference/api.md**

从 README.md L288-407 提取全部 API 端点表格，重组为完整参考文档。文档结构：

```markdown
# API 参考

所有端点前缀为 `/api`。响应为 JSON。错误返回 `{ "error": "...", "category": "..." }` 及对应的 HTTP 状态码。

## 渡口 (Docks)

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/docks` | 列出所有渡口 |
| `POST` | `/api/docks` | 创建渡口 |
| `GET` | `/api/docks/:id` | 获取渡口详情 |
| `PATCH` | `/api/docks/:id` | 更新渡口 |
| `POST` | `/api/docks/:id/edit-preview` | 预览渡口编辑变更 |
| `DELETE` | `/api/docks/:id` | 删除渡口 |
| `POST` | `/api/docks/:id/repositories` | 添加仓库到渡口 |
| `DELETE` | `/api/docks/:id/repositories/:repo_id` | 从渡口移除仓库 |

## 仓库 (Repositories)

[完整表格，同 README L306-312]

## 同步项 (Sync Items)

[完整表格，同 README L316-324]

## 同步任务 (Sync Tasks)

[完整表格，同 README L328-333]

## 调度器 (Scheduler)

[完整表格，同 README L337-341]

## 同步操作（异步）

[完整表格，同 README L346-352]
- SSE 事件类型说明
- 并发控制说明
- 409 冲突说明

## GitHub Releases

[完整表格，同 README L364-369]

## 配置 (Configuration)

[完整表格，同 README L373-377]

## 设置 (Settings)

[完整表格，同 README L381-384]

## 文件系统 (Filesystem)

[完整表格，同 README L388-393]

## 旧版 API（向后兼容）

[完整表格，同 README L397-407]
```

验证：文档包含所有 API 端点表格（渡口、仓库、同步项、同步任务、调度器、同步操作、Releases、配置、设置、文件系统、旧版 API），SSE 事件类型说明，并发控制说明

- [x] **Step 2: 创建 docs/reference/config-schema.md**

从 README.md L434-490 提取配置 JSON Schema。文档结构：

```markdown
# 配置 JSON Schema (v4+)

## 完整 Schema 示例

[完整 JSON 代码块，同 README L436-488]

## 字段说明

| 字段 | 类型 | 说明 |
|------|------|------|
| `schemaVersion` | number | Schema 版本，当前为 4 |
| `settings.defaultProxy` | string \| null | Git 操作的 HTTP 代理 |
| `settings.cacheTtlDays` | number | 缓存保留天数 |
| `settings.pauseTimeoutHours` | number | 暂停同步自动过期的小时数 |
| `settings.gitPath` | string \| null | 自定义 git 路径 |
| `settings.theme` | string | `light` 或 `dark` |
| `settings.language` | string | `en` 或 `zh` |
| `settings.fontSize` | string | `small` / `medium` / `large` |
| `docks[].id` | string | 渡口 ID |
| `docks[].name` | string | 渡口名称 |
| `docks[].rootPath` | string | 根路径 |
| `docks[].namingStrategy` | string | 命名策略 |
| `docks[].defaultProxy` | string \| null | 渡口级代理 |
| `docks[].defaultSyncFrequency` | string \| null | 默认同步频率 |
| `repositories[].id` | string | 仓库 ID |
| `repositories[].url` | string | GitHub URL |
| `repositories[].owner` | string | 仓库 owner |
| `repositories[].repo` | string | 仓库名 |
| `syncItems[].repoId` | string | 关联仓库 ID |
| `syncItems[].dockId` | string | 关联渡口 ID |
| `syncItems[].itemType` | string | `repo` 或 `release` |
| `syncItems[].branch` | string | 分支 |
| `syncItems[].mirror` | boolean | 镜像模式 |
| `syncItems[].proxy` | string \| null | 逐项代理 |
| `syncItems[].excludePatterns` | string[] | 排除规则 |
| `syncItems[].releaseFilter` | object \| null | 制品过滤 |
| `syncItems[].localPathOverride` | string \| null | 本地路径覆盖 |
| `syncItems[].syncFrequency` | string \| null | 同步频率 |
| `llm.model` | string | LLM 模型标识 |

## v3 → v4 迁移

v3 配置会自动迁移：
- `rootId` / `folderGroup` / `destinationName` 通过 root_directories → docks 迁移映射到渡口
- `llm.apiKey` 始终被丢弃
- Release 项导出干净（无 `branch` / `source_path`）
```

验证：文档包含完整 JSON 示例、字段说明表、v3→v4 迁移说明

- [x] **Step 3: 创建 docs/reference/settings.md**

从 README.md L146-171 提取设置项表格和数据位置表。文档结构：

```markdown
# 设置项参考

## 设置项

| 设置项 | 默认值 | 说明 |
|--------|--------|------|
| `default_proxy` | 无 | Git 操作的 HTTP 代理（如 `http://127.0.0.1:7890`） |
| `cache_ttl_days` | 7 | 缓存保留天数 |
| `pause_timeout_hours` | 24 | 暂停同步自动过期的小时数 |
| `git_path` | 无 | 自定义 git 可执行程序路径（不设则用 `PATH`） |
| `theme` | 跟随系统 | `light` 或 `dark` |
| `language` | en | 界面语言：`en` 或 `zh` |
| `font_size` | medium | `small` / `medium` / `large` |
| `scheduler_enabled` | true | 是否启用同步调度器 |
| `log_retention_days` | 30 | 自动删除超过此天数的同步任务记录 |
| `log_retention_count` | 1000 | 最多保留的同步任务记录数 |
| `llm_api_key` | 无 | LLM 安全检查的 API 密钥（永不导出） |
| `llm_model` | 无 | LLM 模型标识 |
| `scheduled_checksum_action` | skip_mismatched | 定时调度 Release 同步的默认校验和不匹配处理策略 |

## 数据位置

| 平台 | 数据库 | 缓存 |
|------|--------|------|
| **Windows** | `%APPDATA%\repoharbor\repoharbor.db` | `%APPDATA%\repoharbor\cache\` |
| **macOS** | `~/Library/Application Support/repoharbor/repoharbor.db` | `~/Library/Application Support/repoharbor/cache/` |
| **Linux** | `~/.local/share/repoharbor/repoharbor.db` | `~/.local/share/repoharbor/cache/` |

## 设置 API

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/settings` | 获取所有设置 |
| `PUT` | `/api/settings` | 更新设置 |
```

验证：文档包含完整设置项表（13 项）、数据位置表（3 平台）、设置 API 表

- [x] **Step 4: 创建 docs/reference/errors.md**

从 README.md L409-431 提取错误分类和同步异常。文档结构：

```markdown
# 错误分类与同步异常

## 错误分类

| 分类 | HTTP 状态码 | 说明 |
|------|------------|------|
| `validation` | 400 | 输入或路径无效 |
| `not_found` | 404 | 资源未找到 |
| `conflict` | 409 | 冲突（如重复目标、正在同步） |
| `network` | 502 | Git 网络错误 |
| `auth` | 401 | 认证失败 |
| `git_error` | 502 | Git 操作失败 |
| `api_rate_limit` | 429 | GitHub API 限流 |
| `database` | 500 | 数据库错误 |

## 同步异常

当 `detect_exceptions` 发现问题时，预览响应包含 `exceptions` 数组：

| 类型 | 说明 |
|------|------|
| `MassDeletion` | 删除比例超过总文件数的 50% |
| `LicenseTypeChange` | LICENSE 文件类型变更（Warning 或 Critical 严重级别） |
| `SourceUnavailable` | 源仓库不可达 |

如果存在异常，预览任务以异常详情完成，通过 `task_completed` SSE 事件推送。用户可查看后决定是否继续执行。

## 409 冲突场景

- 对正在同步的项再次发起同步：`{ "error": "正在同步中", "category": "conflict" }`
- 渡口迁移进行中发起同步：`{ "error": "Dock migration in progress", "category": "conflict" }`
```

验证：文档包含错误分类表（8 类）、同步异常表（3 类）、409 冲突场景说明

- [x] **Step 5: 提交**

```bash
git add docs/reference/
git commit -m "docs: add reference documents (api, config-schema, settings, errors)"
```

---

### Task 5: Explanation 文档创建（理解导向）

**Files:**
- Create: `docs/explanation/architecture.md`, `docs/explanation/domain-model.md`, `docs/explanation/design-philosophy.md`

**Interfaces:**
- Consumes: README.md L268-286（Tech Stack + Project Layout）、L24-32（Domain Model）、L9-21（Why RepoHarbor）
- Produces: 3 个理解导向文档

- [x] **Step 1: 创建 docs/explanation/architecture.md**

从 README.md L268-286 提取技术栈和项目结构。文档结构：

```markdown
# 技术架构

## 技术栈

- **后端：** Rust（Axum Web 服务器，SQLite via sqlx，系统 git CLI）
- **前端：** React 18、TypeScript、Vite
- **架构：** 3-crate Cargo 工作空间（`core` / `server` / `desktop`）+ 共享前端
- **内存：** 目标 15-25MB RSS
- **平台：** Windows、Linux、macOS

## 项目结构

\`\`\`
crates/
  core/       同步引擎、git 操作、配置、数据库、调度、日志
  server/     Axum HTTP 服务器、内嵌前端、API 路由
  desktop/    Tauri 2 封装（Phase 5）
frontend/     React 界面（server 和 desktop 共用）
scripts/     发行包构建脚本
docs/         文档
\`\`\`

## 设计原则

### 低内存优先

目标 15-25MB RSS。使用系统 `git` 而非内嵌 Git 库，避免额外内存开销。

### 无凭据存储

直接使用操作系统的 `git` 和已有登录状态，不保存任何账号或 token。

### 预览后确认

所有同步操作遵循"预览 → 确认 → 执行"流程，防止意外数据丢失。
```

验证：文档包含技术栈、项目结构、设计原则

- [x] **Step 2: 创建 docs/explanation/domain-model.md**

从 README.md L24-32 提取领域模型定义。文档结构：

```markdown
# 领域模型

RepoHarbor 使用基于**渡口**的领域模型（v2 重设计）。

## 核心实体

### Dock（渡口）

一个本地港湾，拥有根路径和命名策略。仓库被组织到各个渡口中。

- **根路径：** 渡口的本地存储根目录
- **命名策略：** 决定仓库子文件夹结构（如 `{owner}/{repo}`、`{type}/{owner}/{repo}`）

### GitRepository

一个解析后的 GitHub 仓库（owner/repo），可跨多个渡口共享。

- 通过 URL 添加，自动解析 owner/repo
- 仓库去重，可属于多个渡口

### SyncItem

同步配置，将仓库链接到渡口，包含：

- **分支：** 同步的 Git 分支
- **镜像模式：** 是否删除目标中来源不存在的文件
- **代理：** 逐项 HTTP 代理
- **排除规则：** Glob 模式排除
- **制品过滤：** Release 平台/格式/版本过滤
- **本地路径覆盖：** 自定义目标路径
- **同步频率：** 定时调度频率

### SyncTask

每次同步操作的运行记录，包含：

- 文件数（新增/更新/删除）
- 状态（success / failed / cancelled）
- 故障分类
- 开始/结束时间
- `dock_snapshot`（渡口编辑迁移时的历史快照）

## 实体关系

\`\`\`
Dock 1───* SyncItem *───1 GitRepository
  │              │
  │              └──* SyncTask
  └── scheduler_enabled
\`\`\`

一个渡口包含多个同步项，一个仓库可被多个渡口引用。每个同步项产生多个同步任务记录。
```

验证：文档包含 4 个核心实体定义、实体关系图

- [x] **Step 3: 创建 docs/explanation/design-philosophy.md**

从 README.md L9-21 提取名称释义和隐喻表。文档结构：

```markdown
# 设计理念

## 为什么叫 RepoHarbor？

GitHub 是仓库的海洋，RepoHarbor 是你本地的港湾。

## 隐喻体系

| 隐喻 | 功能 |
|------|------|
| **港湾** (Harbor) | 本地存储——仓库从 GitHub 海洋远航而来，停靠在你的港湾 |
| **渡口** (Docks) | 分组级港湾——每个渡口有独立的根路径和命名策略 |
| **验货** (Cargo inspection) | 鐢览确认——每次同步前逐文件展示变更，确认后才写入 |
| **港口日志** (Harbor log) | 运行日志——每次同步操作都记录状态、文件数和故障分类 |
| **海关查验** (Customs check) | LLM 智能代理——可选的同步前分析，检测批量删除、协议变更、可疑制品 |
| **潮汐** (Tides) | 调度——仓库按你设定的节奏同步，如潮汐按时到来 |

## 设计原则

1. **安全优先：** 所有同步操作预览后确认，镜像模式有保护机制
2. **无凭据：** 使用系统已有 Git 认证，不存储任何 token
3. **低资源：** 目标 15-25MB 内存，适合长期后台运行
4. **跨平台：** Windows、Linux、macOS 全平台支持
```

验证：文档包含名称释义、隐喻表（6 行）、设计原则

- [x] **Step 4: 提交**

```bash
git add docs/explanation/
git commit -m "docs: add explanation documents (architecture, domain-model, design-philosophy)"
```

---

### Task 6: Contributing 文档创建

**Files:**
- Create: `docs/contributing/build-from-source.md`
- Move: `CONTRIBUTING.md` → `docs/contributing/contributing.md`
- Create: `CONTRIBUTING.md`（精简版指针文件）

**Interfaces:**
- Consumes: README.md L182-265（Build from Source）、根目录 `CONTRIBUTING.md`（418 行）
- Produces: 构建指南、迁移后的贡献规范、根目录指针文件

- [x] **Step 1: 创建 docs/contributing/build-from-source.md**

从 README.md L182-265 提取"Build from Source"章节。文档结构：

```markdown
# 从源码构建

## 前置条件

- **Rust** 1.75+（含 `cargo`）
- **Node.js** 18+（含 `npm`）
- **Git** — 已安装并在 `PATH` 中

## 手动构建

\`\`\`bash
# 1. 构建前端（输出到 frontend/dist/）
cd frontend
npm install
npm run build
cd ..

# 2. 构建服务器（通过 rust-embed 内嵌前端）
cargo build --release -p repoharbor-server

# 3. 运行服务器（默认端口 8080）
cargo run --release -p repoharbor-server

# 或指定自定义端口：
cargo run --release -p repoharbor-server -- --port 3000
\`\`\`

## 构建发行包

\`\`\`bash
# Windows (PowerShell) — 产出 3 个制品
.\scripts\build-release.ps1

# Linux (Bash) — 产出 2 个制品
chmod +x scripts/build-release.sh
./scripts/build-release.sh

# 自定义版本号和端口
.\scripts\build-release.ps1 -Version "0.2.0" -Port 3000
./scripts/build-release.sh --version 0.2.0 --port 3000

# 跳过 Inno Setup 安装向导（Windows）
.\scripts\build-release.ps1 -SkipInstaller
\`\`\`

制品输出到 `dist/` 目录，命名规范：`repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}`

### Windows 前置条件

- [Inno Setup 6](https://jrsoftware.org/isdl.php) — 生成 `setup.exe` 所需（可选）

### Linux 前置条件

- `zip` 命令或 Python 3（两者之一即可）

## 开发模式

\`\`\`bash
# 终端 1：启动 Rust API 服务器
cargo run -p repoharbor-server

# 终端 2：启动 Vite 开发服务器（API 请求代理到 :8080）
cd frontend
npm run dev
\`\`\`

打开 Vite 开发地址（通常为 `http://localhost:5173`）即可实时编辑界面。

## 运行测试

\`\`\`bash
# 所有 Rust 单元测试
cargo test

# 前端类型检查
cd frontend && npx tsc --noEmit
\`\`\`

## 贡献规范

详见 [贡献者指南](contributing.md)。
```

验证：文档包含前置条件、手动构建、发行包构建、开发模式、运行测试、指向贡献者指南的链接

- [x] **Step 2: 使用 git mv 迁移 CONTRIBUTING.md**

```bash
git mv CONTRIBUTING.md docs/contributing/contributing.md
```

验证：`git status` 显示 rename，`docs/contributing/contributing.md` 存在且内容完整

- [x] **Step 3: 创建精简版根目录 CONTRIBUTING.md**

```markdown
# Contributing to RepoHarbor

The full contribution guide — including Git commit conventions, branch management,
code comment rules, pre-commit checklist, and AI coding agent guidelines — has moved to:

**[docs/contributing/contributing.md](docs/contributing/contributing.md)**

## Quick Reference

- Commit format: `<type>(<scope>): <subject>` (Conventional Commits)
- Branch naming: `<type>/<kebab-case-description>`
- All commits and comments must be in English
- Pre-commit: `cargo fmt --check && cargo clippy -- -D warnings && cargo test`

See the full guide for details.
```

验证：根目录 `CONTRIBUTING.md` 包含指向 `docs/contributing/contributing.md` 的链接

- [x] **Step 4: 提交**

```bash
git add docs/contributing/ CONTRIBUTING.md
git commit -m "docs: add build-from-source guide and migrate CONTRIBUTING.md"
```

---

### Task 7: Roadmap 文档创建

**Files:**
- Create: `docs/roadmap/overview.md`, `docs/roadmap/value-assessment.md`, `docs/roadmap/changelog.md`

**Interfaces:**
- Consumes: README.md L492-534（Roadmap 全部内容）
- Produces: 3 个路标文档

- [x] **Step 1: 创建 docs/roadmap/overview.md**

从 README.md L492-534 提取路标内容，按功能角度重新组织。文档结构：

```markdown
# 项目路标

## 已完成功能

### 核心同步引擎（Phase 1）

渡口/仓库/同步项/同步任务领域模型，git clone/pull，预览后确认同步，镜像模式，配置导入导出。

### 扩展同步（Phase 2）

GitHub Releases 同步，Glob 排除规则，逐项代理，制品过滤（平台/格式/版本），本地路径覆盖，同步项跨渡口移动，Release 校验和保护。

### 运维（Phase 3）

设置管理 UI（四标签页），同步任务历史，异常检测，多语言界面，字体大小选项，拖拽仓库到渡口，交互区域管理，同步调度器，增强任务历史，日志清理，首次引导向导，异步任务管理器。

### UX 快赢（Phase 3.1）

Release OS/架构多选 UI，路径选择器，非空目录警告，命名策略校验，渡口删除级联策略。

## 活跃优化项

| 优先级 | ID | 项目 | 状态 | 说明 |
|--------|----|----|------|------|
| **P2** | C2b | Release 资产命名模式匹配 — LLM 兜底 | 阻塞于 Phase 4 | 依赖 Phase 4（LLM Intelligence）完成 |

## 未来规划

| 阶段 | 名称 | 关键特性 |
|------|------|----------|
| 4 | 智能化 | LLM 辅助安全检查（批量删除、协议变更、可疑制品） |
| 5 | 桌面应用 | Tauri 2 封装，原生桌面体验 |
| 6 | 浏览器扩展 | 从 GitHub 页面一键镜像 |
```

验证：文档按功能角度组织（已完成→活跃→未来），不包含技术实现细节（如 `Arc<Semaphore>`）

- [x] **Step 2: 创建 docs/roadmap/value-assessment.md**

从 README.md L493-496 提取价值评估体系。文档结构：

```markdown
# 价值评估体系

优化项按 5 个维度评分（每项 1-5 分）：

| 维度 | 权重 | 说明 |
|------|------|------|
| 安全风险消除 | 30% | 降低数据丢失、安全漏洞的风险 |
| 用户体验提升 | 25% | 改善交互流程和易用性 |
| 核心价值增强 | 20% | 增强核心同步功能 |
| 实现性价比 | 15% | 投入产出比 |
| 技术债务 | 10% | 减少技术债务或避免新增 |

综合评分 = Σ(维度评分 × 权重)

完整评分详见 [内部评估文档](../internal/analysis/2026-08-26-value-assessment.md)。
```

验证：文档包含 5 维度评分说明表、综合评分公式、指向内部评估文档的链接

- [x] **Step 3: 创建 docs/roadmap/changelog.md**

从 README.md L498-525 提取已完成优化项表格。文档结构：

```markdown
# 已完成优化项清单

| 优先级 | ID | 项目 | 评分 | 说明 |
|--------|----|----|------|------|
| **P1** | C1 | 渡口编辑与文件迁移 | 3.65 | 预览后确认渡口编辑；路径重叠检测；"移动文件"/"不移动"选项；迁移锁；`dock_snapshot` |
| **P2** | C3 | 渡口级调度开关 | 2.85 | 渡口级 `scheduler_enabled` 布尔标志；LEFT JOIN 过滤；任务取消 |
| **P0** | B3 | Release 清理确认 | 3.80 | 两阶段 Release 同步；文件级 diff；二次确认；manifest 排除 |
| **P0** | B2 | 同步项修改/删除引导 | 3.55 | `move_files` 参数执行文件迁移；跨文件系统 fallback；删除确认模态框 |
| **P1** | A3 | 命名策略校验 | 2.85 | 路径分隔符规范化；长度限制；未知变量警告+实时预览 |
| **P1** | #5 | 设置页 `scheduled_checksum_action` | 2.90 | 设置 > 程序标签页下拉选择器 |
| **P2** | C2a | Release 资产命名模式匹配 — 规则引擎 | 2.55 | 规则引擎（扩展名+关键词+架构别名表）；`POST /api/releases/classify` |
```

验证：文档包含所有已完成优化项（7 项），含评分和说明

- [x] **Step 4: 提交**

```bash
git add docs/roadmap/
git commit -m "docs: add roadmap documents (overview, value-assessment, changelog)"
```

---

### Task 8: README 精简

**Files:**
- Modify: `README.md`（从 537 行精简为 ~80-100 行）
- Modify: `README.zh-CN.md`（从 533 行精简为 ~80-100 行）

**Interfaces:**
- Consumes: 所有前面创建的 `docs/` 文档路径
- Produces: 精简的入口文档，包含指向 docs/ 的导航链接

- [x] **Step 1: 重写 README.md（英文版）**

将 README.md 精简为 ~80-100 行，只保留：项目简介、名称释义简表、核心功能概述（8-10 条）、快速开始链接、文档导航表（按 Diátaxis 分类）、许可证。

```markdown
# RepoHarbor

[中文文档](README.zh-CN.md)

RepoHarbor is a cross-platform, low-memory tool for mirroring GitHub repositories, repository subdirectories, and GitHub Releases artifacts into local folder trees.

It uses the operating system's existing `git` executable and credentials — it stores no accounts or tokens.

## Why "RepoHarbor"?

GitHub is the ocean of repositories. RepoHarbor is your local harbor where they dock.

| Metaphor | Feature |
|----------|---------|
| **Harbor** | Local storage — repos dock at your harbor |
| **Docks** | Group-level harbors with independent paths |
| **Cargo inspection** | Preview-then-confirm sync |
| **Customs check** | LLM smart agent for pre-sync analysis |
| **Tides** | Scheduling — repos sync on a rhythm you set |

→ See [Design Philosophy](docs/explanation/design-philosophy.md) for the full metaphor table.

## Features

- **Dock-based organization** — multiple docks with independent root paths and naming strategies
- **Repository management** — add by URL; repos are deduplicated and shareable across docks
- **Three-column UI** — dock list | repository list | sync item panel with task history
- **Mirror mode** — file-by-file preview; optional mirror deletes files not in source
- **GitHub Releases sync** — download release assets with platform/format filtering
- **Sync scheduler** — per-item frequency, dock-level toggle, persistent state
- **Exception detection** — mass deletion, license change, source unavailable
- **Config import/export** — v3 auto-migrated to v4+; `llm_api_key` never exported
- **Multi-language UI** — English and Chinese with persistent preferences
- **Low memory** — target 15-25MB RSS

→ See [Basic Usage](docs/tutorials/basic-usage.md) for the full feature walkthrough.

## Quick Start

→ See [Getting Started](docs/tutorials/getting-started.md) for installation and first-run guide.

## Documentation

### Tutorials
- [Getting Started](docs/tutorials/getting-started.md) — installation and system requirements
- [Basic Usage](docs/tutorials/basic-usage.md) — create docks, add repos, sync

### How-to Guides
- [Sync Releases](docs/how-to/sync-releases.md) — GitHub Releases sync operations
- [Mirror Mode](docs/how-to/mirror-mode.md) — mirror mode configuration
- [Configure Scheduler](docs/how-to/configure-scheduler.md) — scheduled sync setup
- [Config Import/Export](docs/how-to/config-import-export.md) — configuration management
- [Troubleshooting](docs/how-to/troubleshooting.md) — common issues and error reference

### Reference
- [API Reference](docs/reference/api.md) — complete REST API documentation
- [Config Schema](docs/reference/config-schema.md) — JSON config format
- [Settings](docs/reference/settings.md) — settings table and data locations
- [Errors](docs/reference/errors.md) — error categories and sync exceptions

### Explanation
- [Architecture](docs/explanation/architecture.md) — tech stack and project structure
- [Domain Model](docs/explanation/domain-model.md) — Dock/GitRepository/SyncItem/SyncTask
- [Design Philosophy](docs/explanation/design-philosophy.md) — name origin and metaphors

### Contributing
- [Build from Source](docs/contributing/build-from-source.md) — build, develop, test
- [Contributing Guide](docs/contributing/contributing.md) — Git conventions and rules

### Roadmap
- [Overview](docs/roadmap/overview.md) — completed features and future plans
- [Value Assessment](docs/roadmap/value-assessment.md) — scoring system
- [Changelog](docs/roadmap/changelog.md) — completed optimization items

## License

MIT
```

验证：`wc -l README.md` 显示 ≤100 行；包含指向 docs/ 下各文件的链接

- [x] **Step 2: 重写 README.zh-CN.md（中文版）**

与英文版对应，精简为 ~80-100 行。

```markdown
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
```

验证：`wc -l README.zh-CN.md` 显示 ≤100 行；包含指向 docs/ 下各文件的链接

- [x] **Step 3: 验证 README 中的所有内部链接**

检查 README.md 和 README.zh-CN.md 中所有 `docs/` 开头的链接指向的文件是否存在：

```bash
# 验证所有链接目标存在
for f in docs/tutorials/getting-started.md docs/tutorials/basic-usage.md \
         docs/how-to/sync-releases.md docs/how-to/mirror-mode.md \
         docs/how-to/configure-scheduler.md docs/how-to/config-import-export.md \
         docs/how-to/troubleshooting.md \
         docs/reference/api.md docs/reference/config-schema.md \
         docs/reference/settings.md docs/reference/errors.md \
         docs/explanation/architecture.md docs/explanation/domain-model.md \
         docs/explanation/design-philosophy.md \
         docs/contributing/build-from-source.md docs/contributing/contributing.md \
         docs/roadmap/overview.md docs/roadmap/value-assessment.md \
         docs/roadmap/changelog.md; do
  if [ -f "$f" ]; then echo "OK: $f"; else echo "MISSING: $f"; fi
done
```

验证：所有链接目标显示 OK，无 MISSING

- [x] **Step 4: 提交**

```bash
git add README.md README.zh-CN.md
git commit -m "docs: slim down README to entry-point with Diátaxis navigation"
```

---

### Task 9: 最终验证

**Files:**
- Verify: `docs/` 目录结构
- Verify: 原 README 内容完整性
- Verify: `CONTRIBUTING.md` 重定向链接
- Verify: `cargo test` 通过

- [x] **Step 1: 验证目录结构**

```bash
# 验证 Diátaxis 目录结构
ls docs/tutorials/ docs/how-to/ docs/reference/ docs/explanation/ docs/contributing/ docs/roadmap/ docs/internal/
```

验证：每个目录包含预期的文档文件

- [x] **Step 2: 验证内容完整性**

对比原 README（537 行）和新文档，确认所有内容已迁移：
- [x] 系统要求 → `docs/tutorials/getting-started.md`
- [x] 安装步骤 → `docs/tutorials/getting-started.md`
- [x] 基本使用 Step 1-6 → `docs/tutorials/basic-usage.md`
- [x] 镜像模式 → `docs/how-to/mirror-mode.md`
- [x] Release 同步 → `docs/how-to/sync-releases.md`
- [x] 调度器 → `docs/how-to/configure-scheduler.md`
- [x] 配置导入导出 → `docs/how-to/config-import-export.md`
- [x] 错误分类 → `docs/reference/errors.md` + `docs/how-to/troubleshooting.md`
- [x] API 端点 → `docs/reference/api.md`
- [x] Config Schema → `docs/reference/config-schema.md`
- [x] 设置项 → `docs/reference/settings.md`
- [x] 技术栈 → `docs/explanation/architecture.md`
- [x] 项目结构 → `docs/explanation/architecture.md`
- [x] 领域模型 → `docs/explanation/domain-model.md`
- [x] 名称释义 → `docs/explanation/design-philosophy.md`
- [x] 构建指南 → `docs/contributing/build-from-source.md`
- [x] 路标 → `docs/roadmap/overview.md`
- [x] 价值评估 → `docs/roadmap/value-assessment.md`
- [x] 已完成优化项 → `docs/roadmap/changelog.md`

- [x] **Step 3: 验证 CONTRIBUTING.md 重定向**

```bash
cat CONTRIBUTING.md
```

验证：包含指向 `docs/contributing/contributing.md` 的链接

- [x] **Step 4: 运行 cargo test 确认无代码影响**

```bash
cargo test
```

验证：所有测试通过（纯文档变更不应影响测试结果）

- [x] **Step 5: 提交最终验证结果**

如果有任何修复，提交修复。否则无需额外提交。

```bash
git status
# 如果有未提交的修复：
# git add -A && git commit -m "docs: fix verification issues"
```

---

## Self-Review

### Spec coverage

对照 tasks.md 的 22 个任务：
- 1.1-1.3 → Task 1 ✓
- 2.1-2.2 → Task 2 ✓
- 3.1-3.5 → Task 3 ✓
- 4.1-4.4 → Task 4 ✓
- 5.1-5.3 → Task 5 ✓
- 6.1-6.2 → Task 6 ✓
- 7.1-7.3 → Task 7 ✓
- 8.1-8.3 → Task 8 ✓
- 9.1-9.4 → Task 9 ✓

所有 22 个任务均已覆盖。

### Placeholder scan

- 无 "TBD"、"TODO"、"implement later" 等占位符
- 每个步骤包含具体的文档结构和内容说明
- 所有文件路径均为完整路径

### Type consistency

- 目录名称一致：`tutorials` / `how-to` / `reference` / `explanation` / `contributing` / `roadmap` / `internal`
- 文件命名一致：所有文档使用 kebab-case
- 交叉链接一致：basic-usage.md 指向 `../how-to/sync-releases.md` 和 `../reference/settings.md`
