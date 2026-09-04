# Comet Design Handoff

- Change: sync-config-safety
- Phase: design
- Mode: compact
- Context hash: b95077d07b4e1516fd9a6394c6279af72634a248a11ffd7af6f476928848849f

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/sync-config-safety/proposal.md

- Source: openspec/changes/sync-config-safety/proposal.md
- Lines: 1-35
- SHA256: 5dc94f1489351f7e9d9a2655096bd1c31554739785131d5cf95dfada47e537c4

```md
## Why

当前 `PATCH /api/sync-items/:id` 直接修改同步项配置，无任何预览或影响提示。`ItemPatch` 中 `branch`、`local_path_override`、`mirror`、`exclude_patterns`、`release_filter` 五个字段的变更都会导致本地文件与配置脱节，制造"孤儿文件"：

- **`branch` 变更**：切换分支后，旧分支的文件残留在磁盘上，新分支覆盖写入。
- **`local_path_override` 变更**：目标路径改变，旧路径下的文件成为孤儿。
- **`mirror` 切换**：从 mirror 模式切换到普通模式（或反向），文件结构不同，旧文件残留。
- **`exclude_patterns` 收窄**：之前排除的文件现在会被同步，但已有文件不会被自动清理。
- **`release_filter` 变更**：收窄 filter 后旧 release 资产残留。

渡口（Dock）编辑已有安全预览机制（`edit-preview` + `DockEditPreviewModal`），但同步项配置变更完全没有类似保护。

## What Changes

- 新增配置变更预览能力：在用户提交配置变更前，预览该变更对磁盘文件的影响（孤儿文件、覆盖文件等），不执行实际同步
- 前端编辑流程变更为"预览→确认→提交"，用户在提交前可查看变更影响
- 新增配置变更脏标记机制：配置变更后标记同步项需要清理，下次同步时自动处理孤儿文件并在同步报告中告知清理结果
- `release_filter` 收窄场景复用已有的 release 清理能力，不额外提供 preview

## Capabilities

### New Capabilities

- `sync-config-preview`: 同步项配置变更前的轻量预览——报告配置变更对文件的影响（孤儿文件、覆盖文件等）
- `dirty-flag-cleanup`: 配置变更后的脏标记与自动清理——变更时标记 dirty，下次同步自动清理孤儿文件并报告

### Modified Capabilities

- `sync-item-management`: 配置变更流程增加预览确认步骤

## Impact

- **代码**：涉及服务端路由层、数据模型层、仓库层、路径计算模块、同步引擎、前端编辑组件
- **数据库**：`sync_items` 表需新增字段支持脏标记
- **API**：新增配置预览端点，现有 PATCH 端点行为不变
- **测试**：预览端点、脏标记生命周期、孤儿文件清理
```

## openspec/changes/sync-config-safety/design.md

- Source: openspec/changes/sync-config-safety/design.md
- Lines: 1-55
- SHA256: 776e14d7d5b2de52d4d84c4d21b66d23a75f6995d035d47fe8e7fb90bdf4b284

```md
## Context

当前 `PATCH /api/sync-items/:id` 直接修改同步项配置，无预览和保护。渡口（Dock）编辑已有 `edit-preview` + `DockEditPreviewModal` 的安全预览模式可参考。同步引擎已有 `is_path_descendant()` 路径守卫和 `resolve_dest_path()` 路径计算函数可复用。

## Goals / Non-Goals

**Goals:**
- 用户修改危险配置字段前可预览文件影响
- 配置变更后自动标记 dirty，下次同步清理孤儿文件
- 前端编辑流程变更为"预览→确认→提交"

**Non-Goals:**
- 不实现 Release filter 收窄的额外 preview（已有 `clean_old_releases` 自动清理）
- 不实现同步项删除预览（已实现 `item_deletion_preview`）
- 不实现 Dock 编辑预览（已实现）
- 不修改同步引擎核心逻辑（仅增加清理步骤）

## Decisions

### D1: 预览端点采用同步轻量扫描，不复用 Release 异步 preview

**选择**：新增独立的同步轻量预览端点，仅扫描磁盘现有文件 + 路径计算对比。

**替代方案**：复用 `POST /api/docks/:id/edit-preview` 的异步 preview 模式。

**理由**：Dock edit-preview 是异步的（需要计算 release 清理等），而同步项配置变更的预览只需要对比旧路径和新路径下的磁盘文件，计算量小，适合同步返回。异步模式增加前端轮询复杂度，收益不大。

### D2: dirty 标记持久化到数据库

**选择**：在 `sync_items` 表新增 `dirty` 布尔列。

**替代方案**：内存标记（重启后丢失）。

**理由**：同步是异步流程，服务重启后 dirty 状态必须保留，否则孤儿文件永远无法被清理。数据库持久化是最可靠的方案。

### D3: 孤儿文件清理在同步引擎 Phase 1 前执行

**选择**：在 `execute_sync_phases` 的 Phase 1（准备阶段）前增加 dirty 清理步骤。

**替代方案**：在 API 层 PATCH 时立即清理。

**理由**：API 层无法确定哪些文件真正是孤儿（需要路径计算 + 磁盘扫描），且清理可能耗时。同步引擎已有完整的路径计算和文件操作能力，在同步前清理是最自然的时机。

### D4: release_filter 收窄不额外做 preview

**选择**：`release_filter` 收窄场景依赖已有的 `clean_old_releases` 自动清理。

**替代方案**：为 release_filter 收窄单独实现 preview。

**理由**：交叉分析确认 `clean_old_releases` 已自动处理旧 release 资产，额外 preview 属于过度设计。release_filter 收窄仍标记 dirty，下次同步时自动清理。

## Risks / Trade-offs

- **[预览扫描大目录耗时]** → 限制扫描深度或文件数上限，超过时返回截断提示
- **[dirty 清理误删用户文件]** → 清理前记录日志，清理的文件列表写入同步报告；仅清理路径计算确认的孤儿文件，不清理不确定的文件
- **[前端流程变长降低效率]** → 仅危险字段变更触发预览，非危险字段直接提交；预览结果可一键确认
```

## openspec/changes/sync-config-safety/tasks.md

- Source: openspec/changes/sync-config-safety/tasks.md
- Lines: 1-31
- SHA256: a700b093e2bd1178bcfe1d005d121a934f5cfd6e706dc2d917f42536bee95618

```md
## 1. 数据模型与数据库迁移

- [ ] 1.1 在 `SyncItem` 模型中新增 `dirty` 布尔字段，验证模型编译通过
- [ ] 1.2 新增数据库迁移：`sync_items` 表增加 `dirty BOOLEAN NOT NULL DEFAULT 0` 列，验证迁移执行成功
- [ ] 1.3 在 `SyncItemRepository` trait 中新增 `mark_dirty` 和 `clear_dirty` 方法，验证编译通过

## 2. 配置变更预览端点

- [ ] 2.1 新增 `ConfigPreviewResult` 响应结构（孤儿文件列表、覆盖文件数、路径映射、总大小），验证编译通过
- [ ] 2.2 实现 `POST /api/sync-items/:id/config-preview` handler：接收 `ItemPatch`，对比旧配置与新配置的路径差异，扫描磁盘文件，返回预览结果，验证单元测试通过
- [ ] 2.3 注册路由并验证端点可通过 HTTP 请求访问

## 3. 危险字段变更自动标记 dirty

- [ ] 3.1 修改 `PATCH /api/sync-items/:id` handler：检测 `ItemPatch` 中是否包含危险字段（branch/local_path_override/mirror/exclude_patterns/release_filter），若包含则在更新后调用 `mark_dirty`，验证单元测试通过
- [ ] 3.2 验证仅修改非危险字段时不标记 dirty

## 4. 同步引擎 dirty 清理

- [ ] 4.1 在同步执行流程中，Phase 1 前增加 dirty 清理步骤：计算旧配置路径下的孤儿文件，删除并记录清理结果，验证单元测试通过
- [ ] 4.2 清理完成后调用 `clear_dirty`，验证 dirty 标记被正确清除
- [ ] 4.3 清理失败时保持 dirty 标记并记录错误日志，验证不阻塞同步继续执行

## 5. 前端适配

- [ ] 5.1 同步项编辑弹窗增加"预览变更"按钮，调用 config-preview 端点并展示预览结果，验证 UI 交互正常
- [ ] 5.2 同步项列表增加 dirty 状态标识（"待清理"标签），验证标识在 dirty 时显示、同步完成后消失

## 6. 集成验证

- [ ] 6.1 端到端测试：修改 branch → 预览显示孤儿 → 确认提交 → 标记 dirty → 同步执行 → 清理孤儿 → dirty 清除，验证完整流程
- [ ] 6.2 运行完整测试套件，确认无回归
```

## openspec/changes/sync-config-safety/specs/dirty-flag-cleanup/spec.md

- Source: openspec/changes/sync-config-safety/specs/dirty-flag-cleanup/spec.md
- Lines: 1-63
- SHA256: da21fa07b00157138cff3c638c162150aaa50afc2eb2e91851f392adab6a138c

```md
## Purpose

在同步项配置变更后标记其需要清理，下次同步时自动处理孤儿文件并在同步报告中告知用户清理结果。

## ADDED Requirements

### Requirement: Dirty flag on config change

系统 SHALL 在同步项的危险配置字段被修改后，将该同步项标记为"需要清理"（dirty）。

#### Scenario: Mark dirty on branch change

- **WHEN** 同步项的 branch 字段被修改
- **THEN** 系统将该同步项标记为 dirty

#### Scenario: Mark dirty on local_path_override change

- **WHEN** 同步项的 local_path_override 字段被修改
- **THEN** 系统将该同步项标记为 dirty

#### Scenario: Mark dirty on mirror toggle

- **WHEN** 同步项的 mirror 字段被切换
- **THEN** 系统将该同步项标记为 dirty

#### Scenario: No dirty on safe field change

- **WHEN** 同步项仅修改非危险字段（sync_frequency、proxy）
- **THEN** 系统不标记 dirty

### Requirement: Auto-cleanup on next sync

系统 SHALL 在 dirty 同步项的下一次同步执行时，在同步前自动清理孤儿文件。

#### Scenario: Dirty item cleanup before sync

- **WHEN** 一个 dirty 同步项开始执行同步
- **THEN** 系统在同步写入前清理因上次配置变更产生的孤儿文件
- **AND** 同步完成后清除 dirty 标记

#### Scenario: Cleanup result in sync report

- **WHEN** dirty 同步项的自动清理完成
- **THEN** 同步报告包含清理结果（清理的文件数、释放的空间大小）

#### Scenario: Cleanup failure does not block sync

- **WHEN** dirty 同步项的自动清理部分失败（如文件被占用）
- **THEN** 系统记录清理失败信息但不阻塞同步继续执行
- **AND** 保持 dirty 标记，下次同步时重试

### Requirement: Dirty status visibility

系统 SHALL 在前端展示同步项的 dirty 状态，让用户了解哪些同步项有待清理的孤儿文件。

#### Scenario: Dirty indicator in item list

- **WHEN** 同步项被标记为 dirty
- **THEN** 前端在同步项列表中显示"待清理"标识

#### Scenario: Dirty cleared after sync

- **WHEN** dirty 同步项完成同步且清理成功
- **THEN** 前端更新状态，移除"待清理"标识
```

## openspec/changes/sync-config-safety/specs/sync-config-preview/spec.md

- Source: openspec/changes/sync-config-safety/specs/sync-config-preview/spec.md
- Lines: 1-57
- SHA256: 6f668c0dbb568ace7b548137d109a3f62348044ec9a6b845cd9c27f874c8c810

```md
## Purpose

在用户修改同步项的危险配置字段前，提供文件影响预览，防止用户无意识地制造孤儿文件或覆盖已有文件。

## ADDED Requirements

### Requirement: Config change preview

系统 SHALL 在用户修改同步项的危险配置字段（branch、local_path_override、mirror、exclude_patterns、release_filter）前，提供配置变更预览能力，展示该变更对磁盘文件的影响。

#### Scenario: Branch change preview

- **WHEN** 用户请求修改同步项的 branch 字段
- **THEN** 系统返回预览结果，包含：旧路径下的文件将成为孤儿文件、新路径下已有文件将被覆盖、受影响文件数和总大小

#### Scenario: Local path override change preview

- **WHEN** 用户请求修改同步项的 local_path_override 字段
- **THEN** 系统返回预览结果，包含：旧路径文件将成为孤儿、新路径覆盖情况

#### Scenario: Mirror toggle preview

- **WHEN** 用户请求切换同步项的 mirror 模式
- **THEN** 系统返回预览结果，说明模式切换后的文件结构差异

#### Scenario: Exclude patterns narrowing preview

- **WHEN** 用户请求收窄 exclude_patterns（移除某些排除规则）
- **THEN** 系统返回预览结果，说明之前排除的文件现在将被同步覆盖

#### Scenario: Safe field change no preview

- **WHEN** 用户仅修改非危险字段（如 sync_frequency、proxy）
- **THEN** 系统不触发预览，直接允许提交

#### Scenario: Preview does not execute sync

- **WHEN** 用户请求配置变更预览
- **THEN** 系统仅计算和展示影响，不执行任何实际同步操作

### Requirement: Preview result structure

预览结果 SHALL 包含以下信息：受影响文件的旧路径到新路径映射、将成为孤儿的文件列表及总大小、将被覆盖的文件数、变更类型标签。

#### Scenario: Preview result contains orphan info

- **WHEN** 配置变更导致旧路径文件成为孤儿
- **THEN** 预览结果包含孤儿文件列表和总大小

#### Scenario: Preview result contains overwrite info

- **WHEN** 配置变更导致新路径下已有文件将被覆盖
- **THEN** 预览结果包含将被覆盖的文件数

#### Scenario: Preview result no impact

- **WHEN** 配置变更不影响任何磁盘文件（如目标路径不存在）
- **THEN** 预览结果明确标注"无文件影响"
```

## openspec/changes/sync-config-safety/specs/sync-item-management/spec.md

- Source: openspec/changes/sync-config-safety/specs/sync-item-management/spec.md
- Lines: 1-33
- SHA256: cf1d40107fed2c5a21218d575edb884594574f2df2b46c2335d28845f2f6a0b8

```md
## MODIFIED Requirements

### Requirement: Sync item CRUD endpoints

系统 SHALL 提供同步项的 CRUD 端点：POST /api/items 批量创建，GET /api/items 列表查询，GET /api/items/:id 详情，PATCH /api/items/:id 部分更新，DELETE /api/items/:id 删除，POST /api/sync-items/:id/config-preview 配置变更预览。

#### Scenario: Create items from URLs

- **WHEN** 客户端发送 POST /api/items，body 包含 urls 数组、rootId、folderGroup
- **THEN** 系统解析每个 URL，创建 sync_items 记录和 destinations 记录
- **AND** 返回创建的 items 列表

#### Scenario: Move item to new folder

- **WHEN** 客户端发送 POST /api/items/:id/move，body 包含 rootId、folderGroup、moveFiles
- **THEN** 系统更新目标的 rootId 和 folderGroup
- **AND** 若 moveFiles 为 true，物理移动已同步的文件

#### Scenario: Update item with dangerous field change

- **WHEN** 客户端发送 PATCH /api/items/:id，body 包含危险字段变更
- **THEN** 系统更新同步项配置
- **AND** 若变更涉及危险字段，自动标记 dirty

#### Scenario: Update item with safe field only

- **WHEN** 客户端发送 PATCH /api/items/:id，body 仅包含非危险字段
- **THEN** 系统直接更新，不标记 dirty

#### Scenario: Config preview before update

- **WHEN** 客户端发送 POST /api/sync-items/:id/config-preview，body 包含拟修改的字段
- **THEN** 系统返回配置变更预览结果（孤儿文件、覆盖文件等）
- **AND** 不执行任何实际修改
```
