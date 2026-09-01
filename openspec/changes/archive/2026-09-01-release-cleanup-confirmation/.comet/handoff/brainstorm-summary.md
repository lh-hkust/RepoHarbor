# Brainstorm Summary

- Change: release-cleanup-confirmation
- Date: 2026-09-01

## Confirmed Technical Approach

实现已完整存在，Design Doc 记录实际实现而非新设计。

核心流程：用户点击 Sync Now → `previewReleaseSync(item_id)` 提交预览任务 → SSE 等待 `task_completed` → 弹出 `ReleaseSyncPreviewModal` → 用户确认后调用 `syncReleases(item_id, { preview_id })` → 执行同步。

后端关键函数：
- `plan_release_sync`：fetch releases → filter → `compute_release_diff` → 返回 `ReleaseSyncPreview`（不下载不删除）
- `compute_release_diff`：遍历本地 dest_dir + remote assets 做 3 分类 diff（to_download / to_delete / unchanged）
- `run_release_preview_worker`：获取信号量 → `execute_release_preview_phases` → 结果存入 `preview_cache` → SSE 推送
- `submit_release`：接受 `preview_id` 参数，传递给 `execute_release_phases`

前端关键组件：
- `ReleaseSyncPreviewModal.tsx`：展示下载/删除文件列表 + 二次确认 UI + checksum_protection 提示
- `RepositoryView.tsx` 的 `handleSync`：release 类型走 preview → SSE → modal → confirm 流程
- `handleChecksumAction`：旁路预览，直接调用 `syncReleases`

## Key Trade-offs and Risks

1. 预览不下载文件 → 基于 GitHub API 元数据 + 本地文件大小 diff，无法提前计算 SHA256 → `to_delete` 列表为上限估计
2. 复用 `preview_cache` → `CachedPreview` 通过 `release_preview: Option<ReleaseSyncPreview>` 字段扩展，30 分钟 TTL
3. 二次确认阈值硬编码 50 文件 / 1GB → 后续可改为可配置
4. 定时调度跳过预览 → 无人值守场景不阻塞
5. `unchanged` 为 Vec 而非 usize → 提供完整文件列表，透明度更高

## Testing Strategy

- 16+ 单元测试在 `crates/core/tests/release_diff_test.rs`：覆盖 diff 分类、manifest 排除、首次同步、checksum_protection 标志、二次确认阈值边界
- 前端组件测试通过 `npm run build` 验证
- 回归测试：cargo test --workspace 全量通过

## Spec Patches

已更新 delta spec 匹配实际实现：
- `files_to_download` → `to_download`
- `files_to_delete` → `to_delete`
- `files_unchanged` → `unchanged`（Vec 而非 usize）
- 新增 `total_download_count`、`total_delete_count`、`total_unchanged_count` 字段
- `ReleaseSyncFileEntry` 含 `status` 字段
