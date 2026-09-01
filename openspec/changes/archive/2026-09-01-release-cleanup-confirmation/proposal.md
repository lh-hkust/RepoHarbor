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
