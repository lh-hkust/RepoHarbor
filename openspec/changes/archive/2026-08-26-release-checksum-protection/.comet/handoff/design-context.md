# Comet Design Handoff

- Change: release-checksum-protection
- Phase: design
- Mode: compact
- Context hash: 812cd4d7aaec791b5279f9bfa3243d505f0a48c5ec312329f5d93e927c3c20b7

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/release-checksum-protection/proposal.md

- Source: openspec/changes/release-checksum-protection/proposal.md
- Lines: 1-26
- SHA256: 3a6be9d8b559fb6dab4784a5b332f661cce5de367ca72b5e8f9abf263d16f7dd

```md
## Why

当前 Release 同步在 `checksum_protection` 开启时仅在校验 manifest 后清理旧文件，但无法检测已下载制品的 checksum 是否在远端发生了变化。当作者重新上传同一 Release 制品（内容不同）或删除后重建 Release 时，本地文件被静默覆盖，用户无感知。对于供应链攻击场景（恶意篡改制品），缺乏高亮警告和手动确认机制，存在安全风险。

## What Changes

- 新增 checksum mismatch 检测：在 Release 同步预览阶段，对比 manifest 中存储的 checksum 与远端新下载文件的 checksum
- 新增 mismatch 警告分类：checksum 变化时标记为 warning，在预览结果中展示变化详情（文件名、旧/新 checksum）
- 新增用户决策机制：execute 阶段遇到 mismatch 时，提供选项（覆盖/保留旧文件/取消）
- `checksum_protection` 默认开启（当前默认关闭）
- 前端展示 checksum mismatch 警告，支持用户在预览阶段查看并决策

## Capabilities

### New Capabilities
- `release-checksum-protection`: Release 制品 checksum 变化检测与用户决策——预览阶段检测 mismatch、分类警告、execute 阶段提供用户选项

### Modified Capabilities
- `sync-execution`: Release 同步流程增加 checksum mismatch 检测步骤，预览结果包含 mismatch 信息，execute 阶段支持用户决策参数

## Impact

- **后端**: `releases.rs` 的 `sync_releases` 函数需重构，preview 阶段返回 mismatch 信息，execute 阶段接受用户决策参数
- **API**: `POST /api/releases/sync` 的 preview/execute 响应新增 mismatch 字段
- **前端**: 预览结果展示 checksum mismatch 警告，提供决策选项
- **模型**: `ReleaseFilter.checksum_protection` 默认值从 `false` 改为 `true`
- **manifest**: `.repoharbor-manifest.json` 结构不变，但使用频率增加
```

## openspec/changes/release-checksum-protection/design.md

- Source: openspec/changes/release-checksum-protection/design.md
- Lines: 1-74
- SHA256: 62210c9fa5150b296b3d281c2f5884ecc120d1648c56a7b50f463cc57fbfb1ca

```md
## Context

当前 Release 同步流程中，`checksum_protection` 标志控制是否在清理旧文件时验证 checksum，但无法检测远端制品内容变化。`sync_releases` 函数在下载后直接覆盖本地文件，不比较新旧 checksum。manifest 文件（`.repoharbor-manifest.json`）已存储每个文件的 sha256，但仅用于清理时的验证。

异步任务管理器（async-task-manager）已将同步流程改为 preview→execute 两步式，SSE 推送进度。checksum mismatch 检测应嵌入此流程。

## Goals / Non-Goals

**Goals:**
- 在 preview 阶段检测 checksum mismatch（本地 manifest 与新下载文件对比）
- 在 preview 结果中返回 mismatch 信息（文件名、旧/新 checksum）
- 在 execute 阶段提供用户决策参数（覆盖/保留/跳过）
- `checksum_protection` 默认值改为 `true`
- 前端展示 mismatch 警告并提供决策选项

**Non-Goals:**
- 区分"重新上传"与"删除+重建"（无法从客户端可靠判断意图）
- Checksum 导入导出（已否决）
- 回收站机制（已否决）
- 修改 Release 存储目录结构（已使用 `{tag_name}/` 子目录）

## Decisions

### D1: Mismatch 检测时机——preview 阶段下载临时文件后对比

**选择**: 在 preview 阶段下载到临时目录后，计算 checksum 与 manifest 对比。

**替代方案**: 在 execute 阶段检测（太晚，用户已确认执行）。

**理由**: preview 阶段已有下载逻辑（clone + compare），在此阶段检测 mismatch 可让用户在确认前看到警告。临时文件复用 preview cache 机制。

### D2: Mismatch 信息通过 SSE 推送

**选择**: preview 任务完成时，SSE `task_completed` 事件包含 `checksum_mismatches` 数组。

**替代方案**: 新增 API 端点查询 mismatch。

**理由**: 复用现有 SSE 通道，无需新增端点。前端已在监听 SSE 事件。

### D3: 用户决策通过 execute 请求参数传递（必填）

**选择**: `POST /api/sync/execute` 新增 `checksum_action` 参数。当 preview 检测到 mismatch 时，此参数为**必填**，值为 `overwrite` | `keep_existing` | `skip_mismatched`。未提供时返回 400 错误，要求用户明确选择。

**替代方案 A**: 默认 `overwrite`（放弃保护，不合理）。
**替代方案 B**: 逐文件决策（过于复杂，对镜像工具不必要）。

**理由**: 该功能的核心目的是保护已同步文件。静默覆盖等于放弃保护，必须要求用户明确确认。前端展示 mismatch 警告后，用户必须选择一个操作才能继续。

### D4: 定时调度场景——默认 skip_mismatched + 日志记录

**选择**: 定时调度触发同步时，checksum_action 默认为 `skip_mismatched`，保留本地文件不被覆盖，始终记录 mismatch 日志（warn 级别）。用户可通过全局设置 `scheduled_checksum_action` 覆盖默认行为。

**替代方案 A**: 定时调度默认 `overwrite`（放弃保护，不合理）。
**替代方案 B**: 定时调度遇到 mismatch 暂停等待手动确认（会阻塞调度器）。

**理由**: 该功能的核心目的是防止恶意攻击或作者单方面清空仓库导致已同步文件丢失。定时调度无人值守，默认 `skip_mismatched` 保留本地文件更安全。用户可手动 review 后选择 overwrite。

### D4b: 跳过文件与保留策略的交互

**选择**: 当 `checksum_action=skip_mismatched` 时，跳过的 mismatch 文件路径加入 `keep` 集合，防止被 `clean_old_releases` 误删。

**理由**: 当前 `clean_old_releases` 删除不在 `downloaded` 集合中的文件。跳过的 mismatch 文件不在 `downloaded` 中，但应保留。加入 `keep` 集合可确保它们不被清理。

### D5: checksum_protection 默认值改为 true

**选择**: 修改 `ReleaseFilter::default()` 中 `checksum_protection` 为 `true`。

**理由**: 安全功能应默认开启，用户可选择关闭。现有用户升级时 manifest 已存在，无破坏性影响。

## Risks / Trade-offs

- [Preview 耗时增加] → checksum 计算使用 `spawn_blocking`，不阻塞异步运行时；仅对 `checksum_protection` 开启的项计算
- [临时文件占用空间] → 复用 preview cache 目录，execute 后自动清理
- [全局决策可能不够精细] → 对镜像工具场景足够；如需逐文件决策可后续迭代
- [默认开启可能影响现有用户] → 升级后首次同步仅多计算 checksum，不改变文件内容；manifest 已存在则无额外开销
```

## openspec/changes/release-checksum-protection/tasks.md

- Source: openspec/changes/release-checksum-protection/tasks.md
- Lines: 1-38
- SHA256: e61095dcf7e722ab14e3a06bd8c3c3ac0f7b7d689695c3cdfc2ca12c020bd4d7

```md
## 1. 数据模型与类型

- [ ] 1.1 在 `releases.rs` 中定义 `ChecksumMismatch` 结构体（path, old_checksum, new_checksum）
- [ ] 1.2 在 `releases.rs` 中定义 `ChecksumAction` 枚举（Overwrite, KeepExisting, SkipMismatched）
- [ ] 1.3 修改 `ReleaseFilter::default()` 中 `checksum_protection` 默认值为 `true`
- [ ] 1.4 修改 `SyncResult` 结构体，新增 `checksum_mismatches: Vec<ChecksumMismatch>` 字段

## 2. 后端 mismatch 检测

- [ ] 2.1 在 `sync_releases` 的 preview 阶段，下载后计算 checksum 并与 manifest 对比
- [ ] 2.2 检测到 mismatch 时，将 `ChecksumMismatch` 添加到 `SyncResult.checksum_mismatches`
- [ ] 2.3 在 `sync_releases` 的 execute 阶段，根据 `ChecksumAction` 参数处理 mismatch 文件
- [ ] 2.4 实现 `overwrite` 逻辑：覆盖本地文件，更新 manifest
- [ ] 2.5 实现 `keep_existing` 逻辑：保留本地文件，仅更新非 mismatch 的 manifest 条目
- [ ] 2.6 实现 `skip_mismatched` 逻辑：跳过 mismatch 文件下载，保留旧 manifest 条目
- [ ] 2.7 定时调度场景：默认使用 `skip_mismatched`，记录 mismatch 日志（warn 级别）
- [ ] 2.8 支持全局设置 `scheduled_checksum_action`（默认 skip_mismatched，可选 overwrite）
- [ ] 2.9 跳过的 mismatch 文件加入 `keep` 集合，防止被保留策略清理

## 3. API 适配

- [ ] 3.1 修改 `POST /api/sync/execute` 接受 `checksum_action` 参数；mismatch 存在时必填，未提供返回 400
- [ ] 3.2 修改 SSE `task_completed` 事件，包含 `checksum_mismatches` 数组
- [ ] 3.3 修改 preview 响应，包含 `checksum_mismatches` 信息

## 4. 前端适配

- [ ] 4.1 在 `api.ts` 中添加 `checksumAction` 参数到 execute 请求
- [ ] 4.2 在 `domain.ts` 中添加 `ChecksumMismatch` 类型定义
- [ ] 4.3 在预览结果中展示 checksum mismatch 警告（文件名、旧/新 checksum）
- [ ] 4.4 添加 mismatch 决策 UI：检测到 mismatch 时必须选择操作才能继续（覆盖/保留/跳过）
- [ ] 4.5 在 `i18n.ts` 中添加相关翻译键

## 5. 构建与测试

- [ ] 5.1 验证 `cargo build --release` 通过
- [ ] 5.2 验证 `cargo test` 通过
- [ ] 5.3 验证 `npm run build` 通过
- [ ] 5.4 集成测试：mismatch 检测 → 警告展示 → 用户决策 → 执行
```

## openspec/changes/release-checksum-protection/specs/release-checksum-protection/spec.md

- Source: openspec/changes/release-checksum-protection/specs/release-checksum-protection/spec.md
- Lines: 1-101
- SHA256: 23b3291e98d2d965cc0f50d9301b6fee23364e6a59cd199dc3237f1f0af7e8c1

[TRUNCATED]

```md
## ADDED Requirements

### Requirement: Checksum mismatch detection
The system SHALL detect checksum mismatches during release sync preview by comparing the stored manifest checksum with the newly downloaded file's checksum.

#### Scenario: Mismatch detected during preview
- **WHEN** `checksum_protection` is enabled
- **AND** a release asset is downloaded during preview
- **AND** the manifest contains a previous checksum for the same asset path
- **AND** the new file's checksum differs from the stored checksum
- **THEN** the system records a `ChecksumMismatch` entry containing the asset path, old checksum, and new checksum

#### Scenario: No mismatch when checksum matches
- **WHEN** `checksum_protection` is enabled
- **AND** a release asset is downloaded during preview
- **AND** the manifest contains a previous checksum for the same asset path
- **AND** the new file's checksum matches the stored checksum
- **THEN** no `ChecksumMismatch` entry is recorded

#### Scenario: New asset has no mismatch
- **WHEN** a release asset is downloaded during preview
- **AND** the manifest does not contain a previous checksum for the asset path
- **THEN** no `ChecksumMismatch` entry is recorded

### Requirement: Mismatch information in preview result
The system SHALL include checksum mismatch information in the preview task completion result.

#### Scenario: Preview result contains mismatches
- **WHEN** a preview task completes with `checksum_protection` enabled
- **AND** one or more checksum mismatches were detected
- **THEN** the SSE `task_completed` event includes a `checksum_mismatches` array
- **AND** each entry contains `path`, `old_checksum`, and `new_checksum`

#### Scenario: Preview result with no mismatches
- **WHEN** a preview task completes with `checksum_protection` enabled
- **AND** no checksum mismatches were detected
- **THEN** the `checksum_mismatches` array is empty or absent

### Requirement: User decision for checksum action
The system SHALL require a user decision parameter during execute when checksum mismatches were detected during preview.

#### Scenario: Execute requires checksum_action when mismatches exist
- **WHEN** execute is called after a preview that detected checksum mismatches
- **AND** no `checksum_action` parameter is provided
- **THEN** the system returns `400 Bad Request` with message "checksum_action is required when mismatches were detected"

#### Scenario: Overwrite mismatched files
- **WHEN** execute is called with `checksum_action=overwrite`
- **AND** checksum mismatches were detected during preview
- **THEN** the system overwrites the local files with the new versions
- **AND** updates the manifest with the new checksums

#### Scenario: Keep existing files
- **WHEN** execute is called with `checksum_action=keep_existing`
- **AND** checksum mismatches were detected during preview
- **THEN** the system preserves the local files with the old checksums
- **AND** does not overwrite the mismatched files
- **AND** updates the manifest only for non-mismatched files

#### Scenario: Skip mismatched files
- **WHEN** execute is called with `checksum_action=skip_mismatched`
- **AND** checksum mismatches were detected during preview
- **THEN** the system skips downloading the mismatched files entirely
- **AND** retains the old files and old manifest entries
- **AND** adds skipped file paths to the retention keep set

#### Scenario: No mismatches, checksum_action not required
- **WHEN** execute is called after a preview that detected no checksum mismatches
- **THEN** the system proceeds normally regardless of `checksum_action`

### Requirement: Scheduled sync checksum handling
The system SHALL handle checksum mismatches in scheduled sync by using a default action and logging warnings.

#### Scenario: Scheduled sync with mismatch defaults to skip
- **WHEN** a scheduled sync detects checksum mismatches
- **AND** no `scheduled_checksum_action` setting is configured
- **THEN** the system uses `skip_mismatched` as the default action
- **AND** logs a warning for each mismatched file with path, old checksum, and new checksum
- **AND** adds the skipped file paths to the retention keep set


```

Full source: openspec/changes/release-checksum-protection/specs/release-checksum-protection/spec.md

## openspec/changes/release-checksum-protection/specs/sync-execution/spec.md

- Source: openspec/changes/release-checksum-protection/specs/sync-execution/spec.md
- Lines: 1-16
- SHA256: 147225142e88363e9b3dc2687156ee79271e1558a2228d2dbe73324092f32334

```md
## MODIFIED Requirements

### Requirement: Release sync flow
The system SHALL execute release sync asynchronously, returning HTTP 202 + task_id. When `checksum_protection` is enabled, the preview step SHALL detect checksum mismatches between stored manifest entries and newly downloaded files, and the execute step SHALL accept a `checksum_action` parameter to handle mismatches.

#### Scenario: Async release sync with mismatch detection
- **WHEN** client sends `POST /api/releases/sync` with item_id
- **THEN** system returns `202 { task_id, status: "pending" }`
- **AND** system executes release sync asynchronously with SSE progress
- **AND** if `checksum_protection` is enabled, system detects checksum mismatches during preview

#### Scenario: Execute with checksum action
- **WHEN** client sends `POST /api/sync/execute` with preview_id and `checksum_action`
- **THEN** system applies the specified action for mismatched files
- **AND** `overwrite` replaces local files and updates manifest
- **AND** `keep_existing` preserves local files, updates only non-mismatched manifest entries
- **AND** `skip_mismatched` skips mismatched files entirely, retains old manifest entries
```
