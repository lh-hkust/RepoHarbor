---
comet_change: filesystem-path-guard
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-05-filesystem-path-guard
status: final
---

# filesystem-path-guard 深度技术设计

## 1. 概述

### 1.1 问题

当前 `crates/server/src/routes/filesystem.rs` 的 4 个端点（`browse`、`validate`、`mkdir`、`canonical`）直接接受任意路径，无边界校验。攻击者可浏览、创建、规范化 dock 根路径之外的任意目录。

### 1.2 目标

- dock 上下文端点强制路径边界校验（子树约束）
- 新增系统级端点供 folder picker 在 dock 创建前使用
- 修复 `is_path_descendant` 的 Windows `\\?\` 前缀和大小写不敏感问题
- 所有文件系统操作切换为异步（`tokio::fs` 或 `spawn_blocking`）

### 1.3 非目标

- 不添加用户认证/授权机制
- 不修改同步引擎内部路径校验逻辑
- 不增强 FolderPickerModal UX（无障碍、面包屑等另行处理）

## 2. 核心路径校验函数

### 2.1 `strip_verbatim_prefix`

**位置**: `crates/core/src/paths.rs`

去除 Windows `canonicalize` 返回的 `\\?\` 和 `\\?\UNC\` 前缀，使路径比对一致。

```rust
#[cfg(windows)]
fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{}", rest))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path.to_path_buf()
    }
}

#[cfg(not(windows))]
fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    path.to_path_buf()
}
```

**测试用例**:
- `\\?\C:\Data` → `C:\Data`
- `\\?\UNC\server\share` → `\\server\share`
- `C:\Data`（无前缀） → `C:\Data`（不变）
- Unix 路径不变

### 2.2 `normalize_for_comparison`

**位置**: `crates/core/src/paths.rs`

Windows 上路径大小写不敏感，但 `Path::starts_with` 大小写敏感。此函数在 Windows 上将路径小写化以用于比对。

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

**注意**: 使用 `to_lowercase()`（Unicode 小写化）而非 `to_ascii_lowercase()`，因为 Windows 文件系统使用 Unicode 文件名。

### 2.3 修改后的 `is_path_descendant`

**位置**: `crates/core/src/paths.rs:206-210`（修改）

```rust
pub fn is_path_descendant(child: &Path, parent: &Path) -> bool {
    let child = std::fs::canonicalize(child).unwrap_or_else(|_| normalize_path(child));
    let parent = std::fs::canonicalize(parent).unwrap_or_else(|_| normalize_path(parent));
    let child = strip_verbatim_prefix(&child);
    let parent = strip_verbatim_prefix(&parent);
    let child = normalize_for_comparison(&child);
    let parent = normalize_for_comparison(&parent);
    child.starts_with(&parent)
}
```

**变更点**:
1. 新增 `strip_verbatim_prefix` 调用（解决 Windows 前缀 mismatch）
2. 新增 `normalize_for_comparison` 调用（解决 Windows 大小写不敏感）
3. `normalize_path` 改为 `pub`（供 `system-canonical` 端点回退使用）

### 2.4 `validate_path`（新增）

**位置**: `crates/server/src/routes/filesystem.rs`（新增函数）

**新增 imports**（`filesystem.rs` 顶部）:
```rust
use repoharbor_core::paths::{is_path_descendant, normalize_path};
use repoharbor_core::repository::DockRepository;
```

dock 上下文端点的路径校验入口。校验路径非空、为绝对路径、在 dock root 子树内。

```rust
async fn validate_path(
    state: &AppState,
    dock_id: &str,
    raw_path: &str,
) -> Result<PathBuf, ApiError> {
    // 1. 非空校验
    if raw_path.is_empty() {
        return Err(ApiError::BadRequest("Path cannot be empty".into()));
    }

    // 2. 绝对路径校验（拒绝相对路径，防止 cwd 逃逸）
    let path = std::path::Path::new(raw_path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }

    // 3. 查询 dock 获取 root_path
    let dock = DockRepository::get(&*state.dock_repo, dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", dock_id)))?;

    // 4. 路径边界校验 + 获取 canonical 路径（spawn_blocking 避免阻塞 async 运行时）
    let dock_root = dock.root_path.clone();
    let raw_path_owned = raw_path.to_string();
    let validated_path = tokio::task::spawn_blocking(move || {
        let child = std::path::Path::new(&raw_path_owned);
        let parent = std::path::Path::new(&dock_root);
        if !is_path_descendant(child, parent) {
            return None;
        }
        // 返回 canonical/normalized 路径，避免 TOCTOU
        Some(
            std::fs::canonicalize(child).unwrap_or_else(|_| normalize_path(child)),
        )
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Path validation task failed: {}", e)))?
    .ok_or_else(|| ApiError::Forbidden("Path is outside dock root".into()))?;

    Ok(validated_path)
}
```

**设计要点**:
- 返回 `PathBuf` 而非 `bool`，handler 必须使用返回值而非原始 `raw_path`，缓解 TOCTOU
- `spawn_blocking` 包装 `is_path_descendant`（内部调用阻塞 `std::fs::canonicalize`）
- dock 查询使用已有的 `DockRepository::get` trait 方法
- 路径不存在时 `canonicalize` 失败，回退到 `normalize_path`，仍可校验边界（因为 dock root 存在时 canonicalize 成功，child 用 normalize_path 回退，`strip_verbatim_prefix` 统一前缀后比对）

## 3. 修改的端点（dock 上下文）

### 3.1 `browse` — `GET /api/fs/browse?path=xxx&dock_id=xxx`

**变更**: `BrowseQuery` 新增 `dock_id` 字段；handler 先调用 `validate_path`，再使用返回路径执行异步目录读取。

```rust
#[derive(Deserialize)]
pub struct BrowseQuery {
    pub path: String,
    pub dock_id: String,
}

pub async fn browse(
    State(state): State<Arc<AppState>>,
    Query(q): Query<BrowseQuery>,
) -> Result<Json<Vec<DirEntry>>, ApiError> {
    let validated_path = validate_path(&state, &q.dock_id, &q.path).await?;

    let entries = tokio::task::spawn_blocking(move || {
        let mut entries = Vec::new();
        if !validated_path.exists() || !validated_path.is_dir() {
            return Err(ApiError::BadRequest(
                "Path does not exist or is not a directory".into(),
            ));
        }
        for entry in std::fs::read_dir(&validated_path)
            .map_err(|e| ApiError::BadRequest(e.to_string()))?
        {
            let entry = entry.map_err(|e| ApiError::BadRequest(e.to_string()))?;
            entries.push(DirEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                is_dir: entry.file_type().map(|t| t.is_dir()).unwrap_or(false),
            });
        }
        entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(entries)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Browse task failed: {}", e)))??;

    Ok(Json(entries))
}
```

### 3.2 `validate` — `POST /api/fs/validate`

**变更**: `ValidateBody` 新增 `dock_id` 字段；handler 先调用 `validate_path`。

```rust
#[derive(Deserialize)]
pub struct ValidateBody {
    pub path: String,
    pub dock_id: String,
}

pub async fn validate(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ValidateBody>,
) -> Result<Json<ValidateResponse>, ApiError> {
    let validated_path = validate_path(&state, &body.dock_id, &body.path).await?;

    let (exists, is_dir, is_readable) = tokio::task::spawn_blocking(move || {
        let exists = validated_path.exists();
        let is_dir = exists && validated_path.is_dir();
        let is_readable = exists && std::fs::metadata(&validated_path).is_ok();
        (exists, is_dir, is_readable)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Validate task failed: {}", e)))?;

    Ok(Json(ValidateResponse { exists, is_dir, is_readable }))
}
```

### 3.3 `mkdir` — `POST /api/fs/mkdir`

**变更**: `MkdirBody` 新增 `dock_id` 字段；handler 先调用 `validate_path`。

```rust
#[derive(Deserialize)]
pub struct MkdirBody {
    pub path: String,
    pub dock_id: String,
}

pub async fn mkdir(
    State(state): State<Arc<AppState>>,
    Json(body): Json<MkdirBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let validated_path = validate_path(&state, &body.dock_id, &body.path).await?;

    let result = tokio::task::spawn_blocking(move || {
        if validated_path.exists() {
            if validated_path.is_dir() {
                return Ok(serde_json::json!({"status": "exists"}));
            }
            return Err(ApiError::BadRequest(
                "Path exists but is not a directory".into(),
            ));
        }
        std::fs::create_dir_all(&validated_path)
            .map_err(|e| ApiError::BadRequest(format!("Failed to create directory: {}", e)))?;
        Ok(serde_json::json!({"status": "created"}))
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Mkdir task failed: {}", e)))??;

    Ok(Json(result))
}
```

### 3.4 `canonical` — `GET /api/fs/canonical?path=xxx&dock_id=xxx`

**变更**: `CanonicalQuery` 新增 `dock_id` 字段；handler 先调用 `validate_path`。

```rust
#[derive(Deserialize)]
pub struct CanonicalQuery {
    pub path: String,
    pub dock_id: String,
}

pub async fn canonical(
    State(state): State<Arc<AppState>>,
    Query(q): Query<CanonicalQuery>,
) -> Result<Json<CanonicalResponse>, ApiError> {
    let validated_path = validate_path(&state, &q.dock_id, &q.path).await?;

    let path_str = tokio::task::spawn_blocking(move || {
        if !validated_path.exists() {
            return Err(ApiError::BadRequest("Path does not exist".into()));
        }
        let canonical = std::fs::canonicalize(&validated_path)
            .map_err(|e| ApiError::BadRequest(e.to_string()))?;
        let mut s = canonical.to_string_lossy().to_string();
        #[cfg(windows)]
        {
            if s.starts_with(r"\\?\") {
                s = s[4..].to_string();
            }
        }
        Ok(s)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Canonical task failed: {}", e)))??;

    Ok(Json(CanonicalResponse { path: path_str }))
}
```

## 4. 新增系统级端点

### 4.1 `system_browse` — `GET /api/fs/system-browse?path=xxx`

无 dock_id，无路径边界校验。供 FolderPickerModal 在 dock 创建前使用。

```rust
pub async fn system_browse(
    Query(q): Query<SystemBrowseQuery>,
) -> Result<Json<Vec<DirEntry>>, ApiError> {
    let path = std::path::Path::new(&q.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let entries = tokio::task::spawn_blocking(move || {
        if !path.exists() || !path.is_dir() {
            return Err(ApiError::BadRequest(
                "Path does not exist or is not a directory".into(),
            ));
        }
        let mut entries = Vec::new();
        for entry in std::fs::read_dir(path).map_err(|e| ApiError::BadRequest(e.to_string()))? {
            let entry = entry.map_err(|e| ApiError::BadRequest(e.to_string()))?;
            entries.push(DirEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                is_dir: entry.file_type().map(|t| t.is_dir()).unwrap_or(false),
            });
        }
        entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(entries)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System browse task failed: {}", e)))??;

    Ok(Json(entries))
}
```

### 4.2 `system_validate` — `POST /api/fs/system-validate`

保留 `exists`/`is_dir`/`is_readable` 三字段语义，供 SettingsView 区分"路径不存在"、"路径是文件"、"路径是空目录"、"路径有内容"四种状态。

```rust
pub async fn system_validate(
    Json(body): Json<SystemValidateBody>,
) -> Result<Json<ValidateResponse>, ApiError> {
    let path = std::path::Path::new(&body.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let (exists, is_dir, is_readable) = tokio::task::spawn_blocking(move || {
        let exists = path.exists();
        let is_dir = exists && path.is_dir();
        let is_readable = exists && std::fs::metadata(path).is_ok();
        (exists, is_dir, is_readable)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System validate task failed: {}", e)))?;

    Ok(Json(ValidateResponse { exists, is_dir, is_readable }))
}
```

### 4.3 `system_mkdir` — `POST /api/fs/system-mkdir`

```rust
pub async fn system_mkdir(
    Json(body): Json<SystemMkdirBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let path = std::path::Path::new(&body.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let result = tokio::task::spawn_blocking(move || {
        if path.exists() {
            if path.is_dir() {
                return Ok(serde_json::json!({"status": "exists"}));
            }
            return Err(ApiError::BadRequest(
                "Path exists but is not a directory".into(),
            ));
        }
        std::fs::create_dir_all(path)
            .map_err(|e| ApiError::BadRequest(format!("Failed to create directory: {}", e)))?;
        Ok(serde_json::json!({"status": "created"}))
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System mkdir task failed: {}", e)))??;

    Ok(Json(result))
}
```

### 4.4 `system_canonical` — `GET /api/fs/system-canonical?path=xxx`

与 `canonical` 的区别：路径不存在时回退到 `normalize_path` 而非返回 400（FolderPickerModal 需要规范化不存在路径）。

```rust
pub async fn system_canonical(
    Query(q): Query<SystemCanonicalQuery>,
) -> Result<Json<CanonicalResponse>, ApiError> {
    let path = std::path::Path::new(&q.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let path_str = tokio::task::spawn_blocking(move || {
        let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| normalize_path(path));
        let mut s = canonical.to_string_lossy().to_string();
        #[cfg(windows)]
        {
            if s.starts_with(r"\\?\") {
                s = s[4..].to_string();
            }
        }
        s
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System canonical task failed: {}", e)))?;

    Ok(Json(CanonicalResponse { path: path_str }))
}
```

### 4.5 路由注册

在 `crates/server/src/routes/mod.rs` 的 `create_router` 中新增 4 条路由：

```rust
.route("/api/fs/system-browse", get(filesystem::system_browse))
.route("/api/fs/system-validate", post(filesystem::system_validate))
.route("/api/fs/system-mkdir", post(filesystem::system_mkdir))
.route("/api/fs/system-canonical", get(filesystem::system_canonical))
```

## 5. 错误处理

### 5.1 新增 `ApiError::Forbidden`

在 `crates/server/src/routes/error.rs` 的 `ApiError` 枚举中新增：

```rust
pub enum ApiError {
    Db(DbError),
    Sync(SyncError),
    BadRequest(String),
    NotFound(String),
    Forbidden(String),    // ← 新增
    Conflict(String),
    Internal(String),
}
```

`IntoResponse` 实现中新增匹配：

```rust
ApiError::Forbidden(m) => (StatusCode::FORBIDDEN, m, "forbidden".into()),
```

**响应格式**:

```json
HTTP 403
{"error": "Path is outside dock root", "category": "forbidden"}
```

## 6. 前端适配

### 6.1 API 客户端 (`frontend/src/api.ts`)

修改 4 个现有函数，追加 `dockId` 参数；新增 4 个系统级函数。

```typescript
// 修改：追加 dockId 参数
browse: (path: string, dockId: string) =>
    req<DirEntry[]>(`/fs/browse?path=${encodeURIComponent(path)}&dock_id=${encodeURIComponent(dockId)}`),

validate: (path: string, dockId: string) =>
    req<ValidateResponse>('/fs/validate', { method: 'POST', body: JSON.stringify({ path, dock_id: dockId }) }),

mkdir: (path: string, dockId: string) =>
    req<{ status: string }>('/fs/mkdir', { method: 'POST', body: JSON.stringify({ path, dock_id: dockId }) }),

canonicalize: (path: string, dockId: string) =>
    req<{ path: string }>(`/fs/canonical?path=${encodeURIComponent(path)}&dock_id=${encodeURIComponent(dockId)}`),

// 新增：系统级函数（无 dockId）
systemBrowse: (path: string) =>
    req<DirEntry[]>(`/fs/system-browse?path=${encodeURIComponent(path)}`),

systemValidate: (path: string) =>
    req<ValidateResponse>('/fs/system-validate', { method: 'POST', body: JSON.stringify({ path }) }),

systemMkdir: (path: string) =>
    req<{ status: string }>('/fs/system-mkdir', { method: 'POST', body: JSON.stringify({ path }) }),

systemCanonical: (path: string) =>
    req<{ path: string }>(`/fs/system-canonical?path=${encodeURIComponent(path)}`),
```

### 6.2 FolderPickerModal (`frontend/src/components/FolderPickerModal.tsx`)

**替换调用**:
- `api.browse(path)` → `api.systemBrowse(path)`
- `api.canonicalize(path)` → `api.systemCanonical(path)`
- `api.mkdir(path)` → `api.systemMkdir(path)`

**无其他变更**：FolderPickerModal 在 dock 创建前使用，无 dock_id 可传，系统级端点正好适用。

### 6.3 SettingsView (`frontend/src/components/SettingsView.tsx`)

**dock 创建/编辑路径验证** (40-68 行):
- `api.validate(dockPath)` → `api.systemValidate(dockPath)`
- `api.browse(dockPath)` → `api.systemBrowse(dockPath)`
- `api.browse(driveMatch[1] + '\\')` → `api.systemBrowse(driveMatch[1] + '\\')`

**无其他变更**：SettingsView 在 dock 创建前验证路径，无 dock_id，使用系统级端点。

### 6.4 其他调用方

需排查是否有其他组件调用 `api.browse`/`api.validate`/`api.mkdir`/`api.canonicalize`，如有则需追加 `dockId` 参数。

## 7. 测试策略

### 7.1 单元测试 (`crates/core/src/paths.rs`)

| 测试 | 平台 | 内容 |
|------|------|------|
| `test_strip_verbatim_prefix_regular` | Windows | `\\?\C:\Data` → `C:\Data` |
| `test_strip_verbatim_prefix_unc` | Windows | `\\?\UNC\server\share` → `\\server\share` |
| `test_strip_verbatim_prefix_no_prefix` | Windows | `C:\Data` → `C:\Data` |
| `test_normalize_for_comparison_windows` | Windows | `C:\Data` → `c:\data` |
| `test_is_path_descendant_prefix_mismatch` | Windows | parent 存在（canonical `\\?\C:\dock`），child 不存在（normalize `C:\dock\sub`）→ true |
| `test_is_path_descendant_case_insensitive` | Windows | `C:\Dock\Sub` vs `c:\dock` → true |
| `test_is_path_descendant_empty_path` | All | 空路径 → false |
| `test_is_path_descendant_relative_path` | All | `../outside` vs `/dock` → false |
| `test_is_path_descendant_nonexistent_parent` | All | parent 不存在 → false |

### 7.2 API 集成测试 (`crates/server/tests/`)

| 测试 | 内容 |
|------|------|
| `test_browse_within_dock` | dock 内路径 → 200 + 目录列表 |
| `test_browse_outside_dock` | dock 外路径 → 403 |
| `test_browse_missing_dock_id` | 无 dock_id → 400 |
| `test_browse_nonexistent_dock` | 不存在的 dock_id → 404 |
| `test_browse_empty_path` | 空路径 → 400 |
| `test_browse_relative_path` | 相对路径 → 400 |
| `test_mkdir_within_dock` | dock 内创建目录 → 200 |
| `test_mkdir_outside_dock` | dock 外创建目录 → 403 |
| `test_validate_within_dock` | dock 内验证 → 200 |
| `test_validate_outside_dock` | dock 外验证 → 403 |
| `test_canonical_within_dock` | dock 内规范化 → 200 |
| `test_canonical_outside_dock` | dock 外规范化 → 403 |
| `test_system_browse_any_path` | 任意路径 → 200 |
| `test_system_browse_relative_path` | 相对路径 → 400 |
| `test_system_validate_any_path` | 任意路径 → 200 |
| `test_system_canonical_nonexistent` | 不存在路径 → 200 + normalize_path |
| `test_system_mkdir_any_path` | 任意路径 → 200 |

### 7.3 浏览器集成测试

| 测试 | 内容 |
|------|------|
| FolderPickerModal 浏览 | 打开 modal → 浏览目录 → 选择路径 |
| FolderPickerModal 创建 | 输入不存在路径 → 创建目录 → 选择 |
| SettingsView dock 创建 | 输入 dock path → 验证 → 创建 dock |
| SettingsView dock 编辑 | 编辑 dock path → 验证 → 保存 |
| 路径越界错误提示 | dock 内操作越界 → 403 错误提示 |

## 8. 实现顺序

```
Section 0: 前置修改
  0.1  ApiError::Forbidden          ← 独立，无依赖
  0.2  strip_verbatim_prefix         ← 独立，无依赖
  0.3  normalize_for_comparison      ← 独立，无依赖
  0.4  pub normalize_path            ← 独立，无依赖
  0.5  Windows 单元测试               ← 依赖 0.2, 0.3
  ↓
Section 1: 路径校验函数
  1.1  validate_path                 ← 依赖 0.1, 0.2, 0.3, 0.4
  ↓
Section 2: 修改 4 个端点
  2.1  browse + dock_id              ← 依赖 1.1
  2.2  validate + dock_id            ← 依赖 1.1
  2.3  mkdir + dock_id                ← 依赖 1.1
  2.4  canonical + dock_id            ← 依赖 1.1
  ↓
Section 3: 新增 4 个系统级端点
  3.1  system_browse                 ← 独立（无 dock 依赖）
  3.2  system_validate                ← 独立
  3.3  system_mkdir                   ← 独立
  3.4  system_canonical               ← 依赖 0.4 (pub normalize_path)
  ↓
Section 4: 注册路由
  4.1  mod.rs 新增 4 条路由            ← 依赖 Section 3
  ↓
Section 5: 前端 API 客户端
  5.1  修改 4 个函数                   ← 独立于后端
  5.2  新增 4 个系统级函数              ← 独立于后端
  ↓
Section 6: 前端组件适配
  6.1  FolderPickerModal              ← 依赖 5.2
  6.2  SettingsView                   ← 依赖 5.2
  ↓
Section 7: 集成测试
  7.1  API 集成测试                    ← 依赖 Section 2, 3, 4
  7.2  浏览器集成测试                   ← 依赖 Section 5, 6
  ↓
Section 8: 构建与验证
  8.1  cargo build                     ← 依赖所有
  8.2  cargo test                      ← 依赖所有
  8.3  前端构建                         ← 依赖 Section 5, 6
```

## 9. 风险与缓解

| 风险 | 严重度 | 缓解 |
|------|--------|------|
| 系统级端点暴露任意路径浏览 | 中 | 当前无认证层可接受；未来添加认证后限制系统级端点权限 |
| Breaking Change: `dock_id` 新增必填 | 低 | 前端同步更新，无第三方消费者 |
| Windows `\\?\` 前缀导致比对失败 | 高 | `strip_verbatim_prefix` 统一去除前缀 |
| Windows 大小写不敏感误判 | 高 | `normalize_for_comparison` 小写化比对 |
| TOCTOU 竞态 | 中 | handler 使用 `validate_path` 返回的 canonical 路径 |
| Windows junction points 逃逸 | 低 | `canonicalize` 解析 junction，`is_path_descendant` 能检测 |
| `canonicalize` 路径不存在时失败 | 中 | `system-canonical` 回退到 `normalize_path`；dock 上下文端点由 `is_path_descendant` 内部回退处理 |
| `spawn_blocking` 任务 panic | 低 | `map_err` 转换 `JoinError` 为 `ApiError::Internal` |
