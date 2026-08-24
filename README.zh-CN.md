# RepoHarbor

[English](README.md)

RepoHarbor 是一个内存占用极低的跨平台工具，用于将 GitHub 仓库、仓库子目录、以及 GitHub Releases 制品镜像同步到本地选定的文件夹里。

直接使用操作系统中已有的 `git` 可执行程序和登录状态，不保存任何账号或 token。

## 为什么叫 RepoHarbor？

GitHub 是仓库的海洋，RepoHarbor 是你本地的港湾。

| 隐喻 | 功能 |
|------|------|
| **港湾** (Harbor) | 本地存储——仓库从 GitHub 海洋远航而来，停靠在你的港湾 |
| **泊位** (Berths) | 文件夹组——仓库按路径组织到泊位，如 `tools/browser` |
| **验货** (Cargo inspection) | 预览确认——每次同步前逐文件展示变更，确认后才写入 |
| **港口日志** (Harbor log) | 运行日志——每次同步操作都记录状态、耗时和故障分类 |
| **海关查验** (Customs check) | LLM 智能代理——可选的同步前分析，检测批量删除、协议变更、可疑制品 |
| **潮汐** (Tides) | 调度——仓库按你设定的节奏同步，如潮汐按时到来 |
| **航道** (Channels) | 多目标同步——一个来源可通过复制或软链接交付到多个本地泊位 |

## 功能

- 多个用户自选的根目录，统一显示为一棵文件夹树。
- 根目录下支持路径分组的文件夹组，如 `tools/browser` 层级。
- 支持 GitHub 仓库链接、`tree/<branch>/<path>` 目录链接、以及 GitHub Releases 制品链接。
- 批量添加来源，支持自定义目标名称。
- 每个同步项可单独设置镜像模式，写入前逐文件预览变更。
- 手动同步单个项目，或按当前文件夹范围批量同步。
- 拖动同步项到其他根目录或文件夹组，可选"仅移动同步项"或"同时移动本地文件"。
- 多目标同步：一个来源同步到多个本地文件夹，支持复制或软链接。
- 配置导入导出，浅色/深色主题，多语言界面（中文/英文），可调字体大小，不保存账号或 token。
- 拖拽仓库到侧边栏渡口，批量移动该仓库所有同步项。
- 交互区域管理：抽屉背景点击关闭、ESC 键关闭所有弹窗和抽屉、外部点击关闭弹出菜单。
- 设置页面四标签页：程序配置、渡口管理、界面设置（主题/语言/字体大小）、高级配置（LLM/导入导出）。
- 定时调度，支持每项单独设置频率（如 `1d`、`12h`、`30m`、`1h30m`），最小间隔 1 分钟，可全局开关。
- 运行日志，支持按状态、故障分类、日期范围筛选，按时间/状态/仓库名排序，分页浏览，显示耗时。
- 日志清理双策略：按保留天数（默认 30 天）+ 按保留条数（默认 1000 条），可手动触发。
- 故障分类：network / auth / not_found / git_error / api_rate_limit / unknown，每个任务独立标记。
- 首次引导向导：4 步引导（欢迎 → 存储路径 → 创建渡口 → 开始使用），新数据库自动弹出。
- 可选 LLM 辅助安全检查，同步确认前分析重大变更。

## 安全

同步永远不会在预览和确认之前开始。镜像模式会在来源中不存在时删除目标文件；关闭镜像模式则保留本地额外文件。

`.git`、`.DS_Store` 和 `node_modules` 永远不会被同步修改。删除根目录或文件夹组会递归移除其配置，你可选择同时删除受影响的本地目标目录，但 RepoHarbor 永远不会删除根目录本身或其中的无关文件。

---

# 普通用户指南

## 下载与安装

### 系统要求

| 要求 | 详情 |
|------|------|
| **操作系统** | Windows 10+（64 位）、Linux（x64/arm64）、或 macOS（x64/arm64） |
| **Git** | 必须已安装并在 `PATH` 中可用 |
| **网络** | 能访问 `github.com` |
| **磁盘** | 应用约 20MB + 镜像仓库所需空间 |

### 快速安装

1. 前往 [Releases 页面](../../releases) 下载（或运行 `scripts/build-release.ps1` / `scripts/build-release.sh` 本地构建）。
2. 下载对应平台的压缩包：
   - Windows：`repoharbor-0.1.0-windows-x64.zip`
   - Linux：`repoharbor-0.1.0-linux-x64.tar.gz`
   - macOS：`repoharbor-0.1.0-macos-x64.tar.gz`（或 `arm64`）
3. 解压到任意文件夹。
4. 运行启动脚本：
   - **Windows：** 双击 `start.bat`
   - **Linux/macOS：** 在终端运行 `./start.sh`
5. 在浏览器中打开 `http://localhost:8080`。

> **私有仓库：** 确保本机 Git 已能认证（SSH 密钥或凭据助手）。RepoHarbor 不存储任何 token。

## 基本使用

### 第 1 步：添加根目录

在侧边栏点击 **Add Root**。浏览或输入本地文件夹路径。这将是同步仓库的顶级目标。

### 第 2 步：创建文件夹组（可选）

在根目录下创建路径分组的文件夹组（如 `tools/browser`）来组织同步项。支持拖放同步项到不同组之间重新组织。

### 第 3 步：添加同步来源

点击 **Add Sources**，粘贴一个或多个 GitHub URL：

- **完整仓库：** `https://github.com/owner/repo`
- **子目录：** `https://github.com/owner/repo/tree/main/src/components`

每个来源会分配到一个根目录和文件夹组，自动创建默认目标文件夹。

### 第 4 步：预览与同步

1. 点击某个项的 **Sync**（或 **Sync All** 批量同步）。
2. RepoHarbor 展示**逐文件预览**——新增、修改、删除的文件。
3. 检查后点击 **Confirm** 执行。
4. 如果检测到异常（批量删除、协议变更、来源不可用），同步会暂停。点击 **Force Sync** 继续，或 **Cancel** 取消。

### 第 5 步：镜像模式（可选）

在同步项上切换 **Mirror** 开关。镜像模式下，来源中已不存在的文件会从目标**删除**。关闭镜像模式则保留本地额外文件。

### 第 6 步：多目标同步（可选）

为同步项添加额外目标（copy 或 symlink 模式），将同一来源交付到多个文件夹。每个项最多有一个 **direct** 目标，copy/symlink 目标数量不限。

## 配置

### 设置（通过 Web 界面）

| 设置项 | 默认值 | 说明 |
|--------|--------|------|
| `default_proxy` | 无 | Git 操作的 HTTP 代理（如 `http://127.0.0.1:7890`） |
| `cache_ttl_days` | 7 | 缓存保留天数 |
| `pause_timeout_hours` | 24 | 暂停同步自动过期的小时数 |
| `git_path` | 无 | 自定义 git 可执行程序路径（不设则用 `PATH`） |
| `theme` | 跟随系统 | `light` 或 `dark` |
| `language` | en | 界面语言：`en`（英文）或 `zh`（中文） |
| `font_size` | medium | 字体大小：`small`、`medium` 或 `large` |
| `scheduler_enabled` | true | 是否启用同步调度器 |
| `log_retention_days` | 30 | 自动删除超过此天数的同步任务记录 |
| `log_retention_count` | 1000 | 最多保留的同步任务记录数 |
| `llm_api_key` | 无 | LLM 安全检查的 API 密钥（永不导出） |
| `llm_model` | 无 | LLM 模型标识 |

### 数据位置

| 平台 | 数据库 | 缓存 |
|------|--------|------|
| **Windows** | `%APPDATA%\repoharbor\repoharbor.db` | `%APPDATA%\repoharbor\cache\` |
| **macOS** | `~/Library/Application Support/repoharbor/repoharbor.db` | `~/Library/Application Support/repoharbor/cache/` |
| **Linux** | `~/.local/share/repoharbor/repoharbor.db` | `~/.local/share/repoharbor/cache/` |

### 配置导入导出

- **导入：** 点击 **Import Config**，粘贴 v3 或 v4 JSON 配置。v3 配置会自动迁移到 v4。
- **导出：** 点击 **Export Config** 下载当前配置为 JSON。**`llm_api_key` 始终被排除**，确保安全。

---

# 开发者指南

## 从源码构建

### 前置条件

- **Rust** 1.75+（含 `cargo`）
- **Node.js** 18+（含 `npm`）
- **Git**——已安装并在 `PATH` 中

### 手动构建

```bash
# 1. 构建前端（输出到 frontend/dist/）
cd frontend
npm install
npm run build
cd ..

# 2. 构建服务器（通过 rust-embed 内嵌前端）
cargo build --release -p repoharbor-server

# 3. 运行服务器（默认端口 8080）
cargo run --release -p repoharbor-server

# 或指定自定义端口：
cargo run --release -p repoharbor-server -- --port 3000
```

### 构建发行包

使用构建脚本创建面向终端用户的可分发压缩包：

```bash
# Windows (PowerShell)
.\scripts\build-release.ps1

# Linux / macOS (Bash)
chmod +x scripts/build-release.sh
./scripts/build-release.sh

# 自定义版本号和端口：
.\scripts\build-release.ps1 -Version "0.2.0" -Port 3000
./scripts/build-release.sh --version 0.2.0 --port 3000
```

压缩包输出到 `dist/` 目录，包含：
- `repoharbor-server`（或 `.exe`）——内嵌 UI 的服务器二进制
- `start.bat` / `start.sh`——启动脚本
- `README.txt`——用户快速入门指南

### 开发模式

前端开发支持热更新：

```bash
# 终端 1：启动 Rust API 服务器
cargo run -p repoharbor-server

# 终端 2：启动 Vite 开发服务器（API 请求代理到 :8080）
cd frontend
npm run dev
```

打开 Vite 开发地址（通常为 `http://localhost:5173`）即可实时编辑界面。

### 运行测试

```bash
# 所有 Rust 单元测试
cargo test

# 前端类型检查
cd frontend && npx tsc --noEmit
```

## 技术栈

- **后端：** Rust（Axum Web 服务器，SQLite via sqlx，系统 git CLI）
- **前端：** React 18、TypeScript、Vite
- **架构：** 3-crate Cargo 工作空间（`core` / `server` / `desktop`）+ 共享前端
- **内存：** 目标 15-25MB RSS
- **平台：** Windows、Linux、macOS

## 项目结构

```
crates/
  core/       同步引擎、git 操作、配置、数据库、调度、日志
  server/     Axum HTTP 服务器、内嵌前端、API 路由
  desktop/    Tauri 2 封装（Phase 5）
frontend/     React 界面（server 和 desktop 共用）
scripts/     发行包构建脚本
docs/         架构决策和配置契约
```

## API 参考

所有端点前缀为 `/api`。响应为 JSON。错误返回 `{ "error": "...", "category": "..." }` 及对应的 HTTP 状态码。

### 配置

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/config` | 获取完整配置（根目录、文件夹组、项、设置） |
| `POST` | `/api/config/import` | 导入配置 JSON（body: `{ "json": "..." }`） |
| `GET` | `/api/config/export` | 导出配置 JSON（排除 `llm_api_key`） |

### 根目录

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/roots` | 列出所有根目录 |
| `POST` | `/api/roots` | 创建根目录（body: `{ "path": "..." }`） |
| `DELETE` | `/api/roots/:id` | 删除根目录及其配置 |

### 文件夹组

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/groups` | 创建文件夹组（body: `{ "rootId": "...", "path": "..." }`） |
| `DELETE` | `/api/groups` | 删除文件夹组（同 body） |

### 同步项

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/items` | 从 GitHub URL 创建同步项（body: `{ "urls": [...], "rootId": "...", "folderGroup": "..." }`） |
| `GET` | `/api/items` | 列出项（query: `?rootId=&folderGroup=&status=`） |
| `GET` | `/api/items/:id` | 获取项详情 |
| `PATCH` | `/api/items/:id` | 更新项（mirror、proxy、excludePatterns、branch） |
| `DELETE` | `/api/items/:id` | 删除项 |
| `POST` | `/api/items/:id/move` | 移动项到其他组（body: `{ "rootId": "...", "folderGroup": "...", "moveFiles": bool }`） |

### 目标

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/items/:id/destinations` | 列出项的目标 |
| `POST` | `/api/items/:id/destinations` | 添加目标（copy/symlink） |
| `PATCH` | `/api/items/:id/destinations/:destId` | 更新目标 |
| `DELETE` | `/api/items/:id/destinations/:destId` | 删除目标 |

### 同步操作

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/sync/preview` | 预览同步变更（body: `{ "itemIds": [...] }`） |
| `POST` | `/api/sync/execute` | 执行同步（body: `{ "previewId": "...", "force": bool }`） |
| `POST` | `/api/sync/cancel` | 取消预览（body: `{ "previewId": "..." }`） |

### 同步任务

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/sync-tasks?item_id=...` | 列出某项的同步任务历史 |
| `GET` | `/api/sync-tasks?status=...&error_category=...&date_from=...&date_to=...&sort=...&page=...&per_page=...` | 筛选/分页任务列表 |
| `POST` | `/api/logs/cleanup` | 按保留策略删除旧任务 |
| `GET` | `/api/logs/stats` | 获取任务日志统计（总数、按状态、按故障分类） |

### 调度器

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/scheduler/status` | 获取调度器状态（是否启用、已调度项数） |
| `POST` | `/api/scheduler/toggle` | 开启/关闭调度器（body: `{ "enabled": bool }`） |

### 设置

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/settings` | 获取所有设置 |
| `PUT` | `/api/settings` | 更新设置 |

### 文件系统

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/fs/browse?path=...` | 浏览目录内容 |
| `POST` | `/api/fs/validate?path=...` | 验证路径（exists、is_dir、is_readable） |

### 错误分类

| 分类 | HTTP 状态码 | 说明 |
|------|------------|------|
| `validation` | 400 | 输入或路径无效 |
| `not_found` | 404 | 资源未找到 |
| `conflict` | 409 | 冲突（如重复 direct 目标） |
| `network` | 502 | Git 网络错误 |
| `auth` | 401 | 认证失败 |
| `git_error` | 502 | Git 操作失败 |
| `api_rate_limit` | 429 | GitHub API 限流 |
| `database` | 500 | 数据库错误 |

### 同步异常

当 `detect_exceptions` 发现问题时，预览响应会包含 `exceptions` 数组：

| 类型 | 说明 |
|------|------|
| `MassDeletion` | 删除比例超过总文件数的 50% |
| `LicenseTypeChange` | LICENSE 文件类型变更（Warning 或 Critical 严重级别） |
| `SourceUnavailable` | 源仓库不可达 |

如果存在异常，需要 `POST /api/sync/execute` 传 `force: true` 才能继续执行。

### 配置 JSON 格式（v4）

```json
{
  "schemaVersion": 4,
  "settings": {
    "defaultProxy": "http://127.0.0.1:7890",
    "cacheTtlDays": 7,
    "pauseTimeoutHours": 24,
    "gitPath": null,
    "theme": "dark",
    "language": "en",
    "fontSize": "medium"
  },
  "rootDirectories": [
    { "id": "root-1", "path": "D:/mirrors" }
  ],
  "folderGroups": [
    { "rootId": "root-1", "path": "tools/browser" }
  ],
  "items": [
    {
      "sourceUrl": "https://github.com/facebook/react",
      "repoUrl": "https://github.com/facebook/react",
      "branch": "",
      "sourcePath": "",
      "type": "repo",
      "mirror": false,
      "proxy": null,
      "excludePatterns": [],
      "destinations": [
        { "rootId": "root-1", "folderGroup": "tools/browser", "destinationName": "react", "mode": "direct" }
      ],
      "schedule": { "cron": "0 2 * * *", "enabled": true }
    }
  ],
  "llm": {
    "model": "gpt-4o"
  }
}
```

**v3 → v4 迁移：** v3 配置会自动迁移。每个 v3 项的 `rootId`/`folderGroup`/`destinationName` 会被包装为 `destinations` 数组（`mode: "direct"`）。迁移过程中 `llm.apiKey` 始终被丢弃。

## 许可证

MIT
