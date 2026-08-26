# E2E 测试用例 — release-cleanup-confirmation

> 需要人工执行的端到端测试用例
> 测试前提：服务已启动，可访问 GitHub（或测试仓库）

## 功能范围说明

### 已实现并通过自动化测试的功能
- ✅ Release 同步预览端点（`POST /api/releases/preview`）
- ✅ 预览结果缓存（30 分钟 TTL）
- ✅ 文件级 diff（to_download / to_delete / unchanged）
- ✅ `.repoharbor-manifest.json` 排除删除
- ✅ 文件大小比较（本地 vs API size）
- ✅ 二次确认阈值（>50 文件或 >1GB 删除）
- ✅ checksum_protection 上限提示
- ✅ 前端 ReleaseSyncPreviewModal（文件列表、大小、二次确认复选框）
- ✅ handleChecksumAction 旁路预览
- ✅ 定时调度跳过预览
- ✅ i18n 中英文翻译
- ✅ 回归：git repo 同步、设置、渡口、同步项、SSE、调度器

### 需要人工测试的场景

以下场景因环境限制（无 GitHub 访问、无真实 release 数据）无法自动化测试，需要人工执行。

---

## E2E-01: Release 同步预览→确认→执行完整流程

**前置条件：**
- 已创建至少一个 dock
- 已创建一个 release 类型同步项，关联到有 release 的 GitHub 仓库
- 本地已有之前同步的 release 文件

**步骤：**
1. 在 RepoHarbor UI 中找到 release 类型的同步项
2. 点击"Sync Now"按钮
3. 等待预览任务完成
4. 验证：弹出 `ReleaseSyncPreviewModal`
5. 检查 Modal 内容：
   - "Files to Download" 列表（文件名、大小、release tag）
   - "Files to Delete" 列表（如有旧版本文件）
   - "Unchanged" 计数
   - 总下载大小和总删除大小
6. 点击"Confirm Sync"
7. 验证：同步开始执行，SSE 进度更新
8. 等待同步完成
9. 验证：本地文件已更新（新文件已下载，旧文件已删除）

**预期结果：**
- 预览 Modal 正确显示文件列表
- 确认后同步正常执行
- 本地文件与远程 release 一致

---

## E2E-02: 取消预览不执行同步

**前置条件：** 同 E2E-01

**步骤：**
1. 点击 release 同步项的"Sync Now"
2. 等待预览 Modal 弹出
3. 点击"Cancel"按钮
4. 验证：Modal 关闭
5. 检查本地文件：应无变化

**预期结果：**
- Modal 关闭，无同步执行
- 本地文件未被修改

---

## E2E-03: 二次确认（>50 文件删除）

**前置条件：**
- Release 同步项配置 `keep_versions` 为较小值（如 1）
- 本地有多个旧版本的 release 文件（>50 个）
- 远程有新版本 release

**步骤：**
1. 点击"Sync Now"
2. 等待预览 Modal 弹出
3. 验证：Modal 显示警告横幅
4. 验证："Confirm Sync" 按钮被禁用
5. 勾选"I understand"复选框
6. 验证："Confirm Sync" 按钮变为可用
7. 点击"Confirm Sync"
8. 验证：同步正常执行

**预期结果：**
- 大批量删除时二次确认 UI 正确触发
- 必须勾选复选框才能确认
- 确认后同步正常执行

---

## E2E-04: Checksum mismatch 后的 re-sync 旁路预览

**前置条件：**
- Release 同步项开启 `checksum_protection`
- 本地有 release 文件，且 manifest 中记录了 checksum
- 远程 release 制品内容已变化（checksum 不匹配）

**步骤：**
1. 点击"Sync Now"触发同步
2. 等待同步完成
3. 验证：弹出 Checksum Mismatch Modal（非 ReleaseSyncPreviewModal）
4. 在 Modal 中选择一个操作（如"Keep Existing"）
5. 验证：直接执行 re-sync，不再弹出预览 Modal

**预期结果：**
- Checksum mismatch 后的 re-sync 不走预览流程
- 用户选择的 checksum action 直接传递给 sync 端点

---

## E2E-05: 定时调度 Release 同步跳过预览

**前置条件：**
- Release 同步项配置了同步频率（如每 5 分钟）
- 调度器已启用

**步骤：**
1. 等待定时调度触发 Release 同步
2. 检查服务日志：应显示 scheduler 触发了 release sync
3. 验证：同步直接执行，无预览任务创建
4. 验证：`scheduled_checksum_action` 设置生效（默认 skip_mismatched）

**预期结果：**
- 定时调度直接执行同步，不经过预览/确认
- checksum 保护设置正常生效

---

## E2E-06: 首次同步（无本地文件）

**前置条件：**
- 新创建的 release 同步项，本地 dest_dir 为空

**步骤：**
1. 点击"Sync Now"
2. 等待预览 Modal 弹出
3. 验证：`files_to_delete` 为空
4. 验证：所有 filtered assets 在 `files_to_download` 中
5. 点击"Confirm Sync"
6. 验证：文件正常下载

**预期结果：**
- 首次同步时无删除文件
- 所有远程文件标记为待下载

---

## E2E-07: Error 状态后可重试同步

**前置条件：**
- 同步项处于 error 状态（之前同步失败）

**步骤：**
1. 在 UI 中找到 error 状态的同步项
2. 验证：按钮显示"Sync Now"（非"Syncing..."）
3. 验证：按钮可用（非禁用）
4. 点击"Sync Now"重试

**预期结果：**
- error 状态下按钮可用，显示"Sync Now"
- 可正常重试同步
