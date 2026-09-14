# Comet Design Handoff

- Change: task-history-ux-optimization
- Phase: design
- Mode: compact
- Context hash: aae4ac9b81babf7cc9c83a7ba2617ef3dffeca6fe739a1ba7bc85b9404dcbad6

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/task-history-ux-optimization/proposal.md

- Source: openspec/changes/task-history-ux-optimization/proposal.md
- Lines: 1-43
- SHA256: 7bd41d4e8ecd82a8770ffbbcb5797e71cca57aebe35db015418f0797a0c4a268

```md
## Why

任务历史页面是用户追溯同步执行结果的核心入口，但当前存在信息不足、显示不当、分类不合理和文本歧义等多方面体验问题。用户无法快速识别任务来源（哪个仓库、手动/自动触发），错误信息被截断且无法查看完整内容，运行时配置未充分记录导致无法追溯，错误分类机制将网络问题误归为"Git错误"，排序和分页控件文本含义模糊。这些问题严重影响了任务历史的可读性和可追溯性。

## What Changes

### 信息补充
- 新增"仓库"列和"触发类型"列（手动/自动调度），将后端已有但未暴露的 `source` 字段传递到前端
- 错误信息列增加鼠标悬浮 tooltip 显示完整错误内容，调整列宽分配
- 扩展任务运行时配置快照（`dock_snapshot` → `runtime_config_snapshot`），记录：渡口路径、命名策略、源码分支、同步频率、匹配源码根路径、白黑名单过滤规则等
- 新增分层自动清理机制：任务记录保留较长（现有策略），运行时配置快照保留较短（独立短周期清理）

### 表格列优化
- 重新评估列价值，精简或合并低价值列
- 状态列：去除冗余文本，仅用颜色标识 + 图标（保留 accessible label）
- 文件变更列（+/-/~）：使用更直观的表头（如"新增/修改/删除"）或合并为单一"文件变更"列
- 路径列统一为规范显示格式（统一绝对路径或相对路径）

### 错误分类重设计
- 重新设计错误分类机制：区分网络错误、认证错误、Git配置错误、程序内部错误等
- 优化 `from_git_stderr()` 分类逻辑：对 git 命令输出进行更深层的语义分析，而非简单归为 `git_error`
- 前端错误类别过滤器同步更新（修复 `disk_space` 类别缺失问题）

### UI 文本与控件优化
- 排序控件：用图标（升序/降序箭头）替代文字描述
- 分页控件：将"上一步/下一步"改为"上一页/下一页"，或使用页码导航
- 列头含义清晰化：去除不直观的符号表头

## Capabilities

### New Capabilities
- `task-history-ux`: 任务历史页面的用户体验规范，涵盖表格列设计、状态显示、错误信息展示、排序分页控件、文件变更列展示等前端行为要求

### Modified Capabilities
- `task-log-management`: 新增分层清理需求——运行时配置快照独立于任务记录使用更短保留周期；扩展清理 API 以支持按配置快照过期清理
- `sync-execution`: 扩展任务创建时的运行时配置快照范围，从仅记录 dock 路径和命名策略扩展到记录完整运行时配置（源码分支、同步频率、过滤规则等）；更新错误分类逻辑

## Impact

- **前端**: `frontend/src/components/TaskHistoryView.tsx` — 表格列重构、状态显示优化、错误 tooltip、排序/分页控件改造；`frontend/src/domain.ts` — 扩展 SyncTask 接口；`frontend/src/api.ts` — 适配新字段
- **后端**: `crates/core/src/error.rs` — 错误分类逻辑重设计；`crates/core/src/models.rs` — DockSnapshot 结构扩展、新增分层清理设置；`crates/core/src/db/entity/sync_task.rs` — 实体字段扩展；`crates/core/src/db/repository/sync_task.rs` — 清理逻辑分层；`crates/core/src/task_manager.rs` — 运行时配置快照采集
- **数据库**: 新增 migration 扩展 `sync_tasks` 表字段（runtime_config_snapshot），新增分层清理相关设置
- **API**: `GET /api/sync-tasks` 响应增加 `source`、`repo_name`、扩展的 `runtime_config_snapshot` 字段

```

## openspec/changes/task-history-ux-optimization/design.md

- Source: openspec/changes/task-history-ux-optimization/design.md
- Lines: 1-111
- SHA256: cf10eac8e53a2e50ffd23bca769299fefc796b8a241a9144544e03744eadfbfb

[TRUNCATED]

```md
## Context

当前任务历史页面（`TaskHistoryView.tsx`）展示 10 列数据，但缺少仓库名和触发类型列，错误信息被截断且无 tooltip，运行时配置快照仅记录 dock 路径和命名策略两个字段。错误分类逻辑（`from_git_stderr()`）将所有 git 命令输出的错误简单归为 `git_error`，包括实际由网络问题引起的错误。分页控件使用"上一步/下一步"文本，排序方向使用文字描述。后端 `source` 字段已存在但未暴露到前端 API 响应中。

## Goals / Non-Goals

**Goals:**
- 提升任务历史表格的信息密度和可读性
- 记录完整的运行时配置快照以支持追溯
- 实现分层清理以平衡追溯需求和存储增长
- 语义化错误分类，帮助用户快速定位问题根因
- 统一 UI 控件语言，消除歧义

**Non-Goals:**
- 不重构任务历史页面的整体布局架构
- 不引入实时刷新或 WebSocket 推送（保持现有轮询方式）
- 不修改任务执行引擎本身的核心同步逻辑
- 不增加新的 API 端点（扩展现有端点响应即可）

## Decisions

### 1. 运行时配置快照扩展方案

**决策**: 将现有 `dock_snapshot` 列重命名为 `runtime_config_snapshot`，扩展 JSON schema 以包含完整运行时配置。使用 `#[serde(default)]` 确保旧 JSON（仅含 `root_path` 和 `naming_strategy`）仍可反序列化。

**快照字段**（基于实际 SyncItem 和 Dock 模型）:
- `root_path` (Dock) — 渡口根路径
- `naming_strategy` (Dock) — 命名策略
- `item_type` (SyncItem) — 同步类型（source/release）
- `branch` (SyncItem) — 源码分支
- `source_path` (SyncItem) — 匹配源码根路径
- `mirror` (SyncItem) — 镜像模式
- `proxy` (SyncItem.proxy 或 Dock.default_proxy) — 生效的代理配置
- `exclude_patterns` (SyncItem) — 排除规则（黑名单）
- `local_path_override` (SyncItem) — 本地路径覆盖
- `sync_frequency` (SyncItem.sync_frequency 或 Dock.default_sync_frequency) — 生效的同步频率

**理由**: 重命名列避免了数据重复和双列维护成本。SQLite 3.25.0+ 支持 `ALTER TABLE ... RENAME COLUMN`。`#[serde(default)]` 确保向后兼容，旧 JSON 中缺失的新字段自动取默认值。

**替代方案**: 新增独立列 `runtime_config_snapshot` 保留旧 `dock_snapshot`。否决原因：数据重复，API 需要回退逻辑，长期维护成本高。

### 2. 分层清理实现方案

**决策**: 将 `dock_snapshot` 列重命名为 `runtime_config_snapshot` 后，清理时仅将该列置空（`UPDATE ... SET runtime_config_snapshot = NULL`），保留任务记录行。新增 `runtime_config_retention_days` 设置项（默认 14 天），独立于 `log_retention_days`（默认 30 天）。配置快照清理在任务记录清理之前执行。

**理由**: 分层清理在保留任务记录的同时清除配置快照。14 天默认值平衡了追溯需求和存储控制——大部分问题排查在两周内完成。配置快照清理先于任务记录清理执行，避免对即将删除的行做无用置空。

**替代方案**: 保持完整 30 天不做分层清理。否决原因：用户明确要求分层清理机制，且配置快照可能包含敏感信息（代理地址等），较短保留周期更安全。

### 3. 错误分类重设计方案

**决策**: 重构 `from_git_stderr()` 方法，按根因进行语义化分类。错误分类分两层：

**第一层 — 系统级预检**（在调用 `from_git_stderr()` 之前由应用直接判断）:
- `disk_space` — 磁盘空间不足（已有，保留）
- `api_rate_limit` — API 速率限制（已有，保留）

**第二层 — git stderr 关键词匹配**（`from_git_stderr()` 内部，按优先级从高到低）:
1. `network` — 网络连接问题。匹配关键词：`"could not resolve host"`, `"connection refused"`, `"connection timeout"`, `"CONNECT tunnel failed"`, `"Failed to connect"`, `"SSL certificate"`。不匹配裸 `"timeout"` 以避免误匹配 git 锁超时
2. `auth` — 认证授权失败。匹配关键词：`"401"`, `"403"`（但排除 rate limit 场景）, `"authentication failed"`, `"not authorized"`, `"Invalid username or token"`
3. `not_found` — 仓库不存在。匹配关键词：`"repository not found"`, `"remote repository.*404"`, `"repository unavailable"`。不匹配裸 `"not found"` 以避免误匹配分支不存在
4. `git_error` — 真正的 Git 操作错误（合并冲突、引用不存在等）
5. `unknown` — 未匹配以上任何模式的错误

**理由**: 现有分类将所有 git stderr 输出归为 `git_error`，但大部分实际是网络或认证问题。按根因分类能帮助用户快速定位和解决问题。不新增 `git_config_error` 类别——实际中 Git 配置问题罕见，且难以定义明确的匹配模式，保留在 `git_error` 中即可。

**替代方案**: 新增 `git_config_error` 类别。否决原因：无法定义明确的匹配关键词，实际中几乎不会被匹配到，成为死代码。

### 4. 状态列显示方案

**决策**: 使用彩色 SVG 图标加简短文本标签的方式显示任务状态。所有图标 SHALL 使用内联 SVG（沿用项目现有 Feather/Lucide 风格：`stroke="currentColor"`、`strokeWidth="2"`、`strokeLinecap="round"`、`strokeLinejoin="round"`），SHALL NOT 使用 emoji 或 Unicode 符号字符。图标选择：success → 绿色 check-circle SVG，failed → 红色 x-circle SVG，running → 琥珀色 loader/refresh-cw SVG（带 CSS 旋转动画），cancelled/interrupted → 灰色 minus-circle SVG。同时显示简短文本标签（如"成功"、"失败"、"运行中"、"已取消"），并添加 `aria-label` 保证可访问性。

**理由**: 图标 + 简短文本的组合兼顾了自解释性和简洁性。纯图标方案缺乏自解释性（cancelled 的灰色横线与"无数据"混淆），纯文本方案不够直观。图标 + 简短文本是 GitHub Actions、GitLab CI 等主流工具的通行做法。

**替代方案**: 纯图标 + `aria-label`。否决原因：仅 `aria-label` 对视力正常用户不可见，cancelled 的灰色横线与表格中其他"无数据"的 `—` 符号混淆。

### 5. 文件变更列方案

**决策**: 合并三列为一列"文件变更"，使用紧凑格式展示（如 `+5 ~3 -1`），零值项省略。三种变更数量使用颜色区分：绿色 `+N`、琥珀色 `~N`、红色 `-N`。


```

Full source: openspec/changes/task-history-ux-optimization/design.md

## openspec/changes/task-history-ux-optimization/tasks.md

- Source: openspec/changes/task-history-ux-optimization/tasks.md
- Lines: 1-53
- SHA256: 1ad36bdfbf4673e056e40652dbd4bb38fa344febab6382632e8ce45b145e2863

```md
## 1. 后端数据模型与迁移

- [ ] 1.1 将 `DockSnapshot` 结构扩展为 `RuntimeConfigSnapshot`，包含字段：root_path、naming_strategy、item_type、branch、source_path、mirror、proxy、exclude_patterns、local_path_override、sync_frequency。新增字段使用 `#[serde(default)]` 确保旧 JSON 兼容。验证：结构体编译通过，旧格式 JSON 可反序列化
- [ ] 1.2 通过 SQLite migration 将 `sync_tasks` 表的 `dock_snapshot` 列重命名为 `runtime_config_snapshot`（使用 `ALTER TABLE ... RENAME COLUMN`）。验证：migration 执行成功，列名正确
- [ ] 1.3 在 Settings 中新增 `runtime_config_retention_days` 设置项（默认 14 天）。验证：设置项有默认值，可读取和修改
- [ ] 1.4 更新 `SyncTask` domain model 和 entity 以使用 `runtime_config_snapshot` 字段名。验证：模型编译通过，字段可序列化/反序列化

## 2. 运行时配置快照采集

- [ ] 2.1 在 `task_manager.rs` 中扩展任务创建逻辑，采集 SyncItem 和关联 Dock 的完整运行时配置快照（item_type、branch、source_path、mirror、proxy、exclude_patterns、local_path_override、sync_frequency）。proxy 取 SyncItem.proxy 优先回退 Dock.default_proxy；sync_frequency 取 SyncItem.sync_frequency 优先回退 Dock.default_sync_frequency。验证：创建任务时 `runtime_config_snapshot` 列被正确填充完整 JSON
- [ ] 2.2 确保旧任务记录（仅有 root_path 和 naming_strategy 的快照）通过 serde 默认值兼容。验证：读取旧任务记录不报错，缺失字段取默认值

## 3. 错误分类重设计

- [ ] 3.1 重构 `error.rs` 中 `from_git_stderr()` 方法，实现两层分类：第一层系统级预检（disk_space、api_rate_limit 由应用直接判断），第二层 git stderr 关键词匹配（network → auth → not_found → git_error → unknown）。关键词匹配使用具体模式而非裸词（如 "repository not found" 而非 "not found"，"connection timeout" 而非 "timeout"）。验证：单元测试覆盖各类别场景和优先级
- [ ] 3.2 实现 403 歧义处理：先检查 "rate limit" 关键词归为 api_rate_limit，再检查 "403" 归为 auth。验证：单元测试覆盖 403 速率限制和 403 认证失败两种场景
- [ ] 3.3 更新前端 `ERROR_CATEGORIES` 数组，补充 `disk_space` 类别，并添加对应的 i18n 标签。验证：过滤器下拉框显示所有后端支持的错误类别

## 4. API 响应扩展

- [ ] 4.1 更新 `GET /api/sync-tasks` 响应，增加 `source`、`repo_name`、`runtime_config_snapshot` 字段。验证：API 响应包含新字段，`source` 值为 "manual" 或 "scheduler"
- [ ] 4.2 更新前端 `SyncTask` 接口（`domain.ts`），增加 `source`、`repo_name`、`runtime_config_snapshot` 字段。验证：TypeScript 类型检查通过
- [ ] 4.3 更新前端 API client（`api.ts`），确保新字段正确解析。验证：前端能读取新字段值

## 5. 前端表格列优化

- [ ] 5.1 按设计列顺序重构表格：状态 | 仓库 | 触发类型 | 开始时间 | 完成时间 | 时长 | 文件变更 | 错误类别 | 错误信息 | 渡口配置。新增"仓库"列显示 `repo_name`，"触发类型"列显示 `source`（手动触发/自动调度）。验证：表格显示新列，列顺序正确
- [ ] 5.2 合并文件变更三列为单一"文件变更"列，紧凑格式 `+5 ~3 -1`，零值省略，颜色区分（绿/琥珀/红）。验证：合并列正确显示，颜色正确
- [ ] 5.3 状态列改为内联 SVG 图标 + 简短文本：success→绿色 check-circle SVG"成功"，failed→红色 x-circle SVG"失败"，running→琥珀色 loader SVG（带旋转动画）"运行中"，cancelled/interrupted→灰色 minus-circle SVG"已取消"。所有图标使用内联 SVG（沿用项目现有 Feather/Lucide 风格），禁止 emoji。添加 `aria-label`。验证：图标和文本正确渲染，屏幕阅读器可读取
- [ ] 5.4 错误信息列实现两级展示：悬浮 tooltip 显示完整错误（短错误），点击展开行内详情或模态框（超 500 字符），支持复制到剪贴板。添加视觉提示（内联 SVG info 图标）。验证：tooltip 和展开功能正常工作
- [ ] 5.5 调整列宽分配，确保错误信息列获得足够宽度。验证：错误信息不再被过度截断

## 6. 前端排序与分页控件优化

- [ ] 6.1 排序列头改为内联 SVG 方向箭头图标（升序/降序/中性），点击切换排序方向。所有图标使用内联 SVG，禁止 emoji 或 Unicode 符号。验证：图标正确显示和切换
- [ ] 6.2 分页控件文本改为"上一页 | 下一页"并显示页码信息（如"第 2 页 / 共 5 页"）。验证：文本清晰无歧义，页码正确

## 7. 路径显示一致性

- [ ] 7.1 在前端渲染渡口配置路径时统一为相对路径格式。验证：所有路径显示格式一致

## 8. 分层清理机制

- [ ] 8.1 在 `sync_task.rs` repository 中实现 `cleanup_runtime_config_snapshots(retention_days)` 方法，将过期配置快照列置空（`UPDATE ... SET runtime_config_snapshot = NULL WHERE started_at < ?`），保留任务记录行。验证：过期配置快照被置空，任务记录行保留
- [ ] 8.2 在 scheduler tick 中调用配置快照清理逻辑（先于任务记录清理），使用 `runtime_config_retention_days` 设置。当 `runtime_config_retention_days` >= `log_retention_days` 时跳过。验证：scheduler tick 中配置快照按独立周期清理，顺序正确
- [ ] 8.3 确保配置快照清理不影响任务记录本身的清理逻辑（`log_retention_days`）。验证：两层清理独立运行，互不干扰

## 9. 集成验证

- [ ] 9.1 端到端验证：创建同步任务后，任务历史表格显示仓库、触发类型、完整运行时配置。验证：所有新增字段在 UI 中正确显示
- [ ] 9.2 端到端验证：触发网络类 git 错误后，错误类别正确归类为 network 而非 git_error。验证：错误分类语义正确
- [ ] 9.3 端到端验证：等待配置快照过期后，任务记录保留但配置快照被置空。验证：分层清理行为正确
- [ ] 9.4 编译验证：`cargo build` 和前端 `npm run build` 均通过无错误。验证：无编译错误

```

## openspec/changes/task-history-ux-optimization/specs/sync-execution/spec.md

- Source: openspec/changes/task-history-ux-optimization/specs/sync-execution/spec.md
- Lines: 1-68
- SHA256: 0019311756adff7156fbeb6ac3107dd86621d46d8bfcea7bc60abad670b22793

```md
## ADDED Requirements

### Requirement: 运行时配置快照记录

系统 SHALL 在创建同步任务时记录完整的运行时配置快照。运行时配置快照 SHALL 包含以下配置项的当时值：渡口根路径（root_path）、命名策略（naming_strategy）、同步类型（item_type）、源码分支（branch）、匹配源码根路径（source_path）、镜像模式（mirror）、生效代理（proxy）、排除规则（exclude_patterns）、本地路径覆盖（local_path_override）、生效同步频率（sync_frequency）。运行时配置快照 SHALL 以 JSON 格式存储在任务记录中。旧格式快照（仅含 root_path 和 naming_strategy）SHALL 通过 serde 默认值兼容反序列化。

#### Scenario: 记录完整运行时配置
- **WHEN** 系统创建同步任务时
- **THEN** 系统 SHALL 采集并存储当前 SyncItem 和关联 Dock 的完整运行时配置快照
- **AND** 快照 SHALL 包含 root_path、naming_strategy、item_type、branch、source_path、mirror、proxy、exclude_patterns、local_path_override 和 sync_frequency

#### Scenario: 配置快照不随源配置变更而变化
- **WHEN** 任务完成后用户修改了 SyncItem 或 Dock 的配置
- **THEN** 已记录的运行时配置快照 SHALL 保持创建时的值不变
- **AND** 用户可在任务历史中追溯任务执行时的实际配置

#### Scenario: 旧格式快照兼容
- **WHEN** 读取迁移前的旧任务记录（快照仅含 root_path 和 naming_strategy）
- **THEN** 系统 SHALL 通过 serde 默认值成功反序列化
- **AND** 缺失字段 SHALL 取类型默认值

### Requirement: 错误分类语义化

系统 SHALL 对同步执行过程中的错误进行语义化分类，区分网络错误、认证错误、仓库不存在、Git 操作错误等类别。对通过 git 客户端输出的错误，系统 SHALL 分析错误根因而非简单归为 Git 错误。

#### Scenario: 网络错误归类
- **WHEN** git 命令输出包含 "could not resolve host"、"connection refused"、"connection timeout"、"CONNECT tunnel failed"、"Failed to connect"、"SSL certificate" 等网络相关关键词
- **THEN** 系统 SHALL 将错误归类为 network 而非 git_error

#### Scenario: 认证错误归类
- **WHEN** git 命令输出包含 "401"、"authentication failed"、"not authorized"、"Invalid username or token" 等认证相关关键词
- **THEN** 系统 SHALL 将错误归类为 auth 而非 git_error

#### Scenario: 403 速率限制与认证区分
- **WHEN** git 命令输出包含 "403" 且同时包含 "rate limit" 关键词
- **THEN** 系统 SHALL 将错误归类为 api_rate_limit 而非 auth

#### Scenario: 403 认证失败
- **WHEN** git 命令输出包含 "403" 但不包含 "rate limit" 关键词
- **THEN** 系统 SHALL 将错误归类为 auth

#### Scenario: 仓库不存在归类
- **WHEN** git 命令输出包含 "repository not found"、"repository unavailable" 等仓库不存在相关关键词
- **THEN** 系统 SHALL 将错误归类为 not_found 而非 git_error

#### Scenario: 程序内部错误归类
- **WHEN** 错误由程序内部逻辑引起（如磁盘空间不足、文件系统错误等）
- **THEN** 系统 SHALL 将错误归类为对应的专项类别（如 disk_space）而非 git_error

#### Scenario: 真正的 Git 操作错误归类
- **WHEN** git 命令因 Git 本身的操作问题失败（如合并冲突、引用不存在等）
- **THEN** 系统 SHALL 将错误归类为 git_error

#### Scenario: 未匹配错误归类
- **WHEN** 错误输出不匹配任何已知关键词模式
- **THEN** 系统 SHALL 将错误归类为 unknown

### Requirement: 错误分类优先级

系统 SHALL 按固定优先级顺序匹配错误分类关键词。当错误输出匹配多个类别关键词时，系统 SHALL 按以下优先级从高到低返回第一个匹配的类别：network → auth → not_found → git_error → unknown。系统级错误（disk_space、api_rate_limit）SHALL 在调用 git stderr 关键词匹配之前由应用直接判断。

#### Scenario: 多关键词匹配优先级
- **WHEN** 错误输出同时匹配 network 和 auth 关键词
- **THEN** 系统 SHALL 按优先级返回 network 类别

#### Scenario: 系统级错误优先于 stderr 匹配
- **WHEN** 磁盘空间不足导致 git 命令失败
- **THEN** 系统 SHALL 在 stderr 关键词匹配之前判断为 disk_space 类别

```

## openspec/changes/task-history-ux-optimization/specs/task-history-ux/spec.md

- Source: openspec/changes/task-history-ux-optimization/specs/task-history-ux/spec.md
- Lines: 1-126
- SHA256: 20371ad1466b0718d2302ea873379efc4fd50d251751ed7697eb830208620b55

[TRUNCATED]

```md
## Purpose

定义任务历史页面的用户体验规范，涵盖表格列设计、状态显示方式、错误信息展示、排序与分页控件、文件变更列展示等前端行为要求，确保用户能高效追溯同步执行结果。

## ADDED Requirements

### Requirement: 仓库与触发类型列

系统 SHALL 在任务历史表格中显示"仓库"列和"触发类型"列。仓库列 SHALL 显示任务关联的仓库名称。触发类型列 SHALL 显示任务的触发来源（手动触发或自动调度触发）。

#### Scenario: 显示仓库列
- **WHEN** 用户查看任务历史表格
- **THEN** 表格中 SHALL 包含"仓库"列，显示任务关联的仓库名称

#### Scenario: 显示触发类型列
- **WHEN** 用户查看任务历史表格
- **THEN** 表格中 SHALL 包含"触发类型"列，显示"手动触发"或"自动调度"

### Requirement: 错误信息完整展示

系统 SHALL 在错误信息列中显示截断的错误摘要，同时通过鼠标悬浮 tooltip 显示完整错误信息。对于超长错误信息（超过 500 字符），系统 SHALL 支持点击展开行内详情或弹出模态框，并支持复制到剪贴板。错误单元格 SHALL 显示视觉提示（内联 SVG info 图标）表明可交互。错误信息列的列宽 SHALL 合理分配，避免其它列过宽浪费空间。

#### Scenario: 错误信息截断显示
- **WHEN** 错误信息长度超过列宽
- **THEN** 表格中显示截断的错误摘要
- **AND** 鼠标悬浮时通过 tooltip 显示完整错误信息
- **AND** 错误单元格 SHALL 显示视觉提示表明可交互

#### Scenario: 超长错误信息展开
- **WHEN** 错误信息超过 500 字符
- **THEN** 点击错误单元格 SHALL 展开行内详情或弹出模态框
- **AND** 展开内容 SHALL 支持复制到剪贴板

#### Scenario: 列宽合理分配
- **WHEN** 表格渲染时
- **THEN** 错误信息列 SHALL 获得足够的列宽以显示有意义的内容
- **AND** 其它列不应过宽导致空间浪费

### Requirement: 状态列显示优化

系统 SHALL 使用彩色 SVG 图标加简短文本标签的方式显示任务状态。所有图标 SHALL 使用内联 SVG（沿用项目现有 Feather/Lucide 风格），SHALL NOT 使用 emoji。状态显示 SHALL 具备自解释性，用户无需对照图例即可理解状态含义。

#### Scenario: 状态显示 - 成功
- **WHEN** 任务状态为 success
- **THEN** 状态列 SHALL 显示绿色 check-circle SVG 图标和"成功"文本标签

#### Scenario: 状态显示 - 失败
- **WHEN** 任务状态为 failed
- **THEN** 状态列 SHALL 显示红色 x-circle SVG 图标和"失败"文本标签

#### Scenario: 状态显示 - 运行中
- **WHEN** 任务状态为 running
- **THEN** 状态列 SHALL 显示琥珀色 loader SVG 图标（带旋转动画）和"运行中"文本标签

#### Scenario: 状态显示 - 已取消
- **WHEN** 任务状态为 cancelled 或 interrupted
- **THEN** 状态列 SHALL 显示灰色 minus-circle SVG 图标和"已取消"文本标签

#### Scenario: 可访问性标签
- **WHEN** 屏幕阅读器读取状态列
- **THEN** SHALL 读取到完整的状态文本标签

### Requirement: 文件变更列合并展示

系统 SHALL 将文件变更的三列（新增、修改、删除）合并为单一"文件变更"列，使用紧凑格式展示（如 `+5 ~3 -1`），零值项省略。三种变更数量 SHALL 使用颜色区分：绿色表示新增、琥珀色表示修改、红色表示删除。

#### Scenario: 合并列紧凑展示
- **WHEN** 任务有文件变更
- **THEN** 单列 SHALL 以紧凑格式展示三种变更数量（如 `+5 ~3 -1`）
- **AND** 零值项 SHALL 省略（如仅有新增和删除时显示 `+5 -1`）

#### Scenario: 无文件变更
- **WHEN** 任务无任何文件变更
- **THEN** 文件变更列 SHALL 显示 `--`

### Requirement: 排序控件图标化

系统 SHALL 使用内联 SVG 方向箭头图标表示排序状态，替代文字描述。所有图标 SHALL 使用内联 SVG，SHALL NOT 使用 emoji 或 Unicode 符号字符。点击排序列 SHALL 在升序和降序之间切换，图标 SHALL 相应变化。

#### Scenario: 排序方向图标

```

Full source: openspec/changes/task-history-ux-optimization/specs/task-history-ux/spec.md

## openspec/changes/task-history-ux-optimization/specs/task-log-management/spec.md

- Source: openspec/changes/task-history-ux-optimization/specs/task-log-management/spec.md
- Lines: 1-40
- SHA256: e51ffbb79af2bfe07e3f5a3314df990e425763e720e4cfa6187ff549ea0ba0be

```md
## ADDED Requirements

### Requirement: 运行时配置快照分层清理

系统 SHALL 对任务运行时配置快照实施独立的清理策略，其保留周期 SHALL 短于任务记录本身的保留周期。运行时配置快照的清理 SHALL 在 scheduler tick 中自动执行，在任务记录清理之前运行，清理频率和保留周期 SHALL 可配置。当运行时配置快照保留天数大于等于任务记录保留天数时，系统 SHALL 跳过配置快照的独立清理（因任务记录清理已覆盖）。

#### Scenario: 配置快照短于任务记录保留
- **WHEN** 自动清理触发时且 `runtime_config_retention_days` < `log_retention_days`
- **THEN** 运行时配置快照 SHALL 按独立的保留天数清理（默认 14 天），将过期快照列置空（NULL）
- **AND** 任务记录本身 SHALL 继续按现有保留天数清理（默认 30 天）

#### Scenario: 配置快照清理频率可配置
- **WHEN** 用户修改运行时配置快照清理保留天数设置
- **THEN** 下次自动清理 SHALL 使用新的保留天数

#### Scenario: 配置快照清理不影响任务记录
- **WHEN** 运行时配置快照被清理后（列置空）
- **THEN** 对应任务记录 SHALL 保留（在任务记录自身的保留周期内）
- **AND** 任务记录中的运行时配置快照字段 SHALL 为 NULL

#### Scenario: 配置快照清理先于任务记录清理
- **WHEN** scheduler tick 同时触发配置快照清理和任务记录清理
- **THEN** 配置快照清理 SHALL 先执行
- **AND** 任务记录清理 SHALL 后执行
- **AND** 即将被任务记录清理删除的行不会被无意义地置空

#### Scenario: 保留天数大于等于任务记录时跳过
- **WHEN** `runtime_config_retention_days` >= `log_retention_days`
- **THEN** 系统 SHALL 跳过配置快照的独立清理
- **AND** 任务记录清理已覆盖配置快照的清理需求

#### Scenario: 手动清理不影响配置快照分层策略
- **WHEN** 用户手动调用 `POST /api/logs/cleanup` 带筛选参数
- **THEN** 手动清理 SHALL 删除完整任务记录（包括配置快照）
- **AND** 自动分层清理 SHALL 独立于手动清理执行

#### Scenario: 配置快照已清理后的幂等性
- **WHEN** 配置快照已被置空后再次触发清理
- **THEN** 系统 SHALL 正常执行不报错
- **AND** 已为 NULL 的快照列保持不变

```
