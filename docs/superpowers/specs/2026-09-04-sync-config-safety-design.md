---
comet_change: sync-config-safety
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-04-sync-config-safety
status: final
---

# sync-config-safety 深度技术设计

## 1. 配置变更预览

### 1.1 预览端点设计

新增 `POST /api/sync-items/:id/config-preview`，请求体与 `ItemPatch` 相同。

**预览策略**：纯路径计算对比（方案 A）。不实际扫描磁盘文件列表，仅计算路径级别差异：

1. 从 DB 读取当前 `SyncItem` 及其 `Dock` + `GitRepository`
2. 用当前配置调用 `resolve_dest_path()` 得到 `old_path`
3. 用 `ItemPatch` 覆盖当前配置后调用 `resolve_dest_path()` 得到 `new_path`
4. 对比 `old_path` 和 `new_path`：
   - 若 `old_path != new_path`：旧路径文件将成为孤儿
   - 若 `new_path` 目录已存在：新路径下文件将被覆盖
   - 若 `old_path == new_path`：仅路径内文件结构变化（如 mirror 切换）

**响应结构**：

```rust
struct ConfigPreviewResult {
    has_impact: bool,
    old_path: Option<String>,
    new_path: Option<String>,
    path_changed: bool,
    orphan_path: Option<String>,      // 将成为孤儿的路径
    orphan_path_exists: bool,          // 孤儿路径是否实际存在
    new_path_exists: bool,             // 新路径是否已存在
    dangerous_fields_changed: Vec<String>, // 变更的危险字段列表
    change_type: String,               // "path_change" | "structure_change" | "no_impact"
}
```

**危险字段判定**：`ItemPatch` 中 `branch`、`local_path_override`、`mirror`、`exclude_patterns`、`release_filter` 任一为 `Some` 即为危险变更。

### 1.2 不做预览的场景

- `ItemPatch` 仅包含 `sync_frequency` 或 `proxy`：直接返回 `{ has_impact: false }`
- `release_filter` 收窄：依赖已有 `clean_old_releases` 自动清理，preview 仅标注 `change_type: "structure_change"`

## 2. Dirty 标记机制

### 2.1 数据库变更

`sync_items` 表新增列：

```sql
ALTER TABLE sync_items ADD COLUMN dirty INTEGER NOT NULL DEFAULT 0;
```

`SyncItem` 模型新增 `dirty: bool` 字段。

### 2.2 标记时机

`PATCH /api/sync-items/:id` handler 中，在 `db.update()` 成功后检查 `ItemPatch` 是否包含危险字段：

- 包含 → 调用 `SyncItemRepository::mark_dirty(&id)`
- 不包含 → 不标记

### 2.3 清理时机与策略

同步引擎在 Phase 1（准备阶段）前增加 dirty 清理步骤：

1. 检查 `item.dirty`
2. 若 `dirty == true`：
   - **mirror=true**：删除整个旧 `dest_path` 目录（mirror 模式本身就是全量同步，旧路径文件全部需要更新）
   - **mirror=false**：仅记录日志"dirty item 需要清理，但非 mirror 模式不自动删除"，保持 dirty 标记
3. 清理成功 → `clear_dirty(&id)`
4. 清理失败 → 保持 dirty，记录错误日志，不阻塞同步

**mirror=false 不自动删除的原因**：非 mirror 模式下目标目录可能包含用户手动添加的文件，自动删除有误删风险。用户可通过手动同步触发覆盖来间接清理。

## 3. 前端适配

### 3.1 编辑弹窗变更

`SyncItemEditModal`（或等效组件）增加预览流程：

1. 用户修改配置后点击"保存"
2. 前端先调用 `POST /api/sync-items/:id/config-preview`
3. 若 `has_impact == true`：显示预览结果弹窗，用户确认后才调用 `PATCH`
4. 若 `has_impact == false`：直接调用 `PATCH`

### 3.2 Dirty 状态展示

同步项列表中，`dirty == true` 的项显示"待清理"标签（橙色 badge）。

## 4. 测试策略

| 层级 | 测试内容 |
|------|---------|
| 单元测试 | `config_preview` handler 路径计算对比逻辑 |
| 单元测试 | `mark_dirty` / `clear_dirty` 生命周期 |
| 单元测试 | 危险字段判定逻辑 |
| 单元测试 | mirror=true 时旧路径清理 |
| 单元测试 | mirror=false 时不自动删除 |
| 集成测试 | branch 变更 → 预览 → 确认 → dirty → 同步 → 清理 完整流程 |
| 回归测试 | 完整测试套件无失败 |

## 5. 风险与缓解

| 风险 | 缓解 |
|------|------|
| 预览路径计算与实际同步路径不一致 | 预览和同步都使用同一个 `resolve_dest_path()` 函数 |
| mirror=true 清理误删用户文件 | mirror 模式语义本身就是"目标与源完全一致"，用户不应手动添加文件；清理前记录日志 |
| dirty 清理失败阻塞同步 | 清理失败不阻塞，保持 dirty 标记下次重试 |
| 前端流程变长降低效率 | 仅危险字段触发预览，非危险字段直接提交 |

## 6. Implementation Divergence

以下偏差为有意的范围简化，在验证阶段经用户确认接受：

### 6.1 预览不包含文件级详情

**Spec 要求**：预览结果包含受影响文件数和总大小、孤儿文件列表和总大小、将被覆盖的文件数。

**实际实现**：预览采用纯路径计算对比（见 1.1 节设计决策），不扫描磁盘文件列表。`ConfigPreviewResult` 包含路径级别信息（`orphan_path`、`orphan_path_exists`、`new_path_exists`），但不包含文件计数或大小。

**原因**：文件级扫描在大目录场景下耗时显著，且路径级预览已足够支撑用户决策。后续可通过异步任务补充文件级详情。

### 6.2 清理结果未写入同步报告

**Spec 要求**：同步报告包含清理结果（清理的文件数、释放的空间大小）。

**实际实现**：清理结果仅通过 `tracing::warn/error` 记录到日志，未写入 `SyncResult` 结构体。

**原因**：`SyncResult` 结构体改动影响面较大，且清理日志已足够用于运维排查。后续可在 `SyncResult` 中增加 `cleanup_summary` 字段。
