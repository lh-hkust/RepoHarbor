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

**选择**: 在 `is_path_descendant` 的 `strip_verbatim_prefix` 之后，于 Windows 平台上对路径做小写化处理后再比对。

**问题**: Windows 文件系统大小写不敏感（`C:\Data` == `C:\data`），但 Rust `Path::starts_with` 做大小写敏感比对。当 `canonicalize` 成功时返回真实大小写，但 `normalize_path` 回退时保留用户输入的大小写，可能导致误判。

**修复方案**:
```rust
#[cfg(windows)]
fn normalize_for_comparison(path: &Path) -> PathBuf {
    PathBuf::from(path.to_string_lossy().to_lowercase())
}
#[cfg(not(windows))]
fn normalize_for_comparison(path: &Path) -> PathBuf {
    path.to_path_buf()
}
```

### Decision 5: 异步路径校验

**选择**: `validate_path` 函数内部使用 `tokio::task::spawn_blocking` 包装 `is_path_descendant` 调用，避免阻塞异步运行时。

**问题**: `is_path_descendant` 调用 `std::fs::canonicalize`（阻塞 I/O）。在异步 handler 中直接调用会阻塞 tokio worker 线程。

**备选方案**:
- A) 创建 `is_path_descendant_async` 使用 `tokio::fs::canonicalize` —— 更地道但需要重复实现逻辑
- B) `spawn_blocking` 包装 —— 复用现有函数，改动最小

选择 B，因为 `is_path_descendant` 已有测试覆盖，不需要重新测试异步版本。

### Decision 6: 系统级端点不校验路径边界

**选择**: 4 个系统级端点不进行 dock 路径校验，保持与当前行为一致。

**理由**: 系统级端点供 folder picker 在 dock 创建/编辑时使用，此时 dock 可能不存在或 root_path 正在被选择。

**风险**: 系统级端点仍可被直接调用浏览任意路径。在当前无认证的系统中可接受。

### Decision 7: 新增 `ApiError::Forbidden` 变体

**选择**: 在 `crates/server/src/routes/error.rs` 的 `ApiError` 枚举中新增 `Forbidden(String)` 变体，映射到 HTTP 403，`category` 字段为 `"forbidden"`。

**理由**: 当前 `ApiError` 仅有 `Db`、`Sync`、`BadRequest`、`NotFound`、`Conflict`、`Internal`，无 403 变体。specs 要求路径越界返回 403。

### Decision 8: 前端 API 客户端适配

**选择**: 修改 `frontend/src/api.ts`：
- `browse(path, dockId)` —— 追加 `dock_id` 查询参数
- `validate(path, dockId)` —— body 追加 `dock_id` 字段
- `mkdir(path, dockId)` —— body 追加 `dock_id` 字段
- `canonicalize(path, dockId)` —— 追加 `dock_id` 查询参数
- 新增 `systemBrowse(path)` —— 调用 `/api/fs/system-browse`
- 新增 `systemCanonical(path)` —— 调用 `/api/fs/system-canonical`
- 新增 `systemMkdir(path)` —— 调用 `/api/fs/system-mkdir`
- 新增 `systemValidate(path)` —— 调用 `/api/fs/system-validate`

**前端组件适配**:
- `FolderPickerModal.tsx` —— 改用 `systemBrowse`、`systemCanonical`、`systemMkdir`
- `SettingsView.tsx` —— dock 创建/编辑时改用 `systemValidate` + `systemBrowse`（1:1 替代 `validate` + `browse`）
- `SetupWizard.tsx` —— 通过 FolderPickerModal 间接受益，无需直接修改

## Risks / Trade-offs

- **[系统级端点暴露]** → 系统级端点无路径校验，可被直接调用。在当前无认证系统中可接受；未来添加认证后应限制系统级端点权限。
- **[Breaking Change]** → 4 个端点新增必填 `dock_id` 参数，任何未更新的客户端将收到 400 错误。前端同步更新，无第三方消费者。
- **[Windows `\\?\` 前缀]** → `canonicalize` 在 Windows 上返回 `\\?\` 前缀路径。通过 `strip_verbatim_prefix` 统一去除，同时处理 `\\?\UNC\` 前缀。
- **[TOCTOU 竞态]** → `validate_path` 校验路径后，handler 执行文件操作前，可能有符号链接被创建指向 dock 外。通过要求 handler 使用 `validate_path` 返回的 canonical 路径（而非原始 `raw_path`）来缓解。在当前本地可信用户场景下可接受。
- **[Windows junction points]** → Windows junction points（不需要管理员权限）可指向 dock 外。`canonicalize` 解析 junction points，因此 `is_path_descendant` 能正确检测 junction 逃逸。与符号链接处理一致。
- **[路径不存在时 canonicalize 失败]** → `canonicalize` 要求路径存在。`canonical` 端点对不存在路径返回 400，`system-canonical` 端点回退到 `normalize_path`。
