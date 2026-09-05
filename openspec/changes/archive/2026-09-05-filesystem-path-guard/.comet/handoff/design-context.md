# Comet Design Handoff

- Change: filesystem-path-guard
- Phase: design
- Mode: compact
- Context hash: d54979fd1b49fcab2592dc127cfbd4d08c9a7b007cb2c69b0bcc2da86ee4eb15

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/filesystem-path-guard/proposal.md

- Source: openspec/changes/filesystem-path-guard/proposal.md
- Lines: 1-34
- SHA256: 1078b8172858ec582b0d396d2ff6b2fdf1691d6af2c114d2e20c867bf2ec8191

```md
## Why

当前 `filesystem` 路由的 `browse`、`mkdir`、`validate`、`canonical` 四个端点接受任意路径，**零路径校验**——用户（或攻击者）可以浏览、创建、验证系统中任意目录：

- `browse`: 可列出任意目录内容
- `validate`: 可探测任意路径是否存在
- `mkdir`: 可在任意位置创建目录
- `canonical`: 可获取任意路径的规范形式

这是当前代码库中**最大的安全漏洞**。四个 handler 均未查询任何 dock 配置，也未校验路径边界。同步引擎内部已有路径守卫函数，但 filesystem 路由完全没有使用。

## What Changes

- `browse`、`validate`、`canonical`、`mkdir` 四个端点增加路径边界校验：所有文件系统操作必须限制在指定 dock 的根路径子树内
- 新增 `dock_id` 为必填参数，用于确定路径校验的边界
- 路径校验失败时返回 `403 Forbidden`，不泄露路径是否存在
- 前端文件浏览器组件适配：传递当前 dock_id

## Capabilities

### New Capabilities

- `filesystem-path-validation`: filesystem 路由路径守卫——所有文件系统操作限制在 dock root_path 子路径内，拒绝越界访问

### Modified Capabilities

- `filesystem-browse`、`filesystem-mkdir`、`filesystem-validate`、`filesystem-canonical`: 新增 `dock_id` 必填参数，操作范围限制在 dock root_path 子树内

## Impact

- **API**：`browse`/`validate`/`canonical` 新增 `dock_id` 必填参数；`mkdir` 新增 `dock_id` 必填字段（Breaking Change）
- **前端**：文件浏览器组件需传递 `dock_id`
- **依赖**：无新增依赖
- **数据库**：无变更
- **测试**：需覆盖路径越界拒绝、dock 子路径允许、符号链接逃逸等安全场景
```

## openspec/changes/filesystem-path-guard/design.md

- Source: openspec/changes/filesystem-path-guard/design.md
- Lines: 1-148
- SHA256: be9ddb92246dc6622f5c203fb6e9c62ab64f83b63f0907af22da0b8e16dd7007

[TRUNCATED]

```md
## Context

当前 `crates/server/src/routes/filesystem.rs` 中的 4 个端点（`browse`、`validate`、`mkdir`、`canonical`）直接接受任意路径，无任何边界校验。同步引擎中已有 `is_path_descendant` 和 `normalize_path` 函数（`crates/core/src/paths.rs:206-224`），但 filesystem 路由未使用。

前端有三个组件调用 filesystem API：
1. **FolderPickerModal**（`frontend/src/components/FolderPickerModal.tsx`）——用于选择 dock root_path，需要浏览整个文件系统，此时尚无 dock_id
2. **SettingsView**（`frontend/src/components/SettingsView.tsx`）——在 dock 创建/编辑时验证路径，同样无 dock_id
3. **SetupWizard**（`frontend/src/components/SetupWizard.tsx`）——通过 FolderPickerModal 间接受影响

这形成了"鸡生蛋"问题：选择 dock root_path 需要浏览文件系统，但 dock_id 在 dock 创建前不存在。

## Goals / Non-Goals

**Goals:**
- 4 个 filesystem 端点在 dock 上下文中强制路径边界校验
- 为 dock 创建/编辑场景提供不受 dock 约束的系统级文件浏览能力
- 复用已有的 `is_path_descendant` 和 `normalize_path` 函数（需修复 Windows 兼容性问题）
- 所有 filesystem 端点切换为异步文件系统操作（`tokio::fs`）
- 跨平台路径校验正确性（Windows `\\?\` 前缀、大小写不敏感、UNC 路径）

**Non-Goals:**
- 不添加用户认证/授权机制（当前系统无认证层，超出本次范围）
- 不修改同步引擎内部的路径校验逻辑（已通过 `is_path_descendant` 覆盖）
- 不限制系统级端点的访问（系统级端点保持开放，供前端 folder picker 使用）
- 不添加 FolderPickerModal 的 UX 增强（无障碍、面包屑、自动补全等，记录到 roadmap 另行处理）

## Decisions

### Decision 1: 新增 4 个系统级端点，分离 dock 上下文与系统级访问

**选择**: 新增 4 个系统级端点：
- `GET /api/fs/system-browse?path=xxx` —— 列出目录内容
- `GET /api/fs/system-canonical?path=xxx` —— 获取规范路径
- `POST /api/fs/system-mkdir` —— 创建目录（body: `{"path":"xxx"}`）
- `POST /api/fs/system-validate` —— 验证路径状态（body: `{"path":"xxx"}`，返回 `{"exists","is_dir","is_readable"}`）

原 4 个端点（`browse`、`validate`、`mkdir`、`canonical`）新增 `dock_id` 必填参数，强制路径校验。

**理由**: 
- 分离"dock 上下文操作"与"系统级文件浏览"两个不同关注点
- `system-validate` 端点保留 `is_dir`/`is_readable` 语义，避免 SettingsView 丢失路径类型判断能力
- SettingsView 当前依赖 `validate` 返回的 `exists`/`is_dir`/`is_readable` 三字段来区分"路径不存在"、"路径是文件"、"路径是空目录"、"路径有内容"四种状态，仅用 `system-browse` 无法区分"路径是文件"和"路径不存在"

**备选方案**:
- A) 在原端点上让 `dock_id` 可选 —— 简单但攻击者只需省略 `dock_id` 即可绕过校验，安全收益有限
- B) folder picker 客户端规范化路径，不调用后端 —— 无法获取 `canonicalize` 的真实结果，跨平台不一致
- C) 仅用 `system-browse` 替代 `validate` + `browse` —— 丢失 `is_dir`/`is_readable` 语义，SettingsView 无法区分"文件"和"不存在"

### Decision 2: 路径校验函数放在 server crate

**选择**: 在 `crates/server/src/routes/filesystem.rs` 中创建 `validate_path` 异步辅助函数：
```rust
async fn validate_path(state: &AppState, dock_id: &str, raw_path: &str) -> Result<PathBuf, ApiError>
```
该函数：校验 raw_path 非空且为绝对路径 → 查询 dock 获取 root_path → 调用 `is_path_descendant` 校验路径边界 → 返回校验后的路径或 403 错误。

`validate_path` 返回的 `PathBuf` 是 `is_path_descendant` 内部 `canonicalize`/`normalize_path` 后的路径，handler 必须使用此返回路径而非原始 `raw_path`，以避免 TOCTOU 问题。

**理由**: 路径校验需要访问数据库查询 dock（async），且仅在 server crate 的路由层使用，不适合放在 core crate。

### Decision 3: 修复并复用 `is_path_descendant`

**选择**: 修复 `crates/core/src/paths.rs` 中的 `is_path_descendant` 函数，解决 Windows `\\?\` 前缀导致路径比对失败的问题。同时将 `normalize_path` 改为 `pub`。

**问题**: 当前 `is_path_descendant` 在 Windows 上，当一条路径存在（`canonicalize` 返回 `\\?\C:\...`）而另一条不存在（`normalize_path` 返回 `C:\...`）时，`starts_with` 比对失败，导致合法子路径被错误拒绝。这影响 `validate` 和 `mkdir` 端点（路径可能尚不存在）。

**修复方案**: 新增 `strip_verbatim_prefix` 函数，在 `is_path_descendant` 比对前去除 `\\?\` 和 `\\?\UNC\` 前缀：
```rust
pub fn is_path_descendant(child: &Path, parent: &Path) -> bool {
    let child = std::fs::canonicalize(child).unwrap_or_else(|_| normalize_path(child));
    let parent = std::fs::canonicalize(parent).unwrap_or_else(|_| normalize_path(parent));
    let child = strip_verbatim_prefix(&child);
    let parent = strip_verbatim_prefix(&parent);
    child.starts_with(&parent)
}
```

**理由**: 该函数已有测试覆盖，修复后需增加 Windows 前缀 mismatch 场景的测试。

### Decision 4: Windows 大小写不敏感处理

```

Full source: openspec/changes/filesystem-path-guard/design.md

## openspec/changes/filesystem-path-guard/tasks.md

- Source: openspec/changes/filesystem-path-guard/tasks.md
- Lines: 1-53
- SHA256: d56067ef7ed0abab196a793f5b215e99ea83ebdf268960f813caeedc2f415f4b

```md
## 0. 前置修改

- [ ] 0.1 在 `crates/server/src/routes/error.rs` 的 `ApiError` 枚举中新增 `Forbidden(String)` 变体，实现 `IntoResponse` 映射到 HTTP 403，`category` 字段为 `"forbidden"`。验证：`cargo check` 编译通过
- [ ] 0.2 在 `crates/core/src/paths.rs` 中新增 `strip_verbatim_prefix` 函数（去除 Windows `\\?\` 和 `\\?\UNC\` 前缀），修改 `is_path_descendant` 在比对前调用该函数。验证：`cargo test --package repoharbor-core paths` 通过
- [ ] 0.3 在 `crates/core/src/paths.rs` 中新增 `normalize_for_comparison` 函数（Windows 上小写化路径），修改 `is_path_descendant` 在 `strip_verbatim_prefix` 后调用该函数。验证：`cargo test --package repoharbor-core paths` 通过
- [ ] 0.4 将 `crates/core/src/paths.rs` 中的 `normalize_path` 改为 `pub fn`。验证：`cargo check` 编译通过
- [ ] 0.5 在 `crates/core/src/paths.rs` 中新增测试：Windows `\\?\` 前缀 mismatch 场景、大小写不敏感场景、UNC 路径场景。验证：`cargo test --package repoharbor-core paths` 通过

## 1. 路径校验函数

- [ ] 1.1 在 `crates/server/src/routes/filesystem.rs` 中创建 `validate_path` 异步辅助函数：校验 raw_path 非空且为绝对路径 → 查询 dock → 调用 `is_path_descendant`（通过 `spawn_blocking`）→ 返回校验后的 `PathBuf` 或 `ApiError`。验证：`cargo check` 编译通过
- [ ] 1.2 在 `crates/server/src/routes/filesystem.rs` 中创建 `resolve_dock_root` 异步辅助函数：查询 dock 返回 `root_path` 或 `ApiError::NotFound`。验证：`cargo check` 编译通过

## 2. 修改 4 个 filesystem 端点

- [ ] 2.1 修改 `browse` handler：`BrowseQuery` 新增 `dock_id` 必填字段；调用 `validate_path` 校验路径；改用 `tokio::fs::read_dir` 异步读取目录；使用 `validate_path` 返回的路径。验证：`cargo check` 编译通过
- [ ] 2.2 修改 `validate` handler：`ValidateBody` 新增 `dock_id` 必填字段；调用 `validate_path` 校验路径；改用 `tokio::fs::try_exists` 和 `tokio::fs::metadata` 异步检查。验证：`cargo check` 编译通过
- [ ] 2.3 修改 `mkdir` handler：`MkdirBody` 新增 `dock_id` 必填字段；调用 `validate_path` 校验路径；改用 `tokio::fs::create_dir_all` 异步创建。验证：`cargo check` 编译通过
- [ ] 2.4 修改 `canonical` handler：`CanonicalQuery` 新增 `dock_id` 必填字段；调用 `validate_path` 校验路径；改用 `tokio::fs::canonicalize` 异步规范化；去除 `\\?\` 和 `\\?\UNC\` 前缀。验证：`cargo check` 编译通过

## 3. 新增系统级端点

- [ ] 3.1 创建 `system_browse` handler：`GET /api/fs/system-browse?path=xxx`，不校验 dock 边界，使用 `tokio::fs::read_dir` 异步读取目录。验证：`cargo check` 编译通过
- [ ] 3.2 创建 `system_validate` handler：`POST /api/fs/system-validate`，body 为 `{"path":"xxx"}`，不校验 dock 边界，使用 `tokio::fs::try_exists` 和 `tokio::fs::metadata`，返回 `{"exists","is_dir","is_readable"}`。验证：`cargo check` 编译通过
- [ ] 3.3 创建 `system_canonical` handler：`GET /api/fs/system-canonical?path=xxx`，不校验 dock 边界，使用 `tokio::fs::canonicalize`，失败时回退到 `normalize_path`，去除 `\\?\` 和 `\\?\UNC\` 前缀。验证：`cargo check` 编译通过
- [ ] 3.4 创建 `system_mkdir` handler：`POST /api/fs/system-mkdir`，body 为 `{"path":"xxx"}`，不校验 dock 边界，使用 `tokio::fs::create_dir_all`。验证：`cargo check` 编译通过

## 4. 注册路由

- [ ] 4.1 在 `crates/server/src/routes/mod.rs` 的 `create_router` 中注册 4 个新路由：`/api/fs/system-browse`、`/api/fs/system-validate`、`/api/fs/system-canonical`、`/api/fs/system-mkdir`。验证：`cargo check` 编译通过

## 5. 前端 API 客户端适配

- [ ] 5.1 修改 `frontend/src/api.ts`：`browse` 函数追加 `dockId` 参数并传递 `dock_id` 查询参数；`validate` 函数追加 `dockId` 参数并在 body 中添加 `dock_id` 字段；`mkdir` 函数追加 `dockId` 参数并在 body 中添加 `dock_id` 字段；`canonicalize` 函数追加 `dockId` 参数并传递 `dock_id` 查询参数。验证：`npm run build` 构建通过
- [ ] 5.2 在 `frontend/src/api.ts` 中新增 4 个系统级 API 函数：`systemBrowse(path)`、`systemValidate(path)`、`systemCanonical(path)`、`systemMkdir(path)`。验证：`npm run build` 构建通过

## 6. 前端组件适配

- [ ] 6.1 修改 `frontend/src/components/FolderPickerModal.tsx`：将 `api.browse` 改为 `api.systemBrowse`；将 `api.canonicalize` 改为 `api.systemCanonical`；将 `api.mkdir` 改为 `api.systemMkdir`。验证：`npm run build` 构建通过
- [ ] 6.2 修改 `frontend/src/components/SettingsView.tsx`：dock 创建/编辑时将 `api.validate` 改为 `api.systemValidate`；将 `api.browse` 改为 `api.systemBrowse`。验证：`npm run build` 构建通过

## 7. 集成测试

- [ ] 7.1 创建 `crates/server/tests/filesystem_path_guard_test.rs`：测试 dock 上下文下子路径访问通过（browse、validate、mkdir、canonical）。验证：`cargo test filesystem_path_guard_test` 通过
- [ ] 7.2 测试 dock 上下文下路径越界被拒绝（返回 403）：绝对路径越界、`../` 路径遍历。验证：`cargo test filesystem_path_guard_test` 通过
- [ ] 7.3 测试缺少 `dock_id` 参数返回 400、空路径返回 400、相对路径返回 400。验证：`cargo test filesystem_path_guard_test` 通过
- [ ] 7.4 测试系统级端点正常工作（system-browse、system-validate、system-canonical、system-mkdir）。验证：`cargo test filesystem_path_guard_test` 通过

## 8. 构建与验证

- [ ] 8.1 运行 `cargo test` 全量测试，确认所有现有测试 + 新测试通过。验证：`cargo test` 退出码 0
- [ ] 8.2 运行 `npm run build` 前端构建，确认无编译错误。验证：构建成功
- [ ] 8.3 运行 `cargo clippy` 检查代码质量。验证：无 warning

```

## openspec/changes/filesystem-path-guard/specs/filesystem-browse/spec.md

- Source: openspec/changes/filesystem-path-guard/specs/filesystem-browse/spec.md
- Lines: 1-44
- SHA256: 56811e239b02bcec7b450c53573b8b55dff75a1873d277f0241ed1fcc77df197

```md
## ADDED Requirements

## Purpose

filesystem browse 端点：列出指定 dock root_path 子树内某目录的内容，要求传入 dock_id 进行路径边界校验，拒绝越界浏览。

### Requirement: browse 端点接受 dock_id 参数

`GET /api/fs/browse` 端点 SHALL 接受 `dock_id`（查询参数，必填）和 `path`（查询参数，必填）两个参数。`dock_id` 用于确定路径校验的边界。

#### Scenario: 正常浏览 dock 子目录

 WHEN 客户端发送 `GET /api/fs/browse?dock_id=xxx&path=/data/dock1/sub`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 200，响应体为该目录下的条目列表
 AND 每个条目 SHALL 包含 `name`（文件名）和 `is_dir`（是否为目录）字段

#### Scenario: 浏览 dock root 目录

 WHEN 客户端发送 `GET /api/fs/browse?dock_id=xxx&path=/data/dock1`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 200，响应体为 root_path 目录下的条目列表

#### Scenario: 缺少 dock_id 参数

 WHEN 客户端发送 `GET /api/fs/browse?path=/data/dock1/sub`，未提供 `dock_id`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 dock_id 必填

#### Scenario: 路径越界被拒绝

 WHEN 客户端发送 `GET /api/fs/browse?dock_id=xxx&path=/etc`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 403，路径不在 dock root_path 子树内

#### Scenario: 浏览不存在的子路径

 WHEN 客户端发送 `GET /api/fs/browse?dock_id=xxx&path=/data/dock1/nonexistent`，路径在 dock 子树内但不存在
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径不存在或不是目录

### Requirement: browse 端点使用异步文件系统操作

`browse` 端点 SHALL 使用 `tokio::fs` 异步 API 读取目录内容，避免阻塞异步运行时。

#### Scenario: 异步读取目录

 WHEN browse 端点处理请求
 THEN 目录读取 SHALL 使用 `tokio::fs::read_dir` 而非 `std::fs::read_dir`

```

## openspec/changes/filesystem-path-guard/specs/filesystem-canonical/spec.md

- Source: openspec/changes/filesystem-path-guard/specs/filesystem-canonical/spec.md
- Lines: 1-39
- SHA256: 7107722564f3c290b6bf6e22c484aee4b4b9a51e52e993db14ccc825b43d5ef4

```md
## ADDED Requirements

## Purpose

filesystem canonical 端点：获取指定 dock root_path 子树内某路径的规范形式，要求传入 dock_id 进行路径边界校验，拒绝越界路径规范化。

### Requirement: canonical 端点接受 dock_id 参数

`GET /api/fs/canonical` 端点 SHALL 接受 `dock_id`（查询参数，必填）和 `path`（查询参数，必填）两个参数。`dock_id` 用于确定路径校验的边界。

#### Scenario: 正常获取规范路径

 WHEN 客户端发送 `GET /api/fs/canonical?dock_id=xxx&path=/data/dock1/sub`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"path":"<canonical_path>"}`
 AND 在 Windows 上 SHALL 去除 `\\?\` 前缀

#### Scenario: 缺少 dock_id 参数

 WHEN 客户端发送 `GET /api/fs/canonical?path=/data/dock1/sub`，未提供 `dock_id`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 dock_id 必填

#### Scenario: 路径越界被拒绝

 WHEN 客户端发送 `GET /api/fs/canonical?dock_id=xxx&path=/etc/passwd`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 403，路径不在 dock root_path 子树内

#### Scenario: 路径不存在

 WHEN 客户端发送 `GET /api/fs/canonical?dock_id=xxx&path=/data/dock1/nonexistent`，路径在 dock 子树内但不存在
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径不存在

### Requirement: canonical 端点使用异步文件系统操作

`canonical` 端点 SHALL 使用异步文件系统 API 获取规范路径，避免阻塞异步运行时。

#### Scenario: 异步规范化

 WHEN canonical 端点处理请求
 THEN 路径规范化 SHALL 使用异步文件系统方法而非 `std::fs::canonicalize`

```

## openspec/changes/filesystem-path-guard/specs/filesystem-mkdir/spec.md

- Source: openspec/changes/filesystem-path-guard/specs/filesystem-mkdir/spec.md
- Lines: 1-44
- SHA256: 8decd131d8714f6ca748d02ac8da947b2cc6e04168a2b9c1b0497c1fec70451a

```md
## ADDED Requirements

## Purpose

filesystem mkdir 端点：在指定 dock root_path 子树内创建目录，要求传入 dock_id 进行路径边界校验，拒绝越界创建。

### Requirement: mkdir 端点接受 dock_id 参数

`POST /api/fs/mkdir` 端点 SHALL 接受 JSON 请求体，包含 `dock_id`（必填）和 `path`（必填）两个字段。`dock_id` 用于确定路径校验的边界。

#### Scenario: 正常创建子目录

 WHEN 客户端发送 `POST /api/fs/mkdir`，body 为 `{"dock_id":"xxx","path":"/data/dock1/new/sub"}`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 200，响应体为 `{"status":"created"}`
 AND 目录 `/data/dock1/new/sub` SHALL 被递归创建

#### Scenario: 目录已存在

 WHEN 客户端发送 `POST /api/fs/mkdir`，body 为 `{"dock_id":"xxx","path":"/data/dock1/existing"}`，路径已存在且为目录
 THEN 响应 SHALL 返回 HTTP 200，响应体为 `{"status":"exists"}`

#### Scenario: 路径已存在但不是目录

 WHEN 客户端发送 `POST /api/fs/mkdir`，body 为 `{"dock_id":"xxx","path":"/data/dock1/file"}`，路径已存在但不是目录
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径已存在但不是目录

#### Scenario: 缺少 dock_id 字段

 WHEN 客户端发送 `POST /api/fs/mkdir`，body 为 `{"path":"/data/dock1/new"}`，未提供 `dock_id`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 dock_id 必填

#### Scenario: 路径越界被拒绝

 WHEN 客户端发送 `POST /api/fs/mkdir`，body 为 `{"dock_id":"xxx","path":"/etc/new_dir"}`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 403，路径不在 dock root_path 子树内

### Requirement: mkdir 端点使用异步文件系统操作

`mkdir` 端点 SHALL 使用 `tokio::fs::create_dir_all` 异步 API 创建目录，避免阻塞异步运行时。

#### Scenario: 异步创建目录

 WHEN mkdir 端点处理请求
 THEN 目录创建 SHALL 使用 `tokio::fs::create_dir_all` 而非 `std::fs::create_dir_all`

```

## openspec/changes/filesystem-path-guard/specs/filesystem-path-validation/spec.md

- Source: openspec/changes/filesystem-path-guard/specs/filesystem-path-validation/spec.md
- Lines: 1-90
- SHA256: fadc1bdb2da89e28d923d5754487ba47f159fd74b446f1891b68158f4c9808b7

[TRUNCATED]

```md
## ADDED Requirements

## Purpose

filesystem 路由路径守卫模块：为 browse、mkdir、validate、canonical 四个端点提供统一的路径边界校验，确保所有文件系统操作限制在指定 dock 的 root_path 子树内，拒绝越界访问。

### Requirement: 路径边界校验函数

系统 SHALL 提供一个路径校验函数，接受 `dock_id` 和 `raw_path` 两个参数，执行以下校验逻辑：

1. 校验 `raw_path` 非空且为绝对路径
2. 根据 `dock_id` 查询 dock 的 `root_path`
3. 将 `raw_path` 规范化（解析 `.` 和 `..` 组件）
4. 对比规范化后的路径与 dock `root_path`，判断是否为 `root_path` 的子路径或自身
5. 若路径不在 `root_path` 子树内，返回校验失败

系统 SHALL 复用 `crates/core/src/paths.rs` 中的 `is_path_descendant` 和 `normalize_path` 函数实现路径校验。`is_path_descendant` SHALL 在比对前去除 Windows `\\?\` 和 `\\?\UNC\` 前缀，并在 Windows 上做大小写不敏感比对。

#### Scenario: 子路径校验通过

 WHEN 调用路径校验函数，`dock_id` 指向 root_path 为 `/data/dock1` 的 dock，`raw_path` 为 `/data/dock1/sub/dir`
 THEN 校验 SHALL 返回成功，规范化路径为 `/data/dock1/sub/dir`

#### Scenario: dock root 自身校验通过

 WHEN 调用路径校验函数，`dock_id` 指向 root_path 为 `/data/dock1` 的 dock，`raw_path` 为 `/data/dock1`
 THEN 校验 SHALL 返回成功，规范化路径为 `/data/dock1`

#### Scenario: 路径遍历攻击被拒绝

 WHEN 调用路径校验函数，`dock_id` 指向 root_path 为 `/data/dock1` 的 dock，`raw_path` 为 `/data/dock1/../../../etc/passwd`
 THEN 校验 SHALL 返回失败，规范化后路径 `/etc/passwd` 不在 `/data/dock1` 子树内

#### Scenario: 绝对路径越界被拒绝

 WHEN 调用路径校验函数，`dock_id` 指向 root_path 为 `/data/dock1` 的 dock，`raw_path` 为 `/etc/passwd`
 THEN 校验 SHALL 返回失败，路径不在 dock root_path 子树内

#### Scenario: 不存在的 dock_id

 WHEN 调用路径校验函数，`dock_id` 为数据库中不存在的 ID
 THEN 校验 SHALL 返回失败，错误信息为 dock 不存在

#### Scenario: 空路径被拒绝

 WHEN 调用路径校验函数，`raw_path` 为空字符串
 THEN 校验 SHALL 返回失败，错误信息为路径不能为空

#### Scenario: 相对路径被拒绝

 WHEN 调用路径校验函数，`raw_path` 为相对路径（如 `sub/dir`，不以 `/` 或盘符开头）
 THEN 校验 SHALL 返回失败，错误信息为路径必须为绝对路径

#### Scenario: Windows 前缀 mismatch 不影响校验

 WHEN 在 Windows 上，dock root_path 为 `C:\data\dock1`（存在，canonicalize 返回 `\\?\C:\data\dock1`），`raw_path` 为 `C:\data\dock1\newdir`（不存在，normalize_path 返回 `C:\data\dock1\newdir`）
 THEN 校验 SHALL 返回成功，因为去除 `\\?\` 前缀后路径匹配

#### Scenario: Windows 大小写不敏感

 WHEN 在 Windows 上，dock root_path 为 `C:\Data\Dock1`，`raw_path` 为 `c:\data\dock1\sub`
 THEN 校验 SHALL 返回成功，因为 Windows 文件系统大小写不敏感

### Requirement: 路径校验失败响应

当路径校验失败时，API 端点 SHALL 返回 `403 Forbidden` 状态码，响应体包含 `error` 和 `category` 字段，但不泄露被拒绝路径是否存在。

#### Scenario: 越界访问返回 403

 WHEN 客户端请求 filesystem 端点，路径校验失败
 THEN 响应 SHALL 返回 HTTP 403，响应体为 `{"error": "Path is outside dock root", "category": "forbidden"}`
 AND 响应 SHALL NOT 在错误信息中包含被拒绝的路径内容

### Requirement: 符号链接逃逸防护

路径校验函数 SHALL 在路径校验时检测符号链接逃逸：如果规范化后的路径通过符号链接指向 dock root_path 之外的路径，校验 SHALL 失败。

#### Scenario: 符号链接逃逸被拒绝

 WHEN dock root_path 为 `/data/dock1`，`/data/dock1/link` 是指向 `/etc` 的符号链接，`raw_path` 为 `/data/dock1/link/passwd`

```

Full source: openspec/changes/filesystem-path-guard/specs/filesystem-path-validation/spec.md

## openspec/changes/filesystem-path-guard/specs/filesystem-system-operations/spec.md

- Source: openspec/changes/filesystem-path-guard/specs/filesystem-system-operations/spec.md
- Lines: 1-106
- SHA256: 6c1be3171a48472eb01757eec14019c7dcc4657bcf9310798ec045fdf319e678

[TRUNCATED]

```md
## ADDED Requirements

## Purpose

filesystem 系统级操作端点：为 dock 创建/编辑场景提供不受 dock 边界约束的文件系统操作能力，包括浏览目录、验证路径状态、获取规范路径、创建目录。供前端 FolderPickerModal 和 SettingsView 在 dock 不存在或 root_path 正在被选择时使用。

### Requirement: system-browse 端点

`GET /api/fs/system-browse` 端点 SHALL 接受 `path`（查询参数，必填），列出该目录下的内容。此端点不进行 dock 路径校验。

#### Scenario: 正常浏览目录

 WHEN 客户端发送 `GET /api/fs/system-browse?path=C:\data`（或 Unix 路径 `/data`）
 THEN 响应 SHALL 返回 HTTP 200，响应体为该目录下的条目列表
 AND 每个条目 SHALL 包含 `name` 和 `is_dir` 字段

#### Scenario: 路径不存在

 WHEN 客户端发送 `GET /api/fs/system-browse?path=/nonexistent`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径不存在或不是目录

#### Scenario: 路径是文件不是目录

 WHEN 客户端发送 `GET /api/fs/system-browse?path=/some/file.txt`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为路径不存在或不是目录

#### Scenario: 缺少 path 参数

 WHEN 客户端发送 `GET /api/fs/system-browse`，未提供 `path`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 path 必填

#### Scenario: 异步读取目录

 WHEN system-browse 端点处理请求
 THEN 目录读取 SHALL 使用 `tokio::fs::read_dir` 而非 `std::fs::read_dir`

### Requirement: system-validate 端点

`POST /api/fs/system-validate` 端点 SHALL 接受 JSON 请求体 `{"path":"xxx"}`，返回路径的验证状态。此端点不进行 dock 路径校验。

#### Scenario: 验证存在的目录

 WHEN 客户端发送 `POST /api/fs/system-validate`，body 为 `{"path":"/data/dock1"}`
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"exists":true,"is_dir":true,"is_readable":true}`

#### Scenario: 验证不存在的路径

 WHEN 客户端发送 `POST /api/fs/system-validate`，body 为 `{"path":"/nonexistent"}`
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"exists":false,"is_dir":false,"is_readable":false}`

#### Scenario: 验证文件路径

 WHEN 客户端发送 `POST /api/fs/system-validate`，body 为 `{"path":"/some/file.txt"}`
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"exists":true,"is_dir":false,"is_readable":true}`

#### Scenario: 异步路径检查

 WHEN system-validate 端点处理请求
 THEN 路径存在性检查 SHALL 使用 `tokio::fs::try_exists` 或等效异步方法
 AND 元数据读取 SHALL 使用 `tokio::fs::metadata`

### Requirement: system-canonical 端点

`GET /api/fs/system-canonical` 端点 SHALL 接受 `path`（查询参数，必填），返回规范路径。此端点不进行 dock 路径校验。

#### Scenario: 正常获取规范路径

 WHEN 客户端发送 `GET /api/fs/system-canonical?path=/data/dock1`
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"path":"<canonical_path>"}`
 AND 在 Windows 上 SHALL 去除 `\\?\` 和 `\\?\UNC\` 前缀

#### Scenario: 路径不存在时回退

 WHEN 客户端发送 `GET /api/fs/system-canonical?path=/data/new/path`，路径不存在
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"path":"<normalized_path>"}`
 AND 规范化 SHALL 使用 `normalize_path` 解析 `.` 和 `..` 组件

#### Scenario: 缺少 path 参数

 WHEN 客户端发送 `GET /api/fs/system-canonical`，未提供 `path`

```

Full source: openspec/changes/filesystem-path-guard/specs/filesystem-system-operations/spec.md

## openspec/changes/filesystem-path-guard/specs/filesystem-validate/spec.md

- Source: openspec/changes/filesystem-path-guard/specs/filesystem-validate/spec.md
- Lines: 1-39
- SHA256: 9e648f5029a6519a8fcf18ab8ffea791e5b24fdd1f84e3d8732eafa27e04cfe2

```md
## ADDED Requirements

## Purpose

filesystem validate 端点：验证指定 dock root_path 子树内某路径的状态（是否存在、是否为目录、是否可读），要求传入 dock_id 进行路径边界校验，拒绝越界探测。

### Requirement: validate 端点接受 dock_id 参数

`POST /api/fs/validate` 端点 SHALL 接受 JSON 请求体，包含 `dock_id`（必填）和 `path`（必填）两个字段。`dock_id` 用于确定路径校验的边界。

#### Scenario: 正常验证存在的目录

 WHEN 客户端发送 `POST /api/fs/validate`，body 为 `{"dock_id":"xxx","path":"/data/dock1/sub"}`，dock xxx 的 root_path 为 `/data/dock1`，路径存在且为目录
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"exists":true,"is_dir":true,"is_readable":true}`

#### Scenario: 验证不存在的子路径

 WHEN 客户端发送 `POST /api/fs/validate`，body 为 `{"dock_id":"xxx","path":"/data/dock1/nonexistent"}`，路径在 dock 子树内但不存在
 THEN 响应 SHALL 返回 HTTP 200，响应体包含 `{"exists":false,"is_dir":false,"is_readable":false}`

#### Scenario: 缺少 dock_id 字段

 WHEN 客户端发送 `POST /api/fs/validate`，body 为 `{"path":"/data/dock1/sub"}`，未提供 `dock_id`
 THEN 响应 SHALL 返回 HTTP 400，错误信息为 dock_id 必填

#### Scenario: 路径越界被拒绝

 WHEN 客户端发送 `POST /api/fs/validate`，body 为 `{"dock_id":"xxx","path":"/etc/passwd"}`，dock xxx 的 root_path 为 `/data/dock1`
 THEN 响应 SHALL 返回 HTTP 403，路径不在 dock root_path 子树内

### Requirement: validate 端点使用异步文件系统操作

`validate` 端点 SHALL 使用 `tokio::fs` 异步 API 检查路径状态，避免阻塞异步运行时。

#### Scenario: 异步路径检查

 WHEN validate 端点处理请求
 THEN 路径存在性检查 SHALL 使用 `tokio::fs::try_exists` 或等效异步方法
 AND 元数据读取 SHALL 使用 `tokio::fs::metadata` 而非 `std::fs::metadata`

```
