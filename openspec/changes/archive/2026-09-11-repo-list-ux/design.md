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
