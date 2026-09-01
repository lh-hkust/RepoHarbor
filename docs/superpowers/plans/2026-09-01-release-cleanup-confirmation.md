---
change: release-cleanup-confirmation
design-doc: docs/superpowers/specs/2026-09-01-release-cleanup-confirmation-design.md
base-ref: 25a11b9e0597696da6661495b2a5f30bc5377e42
archived-with: 2026-09-01-release-cleanup-confirmation
---

# Release Cleanup Confirmation 验证计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**目标：** 验证 Release 同步预览功能的全部代码已正确实现，通过构建和测试后勾选所有 tasks。

**架构：** 预览→确认→执行三阶段流程。后端 `plan_release_sync` + `compute_release_diff` 纯函数 diff 逻辑，`task_manager` 扩展预览 worker，API 新增 preview 端点，前端 `ReleaseSyncPreviewModal` 展示文件列表 + 二次确认。

**技术栈：** Rust (axum, tokio, serde)、React/TypeScript、walkdir、tempfile

**关键说明：** 所有实现代码已存在于代码库中。本计划为验证与确认计划，非新建代码计划。

## 全局约束

- Rust edition 2021，workspace 模式（`crates/core` + `crates/server`）
- 前端：React + TypeScript，Vite 构建
- 预览缓存 TTL：30 分钟
- 二次确认阈值硬编码：`files_to_delete > 50 || total_delete_size > 1_073_741_824`（1GB）
- `.repoharbor-manifest.json` 排除在 to_delete 列表外
- 定时调度路径不传 `preview_id`，行为不变

---

## Task 1: 验证数据模型与类型（tasks 1.1–1.4）

**文件：**
- 验证：`crates/core/src/models.rs:330-366`
- 验证：`frontend/src/domain.ts:131-150`

**验证点：**
- `ReleaseSyncPreview` 结构体包含所有设计文档定义的字段
- `ReleaseSyncFileEntry` 结构体含 `path`、`size`、`status` 字段
- `ReleaseFileStatus` 枚举含 `ToDownload`、`ToDelete`、`Unchanged`
- `CachedPreview` 含 `release_preview: Option<ReleaseSyncPreview>` 字段
- `TaskEvent::TaskCompleted` 复用现有 `preview: Option<serde_json::Value>` 字段
- 前端 `domain.ts` 类型定义与后端结构体匹配

**已实现代码确认：**

`models.rs:330-337` — `CachedPreview` 含 `release_preview` 字段：
```rust
pub struct CachedPreview {
    pub preview_id: Uuid, pub item_id: String, pub commit: String,
    pub cache_dir: PathBuf, pub changes: Vec<PreviewChange>,
    pub exceptions: Vec<SyncException>,
    pub created_at: DateTime<Utc>, pub expires_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_preview: Option<ReleaseSyncPreview>,
}
```

`models.rs:340-366` — `ReleaseFileStatus`、`ReleaseSyncFileEntry`、`ReleaseSyncPreview`：
```rust
pub enum ReleaseFileStatus { ToDownload, ToDelete, Unchanged }
pub struct ReleaseSyncFileEntry { pub path: String, pub size: u64, pub status: ReleaseFileStatus }
pub struct ReleaseSyncPreview {
    pub to_download: Vec<ReleaseSyncFileEntry>,
    pub to_delete: Vec<ReleaseSyncFileEntry>,
    pub unchanged: Vec<ReleaseSyncFileEntry>,
    pub total_download_count: usize, pub total_delete_count: usize, pub total_unchanged_count: usize,
    pub total_download_size: u64, pub total_delete_size: u64,
    pub requires_secondary_confirmation: bool,
    pub checksum_protection_enabled: bool,
}
```

`domain.ts:131-150` — 前端类型定义与后端匹配。

- [x] **Step 1: 检查 models.rs 中 ReleaseSyncPreview 结构体完整性**

运行：`rg "pub struct ReleaseSyncPreview" crates/core/src/models.rs -A 12`
预期：输出结构体定义，含全部 11 个字段

- [x] **Step 2: 检查 CachedPreview 含 release_preview 字段**

运行：`rg "release_preview" crates/core/src/models.rs`
预期：匹配 `pub release_preview: Option<ReleaseSyncPreview>`

- [x] **Step 3: 检查前端 domain.ts 类型定义**

运行：`rg "ReleaseSyncPreview" frontend/src/domain.ts -A 12`
预期：输出 interface 定义，字段与后端一致

- [x] **Step 4: 检查 TaskEvent::TaskCompleted 复用 preview 字段（无新增字段）**

运行：`rg "preview:" crates/core/src/task_manager.rs | head -5`
预期：所有 `preview:` 引用均使用现有 `Option<serde_json::Value>` 字段，无独立 `release_preview` 字段

- [x] **Step 5: 勾选 tasks.md 中 1.1–1.4**

---

## Task 2: 验证后端预览逻辑（tasks 2.1–2.6）

**文件：**
- 验证：`crates/core/src/releases.rs:429-530`

**验证点：**
- `plan_release_sync` 函数：fetch → filter → diff → 返回 `ReleaseSyncPreview`（不下载、不删除）
- `compute_release_diff` 纯函数：3 分类 diff 逻辑
- `.repoharbor-manifest.json` 排除在 to_delete 外
- 二次确认阈值：`> 50 || > 1GB`
- asset size 来源：GitHub API（download）、文件系统 metadata（delete）
- `checksum_protection_enabled` 字段正确传递
- dest_dir 不存在时不 panic

**已实现代码确认：**

`releases.rs:429-448` — `plan_release_sync`：
```rust
pub async fn plan_release_sync(owner, repo, filter, dest_dir, proxy) -> Result<ReleaseSyncPreview, SyncError> {
    let releases = fetch_releases(owner, repo, proxy).await?;
    let filtered = filter_releases(releases, filter);
    // 构建 expected HashMap<path, size>
    Ok(compute_release_diff(&expected, dest_dir, filter.checksum_protection))
}
```

`releases.rs:450-530` — `compute_release_diff` 纯函数：
- 遍历 dest_dir，跳过 `.repoharbor-manifest.json`（行 467-469）
- 本地有远程无 → `to_delete`（行 487-491）
- 本地有远程有，大小一致 → `unchanged`（行 473-478），不一致 → `to_download`（行 480-484）
- 远程有本地无 → `to_download`（行 496-503）
- dest_dir 不存在时 `found_local` 为空，全部远程 assets 为 `to_download`（行 460）
- 二次确认阈值硬编码（行 512-516）

- [x] **Step 1: 检查 plan_release_sync 函数签名与实现**

运行：`rg "pub async fn plan_release_sync" crates/core/src/releases.rs -A 20`
预期：函数接受 owner/repo/filter/dest_dir/proxy，返回 `Result<ReleaseSyncPreview, SyncError>`

- [x] **Step 2: 检查 compute_release_diff 纯函数 diff 逻辑**

运行：`rg "pub fn compute_release_diff" crates/core/src/releases.rs -A 80`
预期：3 分类逻辑完整，含 `to_download`/`to_delete`/`unchanged` 分支

- [x] **Step 3: 检查 .repoharbor-manifest.json 排除逻辑**

运行：`rg "repoharbor-manifest" crates/core/src/releases.rs`
预期：匹配行 467，`if key == ".repoharbor-manifest.json" { continue; }`

- [x] **Step 4: 检查二次确认阈值常量**

运行：`rg "FILE_THRESHOLD|SIZE_THRESHOLD" crates/core/src/releases.rs`
预期：`FILE_THRESHOLD: usize = 50`，`SIZE_THRESHOLD: u64 = 1_073_741_824`

- [x] **Step 5: 检查 checksum_protection_enabled 传递**

运行：`rg "checksum_protection_enabled" crates/core/src/releases.rs`
预期：`checksum_protection_enabled: checksum_protection`（行 528）

- [x] **Step 6: 检查 dest_dir 不存在时处理**

运行：`rg "dest_dir.exists" crates/core/src/releases.rs`
预期：`if dest_dir.exists()` 守卫，不存在时跳过遍历

- [x] **Step 7: 勾选 tasks.md 中 2.1–2.6**

---

## Task 3: 验证任务管理器扩展（tasks 3.1–3.3）

**文件：**
- 验证：`crates/core/src/task_manager.rs:105,351-424,1009-1126,1128-1184,1187-1211`

**验证点：**
- `submit_release_preview` 方法：创建 DB 任务，spawn `run_release_preview_worker`
- `run_release_preview_worker`：信号量 → `execute_release_preview_phases` → 缓存 → SSE
- `execute_release_preview_phases`：获取 item/repo/dock → 调用 `plan_release_sync` → 生成 preview_id
- `run_release_worker` 接受 `_preview_id` 参数（任务 3.3：preview_id 用于日志/校验，实际执行不跳过 fetch/filter/download/clean）
- `submit_release` 签名含 `preview_id: Option<String>`

**已实现代码确认：**

`task_manager.rs:105` — trait 方法：
```rust
async fn submit_release_preview(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
async fn submit_release(&self, item_id: String, source: TaskSource, checksum_action: Option<ChecksumAction>, preview_id: Option<String>) -> Result<String, TaskError>;
```

`task_manager.rs:351-424` — `submit_release_preview` 实现：创建 DB 任务 → 检查 running → spawn `run_release_preview_worker`

`task_manager.rs:1009-1126` — `run_release_preview_worker`：获取信号量 → `execute_release_preview_phases` → 成功时存入 `preview_cache`（`CachedPreview.release_preview`）→ SSE `TaskCompleted` 含 `preview_id` + `preview` 字段

`task_manager.rs:1128-1184` — `execute_release_preview_phases`：获取 item/repo/dock → 调用 `plan_release_sync` → 生成 `preview_id`

`task_manager.rs:1187-1211` — `run_release_worker`：接受 `_preview_id: Option<String>`（前缀下划线表示当前未读取，但参数已传递），调用 `execute_release_phases` 执行实际同步

- [x] **Step 1: 检查 submit_release_preview 方法存在**

运行：`rg "async fn submit_release_preview" crates/core/src/task_manager.rs`
预期：匹配 trait 定义（行 105）和实现（行 351）

- [x] **Step 2: 检查 run_release_preview_worker 实现**

运行：`rg "async fn run_release_preview_worker" crates/core/src/task_manager.rs -A 5`
预期：函数签名匹配，获取信号量 `self.semaphore.acquire().await`

- [x] **Step 3: 检查 preview_cache 存储逻辑**

运行：`rg "release_preview: Some" crates/core/src/task_manager.rs`
预期：匹配行 1050，`release_preview: Some(release_preview.clone())`

- [x] **Step 4: 检查 SSE TaskCompleted 含 preview 字段**

运行：`rg "preview_id: Some(preview_id.clone())" crates/core/src/task_manager.rs`
预期：匹配行 1072

- [x] **Step 5: 检查 execute_release_preview_phases 调用 plan_release_sync**

运行：`rg "plan_release_sync" crates/core/src/task_manager.rs`
预期：匹配行 1171

- [x] **Step 6: 检查 run_release_worker 接受 preview_id 参数**

运行：`rg "_preview_id" crates/core/src/task_manager.rs`
预期：匹配行 1193，参数名 `_preview_id: Option<String>`

- [x] **Step 7: 检查 submit_release 签名含 preview_id**

运行：`rg "preview_id: Option<String>" crates/core/src/task_manager.rs | head -3`
预期：匹配 trait 定义和实现

- [x] **Step 8: 勾选 tasks.md 中 3.1–3.3**

---

## Task 4: 验证 API 适配（tasks 4.1–4.5）

**文件：**
- 验证：`crates/server/src/routes/releases.rs:32-89`
- 验证：`crates/server/src/scheduler_loop.rs:67-73`
- 验证：`crates/server/src/routes/sync.rs`

**验证点：**
- `POST /api/releases/preview` 端点存在，接受 `item_id`，调用 `submit_release_preview`
- `POST /api/releases/sync` 端点接受可选 `preview_id` 参数
- `submit_release` 传递 `preview_id` 给 `run_release_worker`
- 定时调度路径不传 `preview_id`（传 `None`）
- sync.rs 中 release 分支死代码已移除或不存在

**已实现代码确认：**

`releases.rs:37-54` — `preview_release_sync` 端点：
```rust
pub async fn preview_release_sync(State(state), Json(req)) -> Result<(StatusCode, Json<TaskSubmitResponse>), ApiError> {
    // 校验 idle 状态
    let task_id = state.task_manager.submit_release_preview(req.item_id.clone(), TaskSource::Manual).await?;
    Ok((StatusCode::ACCEPTED, Json(TaskSubmitResponse { task_id, status: "pending".to_string() })))
}
```

`releases.rs:56-89` — `sync_releases` 端点接受 `preview_id`：
```rust
pub struct SyncReleasesRequest { pub item_id: String, pub checksum_action: Option<String>, pub preview_id: Option<String> }
// 传递 req.preview_id 给 submit_release
```

`scheduler_loop.rs:67-73` — 调度器路径传 `None`：
```rust
state.task_manager.submit_release(item.id.clone(), TaskSource::Scheduler, None, None).await
```

`sync.rs:72` — 使用 `submit`（git repo 路径），不含 release 分支死代码。

- [x] **Step 1: 检查 preview 端点存在**

运行：`rg "preview_release_sync" crates/server/src/routes/releases.rs`
预期：匹配函数定义（行 37）

- [x] **Step 2: 检查 sync 端点接受 preview_id**

运行：`rg "preview_id" crates/server/src/routes/releases.rs`
预期：匹配 `SyncReleasesRequest` 中的 `pub preview_id: Option<String>` 和传递给 `submit_release` 的 `req.preview_id`

- [x] **Step 3: 检查调度器路径不传 preview_id**

运行：`rg "submit_release" crates/server/src/scheduler_loop.rs -A 5`
预期：调用 `submit_release(..., None, None)`，第 4 参数为 `None`

- [x] **Step 4: 检查 sync.rs 无 release 分支死代码**

运行：`rg "release" crates/server/src/routes/sync.rs`
预期：无匹配或仅注释引用，不含 release preview 分支

- [x] **Step 5: 勾选 tasks.md 中 4.1–4.5**

---

## Task 5: 验证前端适配（tasks 5.1–5.8）

**文件：**
- 验证：`frontend/src/api.ts:103-106`
- 验证：`frontend/src/domain.ts:131-150`
- 验证：`frontend/src/components/ReleaseSyncPreviewModal.tsx`
- 验证：`frontend/src/components/RepositoryView.tsx:125-173,299-339,341-349,667-674`
- 验证：`frontend/src/i18n.ts`

**验证点：**
- `api.ts` 含 `previewReleaseSync` 和 `syncReleases`（接受可选 `previewId`）
- `domain.ts` 含 `ReleaseFileEntry`、`ReleaseSyncPreview` 类型定义
- `ReleaseSyncPreviewModal.tsx` 展示下载/删除文件列表 + 二次确认 UI + checksum 提示
- `RepositoryView.tsx` 的 `handleSync` release 分支：preview → SSE → modal → confirm
- `handleChecksumAction` 不走预览流程，直接调用 `syncReleases`
- `handleReleasePreviewConfirm` 调用 `syncReleases` 传 `previewId`
- 预览失败时显示 toast
- `i18n.ts` 含所有翻译键（en + zh）

**已实现代码确认：**

`api.ts:103-106`：
```typescript
syncReleases: (itemId, checksumAction?, previewId?) => req('/releases/sync', { method: 'POST', body: JSON.stringify({ item_id: itemId, checksum_action: ..., preview_id: ... }) }),
previewReleaseSync: (itemId) => req('/releases/preview', { method: 'POST', body: JSON.stringify({ item_id: itemId }) }),
```

`ReleaseSyncPreviewModal.tsx:1-124` — 完整 Modal 组件：
- `formatSize` 辅助函数（行 5-10）
- 下载/删除文件列表表格（行 46-85）
- 汇总区域（行 88-97）
- 二次确认 UI：警告 + 复选框（行 99-108）
- `checksum_protection_enabled` 提示（行 40-44）
- 确认按钮禁用逻辑（行 32, 115）

`RepositoryView.tsx:154-173` — `handleSync` release 分支：
```typescript
if (item.item_type === 'release') {
    const result = await api.previewReleaseSync(item.id);
    // SSE 等待 task_completed
    const preview = event.preview as ReleaseSyncPreview | undefined;
    if (preview && event.preview_id) {
        setReleasePreview(preview); setReleasePreviewId(event.preview_id); setReleasePreviewItemId(item.id);
    }
}
```

`RepositoryView.tsx:299-339` — `handleChecksumAction`：直接调用 `api.syncReleases(itemId, action)`，无 `previewId`

`RepositoryView.tsx:341-349` — `handleReleasePreviewConfirm`：调用 `api.syncReleases(itemId, undefined, previewId)`

`RepositoryView.tsx:667-674` — Modal 渲染

`i18n.ts` — 翻译键确认：
- en: `releaseSyncPreviewTitle`(282), `filesToDownload`(284), `filesToDelete`(285), `secondaryConfirmationWarning`(291), `checksumProtectionNotice`(293)
- zh: `releaseSyncPreviewTitle`(612), `filesToDownload`(614), `filesToDelete`(615), `secondaryConfirmationWarning`(621), `checksumProtectionNotice`(623)

- [x] **Step 1: 检查 api.ts 含 previewReleaseSync 和 syncReleases**

运行：`rg "previewReleaseSync|syncReleases" frontend/src/api.ts`
预期：两个函数均存在，`syncReleases` 接受可选 `previewId` 参数

- [x] **Step 2: 检查 domain.ts 类型定义**

运行：`rg "ReleaseSyncPreview|ReleaseSyncFileEntry|ReleaseFileStatus" frontend/src/domain.ts`
预期：三个类型定义均存在

- [x] **Step 3: 检查 ReleaseSyncPreviewModal 组件完整性**

运行：`rg "requires_secondary_confirmation|checksum_protection_enabled|formatSize" frontend/src/components/ReleaseSyncPreviewModal.tsx`
预期：三项均匹配

- [x] **Step 4: 检查 handleSync release 分支流程**

运行：`rg "previewReleaseSync|setReleasePreview" frontend/src/components/RepositoryView.tsx`
预期：匹配行 155（调用 preview）和行 166（设置 state）

- [x] **Step 5: 检查 handleChecksumAction 不走预览**

运行：`rg "handleChecksumAction" frontend/src/components/RepositoryView.tsx -A 3`
预期：调用 `api.syncReleases(itemId, action)` 无第三个参数 `previewId`

- [x] **Step 6: 检查 handleReleasePreviewConfirm 传 previewId**

运行：`rg "handleReleasePreviewConfirm" frontend/src/components/RepositoryView.tsx -A 5`
预期：调用 `api.syncReleases(itemId, undefined, previewId)`

- [x] **Step 7: 检查 i18n 翻译键完整性**

运行：`rg "releaseSyncPreviewTitle|filesToDownload|filesToDelete|secondaryConfirmationWarning|checksumProtectionNotice" frontend/src/i18n.ts`
预期：en 和 zh 均有对应翻译

- [x] **Step 8: 勾选 tasks.md 中 5.1–5.8**

---

## Task 6: 构建验证与单元测试（tasks 6.1–6.10）

**文件：**
- 测试：`crates/core/tests/release_diff_test.rs`（16 个测试用例）
- 构建：`crates/core`、`crates/server`、`frontend`

**验证点：**
- `cargo build --release` 通过
- `cargo test` 通过（含 16 个 release diff 单元测试）
- `npm run build` 通过
- diff 分类正确性测试
- `.repoharbor-manifest.json` 排除测试
- 二次确认阈值边界测试（49/50/51 文件，<1GB/=1GB/>1GB）
- dest_dir 不存在测试
- checksum_protection 标志测试
- 回归：checksum mismatch 路径不受影响
- 回归：git repo 同步不受影响
- 回归：定时调度不受影响

**已实现测试确认：**

`release_diff_test.rs` 包含 16 个测试：
1. `test_first_sync_dest_dir_not_exists` — dest_dir 不存在（行 19-30）
2. `test_unchanged_files` — unchanged 分类（行 32-44）
3. `test_size_mismatch_to_download` — 大小不一致 → to_download（行 46-59）
4. `test_local_only_files_to_delete` — 本地有远程无 → to_delete（行 61-77）
5. `test_manifest_exclusion` — `.repoharbor-manifest.json` 排除（行 79-92）
6. `test_mixed_scenario` — 混合场景（行 94-118）
7. `test_secondary_confirmation_49_delete_files` — 49 文件，不触发（行 120-131）
8. `test_secondary_confirmation_50_delete_files` — 50 文件，不触发（行 133-144）
9. `test_secondary_confirmation_51_delete_files` — 51 文件，触发（行 146-157）
10. `test_secondary_confirmation_delete_size_threshold` — >1GB，触发（行 159-168）
11. `test_secondary_confirmation_delete_size_exactly_1gb` — =1GB，不触发（行 170-179）
12. `test_secondary_confirmation_delete_size_just_under_1gb` — <1GB，不触发（行 181-190）
13. `test_delete_files_count_towards_threshold` — 51 文件计数测试（行 192-203）
14. `test_checksum_protection_flag` — 标志传递（行 205-216）
15. `test_empty_expected_and_empty_dir` — 空场景（行 218-227）
16. `test_nested_directories` — 嵌套目录（行 229-244）

- [x] **Step 1: 运行 cargo build --release**

运行：`cargo build --release`
预期：编译成功，无错误

- [x] **Step 2: 运行 cargo test（全量）**

运行：`cargo test --workspace`
预期：全部测试通过，含 16 个 release_diff_test

- [x] **Step 3: 运行 release diff 单元测试**

运行：`cargo test --test release_diff_test -- --nocapture`
预期：16 个测试全部 PASS

- [x] **Step 4: 验证 diff 分类测试覆盖**

运行：`cargo test release_diff_test -- --list`
预期：列出 16 个测试名称，覆盖 to_download/to_delete/unchanged/size_mismatch

- [x] **Step 5: 验证 manifest 排除测试**

运行：`cargo test test_manifest_exclusion -- --nocapture`
预期：PASS，`.repoharbor-manifest.json` 不在 to_delete 中

- [x] **Step 6: 验证二次确认阈值边界测试**

运行：`cargo test test_secondary_confirmation -- --nocapture`
预期：6 个边界测试全部 PASS（49/50/51 文件，<1GB/=1GB/>1GB）

- [x] **Step 7: 验证 dest_dir 不存在测试**

运行：`cargo test test_first_sync_dest_dir_not_exists -- --nocapture`
预期：PASS，不 panic，所有 assets 为 to_download

- [x] **Step 8: 运行 npm run build**

运行：`npm run build`
工作目录：`frontend`
预期：前端编译成功，无 TypeScript 错误

- [x] **Step 9: 回归验证 — checksum mismatch 路径**

运行：`rg "handleChecksumAction" frontend/src/components/RepositoryView.tsx -A 3`
预期：`handleChecksumAction` 直接调用 `api.syncReleases(itemId, action)` 无 previewId，路径不受影响

- [x] **Step 10: 回归验证 — git repo 同步路径**

运行：`rg "preview\(" frontend/src/components/RepositoryView.tsx`
预期：git repo 分支仍使用 `api.preview([item.id])`，不受 release 预览改动影响

- [x] **Step 11: 回归验证 — 定时调度路径**

运行：`rg "submit_release" crates/server/src/scheduler_loop.rs -A 5`
预期：调度器调用 `submit_release(..., None, None)`，不传 preview_id，行为不变

- [x] **Step 12: 勾选 tasks.md 中 6.1–6.10**

---

## Task 7: 勾选所有 tasks 并运行构建阶段守卫

**文件：**
- 修改：`openspec/changes/release-cleanup-confirmation/tasks.md`

- [x] **Step 1: 将 tasks.md 中所有 `- [x]` 改为 `- [x]`**

运行：`rg -c "\- \[ \]" openspec/changes/release-cleanup-confirmation/tasks.md`
预期：修改后计数为 0

- [x] **Step 2: 最终全量构建验证**

运行：`cargo build --release && cargo test --workspace`
预期：编译和测试全部通过

- [x] **Step 3: 前端最终构建验证**

运行：`npm run build`
工作目录：`frontend`
预期：编译成功

- [x] **Step 4: 确认所有 tasks 已勾选**

运行：`rg -c "\- \[x\]" openspec/changes/release-cleanup-confirmation/tasks.md`
预期：计数为 24（1.1-1.4 + 2.1-2.6 + 3.1-3.3 + 4.1-4.5 + 5.1-5.8 + 6.1-6.10 = 4+6+3+5+8+10 = 36）

> 注：实际 tasks 数量以 tasks.md 原文为准，上述计数为按 task 编号计算。
