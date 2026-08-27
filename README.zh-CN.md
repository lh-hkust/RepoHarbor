# RepoHarbor

[English](README.md)

RepoHarbor 是一个内存占用极低的跨平台工具，用于将 GitHub 仓库、仓库子目录、以及 GitHub Releases 制品镜像同步到本地选定的文件夹里。

直接使用操作系统中已有的 `git` 可执行程序和登录状态，不保存任何账号或 token。

## 为什么叫 RepoHarbor？

GitHub 是仓库的海洋，RepoHarbor 是你本地的港湾。

| 隐喻 | 功能 |
|------|------|
| **港湾** (Harbor) | 本地存储——仓库从 GitHub 海洋远航而来，停靠在你的港湾 |
| **渡口** (Docks) | 分组级港湾——每个渡口有独立的根路径和命名策略，用于组织仓库 |
| **验货** (Cargo inspection) | 预览确认——每次同步前逐文件展示变更，确认后才写入 |
| **港口日志** (Harbor log) | 运行日志——每次同步操作都记录状态、文件数和故障分类 |
| **海关查验** (Customs check) | LLM 智能代理——可选的同步前分析，检测批量删除、协议变更、可疑制品 |
| **潮汐** (Tides) | 调度——仓库按你设定的节奏同步，如潮汐按时到来 |

## 功能

### 领域模型（v2 重设计）

RepoHarbor 使用基于**渡口**的领域模型：

- **渡口 (Dock)：** 一个本地港湾，拥有根路径和命名策略。仓库被组织到各个渡口中。
- **GitRepository：** 一个解析后的 GitHub 仓库（owner/repo），可跨多个渡口共享。
- **SyncItem：** 同步配置，将仓库链接到渡口，包含分支、镜像模式、代理、排除规则和制品过滤。
- **SyncTask：** 每次同步操作的运行记录，包含文件数和状态。

### 功能列表

- **渡口组织：** 创建多个渡口，每个有独立的根路径和命名策略（如 `{owner}/{repo}`、`{type}/{owner}/{repo}`）。
- **仓库管理：** 通过 URL 添加 GitHub 仓库；仓库去重，可属于多个渡口。
- **三栏 UI：** 渡口列表 | 仓库列表 | 同步项面板（含任务历史）。
- **自动创建同步项：** 将仓库添加到渡口时自动创建默认同步项（仓库类型，主分支）。
- **逐项镜像模式：** 每次写入前逐文件预览；镜像模式会删除来源中不存在的文件。
- **手动同步：** 每个同步项一键"立即同步"，预览后执行。
- **同步项移动：** 在渡口间移动同步项，可选"仅移动配置"或"同时移动本地文件"。
- **GitHub Releases 同步：** 下载 Release 制品，支持平台和格式过滤。
- **制品过滤：** 按平台（win/linux/macos）、格式（exe/msi/dmg/zip/tar.gz/rpm/deb）和版本保留设置规则。
- **Glob 排除规则：** 排除匹配 `*.tmp`、`.git/*`、`node_modules` 等模式的文件。
- **逐项 HTTP 代理：** 为单个同步项设置代理，不影响其他项。
- **本地路径覆盖：** 为同步项自定义目标路径，绕过渡口的命名策略。
- **配置导入导出：** v3 配置自动迁移到 v4+；`llm_api_key` 始终排除在导出之外；Release 项导出干净（无 branch/source_path）。
- **设置管理：** 四标签页设置 UI——**程序**（代理、缓存 TTL、暂停超时、git 路径）、**渡口**（渡口增删改）、**外观**（主题/语言/字体大小）、**高级**（LLM 配置、导入导出）。
- **多语言界面：** 英文和中文，语言偏好持久化到数据库。
- **可调字体大小：** 小/中/大三档，通过 CSS 变量覆盖，持久化到数据库。
- **拖拽仓库：** 从表格拖拽仓库行到侧边栏渡口，批量移动该仓库所有同步项。
- **交互区域管理：** 抽屉背景点击关闭、ESC 键关闭所有弹窗和抽屉、外部点击关闭弹出菜单。
- **旧版 API 兼容：** 向后兼容根目录、文件夹组和目标的端点。
- **异常检测：** 批量删除（>50% 文件）、协议类型变更、来源不可达检测，带暂停和强制同步流程。
- **同步调度器：** 后台调度器，60 秒轮询周期；逐项频率（`1d`、`12h`、`30m`、`1h30m`）；可全局开关，状态持久化；最小间隔 1 分钟。
- **增强任务历史：** 按状态、故障分类、日期范围筛选；按开始时间、状态或仓库名排序；分页浏览；耗时列；故障分类徽章。
- **日志清理：** 双策略清理——按保留天数（默认 30 天）+ 按保留条数（默认 1000 条）；可通过 UI 或 API 手动触发。
- **故障分类：** 同步错误分为 network、auth、not_found、git_error、api_rate_limit、unknown——按任务存储并可筛选。
- **首次引导向导：** 4 步引导（欢迎 → 存储路径 → 创建渡口 → 开始使用），新数据库自动弹出。
- **持久化主题：** 浅色/深色主题偏好持久化到数据库。
- **异步任务管理器**：非阻塞同步操作，`Arc<Semaphore>` 并发控制（最多 4 个并发任务）；SSE（Server-Sent Events）实时进度推送；通过 `CancellationToken` 取消任务；服务器重启时清理孤儿任务；调度器集成自动定时同步。
- **Release 校验和保护**：对 GitHub Release 资产文件进行 SHA256 校验和验证；检测同步间的文件内容变化；用户决策模态框（覆盖 / 保留本地 / 跳过不匹配）；应用变更前先下载到临时文件；`scheduled_checksum_action` 设置项用于定时调度自动同步（默认：`skip_mismatched`）；每个 release filter 的 `checksum_protection` 开关（默认：启用）；SSE `task_completed` 事件中的 `checksum_mismatches` 数组。
- **Release 同步清理确认**：两阶段 Release 同步流程（预览 → 确认 → 执行）；文件级 diff 显示待下载、待删除、未变更文件；删除 >50 个文件或 >1GB 需二次确认；校验和保护模式下删除列表为上限估计；`.repoharbor-manifest.json` 排除删除；文件大小比较检测内容变化避免重复下载；校验和不匹配重同步旁路预览流程。

## 安全

同步永远不会在预览和确认之前开始。镜像模式会在来源中不存在时删除目标文件；关闭镜像模式则保留本地额外文件。

`.git`、`.DS_Store` 和 `node_modules` 永远不会被同步修改。删除渡口会移除其配置；你可选择同时删除受影响的托管文件。RepoHarbor 永远不会删除无关的本地文件。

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
2. 下载对应平台的制品：

   **Windows（三种制品）：**
   - `repoharbor-v0.2.0-windows-x64-setup.exe` — 安装向导，含快捷方式、协议关联、开机自启动
   - `repoharbor-v0.2.0-windows-x64-portable.exe` — 单文件可执行，双击即用
   - `repoharbor-v0.2.0-windows-x64-portable.zip` — ZIP 压缩包，含启动脚本

   **Linux（两种制品）：**
   - `repoharbor-v0.2.0-linux-x64.tar.gz` — 压缩包，含二进制、启动脚本和 .desktop 桌面文件
   - `repoharbor-v0.2.0-linux-x64-portable.zip` — ZIP 压缩包，含二进制和启动脚本

3. **Windows 安装版：** 运行 setup.exe 按向导安装。
   **Windows 便携版：** 解压 ZIP 运行 `start.bat`，或直接运行便携版 `.exe`。
   **Linux：** 解压后运行 `./start.sh`。

4. 在浏览器中打开 `http://localhost:8080`。

> **私有仓库：** 确保本机 Git 已能认证（SSH 密钥或凭据助手）。RepoHarbor 不存储任何 token。

## 基本使用

### 第 1 步：创建渡口

在工具栏点击 **+ 渡口**。输入名称、根路径（如 `D:\mirrors`）和命名策略（默认：`{owner}/{repo}`）。命名策略决定渡口根路径下的子文件夹结构。

### 第 2 步：添加仓库

在左栏选择一个渡口，然后点击 **+ 仓库**。粘贴 GitHub URL（如 `https://github.com/octocat/Hello-World`）。仓库会被解析（owner/repo）并添加到所选渡口。默认同步项会自动创建。

### 第 3 步：同步

在中栏选择一个仓库，在右侧面板查看其同步项。点击同步项上的 **立即同步** 触发同步：

1. RepoHarbor 获取源（git clone/pull 到缓存）。
2. 比较源和目标文件树。
3. 如无异常，自动执行同步。
4. 如检测到异常（批量删除、协议变更），同步暂停并弹出通知。

### 第 4 步：镜像模式（可选）

通过 API 更新同步项（`PATCH /api/sync-items/:id` 设置 `mirror: true`）启用镜像模式。镜像模式下，来源中已不存在的文件会从目标**删除**。

### 第 5 步：GitHub Releases（可选）

创建 Release 类型同步项（`POST /api/sync-items` 设置 `item_type: "release"`）下载 GitHub Release 制品。通过 API 配置制品过滤（`PATCH /api/sync-items/:id` 设置 `release_filter`）。

### 第 6 步：设置

点击工具栏的 **设置** 打开四标签页设置页：

- **程序：** 默认代理、缓存 TTL、暂停超时、git 可执行程序路径。
- **渡口：** 创建、编辑和删除渡口（根路径和命名策略）。
- **外观：** 主题（系统/浅色/深色）、界面语言（英文/中文）、字体大小（小/中/大）。每项独立保存并持久化到数据库。
- **高级：** LLM API 密钥、模型、端点、API 格式。完整配置导入导出。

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
| `scheduled_checksum_action` | skip_mismatched | 定时调度 Release 同步的默认校验和不匹配处理策略：`overwrite`、`keep_existing` 或 `skip_mismatched` |

### 数据位置

| 平台 | 数据库 | 缓存 |
|------|--------|------|
| **Windows** | `%APPDATA%\repoharbor\repoharbor.db` | `%APPDATA%\repoharbor\cache\` |
| **macOS** | `~/Library/Application Support/repoharbor/repoharbor.db` | `~/Library/Application Support/repoharbor/cache/` |
| **Linux** | `~/.local/share/repoharbor/repoharbor.db` | `~/.local/share/repoharbor/cache/` |

### 配置导入导出

- **导入：** 点击 **导入配置**，粘贴 v3 或 v4 JSON 配置。v3 配置会自动迁移到 v4。
- **导出：** 点击 **导出配置** 下载当前配置为 JSON。**`llm_api_key` 始终被排除**，确保安全。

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

使用构建脚本创建面向终端用户的可分发制品：

```bash
# Windows (PowerShell) — 产出 3 个制品：
#   1. 便携版 exe（重命名的二进制）
#   2. 便携版 ZIP（二进制 + start.bat + README.txt）
#   3. 安装向导 exe（Inno Setup，需 ISCC.exe）
.\scripts\build-release.ps1

# Linux (Bash) — 产出 2 个制品：
#   1. .tar.gz 压缩包（二进制 + start.sh + .desktop + README.txt）
#   2. 便携版 ZIP（二进制 + start.sh + README.txt）
chmod +x scripts/build-release.sh
./scripts/build-release.sh

# 自定义版本号和端口：
.\scripts\build-release.ps1 -Version "0.2.0" -Port 3000
./scripts/build-release.sh --version 0.2.0 --port 3000

# 跳过 Inno Setup 安装向导（Windows）：
.\scripts\build-release.ps1 -SkipInstaller
```

制品输出到 `dist/` 目录，命名规范：
`repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}`

**安装向导前置条件（Windows）：**
- [Inno Setup 6](https://jrsoftware.org/isdl.php) — 生成 `setup.exe` 所需（可选，脚本检测不到时自动跳过）

**ZIP 前置条件（Linux）：**
- `zip` 命令或 Python 3（两者之一即可）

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

### 渡口

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/docks` | 列出所有渡口 |
| `POST` | `/api/docks` | 创建渡口（body: `{ "name": "...", "root_path": "...", "naming_strategy": "{owner}/{repo}" }`） |
| `GET` | `/api/docks/:id` | 获取渡口详情 |
| `PATCH` | `/api/docks/:id` | 更新渡口（name、root_path、naming_strategy、default_proxy、default_sync_frequency） |
| `DELETE` | `/api/docks/:id` | 删除渡口 |
| `POST` | `/api/docks/:id/repositories` | 添加仓库到渡口（body: `{ "repo_id": "...", "create_default_sync_items": true }`） |
| `DELETE` | `/api/docks/:id/repositories/:repo_id` | 从渡口移除仓库 |

### 仓库

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/repositories` | 列出所有仓库（可选: `?dock_id=...`） |
| `POST` | `/api/repositories` | 从 URL 创建仓库（body: `{ "url": "https://github.com/owner/repo" }`） |
| `GET` | `/api/repositories/:id` | 获取仓库详情 |
| `DELETE` | `/api/repositories/:id` | 删除仓库 |

### 同步项

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/sync-items` | 创建同步项（body: `{ "repo_id", "dock_id", "item_type", "branch", "source_path" }`） |
| `GET` | `/api/sync-items` | 列出同步项（query: `?dock_id=&repo_id=&status=`） |
| `GET` | `/api/sync-items/:id` | 获取同步项详情 |
| `PATCH` | `/api/sync-items/:id` | 更新同步项（mirror、proxy、exclude_patterns、branch、release_filter、local_path_override、sync_frequency） |
| `DELETE` | `/api/sync-items/:id` | 删除同步项 |
| `POST` | `/api/sync-items/:id/move` | 移动同步项到其他渡口（body: `{ "target_dock_id", "move_files": bool }`） |

### 同步任务

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/sync-tasks` | 列出所有同步任务（可选: `?limit=20&offset=0` 分页） |
| `GET` | `/api/sync-tasks?item_id=...` | 列出某项的同步任务历史 |
| `GET` | `/api/sync-tasks?status=...&error_category=...&date_from=...&date_to=...&sort=...&page=...&per_page=...` | 筛选/分页任务列表 |
| `POST` | `/api/logs/cleanup` | 按保留策略删除旧任务 |
| `GET` | `/api/logs/stats` | 获取任务日志统计（总数、按状态、按故障分类） |

### 调度器

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/scheduler/status` | 获取调度器状态（是否启用、已调度项数） |
| `POST` | `/api/scheduler/toggle` | 开启/关闭调度器（body: `{ "enabled": bool }`） |

### 同步操作（异步）

同步操作为异步。预览和执行返回 HTTP 202 及任务 ID。进度通过 SSE 推送。

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/sync/preview` | 启动预览任务（body: `{ "item_ids": ["..."] }`）。返回 202 及 `[{ task_id, sync_item_id }]`。 |
| `POST` | `/api/sync/execute` | 从预览结果启动执行任务（body: `{ "preview_id": "..." }`，可选 query: `?checksum_action=overwrite|keep_existing|skip_mismatched`）。返回 202 及 `{ task_id, status }`。 |
| `POST` | `/api/releases/sync` | 启动 Release 同步任务（body: `{ "item_id": "...", "checksum_action": "overwrite|keep_existing|skip_mismatched" }`）。返回 202 及 `{ task_id, status }`。 |
| `POST` | `/api/tasks/:id/cancel` | 取消运行中的任务。返回 200 及 `{ status: "cancel_requested" }`。任务不存在或已完成则返回 404。 |
| `GET` | `/api/tasks/:id/events` | SSE 事件流（`text/event-stream`）。推送 `phase_change` 和 `task_completed` 事件，30 秒心跳。任务不存在则返回 404。 |

**任务事件类型 (SSE)：**
- `phase_change`：`{ task_id, phase, current, total }` — 进度更新（如 `phase: "clone"`, `current: 0`, `total: 1`）
- `task_completed`：`{ task_id, status, duration_secs, checksum_mismatches, ... }` — 最终结果（status: `success`/`failed`/`cancelled`）。`checksum_mismatches` 无不匹配时为 `null`，有不匹配时为 `{ path, old_checksum, new_checksum }` 数组。

**并发控制：** 最多 4 个并发任务。超出任务排队等待，状态为 `current_state: "queued"`。

**409 冲突：** 对正在同步的项再次发起同步返回 409 及 `{ "error": "正在同步中", "category": "conflict" }`。

### GitHub Releases

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/releases/list?owner=...&repo=...` | 列出 GitHub 仓库的最近 Release |
| `POST` | `/api/releases/preview` | 预览 Release 同步变更（body: `{ "item_id": "..." }`）。返回 202 及 `{ task_id, status }`。SSE `task_completed` 事件包含 `preview` 字段，含文件级 diff（待下载、待删除、未变更）。 |
| `POST` | `/api/releases/sync` | 执行 Release 同步（body: `{ "item_id": "...", "preview_id": "...", "checksum_action": "overwrite|keep_existing|skip_mismatched" }`）。提供 `preview_id` 时使用缓存的预览数据；否则直接同步。返回 202 及 `{ task_id, status }`。 |

### 配置

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/config` | 获取完整配置（渡口、仓库、项、设置） |
| `POST` | `/api/config/import` | 导入配置 JSON（body: `{ "json": "..." }`） |
| `GET` | `/api/config/export` | 导出配置 JSON（排除 `llm_api_key`） |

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
| `POST` | `/api/fs/mkdir` | 创建目录（body: `{ "path": "..." }`） |
| `GET` | `/api/fs/canonical?path=...` | 获取规范路径 |

### 旧版 API（向后兼容）

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/roots` | 列出根目录（旧版） |
| `POST` | `/api/roots` | 创建根目录（旧版） |
| `DELETE` | `/api/roots/:id` | 删除根目录（旧版） |
| `POST` | `/api/groups` | 创建文件夹组（旧版） |
| `DELETE` | `/api/groups` | 删除文件夹组（旧版） |
| `GET` | `/api/items/:id/destinations` | 列出目标（旧版） |
| `POST` | `/api/items/:id/destinations` | 添加目标（旧版） |
| `PATCH` | `/api/items/:id/destinations/:destId` | 更新目标（旧版） |
| `DELETE` | `/api/items/:id/destinations/:destId` | 删除目标（旧版） |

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

如果存在异常，预览任务会以异常详情完成，通过 `task_completed` SSE 事件推送。用户可查看后决定是否继续执行。

### 配置 JSON 格式（v4+）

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
  "docks": [
    {
      "id": "dock-1",
      "name": "Main Harbor",
      "rootPath": "D:/mirrors",
      "namingStrategy": "{owner}/{repo}",
      "defaultProxy": null,
      "defaultSyncFrequency": null
    }
  ],
  "repositories": [
    {
      "id": "repo-1",
      "url": "https://github.com/octocat/Hello-World",
      "owner": "octocat",
      "repo": "Hello-World"
    }
  ],
  "dockRepositories": [
    { "dockId": "dock-1", "repoId": "repo-1" }
  ],
  "syncItems": [
    {
      "repoId": "repo-1",
      "dockId": "dock-1",
      "itemType": "repo",
      "branch": "main",
      "sourcePath": "",
      "mirror": false,
      "proxy": null,
      "excludePatterns": [],
      "releaseFilter": null,
      "localPathOverride": null,
      "syncFrequency": null
    }
  ],
  "llm": {
    "model": "gpt-4o"
  }
}
```

**v3 → v4 迁移：** v3 配置会自动迁移。每个 v3 项的 `rootId`/`folderGroup`/`destinationName` 会通过 root_directories → docks 迁移映射到渡口。迁移过程中 `llm.apiKey` 始终被丢弃。

## 路线图

### 需求价值评估体系

优化项按 5 个维度评分（每项 1-5 分）：安全风险消除（30%）、用户体验提升（25%）、核心价值增强（20%）、实现性价比（15%）、技术债务（10%）。完整评分详见 [`docs/analysis/2026-08-26-value-assessment.md`](docs/analysis/2026-08-26-value-assessment.md)。

### 已完成阶段

| 阶段 | 名称 | 状态 | 关键特性 |
|------|------|------|----------|
| 1 | 核心同步引擎 | **完成** | 渡口/仓库/同步项/同步任务领域模型，git clone/pull，预览后确认同步，镜像模式，配置导入导出 |
| 2 | 扩展同步 | **完成** | GitHub Releases 同步，Glob 排除规则，逐项代理，制品过滤（平台/格式/版本），本地路径覆盖，同步项跨渡口移动，**Release 校验和保护**（SHA256 不匹配检测、用户决策模态框、定时调度策略设置、临时文件下载） |
| 3 | 运维 | **完成** | 设置管理 UI（四标签页：程序/渡口/外观/高级），同步任务历史，异常检测（批量删除、协议变更、来源不可达），多语言界面，字体大小选项，拖拽仓库到渡口，交互区域管理（ESC/背景/外部点击），同步调度器（逐项频率、开关、状态持久化），增强任务历史（筛选/排序/分页/耗时/故障分类），日志清理（保留天数+条数），首次引导向导，**异步任务管理器**（并发限制同步、SSE 实时进度、任务取消、孤儿清理） |
| 3.1 | UX 快赢 | **完成** | Release OS/架构多选 UI，路径选择器（盘符校验+目录浏览），非空目录警告，命名策略校验（部分：未知变量警告+实时预览），渡口删除级联策略（运行中检查+级联删除+文件清理选项+删除预览端点） |

### 活跃优化项

按价值评分降序排列，评分详见需求价值评估文档。

| 优先级 | ID | 项目 | 评分 | 状态 | 说明 |
|--------|----|----|------|------|------|
| **P1** | C1 | 渡口编辑与文件迁移 | 3.65 | 未开始 | `root_path`/`naming_strategy` 编辑需文件迁移引导；历史任务需 `dock_snapshot` 字段 |
| **P2** | C3 | 渡口级调度开关 | 2.85 | 未开始 | 布尔标志暂停某渡口下所有同步（当前仅有全局开关） |
| **P2** | C2 | Release 制品命名模式匹配 | 2.55 | 未开始 | 规则引擎（扩展名+关键词+架构别名表）+ LLM 兜底分类 |

### 已完成优化项

| 优先级 | ID | 项目 | 评分 | 说明 |
|--------|----|----|------|------|
| **P0** | B3 | Release 清理确认步骤 | 3.80 | 两阶段 Release 同步（预览→确认→执行）；文件级 diff；删除 >50 文件或 >1GB 二次确认；校验和保护上限提示；manifest 排除 |
| **P0** | B2 | 同步项修改/删除引导 | 3.55 | `move_files` 参数现已执行文件迁移；跨文件系统 fallback（复制+删除）；删除引导含确认模态框 |
| **P1** | A3 | 命名策略校验 | 2.85 | 路径分隔符规范化（反斜杠警告）；长度限制（>200 字符）；未知变量警告+实时预览 |
| **P1** | #5 | 设置页 `scheduled_checksum_action` UI | 2.90 | 设置 > 程序标签页下拉选择器（后端已支持） |

### 未来阶段

| 阶段 | 名称 | 状态 | 关键特性 |
|------|------|------|----------|
| 4 | 智能化 | 计划中 | LLM 辅助安全检查（批量删除、协议变更、可疑制品） |
| 5 | 桌面应用 | 计划中 | Tauri 2 封装，原生桌面体验 |
| 6 | 浏览器扩展 | 计划中 | 从 GitHub 页面一键镜像 |

## 许可证

MIT
