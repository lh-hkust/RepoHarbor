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

**理由**: 将预览/确认嵌入现有同步流程，用户无需学习新交互。与 git repo 同步的 preview→execute 流程一致。handleChecksumAction 旁路避免重复确认。

### D6: TaskEvent 复用现有 preview 字段

**选择**: 将 `ReleaseSyncPreview` 序列化为 `serde_json::Value` 存入 `TaskEvent::TaskCompleted` 的现有 `preview: Option<serde_json::Value>` 字段（`task_manager.rs:61`），不新增独立字段。前端从 `preview` 字段解析 `ReleaseSyncPreview`。

**替代方案**: 新增 `release_preview: Option<ReleaseSyncPreview>` 独立字段。

**理由**: `preview` 字段已存在且前端已读取（`RepositoryView.tsx:176`），复用保持单一预览传递通道，避免两种机制并存。

## Risks / Trade-offs

- [预览耗时] → 预览需调用 GitHub API 获取 release 列表 + 遍历本地文件系统，但无下载操作，耗时远低于实际同步
- [预览结果可能过期] → 30 分钟 TTL 内远端可能发布新 release，execute 时重新 fetch + filter，预览仅供参考
- [文件大小不精确] → GitHub API 返回的 asset size 可能在下载时变化，预览大小仅供参考
- [preview_cache 并发] → 同一 item 同时有 git repo 预览和 release 预览的可能性极低（item 类型为 release 或 repo，不会同时触发）
- [checksum_protection 下的删除上限估计] → 预览的 `to_delete` 列表为上限，实际删除可能因 SHA256 校验而保留部分文件。前端在 `checksum_protection` 开启时显示提示
- [预览失败处理] → GitHub API 限流或网络错误时，预览任务通过 SSE 返回错误，前端显示 toast 并允许用户选择"直接同步"（跳过预览）
- [死代码清理] → `routes/sync.rs:72-76` 的 release 分支为死代码（preview 流程不支持 release），实现时移除或标注为 unreachable
