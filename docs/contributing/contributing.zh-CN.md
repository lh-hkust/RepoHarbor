# RepoHarbor Git 规范

本文档定义了 RepoHarbor 项目的 Git 提交、分支和代码注释规范。所有规则对人工贡献者和 AI 编码代理均强制执行。

> **语言规则：** 所有提交消息、代码注释、PR 标题和分支名必须使用**英文**。代码注释使用 `//`（Rust、TypeScript）或 `///`（Rust 文档注释）。提交的文件中不得包含被注释掉的代码。

---

## 1. 提交消息规范

RepoHarbor 遵循 [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/)。

### 格式

```
<type>(<scope>): <subject>

[可选正文]

[可选页脚]
```

### 类型

| 类型 | 使用时机 |
|------|----------|
| `feat` | 新功能或新能力 |
| `fix` | 缺陷修复 |
| `docs` | 仅文档（README、规格说明、CONTRIBUTING） |
| `style` | 格式化、空白、分号 — 不涉及逻辑变更 |
| `refactor` | 代码重构，既不修复缺陷也不添加功能 |
| `perf` | 性能改进 |
| `test` | 添加或修复测试 |
| `build` | 构建系统、Cargo.toml、package.json、Vite 配置 |
| `ci` | CI/CD 流水线变更 |
| `chore` | 不修改 `src` 或 `test` 文件的维护任务 |
| `revert` | 回退之前的提交 |

### 作用域

作用域映射到项目的 crate/模块结构：

| 作用域 | 路径 | 描述 |
|--------|------|------|
| `core` | `crates/core/` | 同步引擎、git 操作、配置、数据库、调度器 |
| `server` | `crates/server/` | Axum HTTP 服务器、API 路由、内嵌前端 |
| `desktop` | `crates/desktop/` | Tauri 封装（Phase 5） |
| `frontend` | `frontend/src/` | React UI 组件、hooks、样式 |
| `config` | — | 配置模型、schema、校验、迁移 |
| `sync` | — | 同步逻辑（prepare_source、compare_trees、apply_sync） |
| `releases` | — | GitHub Releases 同步逻辑 |
| `db` | — | SQLite schema、迁移、查询 |
| `api` | — | HTTP API 路由处理 |
| `docs` | `docs/`、`README*.md` | 文档 |
| `deps` | — | 依赖更新（Cargo.lock、package-lock.json） |
| `ui` | `frontend/src/` | 跨切面 UI/UX 变更 |
| `mui` | `frontend/src/` | Material UI 组件变更 |
| `installer` | `scripts/installer/` | 打包和安装脚本 |
| `stats` | `crates/server/src/routes/stats.rs` | 统计和仪表盘路由 |
| `workflow` | `.github/`、`.githooks/` | CI/CD 和开发工作流 |
| `scripts` | `scripts/` | 实用工具和辅助脚本 |

当一个提交涉及多个作用域时，要么：
- 拆分为多个提交（首选），或
- 省略作用域：`feat: add multi-destination sync and release filter`

### 主题规则

1. **祈使语气：** "add"、"fix"、"remove" — 而非 "added"、"fixes"、"removing"
2. **小写** 首字母（除非引用专有名词如 GitHub）
3. **无句号结尾**
4. **最多 72 个字符**
5. **不得含糊：** 避免 "update code"、"fix bug"、"misc changes"。要具体：如 "fix sparse-checkout path normalization on Windows"

### 正文规则

1. **解释为什么，而非做什么** — diff 已经展示了变更内容
2. **每行 100 字符换行**
3. **主题和正文之间空行**
4. **可选** — 如果主题本身已足够说明，可省略

### 页脚规则

1. **破坏性变更：** 以 `BREAKING CHANGE:` 开头，后跟描述
2. **Issue 引用：** `Closes #123`、`Refs #456`、`Fixes #789`
3. **正文和页脚之间空行**

### 示例

```
feat(sync): add sparse-checkout for subdirectory sync

Support GitHub tree/<branch>/<path> URLs by cloning with --sparse
and running sparse-checkout set. Reuses the reference project's
approach with exclude pattern filtering.
```

```
fix(core): normalize Windows backslashes in relative paths

Path::components() on Windows may yield CurDir/ParentDir when
backslashes are mixed with forward slashes. Canonicalize all
incoming paths to forward slashes before parsing.
```

```
feat(server): add POST /api/sync/preview endpoint

Batch preview endpoint accepts an array of item IDs and returns
per-item change lists. Used by the frontend's batch sync flow.
```

```
docs: add RepoHarbor design document

Covers project structure, data model, sync engine, API design,
frontend architecture, scheduling, logging, LLM integration,
and 6-phase implementation plan.
```

```
feat(config)!: change schemaVersion to 4 with multi-destination

BREAKING CHANGE: Config schemaVersion 3 is no longer accepted on
import. v3 configs are auto-migrated: single destination becomes
a one-element destinations array, type inferred from sourcePath.
```

---

## 2. 分支管理

### 分支模型

RepoHarbor 采用**主干开发**（简化的 GitHub Flow）：

- **`main`** — 稳定分支。始终可构建，始终通过测试。受保护：禁止直接推送，仅通过 PR 合入。
- **功能分支** — 从 `main` 创建，通过 squash-merge PR 合回。
- **无 `develop` 分支** — 对小团队 + AI 代理工作流不必要。
- **无发布分支** — 使用 Git 标签（`v0.1.0`、`v0.2.0`、`v0.3.0`、`v0.4.0`、`v0.5.0`）进行发布。

### 分支命名

```
<type>/<short-kebab-case-description>
```

| 模式 | 示例 |
|------|------|
| `feat/<description>` | `feat/release-sync-engine` |
| `fix/<description>` | `fix/sparse-checkout-windows-path` |
| `docs/<description>` | `docs/api-reference` |
| `refactor/<description>` | `refactor/extract-git-ops-module` |
| `test/<description>` | `test/sync-engine-integration` |
| `chore/<description>` | `chore/update-rust-toolchain` |
| `perf/<description>` | `perf/parallel-file-comparison` |
| `build/<description>` | `build/embed-frontend-assets` |

**规则：**
1. 仅小写、kebab-case
2. 总长度最多 50 个字符
3. 必须以有效类型前缀开头
4. 分支名中不含 issue 编号（放在 PR/提交中）
5. 每个逻辑变更一个分支 — 不要合并不相关的功能

### 分支生命周期

```
1. 创建 worktree：  git worktree add .worktrees/<name> -b feat/<description> origin/main
2. 开发：           使用 conventional commit 消息增量提交
3. 验证：           运行 pre-commit 检查（见第 4 节）
4. 推送：           git push -u origin feat/<description>
5. PR：             使用 conventional commit 标题创建 PR
6. 审查：           通过新提交处理反馈（不要 amend）
7. 合并：           squash-merge 到 main（PR 标题成为 squash 提交消息）
8. 清理：           git worktree remove .worktrees/<name> + 删除分支 + 清理 target/
```

### Worktree 管理

#### Worktree 规则

| 规则 | 详情 |
|------|------|
| 目录 | `.worktrees/` — 禁止在其他路径创建 worktree |
| 命名 | 与分支名相同，去掉 `<type>/` 前缀，kebab-case |
| 无后缀 | 禁止日期、时间、序号或随机后缀 |
| 创建 | `git worktree add .worktrees/<name> -b <type>/<name> origin/main` |
| 并行隔离 | 多会话并行工作必须使用 worktree 隔离 |

#### Worktree 命名示例

| 分支 | Worktree 路径 | 正确？ |
|------|---------------|--------|
| `feature/sync-engine` | `.worktrees/sync-engine` | ✅ |
| `fix/windows-path` | `.worktrees/windows-path` | ✅ |
| `feature/sync-engine` | `.worktrees/2024-12-10-sync` | ❌ 日期后缀 |
| `fix/windows-path` | `.worktrees/tmp-debug` | ❌ 随机名称 |
| `feature/sync-engine` | `.worktrees/sync-engine-v2` | ❌ 版本后缀 |

#### Worktree 生命周期

| 阶段 | 操作 | 检查点 |
|------|------|--------|
| **创建** | `git worktree add .worktrees/<name> -b <type>/<name> origin/main` | 目录位于 `.worktrees/` 下；名称与分支匹配（kebab-case） |
| **开发** | 在 worktree 中提交；开始前 `git fetch origin` | 不要跨 worktree 切换分支 |
| **合并** | PR squash-merge 到 `main` | Squash 提交遵循 conventional commit 格式 |
| **清理** | 移除 worktree + 删除分支 + 清理构建缓存 | 见下方 DoD 检查清单 |

#### Worktree 清理 DoD（完成定义）

Squash merge 后，关闭 worktree 前验证所有项：

- [ ] PR squash-merged 到 `main`
- [ ] `git worktree remove .worktrees/<name>`
- [ ] 远程分支已删除：`git push origin --delete <type>/<name>`
- [ ] 本地分支已删除：`git branch -d <type>/<name>`
- [ ] Rust 构建缓存已清理：`target/` 目录已移除（debug 构建可能达数 GB）

```bash
# ── 创建 ──
git worktree add .worktrees/sync-engine -b feature/sync-engine origin/main
cd .worktrees/sync-engine

# ── 开发 ──
git fetch origin
# ... 开发、提交 ...
git push -u origin feature/sync-engine

# ── squash merge 后清理 ──
cd /path/to/main-repo
git worktree remove .worktrees/sync-engine
git push origin --delete feature/sync-engine
git branch -d feature/sync-engine
# target/ 会被 git worktree remove 自动移除，
# 但需验证无大目录残留
```

#### Rust 构建缓存说明

每个 worktree 有自己的 `target/` 目录。debug 构建可能消耗**数 GB** 空间。累积废弃的 worktree 会迅速耗尽磁盘空间。合并后务必立即清理。

### 合并策略

- **Squash merge** — 将所有分支提交合并为 main 上的一个干净提交
- Squash 提交消息 = PR 标题（必须遵循 conventional commit 格式）
- 合并后删除功能分支
- 禁止 rebase 或 force-push 到 `main`

### 发布流程

发布通过 Git 标签和 CI 自动化管理。完整指南请参见 [RELEASING.md](../../RELEASING.md)。

**关键规则：**

1. **版本集中管理** — 在 workspace `Cargo.toml` 的 `[workspace.package]` 中定义，所有 crate 通过 `version.workspace = true` 继承
2. **版本升级是发布时动作**，由发布协议 [versioning.zh-CN.md](versioning.zh-CN.md) 门控——功能提交不得改动版本承载文件；当协议全部门控条件满足时，Agent 可自主执行发布序列，否则停下询问维护者
3. **Git 标签**（`vX.Y.Z`）触发 CI 发布流水线（`.github/workflows/build-release.yml`），自动构建 Windows + Linux 制品、生成 SHA256 校验和、创建 GitHub Release
4. **发布时必须同时更新两份变更日志**——将 `[Unreleased]` 中的条目移至 `CHANGELOG.md` 与 `CHANGELOG.zh-CN.md` 新的 `[X.Y.Z] - YYYY-MM-DD` 章节，遵循 [Keep a Changelog](https://keepachangelog.com/) 格式
5. **遵循语义化版本** — `0.x.x` 为初始开发阶段，`1.0.0+` 为首个稳定版本

---

## 3. 代码注释规范

### 语言

所有代码注释、文档注释和行内注释必须使用**英文**。

### Rust

```rust
/// Computes the relative path from source to destination for comparison.
///
/// Returns a BTreeMap of relative paths to absolute paths, excluding
/// `.git`, `node_modules`, and `.DS_Store` directories.
fn collect_files(root: &Path) -> Result<BTreeMap<PathBuf, PathBuf>, String> {
    // Walk the directory tree without following symlinks to avoid cycles.
    let walker = WalkDir::new(root).follow_links(false);
    // ...
}
```

- 使用 `///` 为公共 API 编写文档（rustdoc）
- 使用 `//` 编写实现注释
- 注释解释**为什么**，而非代码做什么
- 提交的文件中不得包含被注释掉的代码

### TypeScript / React

```typescript
/**
 * Parses a GitHub URL into a SyncItem, extracting owner, repo, branch,
 * and source path from tree/<branch>/<path> URLs.
 */
function parseSource(url: string, rootId: string): SyncItem {
  // URL constructor throws on invalid input — caller must handle.
  const parsed = new URL(url.trim());
  // ...
}
```

- 使用 `/** */` JSDoc 为导出函数和组件编写文档
- 使用 `//` 编写行内注释
- 注释解释**为什么**，而非做什么

### 不应注释的内容

- 显而易见的代码：`let x = x + 1; // increment x` — 删除注释
- 类型系统已表达的类型信息
- 已删除的代码（不得有被注释掉的代码）
- 没有上下文的个人备注或 TODO（使用 issue 跟踪器代替）

---

## 4. Pre-commit 检查清单

创建任何提交前，请验证：

**自动化（由 hooks 强制执行）：**

- [x] `cargo fmt --check`（pre-commit hook）
- [x] `cargo clippy -- -D warnings`（pre-commit hook）
- [x] 提交消息格式（commit-msg hook）

**手动（PR 前运行）：**

- [ ] 一键运行全部检查：`./scripts/check.sh`（fmt、前端构建/测试/lint、clippy、测试；Windows 上若未设置 `CARGO_BUILD_JOBS`，脚本会把 cargo 并行度限制为 4）
- [ ] `cargo test`
- [ ] `npm ci && npm run build`（如果前端有变更）
- [ ] 检查 `git diff --staged` 中的密钥、调试语句、被注释掉的代码

**Windows——vitest 并行度：** Windows 上 `frontend/vitest.config.ts` 默认把 vitest 限制为最多 4 个 worker（`maxWorkers`）。不加限制时 vitest 会为除一个逻辑核之外的每个核启动一个 worker（项目开发机为 28 个逻辑核，即 27 个 worker），在这样的多核机器上重型 UI 测试文件（`BatchAddReposModal`、`SettingsView`、`RepositoryModal`、`RemoveFromDockDialog`、`AddSyncItemModal`）在机器另有负载时会撞上 5000 ms 的默认用例超时，导致全量运行每次失败的文件组合不同，而单独运行全部通过。需要调整时设置 `VITEST_MAX_WORKERS`（由 vitest 自身读取，优先于配置文件）；Linux 与 CI 保持 vitest 默认值。运行 `check.sh` 时若遇到无关用例超时，先单独重跑该文件（`cd frontend && npx vitest run src/__tests__/<file>`）再作判断——单独运行通过说明是机器负载，而非回归。

---

## 5. AI 编码代理指南

本节为 AI 编码代理（如 CodeAgent、Claude Code、Codex）提供额外规则。

### 何时提交

- 每个逻辑工作单元完成并通过检查后提交
- 每个功能、修复或重构一个提交 — 不要合并不相关的变更
- 不要提交无法编译或未通过测试的工作进行中代码
- 除非用户明确要求，否则不要提交

### 提交什么

- 使用 `git add <file1> <file2>` 暂存特定文件 — 不要盲目使用 `git add .`
- 提交前始终检查 `git status` 和 `git diff --staged`
- 排除生成文件：`target/`、`node_modules/`、`dist/`、`.env`
- 排除与当前任务无关的 lock 文件变更

### 提交消息生成

编写提交消息时：

1. 从变更类别确定**类型**（feat、fix、docs 等）
2. 从受影响路径确定**作用域**（core、server、frontend 等）
3. 用祈使语气编写**主题**，小写，最多 72 字符
4. 仅当"为什么"从主题不明显时才编写**正文**
5. 仅当变更破坏向后兼容性时添加 `BREAKING CHANGE:` 页脚
6. 仅当存在 issue 时添加 issue 引用（`Closes #N`）

### 分支创建

创建分支时：

1. 从变更类别确定类型前缀
2. 编写简短的 kebab-case 描述（总长度最多 50 字符）
3. 从 `main` 创建：`git checkout main && git pull && git checkout -b <branch>`
4. 使用 `-u` 推送：`git push -u origin <branch>`

### 禁止事项

- **禁止** amend 已推送到远程的提交
- **禁止** force-push 到 `main`
- **禁止** rebase `main`
- **禁止** 提交密钥、令牌或凭证
- **禁止** 使用 `--no-verify` 跳过 hooks（除非明确要求）
- **禁止** 使用 `git add .` 或 `git add -A` — 显式暂存文件
- **禁止** 在单个提交中合并不相关的变更
- **禁止** 使用 merge commits — 通过 PR 使用 squash merge
- **禁止** 使用英文以外的语言编写提交消息或代码注释

### PR 创建

创建 PR 时：

1. PR 标题必须遵循 conventional commit 格式（它将成为 squash 提交消息）
2. PR 正文必须包含：
   - **摘要：** 1-3 个描述变更内容的要点
   - **测试：** 如何验证变更
3. 如果变更不简单，请求审查
4. 通过新提交处理审查反馈，不要 amend

### 冲突解决

解决合并冲突时：

1. 拉取最新 `main`：`git fetch origin && git rebase origin/main`
2. 手动解决冲突，保留双方意图
3. 解决后运行 pre-commit 检查
4. `git rebase --continue` 完成
5. Force-push 功能分支（功能分支允许，`main` 禁止）

---

## 6. Git 配置

完整的忽略文件列表请参见 [.gitignore](../../.gitignore)。

### Git Hooks（强制）

使用共享的 `.githooks/` 目录设置 hooks：

```bash
# 克隆后运行一次：
sh scripts/setup-hooks.sh
```

这会配置 `git config core.hooksPath .githooks` 并激活：

- **pre-commit：** `cargo fmt --check && cargo clippy -- -D warnings`
- **commit-msg：** 使用正则表达式校验 conventional commit 格式：
  ```
  ^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\(.+\))?: .{1,72}
  ```
  同时拒绝提交消息中的 CJK（非英文）字符。

---

## 7. 功能开关开发规范

添加新功能时，使用下方[功能准入检查清单](#功能准入检查清单)确定其分类。四级分类体系详见[设计理念](../explanation/design-philosophy.zh-CN.md#功能分类)。

### 功能准入检查清单

提出新功能时，按顺序回答以下问题：

1. **应用能否在没有它的情况下启动？** → 否：**Level 0**（核心基础设施，始终启用）
2. **是否构成核心价值？**（同步、预览、平台、调度） → 是：**Level 1**（核心特征，始终编译，UI 可隐藏）
3. **关闭后是否有明确资源节省？面向特定用户子集？** → 是：**Level 2**（可选，运行时可切换）
4. **是锦上添花且影响极小？** → **Level 3**（增强，构建时可选，UI 可隐藏）

### 资源影响评估

| 维度 | Level 2+ 阈值 |
|------|--------------|
| 内存 (RSS) | 新增常驻内存 >5MB |
| CPU | 新增常驻线程/定时器 |
| 数据库 | 新增表或高频写入 |
| 网络 | 新增常驻出站请求 |
| Bundle 大小 | 新增前端依赖 >100KB |
| 二进制大小 | 新增 Rust 依赖 >1MB |

RepoHarbor 硬性约束：总 RSS 须在 15-25MB（上限 30MB）。任何使 Level 2+3 超过 7MB 的功能**必须**为 Level 2。

### Trait 抽象指南

RepoHarbor 已有 15 个 Trait 用于 DI（详见[架构](../explanation/architecture.zh-CN.md#依赖注入架构)）。遵循以下规则：

**应当抽象的场景：**
- 存在多个实现或有计划新增第二实现（如 `GitPlatform` → GitHub + GitLab）
- 抽象能支持功能开关（在 `AppState` 中按条件注册）
- 需要 `PlatformRegistry` 式的动态注册模式

**不应抽象的场景：**
- 只有单一实现且无计划新增第二实现（如 `SyncEngine`）
- 自由函数已经足够可测试（如 `disk_space.rs` 纯函数）
- Trait 会增加间接层但不消除重复代码

**经验法则：** "第三种实现时才抽象，而非第一种。"

### PlatformRegistry 一致性

新增 `GitPlatform` 实现时：
1. 在 `crates/core/src/platform/` 中实现 `GitPlatform` trait
2. 在 `AppState::new()` 中通过 `platform_registry.register(Box::new(...))` 注册
3. **禁止**直接调用 `create_platform()`——始终使用 `state.platform_registry.get()`
4. 平台特定逻辑（如 token 注入）属于 trait 实现，不属于 `if platform == "gitlab"` 条件分支

### 前端特性门控

新增 Level 2 功能时：
1. 在 `crates/core/src/models.rs` 的 `Settings` 结构体中新增 `feature_<name>: Option<bool>` 字段
2. 在 `crates/server/src/routes/settings.rs` 的 `SettingsResponse` 中暴露
3. 门控后端行为：按条件启动后台任务，API 路由返回 404
4. 门控前端：在 `Sidebar.tsx` 中过滤导航项，用 `FeatureRoute` 组件包裹路由
5. 对重依赖（如 recharts）使用 `React.lazy()`，禁用的功能不加载代码

### 功能开关粒度

- **用户可见开关上限 8 个**（5 主 + 3 子）
- 将相关开关归组到父功能下（如趋势图表归入存储统计）
- 提供预设（极简 / 标准 / 完整 / 静默）降低认知负担
- 每个开关必须有一句话影响说明和可展开详情

功能开关的完整设计决策详见[产品决策摘要](../explanation/product-decisions.md)（英文）。

---

## 8. 文档指南

### Diátaxis 框架

RepoHarbor 文档遵循 [Diátaxis](https://diataxis.fr/) 框架 — 按用户意图组织的四个象限：

| 象限 | 路径 | 意图 | 语气 |
|------|------|------|------|
| **教程** | `docs/tutorials/` | 学习（如何使用） | 引导式，面向初学者 |
| **操作指南** | `docs/how-to/` | 任务（如何做 X） | 实用，面向问题 |
| **参考** | `docs/reference/` | 信息（API、schema） | 精确，详尽 |
| **解释** | `docs/explanation/` | 理解（为什么） | 探讨性，概念性 |

Diátaxis 之外的额外目录：

| 目录 | 用途 |
|------|------|
| `docs/contributing/` | 构建说明和本指南 |
| `docs/roadmap/` | 项目路标和变更日志 |
| `docs/internal/` | 内部文档（分析、测试报告、SIT）— 非面向用户 |
| `docs/mockups/` | UI 设计的 HTML 模型文件 |
| `docs/superpowers/` | 历史设计规格和实现计划 |
| `docs/comet/` | Comet 工作流规格和归档 |
| `docs/integration-tests/` | SIT 和 E2E 测试用例定义 |

### 规则

1. **将新文档放在正确的象限** — 见上表
2. **README 是入口**，不是参考 — 保持简洁，链接到文档获取详情
3. **双语** — 所有面向用户的文档都有英文（默认，无后缀）和中文（`.zh-CN.md` 后缀）版本；见下文[国际化（i18n）](#国际化-i18n)
4. **不要重复** — 每条信息只存在于一个位置；使用链接而非重复
5. **安全关键信息放在 README** — 安全和安全声明属于 README，不要埋在操作指南中

### 国际化（i18n）

RepoHarbor 使用**双语文档**（英文 + 中文）：

- **英文**（默认）：文件无后缀 — 如 `getting-started.md`
- **中文**：文件有 `.zh-CN.md` 后缀 — 如 `getting-started.zh-CN.md`

这与 README 文件的模式一致：`README.md`（英文）和 `README.zh-CN.md`（中文）。

#### 文档更新规则：

1. 创建或更新任何文档文件时，同时更新**两个**语言版本
2. 英文版本是默认版本（无后缀）— 这是国际用户看到的版本
3. 中文版本有 `.zh-CN.md` 后缀 — 这是中文用户看到的版本
4. 英文文档中的内部链接指向英文文档（无后缀）
5. 中文文档中的内部链接指向中文文档（.zh-CN.md 后缀）
6. 代码块、CLI 命令、文件路径和技术内容在两个版本之间必须完全相同
7. **例外：** 指向 `docs/internal/` 内部（非面向用户）文档的链接可以使用无后缀路径，因为这些文档没有双语版本。

### README 双语同步

更新 README.md（英文）或 README.zh-CN.md（中文）时：

- 确保两个文件具有相同的结构（相同的章节、相同数量的链接）
- 英文 README 链接到英文文档（无后缀）
- 中文 README 链接到中文文档（.zh-CN.md 后缀）

---

## 9. 快速参考

### 提交消息模板

```
<type>(<scope>): <imperative subject, lowercase, max 72 chars>

<body explaining why, wrapped at 100 chars>

<footer: BREAKING CHANGE: or Closes #N>
```

### 分支名模板

```
<type>/<kebab-case-description-max-50-chars>
```

### 决策树：选哪个类型？

```
是新功能吗？                           → feat
是缺陷修复吗？                         → fix
仅是文档吗？                           → docs
仅是格式化/空白吗？                    → style
是代码重构（无新功能）吗？             → refactor
是性能改进吗？                         → perf
是添加/修复测试吗？                    → test
是构建/依赖/配置吗？                   → build
是 CI 流水线吗？                       → ci
是日常维护吗？                         → chore
是回退提交吗？                         → revert
```
