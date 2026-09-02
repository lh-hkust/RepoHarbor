# RepoHarbor 端到端测试验证用例

> **说明：** 本文档为人工端到端测试用例，不提交到 git。测试前请确保已按 README 中的快速开始指南完成构建。

## 测试环境准备

### 前置条件

| 项目 | 要求 |
|------|------|
| Rust | 1.75+ |
| Node.js | 18+ |
| Git | 已安装，在 PATH 中可用 |
| 网络 | 能访问 github.com |
| 测试目录 | 准备一个空目录作为测试根目录（如 `D:/test-mirrors`） |

### 构建步骤

```bash
# 构建前端
cd frontend && npm install && npm run build && cd ..

# 构建服务器
cargo build --release -p repoharbor-server

# 确认测试通过
cargo test
```

### 启动服务器

```bash
cargo run --release -p repoharbor-server -- --port 8080
```

确认终端输出 `repoharbor-server listening on http://0.0.0.0:8080`。

---

## 测试用例 1：单二进制服务前端验证

**目标：** 验证服务器二进制内嵌了前端静态文件，浏览器可正常加载 Web UI。

| 步骤 | 操作 | 预期结果 |
|------|------|----------|
| 1.1 | 浏览器打开 `http://localhost:8080` | 页面加载 RepoHarbor Web UI，显示侧边栏和主内容区 |
| 1.2 | 检查页面标题 | 标题显示 "RepoHarbor" 或类似 |
| 1.3 | 打开浏览器开发者工具 → Network | 确认 `index.html`、JS bundle、CSS bundle 均返回 200 |
| 1.4 | 直接访问 `http://localhost:8080/api/roots` | 返回 `[]`（空数组，JSON 格式） |
| 1.5 | 直接访问 `http://localhost:8080/api/settings` | 返回包含 `cache_ttl_days: 7`、`pause_timeout_hours: 24` 等默认设置的 JSON |
| 1.6 | 访问不存在的路径 `http://localhost:8080/nonexistent` | 返回前端 SPA（fallback 到 `index.html`），而非 404 |

**通过标准：** 所有步骤均返回预期结果。

---

## 测试用例 2：添加仓库 URL → 同步 → 文件出现

**目标：** 验证从添加 GitHub 仓库到完成同步的完整流程。

### 测试数据

- GitHub 仓库：`https://github.com/octocat/Hello-World`（小型公开仓库，适合测试）
- 根目录：`D:/test-mirrors`（或你准备的测试目录）
- 文件夹组：`samples/hello`

### 步骤

| 步骤 | 操作 | 预期结果 |
|------|------|----------|
| 2.1 | 在 Web UI 点击 **Add Root**，输入测试目录路径 | 根目录创建成功，侧边栏显示该目录 |
| 2.2 | 创建文件夹组 `samples/hello` | 文件夹组在侧边栏树中显示 |
| 2.3 | 点击 **Add Sources**，粘贴 `https://github.com/octocat/Hello-World`，选择刚创建的根目录和文件夹组 | 同步项创建成功，项列表中显示该项 |
| 2.4 | 点击该项的 **Sync** 按钮 | 弹出预览面板，显示文件变更列表（全部为 Add） |
| 2.5 | 检查预览内容 | 预览中包含 `README`、`index.html` 等文件，`kind` 为 `Add` |
| 2.6 | 点击 **Confirm** | 同步执行，状态显示成功 |
| 2.7 | 检查本地文件系统 `D:/test-mirrors/samples/hello/Hello-World/` | 目录存在，包含 `README`、`index.html` 等文件 |
| 2.8 | 在 Web UI 检查项的状态 | 状态为 `success`，显示最近同步时间和 commit |

**通过标准：** 预览正确显示文件变更，同步后本地文件系统出现对应文件，项状态更新为 success。

---

## 测试用例 3：镜像模式 → 源删除 → 目标文件被移除

**目标：** 验证镜像模式下，源仓库中删除的文件会从目标目录中移除。

### 前置条件

- 已完成测试用例 2（`Hello-World` 仓库已同步到 `D:/test-mirrors/samples/hello/Hello-World/`）

### 步骤

| 步骤 | 操作 | 预期结果 |
|------|------|----------|
| 3.1 | 在 Web UI 找到 `Hello-World` 同步项，开启 **Mirror** 开关 | 开关状态变为开启 |
| 3.2 | 在本地目标目录 `D:/test-mirrors/samples/hello/Hello-World/` 中手动创建一个测试文件 `test-extra.txt` | 文件创建成功 |
| 3.3 | 再次点击 **Sync** | 预览面板显示 `test-extra.txt` 将被删除（`kind: Delete`），因为镜像模式下来源中不存在此文件 |
| 3.4 | 检查预览异常 | 无异常（单个文件删除不触发 MassDeletion） |
| 3.5 | 点击 **Confirm** | 同步执行成功 |
| 3.6 | 检查本地文件系统 | `test-extra.txt` 已被删除 |
| 3.7 | 关闭 **Mirror** 开关，再次创建 `test-extra2.txt` | 文件创建成功 |
| 3.8 | 再次同步并确认 | 预览不显示 `test-extra2.txt` 的删除（非镜像模式保留本地文件） |
| 3.9 | 检查本地文件系统 | `test-extra2.txt` 仍然存在 |

**通过标准：** 镜像模式正确删除源中不存在的文件，非镜像模式保留本地额外文件。

---

## 测试用例 4：大规模删除 → 异常暂停 → 确认 → 执行

**目标：** 验证当同步检测到大规模删除（>50%）时，同步暂停并要求人工确认。

### 前置条件

- 已完成测试用例 2

### 测试数据

- 使用一个有较多文件的仓库（如 `https://github.com/sindresorhus/awesome-nodejs`，或任意有 10+ 文件的仓库）
- 先正常同步一次，建立基线

### 步骤

| 步骤 | 操作 | 预期结果 |
|------|------|----------|
| 4.1 | 添加并同步一个仓库（如 `awesome-nodejs`），开启镜像模式 | 初始同步成功，目标目录有多个文件 |
| 4.2 | 在目标目录中手动创建大量额外文件（超过现有文件数的 50%） | 例如：原有 10 个文件，手动创建 15 个 `extra-N.txt` 文件 |
| 4.3 | 点击 **Sync** | 预览面板显示大量 `Delete` 变更 |
| 4.4 | 检查预览响应 | `exceptions` 数组包含 `MassDeletion` 异常，`ratio > 0.5` |
| 4.5 | 检查同步状态 | 状态为 `paused`（未执行 `force` 时自动暂停） |
| 4.6 | 点击 **Force Sync**（或调用 API 传 `force: true`） | 同步执行，额外文件被删除 |
| 4.7 | 检查本地文件系统 | 手动创建的额外文件已删除，原始仓库文件保留 |
| 4.8 | 点击 **Cancel**（在另一个暂停的预览上） | 预览被取消，不执行同步 |

**通过标准：** MassDeletion 异常正确检测，同步暂停，force 执行后正确删除，cancel 正确取消。

---

## 测试用例 5：导入 v3 配置 → 迁移 → 验证

**目标：** 验证 v3 配置 JSON 能被正确解析、迁移为 v4 格式，并导入到数据库。

### 测试数据

准备以下 v3 配置 JSON：

```json
{
  "schemaVersion": 3,
  "settings": {
    "defaultProxy": "http://127.0.0.1:7890"
  },
  "rootDirectories": [
    { "id": "root-test", "path": "D:/test-mirrors" }
  ],
  "folderGroups": [
    { "rootId": "root-test", "path": "tools/browser" }
  ],
  "items": [
    {
      "sourceUrl": "https://github.com/octocat/Hello-World",
      "repoUrl": "https://github.com/octocat/Hello-World",
      "branch": "",
      "sourcePath": "",
      "mirror": false,
      "rootId": "root-test",
      "folderGroup": "tools/browser",
      "destinationName": "hello-world"
    }
  ],
  "llm": {
    "apiKey": "sk-secret-key-12345",
    "model": "gpt-4o"
  }
}
```

### 步骤

| 步骤 | 操作 | 预期结果 |
|------|------|----------|
| 5.1 | 清空数据库（删除 `%APPDATA%\repoharbor\repoharbor.db`，重启服务器） | 服务器以空数据库启动 |
| 5.2 | 在 Web UI 点击 **Import Config**，粘贴上述 v3 JSON | 导入成功，返回 `{"status": "ok"}` |
| 5.3 | 检查根目录列表 | 显示 `root-test` → `D:/test-mirrors` |
| 5.4 | 检查文件夹组 | 显示 `tools/browser` |
| 5.5 | 检查同步项 | 显示 `Hello-World` 项，`item_type` 为 `repo`，有 `direct` 目标 |
| 5.6 | 调用 `GET /api/config/export` | 导出的 JSON `schemaVersion` 为 `4`，items 中有 `destinations` 数组 |
| 5.7 | 检查导出的 `llm` 字段 | `llm.apiKey` 不存在（被 `skip_serializing` 排除），`llm.model` 为 `"gpt-4o"` |
| 5.8 | 检查导入后项的 `branch` 和 `sourcePath` | 均为空字符串（repo 类型不需要） |

**通过标准：** v3 配置成功迁移为 v4，所有字段正确映射，`llm.apiKey` 被丢弃。

---

## 测试用例 6：导出配置 → 验证 llm_api_key 排除

**目标：** 验证配置导出时不包含 `llm_api_key`，确保密钥安全。

### 前置条件

- 已完成测试用例 5（数据库中有配置和 LLM 设置）

### 步骤

| 步骤 | 操作 | 预期结果 |
|------|------|----------|
| 6.1 | 调用 `PUT /api/settings`，设置 `llm_api_key: "sk-test-secret"` | 返回 `{"status": "ok"}` |
| 6.2 | 调用 `GET /api/settings` | `llm_api_key` 字段返回空字符串 `""`（GET 时不返回实际值） |
| 6.3 | 调用 `GET /api/config/export` | 返回的 JSON 中 `llm` 对象不包含 `apiKey` 字段 |
| 6.4 | 在返回的 JSON 中搜索 `sk-test-secret` | 无匹配（密钥未泄露） |
| 6.5 | 调用 `GET /api/config` | 同样不包含 `apiKey` 字段 |

**通过标准：** 所有导出接口均不返回 `llm_api_key` 的实际值。

---

## 测试用例 7：文件夹选择器 → 浏览 → 选择

**目标：** 验证 Web UI 中的文件夹选择器能正确浏览本地文件系统并选择目录。

### 步骤

| 步骤 | 操作 | 预期结果 |
|------|------|----------|
| 7.1 | 在 Web UI 点击 **Add Root** | 弹出文件夹选择器模态框 |
| 7.2 | 检查模态框 | 显示一个路径输入框和浏览区域 |
| 7.3 | 输入 `D:/` 并按回车 | 浏览区域列出 `D:/` 下的目录列表 |
| 7.4 | 点击某个子目录（如 `test-mirrors`） | 路径输入框更新为 `D:/test-mirrors`，浏览区域显示其子目录 |
| 7.5 | 点击 **确认** | 模态框关闭，根目录创建成功 |
| 7.6 | 调用 `GET /api/fs/browse?path=D:/test-mirrors` | 返回 JSON 数组，每项包含 `name` 和 `is_dir` 字段 |
| 7.7 | 调用 `POST /api/fs/validate?path=D:/test-mirrors` | 返回 `{ exists: true, is_dir: true, is_readable: true }` |
| 7.8 | 调用 `POST /api/fs/validate?path=D:/nonexistent` | 返回 `{ exists: false, is_dir: false, is_readable: false }` |
| 7.9 | 调用 `GET /api/fs/browse?path=D:/nonexistent` | 返回 400 错误，`category: "validation"` |

**通过标准：** 文件夹选择器正确浏览和选择目录，API 端点正确验证路径。

---

## 测试用例 8：拖拽移动同步项

**目标：** 验证拖拽同步项到另一个文件夹组时，配置正确更新，可选移动本地文件。

### 前置条件

- 已完成测试用例 2（有同步项在 `samples/hello` 文件夹组中）

### 步骤

| 步骤 | 操作 | 预期结果 |
|------|------|----------|
| 8.1 | 创建另一个文件夹组 `samples/moved` | 文件夹组显示在侧边栏 |
| 8.2 | 在项列表中，拖拽 `Hello-World` 项到 `samples/moved` 组 | 弹出移动确认（是否同时移动本地文件） |
| 8.3 | 选择 **移动文件** | 操作成功，项的文件夹组更新为 `samples/moved` |
| 8.4 | 检查本地文件系统 | `D:/test-mirrors/samples/hello/Hello-World/` 不存在，`D:/test-mirrors/samples/moved/Hello-World/` 存在且包含文件 |
| 8.5 | 调用 `GET /api/items` | 项的 `folderGroup` 显示为 `samples/moved` |

**通过标准：** 拖拽后配置正确更新，本地文件正确移动。

---

## 测试用例 9：多目标同步

**目标：** 验证一个同步项可以同步到多个本地文件夹（copy/symlink 模式）。

### 前置条件

- 已完成测试用例 2

### 步骤

| 步骤 | 操作 | 预期结果 |
|------|------|----------|
| 9.1 | 创建第二个根目录 `D:/test-mirrors-2` | 根目录创建成功 |
| 9.2 | 在 `Hello-World` 项上添加一个 copy 目标（`rootId: root-2, folderGroup: "", destinationName: "hello-copy", mode: "copy"`） | 目标创建成功 |
| 9.3 | 同步 `Hello-World` 项 | 预览和执行成功 |
| 9.4 | 检查 `D:/test-mirrors/samples/hello/Hello-World/` | direct 目标，文件存在 |
| 9.5 | 检查 `D:/test-mirrors-2/hello-copy/` | copy 目标，文件也存在（复制） |
| 9.6 | 尝试为同一项添加第二个 direct 目标 | 返回 409 Conflict 错误 |

**通过标准：** 多目标同步正确工作，direct 目标唯一性约束生效。

---

## 测试用例 10：错误处理验证

**目标：** 验证各种错误场景的正确处理和分类。

### 步骤

| 步骤 | 操作 | 预期结果 |
|------|------|----------|
| 10.1 | 调用 `POST /api/items`，URL 为 `https://gitlab.com/user/repo` | 返回 400，`error` 包含 "Invalid URL" |
| 10.2 | 调用 `POST /api/roots`，path 为不存在的路径 `D:/nonexistent-dir` | 返回 400，`error` 包含 "Path does not exist" |
| 10.3 | 调用 `GET /api/items/nonexistent-id` | 返回 404，`category: "not_found"` |
| 10.4 | 调用 `POST /api/groups`，path 包含 `../` | 返回 400，`error` 包含 "Path contains . or .. components" |
| 10.5 | 调用 `POST /api/sync/execute`，previewId 为随机 UUID | 返回 404，`error` 包含 "Preview not found or expired" |
| 10.6 | 调用 `POST /api/config/import`，json 为无效 JSON 字符串 | 返回 400，`error` 包含 "JSON parse error" |
| 10.7 | 调用 `POST /api/config/import`，schemaVersion 为 2 | 返回 400，`error` 包含 "Unsupported schemaVersion" |

**通过标准：** 所有错误场景返回正确的 HTTP 状态码和错误分类。

---

## 测试总结

| 用例编号 | 名称 | 结果 |
|----------|------|------|
| 1 | 单二进制服务前端验证 | ⬜ 待测 |
| 2 | 添加仓库 URL → 同步 → 文件出现 | ⬜ 待测 |
| 3 | 镜像模式 → 源删除 → 目标文件被移除 | ⬜ 待测 |
| 4 | 大规模删除 → 异常暂停 → 确认 → 执行 | ⬜ 待测 |
| 5 | 导入 v3 配置 → 迁移 → 验证 | ⬜ 待测 |
| 6 | 导出配置 → 验证 llm_api_key 排除 | ⬜ 待测 |
| 7 | 文件夹选择器 → 浏览 → 选择 | ⬜ 待测 |
| 8 | 拖拽移动同步项 | ⬜ 待测 |
| 9 | 多目标同步 | ⬜ 待测 |
| 10 | 错误处理验证 | ⬜ 待测 |

### 测试执行记录

| 字段 | 值 |
|------|-----|
| 测试人 | |
| 测试日期 | |
| 服务器版本 | |
| 操作系统 | |
| Git 版本 | |
| 总用例数 | 10 |
| 通过数 | |
| 失败数 | |
| 备注 | |
