# Release 同步与清理流程 — 代码架构文档

> 创建日期：2026-08-26
> 目的：记录 Release 同步的完整代码流程，避免重复分析，为 B3（Release 清理确认步骤）等后续开发提供参考

## 1. 整体流程概览

```
用户点击 "Sync Now" (release 类型)
  │
  ├─ RepositoryView.tsx: handleSync()
  │    └─ api.syncReleases(item_id)          ← 直接发起，无预览
  │
  ├─ POST /api/releases/sync
  │    └─ releases.rs: sync_releases()       ← 后端路由
  │
  ├─ TaskManager::submit_release()
  │    └─ spawn run_release_worker()         ← 异步任务
  │
  ├─ execute_release_phases()
  │    └─ releases::sync_releases()          ← 核心逻辑
  │         ├─ fetch_releases()              ← 从 GitHub API 拉取
  │         ├─ filter_releases()             ← 按 ReleaseFilter 过滤
  │         ├─ 下载每个 asset                 ← 临时文件 + checksum 校验
  │         ├─ clean_old_releases()           ← 删除不在 keep 集合中的旧文件
  │         └─ save manifest                  ← 持久化 checksum manifest
  │
  └─ SSE TaskCompleted → 前端显示结果
       └─ 若有 checksum_mismatches → 弹出决策 Modal（事后）
```

**关键问题：** 整个流程无预览/确认步骤，`clean_old_releases` 在下载完成后直接删除旧文件。

## 2. 代码位置索引

### 2.1 前端

| 组件 | 文件 | 行号 | 说明 |
|------|------|------|------|
| 同步入口 | `frontend/src/components/RepositoryView.tsx` | 150-163 | `handleSync` 对 release 类型直接调用 `api.syncReleases` |
| API 封装 | `frontend/src/api.ts` | 100-101 | `syncReleases(item_id, checksum_action?)` → POST `/api/releases/sync` |
| 结果展示 | `frontend/src/components/RepositoryView.tsx` | 155-159 | SSE TaskCompleted 后，若有 `checksum_mismatches` 弹出决策 Modal |
| 校验和决策 Modal | `frontend/src/components/RepositoryView.tsx` | 554-595 | 事后弹出，三选项：overwrite / keep_existing / skip_mismatched |

### 2.2 后端路由

| 端点 | 文件 | 行号 | 说明 |
|------|------|------|------|
| `POST /api/releases/sync` | `crates/server/src/routes/releases.rs` | 36-62 | 检查 idle 状态，解析 `checksum_action`，提交任务 |

### 2.3 任务管理器

| 函数 | 文件 | 行号 | 说明 |
|------|------|------|------|
| `submit_release` | `crates/core/src/task_manager.rs` | 327-395 | 创建 DB 任务，插入 running map，spawn worker |
| `run_release_worker` | `crates/core/src/task_manager.rs` | 892-997 | 获取信号量，调用 `execute_release_phases` |
| `execute_release_phases` | `crates/core/src/task_manager.rs` | 999-1062 | 解析 dest_dir，构建 ReleaseFilter，调用 `sync_releases` |

### 2.4 核心逻辑

| 函数 | 文件 | 行号 | 说明 |
|------|------|------|------|
| `sync_releases` | `crates/core/src/releases.rs` | 249-352 | 主入口：fetch → filter → download → clean → save manifest |
| `clean_old_releases` | `crates/core/src/releases.rs` | 354-394 | 遍历 dest_dir，删除不在 keep 集合中的文件 |
| `fetch_releases` | `crates/core/src/releases.rs` | — | 从 GitHub API 拉取 release 列表 |
| `filter_releases` | `crates/core/src/releases.rs` | — | 按 `ReleaseFilter`（keep_versions, 平台/格式/模式）过滤 |

### 2.5 数据模型

| 结构 | 文件 | 行号 | 说明 |
|------|------|------|------|
| `ReleaseFilter` | `crates/core/src/models.rs` | 134 | keep_versions, os, arch, format, include/exclude_patterns |
| `SyncResult` | `crates/core/src/models.rs` | 275-295 | files_added, files_modified, files_deleted, checksum_mismatches |
| `ChecksumMismatch` | `crates/core/src/models.rs` | — | path, expected_sha, actual_sha |
| `Settings` | `crates/core/src/models.rs` | 183,201 | scheduled_checksum_action 字段 |

## 3. `clean_old_releases` 详细逻辑

```
输入: dest_dir, keep_set (本次下载的文件路径集合), mismatch_paths, checksum_protection, manifest
  │
  ├─ walkdir::WalkDir::new(dest_dir) 遍历目录下所有文件
  │
  ├─ 对每个文件:
  │    ├─ 若路径在 keep_set 中 → 跳过（刚下载的新文件）
  │    ├─ 若路径在 mismatch_paths 中 → 跳过（校验和不匹配，保留旧文件）
  │    ├─ 若 checksum_protection 开启:
  │    │    ├─ 从 manifest 读取该文件的 SHA256
  │    │    ├─ 计算当前文件 SHA256
  │    │    ├─ 若匹配 → 删除（manifest 确认是旧版本）
  │    │    └─ 若不匹配 → 跳过并记录（可能被用户手动修改）
  │    └─ 若 checksum_protection 关闭:
  │         └─ 直接删除（不在 keep_set 中的都是旧文件）
  │
  └─ result.files_deleted += 1
```

**风险点：** 无预览、无确认，`checksum_protection` 关闭时无条件删除不在 keep_set 中的所有文件。

## 4. 已有的预览/确认模式（Git Repo 同步）

Git repo 同步已有完整的 preview → confirm → execute 两阶段流程，B3 应参考此模式：

### 4.1 后端

| 组件 | 文件 | 行号 | 说明 |
|------|------|------|------|
| `POST /api/sync/preview` | `crates/server/src/routes/sync.rs` | 16-36 | 提交预览任务 |
| `POST /api/sync/execute` | `crates/server/src/routes/sync.rs` | 46-85 | 基于缓存预览执行同步 |
| `submit_preview` | `crates/core/src/task_manager.rs` | 258-325 | spawn `run_preview_worker` |
| `run_preview_worker` | `crates/core/src/task_manager.rs` | 676-791 | 执行预览，结果缓存 30 分钟 |
| `execute_preview_phases` | `crates/core/src/task_manager.rs` | 793-890 | clone repo, diff trees, 返回 `PreviewChange` 列表 |
| `CachedPreview` | `crates/core/src/models.rs` | 298-303 | preview_id, item_id, commit, cache_dir, changes, exceptions, expires_at |
| `PreviewChange` | `crates/core/src/models.rs` | 269 | `{ path: PathBuf, kind: ChangeKind }` — Add/Modify/Delete |

### 4.2 前端

| 组件 | 文件 | 行号 | 说明 |
|------|------|------|------|
| `handleSync` (repo 类型) | `frontend/src/components/RepositoryView.tsx` | 164-203 | preview → SSE 等待 → execute |
| `api.preview()` | `frontend/src/api.ts` | 94-97 | POST `/api/sync/preview` |
| `api.execute()` | `frontend/src/api.ts` | 94-97 | POST `/api/sync/execute` |

### 4.3 B1 删除确认模式（渡口/同步项删除）

| 组件 | 文件 | 行号 | 说明 |
|------|------|------|------|
| `GET /api/docks/:id/deletion-preview` | `crates/server/src/routes/docks.rs` | 98-122 | 返回 `DockDeletionPreview` |
| `DockDeletionPreview` | `crates/server/src/routes/docks.rs` | 87-96 | dock_id, name, root_path, sync_items_count, task_records_count, has_running_tasks |
| `GET /api/sync-items/:id/deletion-preview` | `crates/server/src/routes/items.rs` | 110-129 | 返回 `ItemDeletionPreview` |
| `ConfirmDeleteModal` | `frontend/src/components/ConfirmDeleteModal.tsx` | 全文件 | 通用确认 Modal：加载预览 → 展示摘要 → 文件删除选项 → 确认/取消 |

## 5. B3 需要实现的内容

### 5.1 目标

将 Release 同步从"直接执行"改为"预览→确认→执行"两阶段流程：
- 预览：列出将下载的文件和将删除的文件，含大小信息
- 确认：用户查看预览后决定是否继续
- 二次确认：删除文件 >50 个或 >1GB 时要求二次确认

### 5.2 后端改动

#### 5.2.1 新增 `plan_release_sync` 函数

**文件：** `crates/core/src/releases.rs`

将 `sync_releases` 拆分为 plan + execute 两阶段：
- `plan_release_sync(...)` → 获取 releases、过滤、计算 diff（不下载、不删除）
- `sync_releases(...)` 保持原有下载+清理逻辑（execute 阶段调用）

**新增数据结构：**
```rust
pub struct ReleaseSyncPreview {
    pub item_id: String,
    pub files_to_download: Vec<ReleaseFileAction>,
    pub files_to_delete: Vec<ReleaseFileAction>,
    pub files_unchanged: usize,
    pub total_download_size: u64,
    pub total_delete_size: u64,
    pub releases_to_sync: Vec<String>,    // tag names
    pub releases_dropped: Vec<String>,   // beyond keep_versions
    pub requires_secondary_confirmation: bool,  // >50 files or >1GB
}

pub struct ReleaseFileAction {
    pub path: String,           // 相对于 dest_dir 的路径
    pub size: u64,              // 字节数（删除文件从文件系统读取，下载文件从 API 获知）
    pub release_tag: String,    // 所属 release tag
    pub action: FileAction,     // Download / Delete
}
```

#### 5.2.2 新增预览端点

**文件：** `crates/server/src/routes/releases.rs`

```
POST /api/releases/preview  { item_id }
  → 提交预览任务到 task_manager
  → SSE 返回 ReleaseSyncPreview
```

#### 5.2.3 修改执行端点

**文件：** `crates/server/src/routes/releases.rs`

`POST /api/releases/sync` 增加 `preview_id` 参数，从缓存读取预览结果，跳过 diff 计算直接执行。

#### 5.2.4 任务管理器扩展

**文件：** `crates/core/src/task_manager.rs`

- 新增 `submit_release_preview(item_id)` → spawn `run_release_preview_worker`
- `run_release_preview_worker` 调用 `plan_release_sync`，结果存入 `preview_cache`
- `execute_release_phases` 从缓存读取预览结果

### 5.3 前端改动

#### 5.3.1 新增 ReleaseSyncPreviewModal

**文件：** `frontend/src/components/ReleaseSyncPreviewModal.tsx`（新建）

参考 `ConfirmDeleteModal.tsx` 模式：
- 挂载时调用 `api.previewReleaseSync(item_id)`
- 展示：将下载文件列表（含大小）、将删除文件列表（含大小）、汇总
- 若 `requires_secondary_confirmation` 为 true，显示二次确认 UI
- 确认按钮 → `api.syncReleases(item_id, { preview_id })`
- 取消按钮 → 关闭 Modal

#### 5.3.2 修改 RepositoryView.tsx

`handleSync` 对 release 类型改为：
1. 调用 preview API
2. 等待 SSE 返回预览结果
3. 弹出 `ReleaseSyncPreviewModal`
4. 用户确认后调用 execute

#### 5.3.3 API 封装

**文件：** `frontend/src/api.ts`

新增 `previewReleaseSync(item_id)` → POST `/api/releases/preview`

#### 5.3.4 i18n

**文件：** `frontend/src/i18n.ts`

新增翻译键：预览标题、下载文件、删除文件、二次确认提示等。

### 5.4 测试要点

- 预览准确性：预览列出的文件与实际执行结果一致
- 二次确认阈值：50 文件 / 1GB 边界
- 回归：checksum mismatch 处理不受影响
- 回归：scheduled_checksum_action 设置仍然生效
- 回归：git repo 同步流程不受影响

## 6. 文件依赖关系

```
releases.rs (核心逻辑)
  ↑ 被 task_manager.rs 调用
    ↑ 被 routes/releases.rs 调用
      ↑ 被 api.ts 调用
        ↑ 被 RepositoryView.tsx 调用

models.rs (数据结构)
  ↑ 被 releases.rs, task_manager.rs, routes, domain.ts 引用

ConfirmDeleteModal.tsx (B1 确认模式参考)
  → ReleaseSyncPreviewModal.tsx (B3 新建，参考此模式)
```
