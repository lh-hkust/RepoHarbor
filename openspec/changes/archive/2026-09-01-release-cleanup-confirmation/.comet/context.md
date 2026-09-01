# Comet Design Handoff

- Change: release-cleanup-confirmation
- Phase: design
- Mode: compact
- Context hash: d98005b97e76f9c0312694c4c1a7fae9ed0cadc931c3a10a9a0483b9d273f9cc

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/release-cleanup-confirmation/proposal.md

- Source: openspec/changes/release-cleanup-confirmation/proposal.md
- Lines: 1-31
- SHA256: db523c7a702e2f362097b1fe127b7c9e1e4ad81b8d2576e6f7ef284ec2f79ae4

```md
## Why

当前 Release 同步流程无预览/确认步骤。用户点击"Sync Now"后，系统直接下载新文件并通过 `clean_old_releases` 删除旧文件，用户无法在执行前看到哪些文件将被删除。当 `keep_versions` 限制变化或 `ReleaseFilter` 调整时，可能批量删除大量旧版本文件，存在不可逆数据丢失风险。

这违背了 RepoHarbor 的核心安全哲学："预览→确认→执行"。Git repo 同步已有完整的 preview→execute 两阶段流程，但 Release 同步缺失。

## What Changes

- 新增 Release 同步预览端点 `POST /api/releases/preview`，返回 `ReleaseSyncPreview`（将下载文件列表、将删除文件列表、汇总大小）
- 新增 `plan_release_sync` 函数，将 `sync_releases` 的"计算 diff"逻辑拆分出来，不下载不删除
- 修改 `POST /api/releases/sync` 接受可选 `preview_id` 参数，从缓存读取预览结果用于日志/校验（实际执行仍重新 fetch + filter + download + clean）
- 新增前端 `ReleaseSyncPreviewModal` 组件，展示文件列表和大小，支持二次确认（>50 文件或 >1GB）
- 修改 `RepositoryView.tsx` 的 `handleSync`，release 类型改为 preview→modal→execute 流程
- 新增 i18n 翻译键（en + zh）

## Capabilities

### New Capabilities
- `release-cleanup-confirmation`: Release 同步前的文件清理预览与用户确认——预览阶段计算将下载/删除的文件列表，用户确认后执行，大批量删除需二次确认

### Modified Capabilities
- `sync-execution`: Release 同步流程从"直接执行"改为"预览→确认→执行"两阶段

## Impact

- **后端核心**: `crates/core/src/releases.rs` 新增 `plan_release_sync` 函数，`sync_releases` 保持不变（execute 阶段调用）
- **任务管理器**: `crates/core/src/task_manager.rs` 新增 `submit_release_preview` + `run_release_preview_worker`，复用 `preview_cache`
- **API**: `crates/server/src/routes/releases.rs` 新增 preview 端点，修改 sync 端点接受 `preview_id`
- **前端**: 新建 `ReleaseSyncPreviewModal.tsx`，修改 `RepositoryView.tsx` 和 `api.ts`
- **模型**: `crates/core/src/models.rs` 新增 `ReleaseSyncPreview`、`ReleaseFileAction` 结构体
- **i18n**: `frontend/src/i18n.ts` 新增翻译键

```

## openspec/changes/release-cleanup-confirmation/design.md

- Source: openspec/changes/release-cleanup-confirmation/design.md
- Lines: 1-100
- SHA256: b39f574847f8b17d4d95f8d99f62b4f6f99ed303e21673f249118a367c1c02e0

[TRUNCATED]

```md
## Context

当前 Release 同步流程（`releases.rs:sync_releases`）在单次调用中完成：fetch releases → filter → download assets → `clean_old_releases` 删除旧文件。用户点击"Sync Now"后直接执行，无法在执行前预览哪些文件将被删除。

Git repo 同步已有完整的 preview→execute 两阶段流程（`task_manager.rs:submit_preview` → `run_preview_worker` → `execute_preview_phases`），使用 `preview_cache` 缓存结果（30 分钟 TTL）。B1 删除确认也采用了类似模式（`GET /api/docks/:id/deletion-preview` + `ConfirmDeleteModal`）。

Release 同步的 `clean_old_releases`（`releases.rs:354-394`）遍历 dest_dir，删除不在 keep 集合中的文件。当 `checksum_protection` 关闭时无条件删除，开启时先校验 manifest。无论哪种模式，用户都无法在删除前看到文件列表。

流程详情见 `docs/analysis/release-sync-flow.md`。

## Goals / Non-Goals

**Goals:**
- 在 Release 同步前提供文件级预览：将下载的文件列表（含大小）、将删除的文件列表（含大小）
- 用户确认后才执行同步
- 大批量删除（>50 文件或 >1GB）时要求二次确认
- 复用现有 `preview_cache` 机制缓存预览结果
- 兼容定时调度场景（自动跳过确认，使用默认行为）

**Non-Goals:**
- 不修改 `clean_old_releases` 的删除逻辑本身（只增加前置预览）
- 不修改 checksum mismatch 检测（已在 release-checksum-protection 中实现）
- 不实现回收站机制（已否决）
- 不修改 Release 存储目录结构

## Decisions

### D1: 预览不下载文件——基于 GitHub API 元数据 + 本地文件系统 diff

**选择**: 预览阶段仅通过 GitHub API 获取 release asset 列表（名称、大小、下载 URL），与本地 dest_dir 现有文件做 diff，不下载任何文件。

Diff 逻辑（3 分类）：
- 本地无、远程有 → `to_download`
- 本地有、远程无 → `to_delete`（排除 `.repoharbor-manifest.json`，与 `clean_old_releases:368-370` 一致）
- 本地有、远程有 → 比较文件大小（`std::fs::metadata().len()` vs `GitHubAsset.size`）：大小一致 → `unchanged`；大小不一致 → `to_download`（将重新下载覆盖）

**checksum_protection 影响**: 当 `checksum_protection` 开启时，`clean_old_releases` 会先校验 SHA256 再删除。预览无法提前计算 SHA256（不下载文件），因此 `to_delete` 列表为**上限估计**——实际删除数量可能少于预览（被 checksum 校验保留的文件不会删除）。前端需在 `checksum_protection` 开启时标注此提示。

**替代方案 A**: 预览阶段下载临时文件计算 checksum（与 release-checksum-protection 的 preview 重叠）。
**替代方案 B**: 预览阶段仅返回 release tag 列表，不细化到文件级。

**理由**: 用户需要文件级预览来评估删除影响。下载临时文件增加预览耗时和磁盘占用。基于 API 元数据（asset name + size）和本地文件 diff 已足够判断哪些文件将被删除。Checksum mismatch 检测在 execute 阶段进行，不影响预览的文件列表。

### D2: 复用 preview_cache 机制

**选择**: Release 预览结果存入 `task_manager.preview_cache`（与 git repo 预览共用），30 分钟 TTL。Execute 时通过 `preview_id` 从缓存读取，用于日志/校验。实际执行仍调用 `sync_releases` 重新 fetch + filter + download + clean（preview 不跳过计算，纯用户确认用途）。

**替代方案**: 新建独立的 release preview cache。

**理由**: `CachedPreview` 可通过新增 `release_preview: Option<ReleaseSyncPreview>` 字段扩展，无需新建缓存。复用现有机制减少代码量，保持一致性。注意 `CachedPreview` 并非泛型结构体，而是通过 optional 字段扩展。

### D3: 二次确认阈值——50 文件 / 1GB

**选择**: 当 `files_to_delete.len() > 50` 或 `total_delete_size > 1GB` 时，`requires_secondary_confirmation` 为 true，前端显示二次确认 UI（需勾选复选框才能继续）。

**替代方案 A**: 不设阈值，所有删除都需确认。
**替代方案 B**: 可配置阈值。

**理由**: 50 文件 / 1GB 是合理的经验阈值，覆盖绝大多数场景。少量文件删除（如清理旧版本）只需一次确认，大批量删除需额外警惕。阈值硬编码，后续可按需改为可配置。

### D4: 定时调度跳过确认——直接执行

**选择**: 定时调度触发的 Release 同步跳过预览/确认步骤，直接执行（与当前行为一致）。`scheduled_checksum_action` 设置仍然生效。

**替代方案**: 定时调度也生成预览，等待人工确认（会阻塞调度器，不合理）。

**理由**: 定时调度无人值守，预览/确认需要人工介入。安全保护由 `scheduled_checksum_action`（默认 `skip_mismatched`）覆盖。用户手动触发同步时才走预览/确认流程。

### D5: 前端流程改造——handleSync release 分支

**选择**: 修改 `RepositoryView.tsx` 的 `handleSync`，release 类型改为：
1. 调用 `api.previewReleaseSync(item_id)` 提交预览任务
2. SSE 等待 `task_completed` 事件，获取 `ReleaseSyncPreview`（从现有 `preview` 字段解析）
3. 弹出 `ReleaseSyncPreviewModal` 展示文件列表
4. 用户确认 → 调用 `api.syncReleases(item_id, { preview_id })`
5. 用户取消 → 关闭 Modal，不执行

**handleChecksumAction 旁路**: `RepositoryView.tsx:handleChecksumAction`（checksum mismatch 后的 re-sync）**不走预览流程**，直接调用 `api.syncReleases(item_id, action)`（无 `preview_id`）。用户已在 checksum 决策 Modal 中做出选择，无需再次确认。

**替代方案**: 不改 handleSync，新增单独的"预览同步"按钮。

```

Full source: openspec/changes/release-cleanup-confirmation/design.md

## openspec/changes/release-cleanup-confirmation/tasks.md

- Source: openspec/changes/release-cleanup-confirmation/tasks.md
- Lines: 1-56
- SHA256: 232987547a520b4af941ed5b13fba99bc17e3ac860d1f68efd7deec167a2e36b

```md
## 1. 数据模型与类型

- [ ] 1.1 在 `models.rs` 中定义 `ReleaseSyncPreview` 结构体（item_id, files_to_download: Vec<ReleaseFileEntry>, files_to_delete: Vec<ReleaseFileEntry>, files_unchanged: usize, total_download_size: u64, total_delete_size: u64, releases_to_sync: Vec<String>, releases_dropped: Vec<String>, requires_secondary_confirmation: bool, checksum_protection_enabled: bool）
- [ ] 1.2 在 `models.rs` 中定义 `ReleaseFileEntry` 结构体（path: String, size: u64, release_tag: String）— 不含 action 字段，由所在向量（files_to_download / files_to_delete）隐含
- [ ] 1.3 在 `models.rs` 的 `CachedPreview` 中新增 `release_preview: Option<ReleaseSyncPreview>` 字段
- [ ] 1.4 复用 `TaskEvent::TaskCompleted` 的现有 `preview: Option<serde_json::Value>` 字段传递 `ReleaseSyncPreview`（不新增独立字段）

## 2. 后端预览逻辑

- [ ] 2.1 在 `releases.rs` 中实现 `plan_release_sync` 函数：fetch releases → filter → 与本地文件 diff → 返回 `ReleaseSyncPreview`（不下载、不删除）
- [ ] 2.2 `plan_release_sync` 遍历 dest_dir 获取现有文件列表，与 filtered assets 做 3 分类 diff：
  - 本地无、远程有 → `to_download`
  - 本地有、远程无 → `to_delete`（**排除 `.repoharbor-manifest.json`**，与 `clean_old_releases:368-370` 一致）
  - 本地有、远程有 → 比较文件大小（`std::fs::metadata().len()` vs `GitHubAsset.size`）：一致 → `unchanged`；不一致 → `to_download`
- [ ] 2.3 `plan_release_sync` 计算二次确认标志：`files_to_delete.len() > 50 || total_delete_size > 1_073_741_824`（1GB）
- [ ] 2.4 `plan_release_sync` 获取 asset size 从 GitHub API 响应（download files），从文件系统 metadata（delete files）
- [ ] 2.5 `plan_release_sync` 设置 `checksum_protection_enabled` 字段，前端据此显示"删除列表为上限估计"提示
- [ ] 2.6 处理 dest_dir 不存在的场景（首次同步）：`files_to_delete` 为空，所有 filtered assets 为 `to_download`

## 3. 任务管理器扩展

- [ ] 3.1 在 `task_manager.rs` 中实现 `submit_release_preview` 方法：创建 DB 任务，spawn `run_release_preview_worker`
- [ ] 3.2 实现 `run_release_preview_worker`：获取信号量 → 调用 `plan_release_sync` → 结果存入 `preview_cache`（`CachedPreview.release_preview`）→ SSE 推送 `task_completed`，`preview` 字段含序列化的 `ReleaseSyncPreview`
- [ ] 3.3 修改 `execute_release_phases`：若 `preview_id` 存在，从 `preview_cache` 读取预览结果用于日志/校验（实际执行仍调用 `sync_releases`，不跳过 fetch/filter/download/clean）

## 4. API 适配

- [ ] 4.1 在 `routes/releases.rs` 中新增 `POST /api/releases/preview` 端点：接受 `item_id`，调用 `submit_release_preview`，返回 task_id
- [ ] 4.2 修改 `POST /api/releases/sync` 端点：接受可选 `preview_id` 参数，传递给 `submit_release`
- [ ] 4.3 修改 `submit_release` 签名：新增 `preview_id: Option<String>` 参数，传递给 `run_release_worker` → `execute_release_phases`
- [ ] 4.4 定时调度路径（`scheduler_loop.rs`）不传 `preview_id`，行为不变
- [ ] 4.5 移除 `routes/sync.rs:72-76` 中 release 分支的死代码（preview 流程不支持 release 类型，此分支不可达）

## 5. 前端适配

- [ ] 5.1 在 `api.ts` 中新增 `previewReleaseSync(item_id)` → POST `/api/releases/preview`
- [ ] 5.2 修改 `syncReleases` 接受可选 `preview_id` 参数
- [ ] 5.3 在 `domain.ts` 中添加 `ReleaseFileEntry`、`ReleaseSyncPreview` 类型定义
- [ ] 5.4 新建 `ReleaseSyncPreviewModal.tsx`：从 SSE `preview` 字段解析预览数据 → 展示下载/删除文件列表（含大小）→ 二次确认 UI（若 required，需勾选复选框）→ `checksum_protection_enabled` 时显示"删除列表为上限"提示 → 确认/取消按钮
- [ ] 5.5 修改 `RepositoryView.tsx` 的 `handleSync`：release 类型改为 preview → SSE 等待 → 弹出 Modal → 确认后 execute
- [ ] 5.6 `handleChecksumAction` **不走预览流程**，直接调用 `api.syncReleases(item_id, action)`（无 `preview_id`），用户已在 checksum 决策 Modal 中做出选择
- [ ] 5.7 预览任务失败时（API 限流/网络错误），前端显示 toast 并提供"直接同步"选项（跳过预览）
- [ ] 5.8 在 `i18n.ts` 中添加翻译键（en + zh）：预览标题、下载文件、删除文件、二次确认提示、文件大小格式化、checksum_protection 上限提示、预览失败提示

## 6. 构建与测试

- [ ] 6.1 验证 `cargo build --release` 通过
- [ ] 6.2 验证 `cargo test` 通过（含新增预览逻辑单元测试）
- [ ] 6.3 验证 `npm run build` 通过
- [ ] 6.4 单元测试：`plan_release_sync` 的 diff 逻辑（to_download / to_delete / unchanged / size_mismatch 分类正确性）
- [ ] 6.5 单元测试：`.repoharbor-manifest.json` 不出现在 to_delete 列表中
- [ ] 6.6 单元测试：二次确认阈值边界（49/50/51 文件，<1GB/=1GB/>1GB）
- [ ] 6.7 单元测试：dest_dir 不存在时不 panic（首次同步场景）
- [ ] 6.8 回归测试：checksum mismatch 处理不受影响（handleChecksumAction 路径）
- [ ] 6.9 回归测试：git repo 同步流程不受影响
- [ ] 6.10 回归测试：定时调度 Release 同步不受影响（无 preview_id，直接执行）

```

## openspec/changes/release-cleanup-confirmation/specs/release-cleanup-confirmation/spec.md

- Source: openspec/changes/release-cleanup-confirmation/specs/release-cleanup-confirmation/spec.md
- Lines: 1-156
- SHA256: 2d6c08c63080b7c971c9f61611326f4b5eeb5d84bd5eb7b5998f51e2905b8bd1

[TRUNCATED]

```md
# release-cleanup-confirmation Specification

## Purpose

在 Release 同步执行前提供文件级预览，让用户看到哪些文件将被下载、哪些将被删除，确认后才执行。大批量删除需二次确认。遵循 RepoHarbor 的"预览→确认→执行"安全哲学。

## Requirements

### Requirement: Release sync preview

The system SHALL provide a preview endpoint that computes the file-level diff between remote releases and local files without downloading or deleting anything.

#### Scenario: Preview returns files to download and delete
- **WHEN** a preview is requested for a release sync item
- **AND** the item has existing local files
- **AND** the remote releases have changed (new assets added, old assets beyond keep_versions)
- **THEN** the preview result contains `to_download` with file path, size, and status
- **AND** the preview result contains `to_delete` with file path, size, and status
- **AND** the preview result contains `unchanged` as a list of unchanged files
- **AND** the preview result contains `total_download_count`, `total_delete_count`, `total_unchanged_count`
- **AND** the preview result contains `total_download_size` and `total_delete_size`

#### Scenario: Preview with no local files (first sync)
- **WHEN** a preview is requested for a release sync item
- **AND** the local dest_dir is empty
- **THEN** `to_delete` is empty
- **AND** all filtered remote assets appear in `to_download`

#### Scenario: Preview with no changes
- **WHEN** a preview is requested for a release sync item
- **AND** the local files match the filtered remote assets exactly (same name and size)
- **THEN** `to_download` is empty
- **AND** `to_delete` is empty
- **AND** `total_unchanged_count` equals the total file count

#### Scenario: Preview excludes manifest file from delete list
- **WHEN** a preview is requested for a release sync item
- **AND** the local dest_dir contains `.repoharbor-manifest.json`
- **THEN** `.repoharbor-manifest.json` does NOT appear in `to_delete`
- **AND** the manifest file is excluded from the diff (matching `clean_old_releases` behavior)

#### Scenario: Preview detects size mismatch as re-download
- **WHEN** a preview is requested for a release sync item
- **AND** a local file exists with the same name as a remote asset
- **AND** the local file size differs from the API-reported asset size
- **THEN** the file appears in `to_download` (will be re-downloaded)
- **AND** the file does NOT appear in `unchanged`

#### Scenario: Preview with checksum_protection shows upper-bound notice
- **WHEN** a preview is requested for a release sync item
- **AND** `checksum_protection` is enabled
- **THEN** `checksum_protection_enabled` is `true` in the preview result
- **AND** the frontend displays a notice that the delete list is an upper bound
- **AND** actual deletions may be fewer due to SHA256 verification in `clean_old_releases`

### Requirement: Secondary confirmation for large batch deletion

The system SHALL flag the preview as requiring secondary confirmation when the deletion exceeds a threshold.

#### Scenario: Secondary confirmation required for >50 files
- **WHEN** the preview result has `to_delete.len() > 50`
- **THEN** `requires_secondary_confirmation` is `true`

#### Scenario: Secondary confirmation required for >1GB total delete size
- **WHEN** the preview result has `total_delete_size > 1_073_741_824` (1GB)
- **THEN** `requires_secondary_confirmation` is `true`

#### Scenario: No secondary confirmation for small batches
- **WHEN** the preview result has `to_delete.len() <= 50`
- **AND** `total_delete_size <= 1_073_741_824`
- **THEN** `requires_secondary_confirmation` is `false`

### Requirement: Preview caching

The system SHALL cache the preview result with a 30-minute TTL, and the execute endpoint SHALL accept a `preview_id` to reference the cached preview.

#### Scenario: Preview result cached
- **WHEN** a preview task completes
- **THEN** the result is stored in `preview_cache` with a unique `preview_id`
- **AND** the cache entry expires after 30 minutes

```

Full source: openspec/changes/release-cleanup-confirmation/specs/release-cleanup-confirmation/spec.md
