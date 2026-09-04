## 0. 前置修改

- [x] 0.1 在 `crates/server/src/routes/error.rs` 的 `ApiError` 枚举中新增 `Forbidden(String)` 变体，实现 `IntoResponse` 映射到 HTTP 403，`category` 字段为 `"forbidden"`。验证：`cargo check` 编译通过
- [x] 0.2 在 `crates/core/src/paths.rs` 中新增 `strip_verbatim_prefix` 函数（去除 Windows `\\?\` 和 `\\?\UNC\` 前缀），修改 `is_path_descendant` 在比对前调用该函数。验证：`cargo test --package repoharbor-core paths` 通过
- [x] 0.3 在 `crates/core/src/paths.rs` 中新增 `normalize_for_comparison` 函数（Windows 上小写化路径），修改 `is_path_descendant` 在 `strip_verbatim_prefix` 后调用该函数。验证：`cargo test --package repoharbor-core paths` 通过
- [x] 0.4 将 `crates/core/src/paths.rs` 中的 `normalize_path` 改为 `pub fn`。验证：`cargo check` 编译通过
- [x] 0.5 在 `crates/core/src/paths.rs` 中新增测试：Windows `\\?\` 前缀 mismatch 场景、大小写不敏感场景、UNC 路径场景。验证：`cargo test --package repoharbor-core paths` 通过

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
