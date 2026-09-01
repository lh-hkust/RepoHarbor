---
comet_change: release-cleanup-confirmation
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-01-release-cleanup-confirmation
status: final
---

# Design Doc: Release Cleanup Confirmation

## 概要

在 Release 同步执行前提供文件级预览，让用户看到哪些文件将被下载、哪些将被删除，确认后才执行。大批量删除（>50 文件或 >1GB）需二次确认。遵循 RepoHarbor 的"预览→确认→执行"安全哲学。

## 架构

### 数据流

```
用户点击 "Sync Now"
  → POST /api/releases/preview (item_id)
  → task_manager.submit_release_preview
  → spawn run_release_preview_worker
    → 获取信号量
    → execute_release_preview_phases
      → releases::plan_release_sync
        → fetch_releases (GitHub API)
        → filter_releases
        → compute_release_diff (本地 vs 远程)
        → 返回 ReleaseSyncPreview
    → 存入 preview_cache (30min TTL)
    → SSE 推送 task_completed (preview 字段含 ReleaseSyncPreview)
  → 前端收到 SSE
  → 弹出 ReleaseSyncPreviewModal
  → 用户确认
    → POST /api/releases/sync (item_id, preview_id)
    → task_manager.submit_release (preview_id)
    → execute_release_phases
      → sync_releases (重新 fetch + filter + download + clean)
  → 用户取消
    → 关闭 Modal，不执行
```

### 组件职责

| 组件 | 文件 | 职责 |
|------|------|------|
| `plan_release_sync` | `crates/core/src/releases.rs:429` | fetch + filter + diff，不下载不删除 |
| `compute_release_diff` | `crates/core/src/releases.rs:450` | 3 分类 diff 逻辑，纯函数，可独立测试 |
| `submit_release_preview` | `crates/core/src/task_manager.rs:351` | 创建 DB 任务，spawn worker |
| `run_release_preview_worker` | `crates/core/src/task_manager.rs:1009` | 信号量 → 执行 → 缓存 → SSE |
| `execute_release_preview_phases` | `crates/core/src/task_manager.rs:1128` | 获取 item 信息 → 调用 plan_release_sync |
| `preview_release_sync` | `crates/server/src/routes/releases.rs:37` | HTTP 端点，校验 idle 状态 |
| `sync_releases` (API) | `crates/server/src/routes/releases.rs:63` | HTTP 端点，接受 preview_id |
| `ReleaseSyncPreviewModal` | `frontend/src/components/ReleaseSyncPreviewModal.tsx` | 前端预览 Modal |
| `handleSync` | `frontend/src/components/RepositoryView.tsx:125` | release 分支：preview → SSE → modal → confirm |
| `handleChecksumAction` | `frontend/src/components/RepositoryView.tsx:299` | 旁路预览，直接 sync |

### 数据模型

```rust
pub struct ReleaseSyncPreview {
    pub to_download: Vec<ReleaseSyncFileEntry>,
    pub to_delete: Vec<ReleaseSyncFileEntry>,
    pub unchanged: Vec<ReleaseSyncFileEntry>,
    pub total_download_count: usize,
    pub total_delete_count: usize,
    pub total_unchanged_count: usize,
    pub total_download_size: u64,
    pub total_delete_size: u64,
    pub requires_secondary_confirmation: bool,
    pub checksum_protection_enabled: bool,
}

pub struct ReleaseSyncFileEntry {
    pub path: String,
    pub size: u64,
    pub status: ReleaseFileStatus,
}

pub enum ReleaseFileStatus {
    ToDownload,
    ToDelete,
    Unchanged,
}
```

`CachedPreview` 通过 `release_preview: Option<ReleaseSyncPreview>` 字段扩展，复用现有 `preview_cache` 机制。

### Diff 逻辑

`compute_release_diff` 是纯函数，接受 `expected: HashMap<String, u64>`（远程 asset path → size）、`dest_dir: &Path`、`checksum_protection: bool`，返回 `ReleaseSyncPreview`。

分类规则：
- 本地无、远程有 → `to_download`
- 本地有、远程无 → `to_delete`（排除 `.repoharbor-manifest.json`）
- 本地有、远程有 → 比较文件大小：一致 → `unchanged`；不一致 → `to_download`
- `dest_dir` 不存在 → 所有远程 assets 为 `to_download`

二次确认阈值：`total_delete_count > 50 || total_delete_size > 1_073_741_824`（1GB），硬编码。

### 前端流程

`handleSync` release 分支：
1. 调用 `api.previewReleaseSync(item.id)` 获取 task_id
2. SSE 订阅 task_id，等待 `task_completed`
3. 从 `event.preview` 解析 `ReleaseSyncPreview`，从 `event.preview_id` 获取缓存 ID
4. 设置 state 弹出 `ReleaseSyncPreviewModal`
5. 用户确认 → `api.syncReleases(item.id, { preview_id })`
6. 用户取消 → 关闭 Modal

`handleChecksumAction` 旁路：直接调用 `api.syncReleases(itemId, action)` 无 `preview_id`。

`ReleaseSyncPreviewModal` 功能：
- 展示 `to_download` 和 `to_delete` 文件列表（含大小）
- `checksum_protection_enabled` 时显示"删除列表为上限"提示
- `requires_secondary_confirmation` 时显示警告 + 复选框
- 确认按钮在未满足条件时禁用

## 设计决策

### D1: 预览不下载文件

预览阶段仅通过 GitHub API 获取 release asset 列表（名称、大小），与本地 dest_dir 做文件大小 diff。不下载文件，不计算 SHA256。

`to_delete` 列表为上限估计——`checksum_protection` 开启时，`clean_old_releases` 会先校验 SHA256 再删除，实际删除可能少于预览。

### D2: 复用 preview_cache

`CachedPreview` 新增 `release_preview: Option<ReleaseSyncPreview>` 字段，与 git repo 预览共用 `preview_cache`，30 分钟 TTL。Execute 时通过 `preview_id` 从缓存读取用于日志/校验，实际执行仍重新 fetch + filter + download + clean。

### D3: 二次确认阈值 50 文件 / 1GB

硬编码阈值。少量文件删除只需一次确认，大批量删除需勾选复选框。

### D4: 定时调度跳过预览

调度器路径不传 `preview_id`，直接执行 `sync_releases`，行为不变。

### D5: handleSync 改造

将预览/确认嵌入现有 Sync Now 流程，与 git repo 同步的 preview→execute 流程一致。

### D6: TaskEvent 复用 preview 字段

`ReleaseSyncPreview` 序列化为 `serde_json::Value` 存入 `TaskEvent::TaskCompleted` 的现有 `preview` 字段，不新增独立字段。

### D7: unchanged 为 Vec 而非 usize

实际实现将 `unchanged` 作为 `Vec<ReleaseSyncFileEntry>` 而非 `usize` 计数。提供完整文件列表，透明度更高。`total_unchanged_count` 仍提供快速计数。

### D8: ReleaseSyncFileEntry 含 status 字段

每个 entry 自带 `ReleaseFileStatus` 枚举（ToDownload/ToDelete/Unchanged），虽然与向量成员关系冗余，但便于前端独立处理和调试。

## 测试策略

### 单元测试（`crates/core/tests/release_diff_test.rs`，16+ 测试用例）

- diff 分类正确性：to_download / to_delete / unchanged / size_mismatch
- `.repoharbor-manifest.json` 不出现在 to_delete
- 二次确认阈值边界：49/50/51 文件，<1GB/=1GB/>1GB
- dest_dir 不存在时不 panic（首次同步）
- checksum_protection 标志正确传递

### 回归测试

- `cargo test --workspace` 全量通过
- `npm run build` 前端编译通过
- `cargo build --release` 发布构建通过
- checksum mismatch 处理不受影响（handleChecksumAction 路径）
- git repo 同步流程不受影响
- 定时调度 Release 同步不受影响（无 preview_id）

## 风险

- **预览结果可能过期**：30 分钟 TTL 内远端可能发布新 release，execute 时重新 fetch + filter，预览仅供参考
- **文件大小不精确**：GitHub API 返回的 asset size 可能在下载时变化
- **preview_cache 并发**：同一 item 同时有 git repo 预览和 release 预览的可能性极低（item 类型为 release 或 repo）
- **checksum_protection 下的删除上限估计**：预览的 `to_delete` 列表为上限，实际删除可能因 SHA256 校验而保留部分文件
