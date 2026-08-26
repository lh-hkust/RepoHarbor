# E2E 测试用例：release-checksum-protection

## 功能范围说明

本文档列出需要人工执行的端到端（E2E）测试用例。这些场景无法通过自动化 API 或浏览器测试覆盖，因为它们需要：

- 真实的 GitHub Release 资产文件
- 跨多次同步的校验和变化
- 前端 Modal 交互与后端状态的一致性验证
- 定时调度的等待周期

### 本次实现的功能项

| 功能 | 说明 |
|------|------|
| **校验和不匹配检测** | Release 同步时计算每个资产文件的 SHA256 校验和，与上次同步记录的校验和比较 |
| **用户决策机制** | 检测到不匹配时，前端弹出 Modal 展示不匹配文件列表，用户可选择：覆盖 / 保留本地 / 跳过不匹配 |
| **临时文件下载** | 先下载到 `.repoharbor_tmp` 临时文件，计算校验和后再决定是否替换原文件 |
| **定时调度默认策略** | `scheduled_checksum_action` 设置项，默认 `skip_mismatched`，可通过 API 修改 |
| **SSE 事件扩展** | `task_completed` 事件新增 `checksum_mismatches` 字段，包含不匹配文件路径、旧/新校验和 |
| **Release filter 集成** | `ReleaseFilter` 新增 `checksum_protection` 布尔字段，默认 `true` |

### 已通过自动化测试覆盖的功能

以下功能已通过 API 集成测试和浏览器 UI 测试覆盖，无需人工测试：

- ✅ `scheduled_checksum_action` 设置的 GET/PUT API
- ✅ `checksum_action` 参数在 `POST /api/releases/sync` 和 `POST /api/sync/execute` 中的接受
- ✅ SSE 事件结构包含 `checksum_mismatches` 字段
- ✅ i18n 翻译键（英文/中文）
- ✅ 校验和不匹配决策 Modal 的源码结构
- ✅ Release filter `checksum_protection` 复选框的源码存在
- ✅ 临时文件下载逻辑的单元测试（3 个场景）
- ✅ `ChecksumAction` 枚举序列化/反序列化
- ✅ `SyncResult` 包含 `checksum_mismatches` 字段
- ✅ `ReleaseFilter` 默认 `checksum_protection = true`

---

## E2E 测试用例

### 用例 E1：Release 同步 — 校验和不匹配检测与用户决策

**功能范围：** 验证当 GitHub Release 资产文件校验和发生变化时，系统能正确检测并展示不匹配 Modal，用户可选择不同处理策略。

**前置条件：**
1. RepoHarbor 服务器运行中（`http://localhost:8080`）
2. 已创建至少一个渡口和仓库
3. 已创建一个 Release 类型同步项，关联到一个有 Release 资产的 GitHub 仓库（如 `octocat/Hello-World`）
4. 该同步项的 `release_filter.checksum_protection` 设置为 `true`

**步骤：**

1. **首次同步（建立基线校验和）：**
   - 在仓库面板选择 Release 同步项
   - 点击"立即同步"
   - 等待同步完成
   - 验证：文件下载成功，无校验和不匹配 Modal 出现

2. **制造校验和变化：**
   - 导航到渡口根路径下该仓库的 Release 资产目录
   - 手动修改一个已下载资产文件的内容（如追加几行文本）
   - 记录修改的文件名

3. **第二次同步（触发不匹配检测）：**
   - 回到 RepoHarbor 界面
   - 再次点击"立即同步"
   - 等待同步执行

4. **验证不匹配 Modal：**
   - 预期：同步完成后，前端弹出"校验和不匹配"Modal
   - Modal 应显示：
     - 不匹配文件列表（包含修改的文件名）
     - 旧校验和值
     - 新校验和值
   - 三个操作按钮：覆盖 / 保留本地 / 跳过不匹配

5. **测试"保留本地"决策：**
   - 点击"保留本地"按钮
   - 预期：Modal 关闭
   - 导航到资产目录，验证修改的文件内容未被覆盖（仍为手动修改后的内容）
   - 通过 API `GET /api/sync-tasks` 验证最新任务记录中 `checksum_mismatches` 不为空

6. **重复步骤 2-3，测试"覆盖"决策：**
   - 再次修改文件
   - 再次同步，触发不匹配 Modal
   - 点击"覆盖"按钮
   - 预期：Modal 关闭，文件被覆盖为 GitHub 原始内容
   - 验证文件内容已恢复为原始下载版本

7. **重复步骤 2-3，测试"跳过不匹配"决策：**
   - 再次修改文件
   - 再次同步，触发不匹配 Modal
   - 点击"跳过不匹配"按钮
   - 预期：Modal 关闭，修改的文件保留旧版本，不更新

**预期结果：**
- 不匹配检测正确触发
- Modal 正确显示不匹配文件信息
- 三种决策（覆盖/保留本地/跳过不匹配）均按预期工作
- 临时文件在决策后被清理（无 `.repoharbor_tmp` 残留）

---

### 用例 E2：定时调度 — 校验和不匹配自动处理

**功能范围：** 验证定时调度器在检测到校验和不匹配时，按照 `scheduled_checksum_action` 设置自动处理，不弹出 Modal。

**前置条件：**
1. RepoHarbor 服务器运行中
2. 已创建 Release 类型同步项，设置了同步频率（如 `5m`）
3. 调度器已启用（`GET /api/scheduler/status` 返回 `enabled: true`）
4. 已完成首次同步（建立基线校验和）

**步骤：**

1. **设置调度策略为 `skip_mismatched`：**
   - `PUT /api/settings` body: `{"scheduled_checksum_action": "skip_mismatched"}`
   - 验证：`GET /api/settings` 返回 `scheduled_checksum_action: "skip_mismatched"`

2. **制造校验和变化：**
   - 手动修改已下载的资产文件内容

3. **等待定时调度触发：**
   - 等待调度周期到达（最长 60 秒轮询 + 同步频率间隔）
   - 可通过 `GET /api/sync-tasks` 监控新任务是否产生

4. **验证自动处理结果：**
   - 预期：调度器自动触发同步
   - 预期：检测到不匹配后，按 `skip_mismatched` 策略自动跳过
   - 验证：文件未被覆盖（仍为手动修改后的内容）
   - 验证：`GET /api/sync-tasks` 最新任务的 `checksum_mismatches` 字段包含不匹配信息
   - 验证：前端**不**弹出 Modal（因为是调度触发，非用户手动触发）

5. **修改调度策略为 `overwrite`：**
   - `PUT /api/settings` body: `{"scheduled_checksum_action": "overwrite"}`
   - 再次修改文件内容
   - 等待调度触发
   - 预期：文件被自动覆盖为 GitHub 原始内容

6. **修改调度策略为 `keep_existing`：**
   - `PUT /api/settings` body: `{"scheduled_checksum_action": "keep_existing"}`
   - 再次修改文件内容
   - 等待调度触发
   - 预期：文件保留本地版本，不被覆盖

**预期结果：**
- 调度器按 `scheduled_checksum_action` 设置自动处理不匹配
- `skip_mismatched`：跳过不匹配文件，保留本地
- `overwrite`：覆盖不匹配文件
- `keep_existing`：保留本地文件
- 调度触发时不弹出前端 Modal

---

### 用例 E3：Release filter — checksum_protection 开关效果

**功能范围：** 验证 `ReleaseFilter.checksum_protection` 字段控制是否启用校验和保护。

**前置条件：**
1. RepoHarbor 服务器运行中
2. 已创建 Release 类型同步项
3. 已完成首次同步

**步骤：**

1. **关闭校验和保护：**
   - `PATCH /api/sync-items/:id` body: `{"release_filter": {"checksum_protection": false, ...}}`
   - 验证：`GET /api/sync-items/:id` 返回的 `release_filter.checksum_protection` 为 `false`

2. **制造校验和变化：**
   - 手动修改已下载的资产文件内容

3. **执行同步：**
   - 点击"立即同步"
   - 等待同步完成

4. **验证保护已禁用：**
   - 预期：文件被直接覆盖，无校验和不匹配检测
   - 验证：前端不弹出不匹配 Modal
   - 验证：`GET /api/sync-tasks` 最新任务的 `checksum_mismatches` 为 `null`

5. **重新启用校验和保护：**
   - `PATCH /api/sync-items/:id` body: `{"release_filter": {"checksum_protection": true, ...}}`
   - 再次修改文件
   - 再次同步
   - 预期：校验和不匹配检测恢复，Modal 弹出

**预期结果：**
- `checksum_protection: false` 时，不执行校验和检测，文件直接覆盖
- `checksum_protection: true` 时，执行校验和检测，不匹配时弹出 Modal

---

### 用例 E4：临时文件清理验证

**功能范围：** 验证临时文件（`.repoharbor_tmp`）在各种决策后都被正确清理。

**前置条件：**
1. RepoHarbor 服务器运行中
2. 已创建 Release 类型同步项
3. 已完成首次同步

**步骤：**

1. **制造校验和变化并触发同步：**
   - 修改资产文件内容
   - 执行同步，触发不匹配 Modal

2. **检查临时文件存在（决策前）：**
   - 导航到资产目录
   - 预期：存在 `.repoharbor_tmp` 临时文件（同步过程中）

3. **选择"保留本地"并验证清理：**
   - 点击"保留本地"
   - 导航到资产目录
   - 预期：`.repoharbor_tmp` 文件已被删除

4. **重复步骤 1-3，选择"覆盖"并验证清理：**
   - 预期：`.repoharbor_tmp` 文件已被删除（已移动到最终位置）

5. **重复步骤 1-3，选择"跳过不匹配"并验证清理：**
   - 预期：`.repoharbor_tmp` 文件已被删除

6. **模拟同步中断（可选）：**
   - 在同步过程中强制停止服务器
   - 重启服务器
   - 预期：重启后不应有残留的 `.repoharbor_tmp` 文件（或孤儿清理机制处理）

**预期结果：**
- 所有决策路径执行后，临时文件被正确清理
- 无 `.repoharbor_tmp` 残留

---

### 用例 E5：SSE 事件 — checksum_mismatches 字段内容验证

**功能范围：** 验证 `task_completed` SSE 事件中 `checksum_mismatches` 字段在有不匹配时包含正确的结构化数据。

**前置条件：**
1. RepoHarbor 服务器运行中
2. 已创建 Release 类型同步项
3. 已完成首次同步
4. 使用 `curl` 或 SSE 客户端工具

**步骤：**

1. **启动 SSE 监听：**
   ```bash
   curl -N http://localhost:8080/api/tasks/{task_id}/events
   ```
   （先触发同步获取 task_id，再监听）

2. **触发不匹配同步：**
   - 修改资产文件内容
   - 通过 API 触发同步：`POST /api/releases/sync` body: `{"item_id": "..."}`
   - 获取返回的 `task_id`
   - 监听 SSE 事件

3. **验证 `task_completed` 事件结构：**
   - 预期：事件 JSON 包含 `checksum_mismatches` 字段
   - 预期：`checksum_mismatches` 为数组，每个元素包含：
     ```json
     {
       "path": "releases/v1.0.0/asset.zip",
       "old_checksum": "a1b2c3d4...",
       "new_checksum": "e5f6g7h8..."
     }
     ```
   - 验证 `path` 为相对路径
   - 验证 `old_checksum` 和 `new_checksum` 为 64 字符的 SHA256 哈希
   - 验证 `old_checksum` ≠ `new_checksum`

4. **验证无不匹配时的字段：**
   - 删除修改的文件，重新同步
   - 预期：`checksum_mismatches` 为 `null`（无不匹配）

**预期结果：**
- SSE 事件正确包含 `checksum_mismatches` 字段
- 有不匹配时为数组结构，包含 path/old_checksum/new_checksum
- 无不匹配时为 null

---

## 测试执行记录模板

| 用例 | 执行人 | 执行日期 | 结果 | 备注 |
|------|--------|----------|------|------|
| E1 | | | | |
| E2 | | | | |
| E3 | | | | |
| E4 | | | | |
| E5 | | | | |

---

## 相关文档

- [API 集成测试报告](api-test-report.md)
- [浏览器 UI 测试报告](browser-test-report.md)
- [验证报告](../../superpowers/reports/2026-08-26-release-checksum-protection-verify.md)
- [实现计划](../../superpowers/plans/2026-08-25-release-checksum-protection.md)
- [Issue #5: Settings page missing scheduled_checksum_action UI control](https://codehub-g.huawei.com/l00511986/RepoHarbor/issues/5)
