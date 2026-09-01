## 1. 数据模型与类型

- [x] 1.1 在 `models.rs` 中定义 `ReleaseSyncPreview` 结构体（item_id, files_to_download: Vec<ReleaseFileEntry>, files_to_delete: Vec<ReleaseFileEntry>, files_unchanged: usize, total_download_size: u64, total_delete_size: u64, releases_to_sync: Vec<String>, releases_dropped: Vec<String>, requires_secondary_confirmation: bool, checksum_protection_enabled: bool）
- [x] 1.2 在 `models.rs` 中定义 `ReleaseFileEntry` 结构体（path: String, size: u64, release_tag: String）— 不含 action 字段，由所在向量（files_to_download / files_to_delete）隐含
- [x] 1.3 在 `models.rs` 的 `CachedPreview` 中新增 `release_preview: Option<ReleaseSyncPreview>` 字段
- [x] 1.4 复用 `TaskEvent::TaskCompleted` 的现有 `preview: Option<serde_json::Value>` 字段传递 `ReleaseSyncPreview`（不新增独立字段）

## 2. 后端预览逻辑

- [x] 2.1 在 `releases.rs` 中实现 `plan_release_sync` 函数：fetch releases → filter → 与本地文件 diff → 返回 `ReleaseSyncPreview`（不下载、不删除）
- [x] 2.2 `plan_release_sync` 遍历 dest_dir 获取现有文件列表，与 filtered assets 做 3 分类 diff：
  - 本地无、远程有 → `to_download`
  - 本地有、远程无 → `to_delete`（**排除 `.repoharbor-manifest.json`**，与 `clean_old_releases:368-370` 一致）
  - 本地有、远程有 → 比较文件大小（`std::fs::metadata().len()` vs `GitHubAsset.size`）：一致 → `unchanged`；不一致 → `to_download`
- [x] 2.3 `plan_release_sync` 计算二次确认标志：`files_to_delete.len() > 50 || total_delete_size > 1_073_741_824`（1GB）
- [x] 2.4 `plan_release_sync` 获取 asset size 从 GitHub API 响应（download files），从文件系统 metadata（delete files）
- [x] 2.5 `plan_release_sync` 设置 `checksum_protection_enabled` 字段，前端据此显示"删除列表为上限估计"提示
- [x] 2.6 处理 dest_dir 不存在的场景（首次同步）：`files_to_delete` 为空，所有 filtered assets 为 `to_download`

## 3. 任务管理器扩展

- [x] 3.1 在 `task_manager.rs` 中实现 `submit_release_preview` 方法：创建 DB 任务，spawn `run_release_preview_worker`
- [x] 3.2 实现 `run_release_preview_worker`：获取信号量 → 调用 `plan_release_sync` → 结果存入 `preview_cache`（`CachedPreview.release_preview`）→ SSE 推送 `task_completed`，`preview` 字段含序列化的 `ReleaseSyncPreview`
- [x] 3.3 修改 `run_release_worker`：若 `preview_id` 存在，从 `preview_cache` 读取预览结果用于日志记录（实际执行仍调用 `execute_release_phases` → `sync_releases`，不跳过 fetch/filter/download/clean）

## 4. API 适配

- [x] 4.1 在 `routes/releases.rs` 中新增 `POST /api/releases/preview` 端点：接受 `item_id`，调用 `submit_release_preview`，返回 task_id
- [x] 4.2 修改 `POST /api/releases/sync` 端点：接受可选 `preview_id` 参数，传递给 `submit_release`
- [x] 4.3 修改 `submit_release` 签名：新增 `preview_id: Option<String>` 参数，传递给 `run_release_worker` → `execute_release_phases`
- [x] 4.4 定时调度路径（`scheduler_loop.rs`）不传 `preview_id`，行为不变
- [x] 4.5 移除 `routes/sync.rs:72-76` 中 release 分支的死代码（preview 流程不支持 release 类型，此分支不可达）

## 5. 前端适配

- [x] 5.1 在 `api.ts` 中新增 `previewReleaseSync(item_id)` → POST `/api/releases/preview`
- [x] 5.2 修改 `syncReleases` 接受可选 `preview_id` 参数
- [x] 5.3 在 `domain.ts` 中添加 `ReleaseFileEntry`、`ReleaseSyncPreview` 类型定义
- [x] 5.4 新建 `ReleaseSyncPreviewModal.tsx`：从 SSE `preview` 字段解析预览数据 → 展示下载/删除文件列表（含大小）→ 二次确认 UI（若 required，需勾选复选框）→ `checksum_protection_enabled` 时显示"删除列表为上限"提示 → 确认/取消按钮
- [x] 5.5 修改 `RepositoryView.tsx` 的 `handleSync`：release 类型改为 preview → SSE 等待 → 弹出 Modal → 确认后 execute
- [x] 5.6 `handleChecksumAction` **不走预览流程**，直接调用 `api.syncReleases(item_id, action)`（无 `preview_id`），用户已在 checksum 决策 Modal 中做出选择
- [x] 5.7 预览任务失败时（API 限流/网络错误），前端显示 toast 并提供"直接同步"选项（跳过预览）
- [x] 5.8 在 `i18n.ts` 中添加翻译键（en + zh）：预览标题、下载文件、删除文件、二次确认提示、文件大小格式化、checksum_protection 上限提示、预览失败提示

## 6. 构建与测试

- [x] 6.1 验证 `cargo build --release` 通过
- [x] 6.2 验证 `cargo test` 通过（含新增预览逻辑单元测试）
- [x] 6.3 验证 `npm run build` 通过
- [x] 6.4 单元测试：`plan_release_sync` 的 diff 逻辑（to_download / to_delete / unchanged / size_mismatch 分类正确性）
- [x] 6.5 单元测试：`.repoharbor-manifest.json` 不出现在 to_delete 列表中
- [x] 6.6 单元测试：二次确认阈值边界（49/50/51 文件，<1GB/=1GB/>1GB）
- [x] 6.7 单元测试：dest_dir 不存在时不 panic（首次同步场景）
- [x] 6.8 回归测试：checksum mismatch 处理不受影响（handleChecksumAction 路径）
- [x] 6.9 回归测试：git repo 同步流程不受影响
- [x] 6.10 回归测试：定时调度 Release 同步不受影响（无 preview_id，直接执行）
