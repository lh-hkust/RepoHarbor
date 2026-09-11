# Comet Design Handoff

- Change: repo-list-ux
- Phase: design
- Mode: compact
- Context hash: af558d94a29225d78dfba04f32fcd8f8d43d9310312b581d64a68fe9d9657cbb

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/repo-list-ux/proposal.md

- Source: openspec/changes/repo-list-ux/proposal.md
- Lines: 1-32
- SHA256: f988584a647fdeff94b995f42ca0a39e28f5db1b803fbfa3801310d025740594

```md
## Why

仓库列表页是用户管理同步仓库的主入口，但当前体验存在明显不足：表格仅 4 列（仓库/渡口/大小/操作），缺乏同步状态和同步项数等关键信息；无排序和筛选能力；删除操作仅删数据库行不级联清理；无暂停调度能力。用户需要多次跳转才能了解仓库的同步健康度，且误删后无法恢复。本 change 优化仓库列表的信息密度、交互效率和操作安全性。

## What Changes

- 仓库列表表格从 4 列扩展为 5 列：仓库（平台 badge + 名称 + owner + 同步项数）| 渡口 | 同步状态 | 大小 | 操作
- 仓库名、同步状态、大小三个单元格成为热区，点击触发 Popover 详情（同步历史 / 大小明细）或打开抽屉
- 操作按钮改为 hover 显示，包含 3 个按钮：立即同步/停止 + 暂停调度/恢复 + 删除
- 新增 `paused` 字段到 SyncItem，支持永久暂停仓库同步调度（保留本地文件，可检索，不再增量）
- 删除操作增加确认弹窗 + 影响范围预览（级联删除 sync_items、sync_tasks、dock_repository 关联、本地文件）
- 后端 RepositoryListItem 响应增加聚合字段：`sync_item_count`、`dock_names`、`aggregated_status`、`has_dirty_items`
- 新增 `GET /api/repositories/:id/delete-preview` 端点返回删除影响范围
- 增强 `DELETE /api/repositories/:id` 执行级联删除

## Capabilities

### New Capabilities

- `repo-list-ux`: 仓库列表页的展示与交互行为——表格列布局、热区点击、操作按钮、删除确认流程

### Modified Capabilities

- `rest-api`: RepositoryListItem 响应增加聚合字段（sync_item_count、dock_names、aggregated_status、has_dirty_items）；新增 delete-preview 端点；增强 delete 级联删除
- `sync-item-management`: SyncItem 新增 `paused` 布尔字段，支持永久暂停/恢复同步调度

## Impact

- **前端**：`RepositoryView.tsx` 拆分为 RepoToolbar / RepoTable / RepoRow / StatusPopover / SizePopover / RepoDeleteModal 组件
- **后端**：`crates/server/src/routes/repositories.rs` 增强 list 和 delete 逻辑；`crates/core/src/models.rs` 扩展 RepositoryListItem 和 SyncItem 模型
- **数据库**：sync_items 表新增 `paused` 列（BOOLEAN DEFAULT FALSE）
- **i18n**：新增仓库列表相关翻译键

```

## openspec/changes/repo-list-ux/design.md

- Source: openspec/changes/repo-list-ux/design.md
- Lines: 1-76
- SHA256: d0f6f6dd2b096875af307f48f186f00853cab50ee9f689bc855f9ce965b3862a

```md
## Context

当前仓库列表页由 `RepositoryView.tsx`（783 行）单体组件实现，包含表格渲染、抽屉、排序和筛选逻辑。后端 `GET /api/repositories` 返回基本仓库信息，无聚合字段。`DELETE /api/repositories/:id` 仅删除 repositories 表行，不级联清理。SyncItem 无暂停调度字段。

详细设计参考 `docs/superpowers/specs/2026-09-10-repo-list-ux-design.md`。

## Goals / Non-Goals

**Goals:**
- 将 RepositoryView 拆分为可维护的子组件
- 后端聚合查询在 list_repositories 中一次性返回聚合字段，避免前端 N+1 请求
- Popover 详情采用懒加载 + 组件内缓存，首次点击才请求
- 删除操作提供影响范围预览，用户确认后级联删除

**Non-Goals:**
- 仓库编辑功能（暂不做）
- 同步项铺平管理新栏目（Phase 3）
- 同步项详情抽屉优化（Phase 2）

## Decisions

### Decision 1: 后端聚合查询 vs 前端二次请求

**选择**：后端在 `list_repositories` SQL 中通过 LEFT JOIN + GROUP BY 一次性返回聚合字段。

**理由**：前端 N+1 请求在仓库数量多时性能差；后端聚合查询只需一次 SQL，利用现有 `get_repo_sizes()` 模式扩展。

**替代方案**：前端首次加载后并行请求每个仓库的同步项——被否决，N+1 问题严重。

### Decision 2: Popover 懒加载 + 组件内缓存

**选择**：Popover 首次点击时调用 `api.listSyncItems({ repo_id })`，结果缓存在 Popover 组件 state 中，再次打开不重新请求。

**理由**：避免列表加载时预取所有仓库的同步项详情；用户不点击的 Popover 不产生请求。

**替代方案**：列表加载时预取所有——被否决，性能开销大。

### Decision 3: paused 字段在 SyncItem 而非 Repository

**选择**：在 sync_items 表新增 `paused` 列（BOOLEAN DEFAULT FALSE），通过 PATCH /api/items/:id 更新。

**理由**：暂停的粒度是同步项级别，仓库暂停 = 批量设置该仓库所有同步项 paused=true。这样不引入 repository 级别的新字段，复用现有 sync item PATCH 端点。

**替代方案**：在 repositories 表新增 paused 字段——被否决，粒度过粗，且需要修改调度器逻辑。

### Decision 4: 删除级联在后端执行

**选择**：增强 `DELETE /api/repositories/:id` 在后端执行完整级联删除（sync_items → sync_tasks → dock_repository → repositories → 本地文件）。

**理由**：前端逐个调用 DELETE /api/items/:id 效率低且可能中途失败导致数据不一致。后端事务保证原子性。

**替代方案**：前端循环调用 DELETE /api/items/:id——被否决，无事务保证。

### Decision 5: 组件拆分策略

**选择**：RepositoryView 拆分为 RepoToolbar（渡口筛选 + 搜索）+ RepoTable（表格容器）+ RepoRow（单行渲染 + 热区）+ StatusPopover + SizePopover + RepoDeleteModal。

**理由**：783 行单体组件难以维护和测试，拆分后每个组件职责单一，可独立测试。

## Risks / Trade-offs

- [聚合查询性能] 仓库数量多时 GROUP BY 可能慢 → **Mitigation**: SQL 查询利用索引，仓库数量预期 < 100
- [Popover 缓存过期] 缓存数据可能过时 → **Mitigation**: Popover 关闭后清除缓存，下次打开重新请求；或设置 5 分钟 TTL
- [删除本地文件风险] 级联删除本地文件不可恢复 → **Mitigation**: delete-preview 端点提前展示影响范围，用户必须确认
- [paused 与 scheduler_enabled 交互] 渡口 scheduler_enabled=false 时已暂停所有调度，item 级 paused 无额外效果 → **Mitigation**: 文档明确两者关系，paused 是 item 级持久状态，scheduler_enabled 是 dock 级临时开关

## Migration Plan

1. 后端：sync_items 表新增 `paused` 列（ALTER TABLE，默认 false，无需数据迁移）
2. 后端：增强 `list_repositories` SQL 查询，返回聚合字段
3. 后端：新增 `GET /api/repositories/:id/delete-preview` 端点
4. 后端：增强 `DELETE /api/repositories/:id` 级联删除逻辑
5. 前端：创建新组件文件，逐步替换 RepositoryView 内部逻辑
6. 前端：更新 api.ts 和 domain.ts 类型定义
7. i18n：新增翻译键
8. 回滚策略：前端组件替换可通过 git revert 回退；后端 `paused` 列保留不影响现有逻辑

```

## openspec/changes/repo-list-ux/tasks.md

- Source: openspec/changes/repo-list-ux/tasks.md
- Lines: 1-48
- SHA256: 48617516b49c69b7e51933477a6da1bec8a32c66937aa5976d19814860900af7

```md
## 1. 后端数据模型与数据库

- [ ] 1.1 在 sync_items 表新增 `paused` 列（BOOLEAN DEFAULT FALSE），验证数据库迁移脚本执行成功
- [ ] 1.2 在 `crates/core/src/models.rs` 中为 SyncItem 结构体新增 `paused: bool` 字段，验证 cargo check 通过
- [ ] 1.3 在 `crates/core/src/models.rs` 中为 RepositoryListItem 新增 `sync_item_count: i64`、`dock_names: Vec<String>`、`aggregated_status: String`、`has_dirty_items: bool` 字段，验证 cargo check 通过

## 2. 后端 API 端点

- [ ] 2.1 增强 `list_repositories` SQL 查询，通过 LEFT JOIN + GROUP BY 返回聚合字段，验证 GET /api/repositories 响应包含新字段
- [ ] 2.2 新增 `GET /api/repositories/:id/delete-preview` 端点，返回关联同步项列表、任务数量、本地文件路径列表，验证端点返回正确 JSON
- [ ] 2.3 增强 `DELETE /api/repositories/:id` 执行级联删除（sync_items → sync_tasks → dock_repository → repositories → 本地文件），验证删除后关联数据全部清除
- [ ] 2.4 在 `PATCH /api/items/:id` 中支持更新 `paused` 字段，验证暂停/恢复调度生效

## 3. 前端类型定义与 API

- [ ] 3.1 在 `frontend/src/domain.ts` 中为 RepositoryListItem 接口新增 `sync_item_count`、`dock_names`、`aggregated_status`、`has_dirty_items` 字段，为 SyncItem 接口新增 `paused` 字段，验证 tsc 编译通过
- [ ] 3.2 在 `frontend/src/api.ts` 中新增 `getDeletePreview(repoId)` 函数，验证类型检查通过
- [ ] 3.3 在 `frontend/src/api.ts` 中新增 `pauseSyncItem(id, paused)` 函数，验证类型检查通过

## 4. 前端组件拆分

- [ ] 4.1 创建 `RepoToolbar.tsx` 组件（渡口筛选下拉 + 搜索框），从 RepositoryView 提取工具栏逻辑，验证页面渲染正常
- [ ] 4.2 创建 `RepoTable.tsx` 组件（表格容器 + 列头排序），从 RepositoryView 提取表格逻辑，验证列表渲染正常
- [ ] 4.3 创建 `RepoRow.tsx` 组件（单行渲染 + 5 列 + hover 操作按钮 + 热区点击），验证行渲染和交互正常
- [ ] 4.4 创建 `StatusPopover.tsx` 组件（懒加载同步项状态列表），验证首次点击加载数据、缓存后再次打开不重复请求
- [ ] 4.5 创建 `SizePopover.tsx` 组件（懒加载同步项大小明细），验证首次点击加载数据、缓存后再次打开不重复请求
- [ ] 4.6 创建 `RepoDeleteModal.tsx` 组件（确认弹窗 + 影响范围预览），验证调用 delete-preview API 并展示影响范围
- [ ] 4.7 重构 `RepositoryView.tsx` 使用新子组件，移除内联逻辑，验证功能与拆分前一致

## 5. 前端操作按钮行为

- [ ] 5.1 实现"立即同步/停止"按钮逻辑：无任务时触发同步、有任务时取消同步，验证按钮状态随同步状态切换
- [ ] 5.2 实现"暂停调度/恢复"按钮逻辑：批量设置仓库所有同步项 paused=true/false，验证暂停后调度器不再创建新任务
- [ ] 5.3 实现"删除"按钮逻辑：打开 RepoDeleteModal → 确认后调用 DELETE API → 列表移除该行，验证删除流程完整

## 6. i18n

- [ ] 6.1 在 `frontend/src/i18n.ts` 中新增仓库列表相关翻译键（列名、操作按钮、删除确认弹窗文案），验证中英文翻译正确显示

## 7. 集成验证

- [ ] 7.1 验证仓库列表 5 列渲染正确，聚合字段数据准确
- [ ] 7.2 验证 3 个热区点击行为：仓库名→抽屉、状态→Popover、大小→Popover
- [ ] 7.3 验证 3 个操作按钮 hover 显示和行为正确
- [ ] 7.4 验证删除确认弹窗显示影响范围，确认删除后级联清理完整
- [ ] 7.5 验证暂停调度后调度器不创建新任务，恢复后恢复调度
- [ ] 7.6 验证前端构建无错误（npm run build）
- [ ] 7.7 验证后端编译无错误（cargo build）

```

## openspec/changes/repo-list-ux/specs/repo-list-ux/spec.md

- Source: openspec/changes/repo-list-ux/specs/repo-list-ux/spec.md
- Lines: 1-107
- SHA256: e73be2e7894f88d39080351f7e68ff93b2c6a65ad484d70049a864e25858e46d

[TRUNCATED]

```md
## Purpose

仓库列表页的展示与交互行为规范——定义表格列布局、热区点击响应、操作按钮可见性与行为、删除确认流程。

## ADDED Requirements

### Requirement: 仓库列表表格列布局

系统 SHALL 在仓库列表页显示 5 列表格：仓库（平台 badge + 名称 + owner + 同步项数）| 渡口 | 同步状态 | 大小 | 操作。每列 SHALL 显示对应聚合信息，同步项数为该仓库关联的 sync_items 数量，同步状态为聚合状态（idle/syncing/error/mixed），大小为该仓库所有同步项的 storage_size 总和。

#### Scenario: 显示仓库列表

- **WHEN** 用户导航到仓库栏目
- **THEN** 系统显示仓库列表表格，包含 5 列
- **AND** 仓库列显示平台 badge（GitHub/Gitee/其他）、仓库名称、owner、同步项数
- **AND** 渡口列显示关联渡口名称
- **AND** 同步状态列显示聚合状态图标和文字
- **AND** 大小列显示人类可读的总存储大小
- **AND** 操作列在行 hover 时显示操作按钮

#### Scenario: 空仓库列表

- **WHEN** 用户导航到仓库栏目且无任何仓库
- **THEN** 系统显示空状态提示"暂无仓库"

### Requirement: 仓库列表热区交互

系统 SHALL 将仓库名、同步状态、大小三个单元格设为热区，点击触发不同的详情展示行为。

#### Scenario: 点击仓库名打开抽屉

- **WHEN** 用户点击仓库行的仓库名单元格
- **THEN** 系统打开该仓库的详情抽屉
- **AND** 抽屉显示该仓库的同步项列表
- **AND** 抽屉点击事件不触发行选中

#### Scenario: 点击同步状态打开 Popover

- **WHEN** 用户点击仓库行的同步状态单元格
- **THEN** 系统在该单元格附近弹出 Popover
- **AND** Popover 显示该仓库各同步项的状态列表（名称 + 状态 + 最后同步时间）
- **AND** Popover 首次打开时从后端懒加载同步项数据
- **AND** 再次点击状态单元格或点击 Popover 外部关闭 Popover

#### Scenario: 点击大小打开 Popover

- **WHEN** 用户点击仓库行的大小单元格
- **THEN** 系统在该单元格附近弹出 Popover
- **AND** Popover 显示该仓库各同步项的大小明细（名称 + 大小 + 占比）
- **AND** Popover 首次打开时从后端懒加载同步项数据
- **AND** 再次点击大小单元格或点击 Popover 外部关闭 Popover

### Requirement: 仓库操作按钮

系统 SHALL 在仓库行 hover 时显示 3 个操作按钮：立即同步/停止、暂停调度/恢复、删除。按钮行为 SHALL 根据仓库当前状态动态切换。

#### Scenario: 立即同步

- **WHEN** 仓库无正在进行的同步任务
- **AND** 用户点击"立即同步"按钮
- **THEN** 系统触发该仓库所有未暂停同步项的同步任务

#### Scenario: 停止正在进行的同步

- **WHEN** 仓库有正在进行的同步任务
- **AND** 用户点击"停止同步"按钮
- **THEN** 系统取消该仓库所有正在进行的同步任务

#### Scenario: 暂停调度

- **WHEN** 仓库同步调度处于启用状态
- **AND** 用户点击"暂停调度"按钮
- **THEN** 系统将该仓库所有同步项标记为 paused=true
- **AND** 调度器不再为这些同步项创建新任务
- **AND** 已同步的本地文件保留，仍可被检索

#### Scenario: 恢复调度

- **WHEN** 仓库同步调度处于暂停状态
- **AND** 用户点击"恢复调度"按钮

```

Full source: openspec/changes/repo-list-ux/specs/repo-list-ux/spec.md

## openspec/changes/repo-list-ux/specs/rest-api/spec.md

- Source: openspec/changes/repo-list-ux/specs/rest-api/spec.md
- Lines: 1-51
- SHA256: ecc4ee26405088493487d005950dcedb591188bbabb808d30e5ad846be9bb2bf

```md
## ADDED Requirements

### Requirement: Repository list aggregated response

系统 SHALL 在 GET /api/repositories 响应中为每个仓库返回聚合字段：`sync_item_count`（同步项数量）、`dock_names`（关联渡口名称数组）、`aggregated_status`（聚合同步状态：idle/syncing/error/mixed）、`has_dirty_items`（是否存在 dirty 同步项）。

#### Scenario: List repositories with aggregated fields

- **WHEN** 客户端发送 GET /api/repositories
- **THEN** 系统返回仓库列表，每个仓库包含 sync_item_count、dock_names、aggregated_status、has_dirty_items 字段
- **AND** aggregated_status 为该仓库所有同步项的聚合状态

#### Scenario: Filter repositories by dock

- **WHEN** 客户端发送 GET /api/repositories?dock_id=:id
- **THEN** 系统返回该渡口下的仓库列表，包含聚合字段

### Requirement: Repository delete preview endpoint

系统 SHALL 提供 GET /api/repositories/:id/delete-preview 端点，返回删除该仓库的影响范围预览，包括关联的同步项列表、同步任务数量、本地文件路径列表。

#### Scenario: Preview repository deletion

- **WHEN** 客户端发送 GET /api/repositories/:id/delete-preview
- **THEN** 系统返回 `{ sync_items: [...], task_count: N, local_files: [...] }`
- **AND** sync_items 包含每个同步项的 id、source_url、storage_size
- **AND** local_files 包含将被删除的本地文件路径列表

#### Scenario: Preview non-existent repository

- **WHEN** 客户端发送 GET /api/repositories/:id/delete-preview，但 id 不存在
- **THEN** 系统返回 HTTP 404，错误 category 为 not_found

### Requirement: Repository cascade delete

系统 SHALL 在 DELETE /api/repositories/:id 时执行级联删除：删除 sync_items 记录、sync_tasks 记录、dock_repository 关联、repositories 记录，并删除已同步的本地文件。

#### Scenario: Delete repository with cascade

- **WHEN** 客户端发送 DELETE /api/repositories/:id
- **THEN** 系统删除该仓库的所有 sync_items 记录
- **AND** 删除该仓库的所有 sync_tasks 记录
- **AND** 删除 dock_repository 关联记录
- **AND** 删除 repositories 记录
- **AND** 删除已同步的本地文件
- **AND** 返回 `{ success: true, deleted_items: N, deleted_files: M }`

#### Scenario: Delete non-existent repository

- **WHEN** 客户端发送 DELETE /api/repositories/:id，但 id 不存在
- **THEN** 系统返回 HTTP 404，错误 category 为 not_found

```

## openspec/changes/repo-list-ux/specs/sync-item-management/spec.md

- Source: openspec/changes/repo-list-ux/specs/sync-item-management/spec.md
- Lines: 1-47
- SHA256: 6bbe8a95216206f3558eeabe487b5f8a1318714ab6d2fa0f02e5f7a4169da17a

```md
## MODIFIED Requirements

### Requirement: Sync item CRUD endpoints

系统 SHALL 提供同步项的 CRUD 端点：POST /api/items 批量创建，GET /api/items 列表查询，GET /api/items/:id 详情，PATCH /api/items/:id 部分更新，DELETE /api/items/:id 删除，POST /api/sync-items/:id/config-preview 配置变更预览。SyncItem 响应 SHALL 包含 `paused` 布尔字段，标识该同步项是否被永久暂停调度。PATCH /api/items/:id SHALL 支持更新 `paused` 字段。

#### Scenario: Create items from URLs

- **WHEN** 客户端发送 POST /api/items，body 包含 urls 数组、rootId、folderGroup
- **THEN** 系统解析每个 URL，创建 sync_items 记录和 destinations 记录
- **AND** 返回创建的 items 列表，每个 item 的 paused 默认为 false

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

#### Scenario: Pause sync item scheduling

- **WHEN** 客户端发送 PATCH /api/items/:id，body 包含 `{ "paused": true }`
- **THEN** 系统将该同步项的 paused 字段设为 true
- **AND** 调度器不再为该同步项创建新任务
- **AND** 已同步的本地文件保留不删除

#### Scenario: Resume sync item scheduling

- **WHEN** 客户端发送 PATCH /api/items/:id，body 包含 `{ "paused": false }`
- **THEN** 系统将该同步项的 paused 字段设为 false
- **AND** 调度器恢复为该同步项创建新任务

```
