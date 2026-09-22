---
change: settings-batch4
design-doc: openspec/changes/settings-batch4/design.md
base-ref: 2f04a546f05c27e7e1a8ed4b525a2a934e32f93a
---

# settings-batch4 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

<!-- comet-task-authority: openspec/changes/settings-batch4/tasks.md -->

**Goal:** 系统性修复设置模块审计发现的91个未修复问题，涵盖后端事务安全、前端视觉一致性和配置导入导出增强

**Architecture:** 后端使用 SeaORM 事务 API + SettingsRepository trait 重构；前端使用 CSS 变量 + MUI v6 createTheme() + @dnd-kit 拖拽；新增 toml crate 支持 TOML 导出

**Tech Stack:** Rust (SeaORM, axum, tokio), React 18 + MUI v6 (@mui/material ^6.5.0), @dnd-kit/sortable + @dnd-kit/core, toml 0.8

## Global Constraints

- Rust: `cargo fmt --check && cargo clippy -- -D warnings` (enforced by pre-commit hook)
- Frontend: `cd frontend && npm run build` + `npm test`
- Tests: `cargo test` (597+ tests must pass)
- Commit format: `<type>(<scope>): <subject>` (English, imperative, lowercase, max 72 chars)
- MUI version: v6 (`@mui/material: ^6.5.0`), NOT v5
- Spacing: current theme spacing=4, plan changes to 8 with scoped overrides
- CSS variables for dynamic colors, NOT createTheme() only
- from_map() currently returns `Result<Self, SyncException>` (already changed), but 11 call sites still use `unwrap_or_default()` — need to propagate errors with `?`

## Codebase Reference

| Module | Path | Key Types |
|--------|------|------------|
| Settings model | `crates/core/src/models.rs:274-321` | `Settings` struct, `from_map()` at :343 |
| Config model | `crates/core/src/config.rs:24-92` | `ConfigSettings` struct (missing 6 fields) |
| config_to_settings | `crates/core/src/config.rs:430` | Maps Config → Settings (16 fields hardcoded None) |
| Repository trait | `crates/core/src/repository.rs:163-169` | `SettingsRepository` trait (needs `batch_set`) |
| Config repo impl | `crates/core/src/db/repository/config.rs` | `do_import()`, `import_config()`, `export_config()` |
| Settings repo impl | `crates/core/src/db/repository/settings.rs` | `get`, `set`, `get_all`, `factory_reset` |
| Settings routes | `crates/server/src/routes/settings.rs` | `PUT /api/settings` handler |
| Config routes | `crates/server/src/routes/config.rs` | `import_config`, `export_config` handlers |
| Error types | `crates/core/src/error.rs:149` | `SyncException` enum |
| Config error | `crates/core/src/config.rs:181` | `ConfigError` enum |
| Platform | `crates/core/src/platform/mod.rs` | auto_start registry/plist logic |
| Server state | `crates/server/src/state.rs` | `AppState`, `Arc<RwLock<Settings>>` |
| Server main | `crates/server/src/main.rs` | startup, migration, settings load |
| Frontend settings | `frontend/src/components/SettingsView.tsx` | Main settings UI component |
| Frontend context | `frontend/src/context/ConfigContext.tsx` | Settings state, `!important` declarations |
| Frontend i18n | `frontend/src/i18n.ts` | Translation keys |
| Frontend tests | `frontend/src/__tests__/SettingsView.test.tsx` | Existing tests |
| Error boundary | `frontend/src/components/ErrorBoundary.tsx` | Existing component |
| Empty state | `frontend/src/components/shared/EmptyState.tsx` | Existing component |
| Root Cargo.toml | `Cargo.toml` | Workspace deps |
| Frontend pkg | `frontend/package.json` | Frontend deps |

### from_map() Call Sites (11 total)

| # | File | Line | Current Pattern |
|---|------|------|-----------------|
| 1 | `crates/server/src/routes/config.rs` | :77 | `map_err(...)? ` (already correct) |
| 2 | `crates/server/src/routes/settings.rs` | :65 | `unwrap_or_else(\|e\| ...)` |
| 3 | `crates/server/src/routes/settings.rs` | :516 | `unwrap_or_else(\|e\| ...)` |
| 4 | `crates/server/src/state.rs` | :149 | `unwrap_or_default()` |
| 5 | `crates/server/src/state.rs` | :261 | `unwrap_or_default()` |
| 6 | `crates/server/src/state.rs` | :422 | `unwrap_or_default()` |
| 7 | `crates/server/src/state.rs` | :430 | `unwrap_or_default()` |
| 8 | `crates/server/src/state.rs` | :438 | `unwrap_or_default()` |
| 9 | `crates/server/src/main.rs` | :576 | `unwrap_or_default()` |
| 10 | `crates/server/src/main.rs` | :585 | `unwrap_or_default()` |
| 11 | `crates/server/src/main.rs` | :593 | `unwrap_or_default()` |
| — | `crates/core/src/task_manager.rs` | :2230-2323 | 9 test-only call sites |

---

## Batch 1: Backend Core (Tasks 1.1-1.12, 1.16-1.20) — 17 tasks

> **Risk profile:** High risk: 1.1, 1.3, 1.6, 1.20 | Medium: 1.4, 1.5, 1.7, 1.8, 1.9, 1.10, 1.16-1.19 | Low: 1.2, 1.11, 1.12
>
> **Design decisions:** D4 (batch_set), D5 (auto_start), D6 (db_path), D7 (from_map), D13 (incremental import), D14 (import transaction), D16 (config_to_settings), D17 (TOCTOU)

---

### Task 1.1: 在 SettingsRepository trait 中新增 batch_set(items: &[(String, String)]) 方法，使用 SQLite 事务包裹批量写入
<!-- comet-task-ref:e6c3050a-8d9a-4cd1-bfad-d212c066817c -->

**Files:**
- Modify: `crates/core/src/repository.rs` (SettingsRepository trait, line 163)
- Modify: `crates/core/src/db/repository/settings.rs` (implementation)
- Test: `crates/core/src/db/repository/settings.rs` (inline test module)

**Dependencies:** None (first task)

**Constraints (D4):**
- 使用 SeaORM 事务 API: `db.transaction::<_, _, _>(|txn| { ... }).await`
- 空 items 向量: 直接返回 `Ok(())`，不启动事务
- 单项失败: 收集失败项的索引和错误信息，继续处理剩余项，返回聚合错误
- Panic 安全: SeaORM 事务在 panic 时自动回滚（Drop impl）
- 事务隔离级别: 默认（Read Committed）

**Verification:** `cargo test batch_set`

- [ ] RED: Write failing test — `batch_set_with_multiple_items_persists_all` — insert 3 items, verify all stored
- [ ] RED: Write failing test — `batch_set_rolls_back_on_failure` — inject failure on 2nd item, verify 1st item NOT persisted
- [ ] RED: Write failing test — `batch_set_empty_returns_ok` — empty slice returns `Ok(())` without starting transaction
- [ ] Run tests to verify they fail (no `batch_set` method exists yet)
- [ ] GREEN: Add `batch_set` to `SettingsRepository` trait:
  ```rust
  async fn batch_set(&self, items: &[(String, String)]) -> Result<(), DbError>;
  ```
- [ ] GREEN: Implement `batch_set` in settings repository impl using `db.transaction()`:
  ```rust
  async fn batch_set(&self, items: &[(String, String)]) -> Result<(), DbError> {
      if items.is_empty() { return Ok(()); }
      self.db.transaction::<_, _, DbError>(|txn| {
          Box::pin(async move {
              for (key, value) in items {
                  // INSERT OR REPLACE within transaction
              }
              Ok(())
          })
      }).await
  }
  ```
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(core): add batch_set transactional method to settings repository`

---

### Task 1.2: 修改 PUT /api/settings 路由，在接收多个设置项时调用 batch_set() 而非循环 set()
<!-- comet-task-ref:257915dc-3a29-4645-9204-26e6fdef8d2c -->

**Files:**
- Modify: `crates/server/src/routes/settings.rs` (PUT handler)

**Dependencies:** Task 1.1

**Constraints:** API 行为保持不变，仅内部实现从循环 `set()` 改为 `batch_set()`

**Verification:** `cargo test settings_api`

- [ ] RED: Write failing test — `put_settings_batch_uses_transaction` — mock repository, verify `batch_set` called once (not `set` multiple times)
- [ ] Run test to verify it fails
- [ ] GREEN: Refactor PUT handler to collect items into `Vec<(String, String)>` and call `batch_set()` once
- [ ] Run test to verify it passes
- [ ] Commit: `refactor(server): use batch_set for PUT /api/settings route`

---

### Task 1.3: from_map() 签名变更与调用方适配
<!-- comet-task-ref:394bf6bb-ff5b-4d71-808f-f1267eaf074c -->

**Files:**
- Modify: `crates/core/src/models.rs` (from_map already returns `Result<Self, SyncException>`)
- Modify: `crates/server/src/routes/settings.rs:65,516` (2 call sites)
- Modify: `crates/server/src/state.rs:149,261,422,430,438` (5 call sites)
- Modify: `crates/server/src/main.rs:576,585,593` (3 call sites — 1 test, 2 production)
- Modify: `crates/core/src/task_manager.rs:2230-2323` (9 test-only call sites)
- Test: `crates/core/src/models.rs` (inline test module)

**Dependencies:** None (can parallel with 1.1)

**Constraints (D7):**
- `from_map()` already returns `Result<Self, SyncException>` — signature is done
- 11 production call sites use `unwrap_or_default()` — must change to propagate errors with `?` or map to appropriate HTTP status
- 调用方应将错误映射为适当的 HTTP 状态码（用户输入错误 400，内部错误 500）
- Test call sites in `task_manager.rs` can use `.unwrap()` for test simplicity
- Add field validation in `from_map()`: return `Err` on invalid `log_level` values (linked with Task 1.5)

**Verification:** `cargo build` compiles, `cargo test from_map` passes

- [ ] RED: Write failing test — `from_map_invalid_log_level_returns_error` — pass `log_level=invalid`, expect `Err(SyncException::SettingsParse)`
- [ ] RED: Write failing test — `from_map_invalid_port_returns_error` — pass `listen_port=abc`, expect `Err`
- [ ] Run tests to verify they fail
- [ ] GREEN: Add `log_level` validation in `from_map()` (check against `ALLOWED_LOG_LEVELS` — linked with Task 1.5)
- [ ] GREEN: Update `crates/server/src/routes/settings.rs:65` — replace `unwrap_or_else(|e| ...)` with `?` or map to `ApiError::BadRequest`
- [ ] GREEN: Update `crates/server/src/routes/settings.rs:516` — same pattern
- [ ] GREEN: Update `crates/server/src/state.rs:149` — replace `unwrap_or_default()` with `?` or fallback to `Settings::default()` with `tracing::warn!`
- [ ] GREEN: Update `crates/server/src/state.rs:261` — same pattern
- [ ] GREEN: Update `crates/server/src/state.rs:422,430,438` — test helpers, use `.unwrap()`
- [ ] GREEN: Update `crates/server/src/main.rs:576` — replace `unwrap_or_default()` with proper error handling
- [ ] GREEN: Update `crates/server/src/main.rs:585,593` — test helpers, use `.unwrap()`
- [ ] GREEN: Update `crates/core/src/task_manager.rs:2230-2323` — 9 test call sites, use `.unwrap()`
- [ ] Run `cargo build` to verify compilation
- [ ] Run `cargo test from_map` to verify tests pass
- [ ] Commit: `fix(core): propagate from_map errors instead of unwrap_or_default`

---

### Task 1.4: 在 ConfigSettings 结构体中补全缺失字段，更新 config_to_settings() 映射所有新字段，更新 export_config() 包含新字段，重构 do_import() 支持增量导入
<!-- comet-task-ref:2eea1666-f055-4a21-a092-60ac6aecf237 -->

**Files:**
- Modify: `crates/core/src/config.rs:24-92` (ConfigSettings struct — add 6 missing fields)
- Modify: `crates/core/src/config.rs:430` (config_to_settings function — fix 16 hardcoded None)
- Modify: `crates/core/src/db/repository/config.rs` (export_config, do_import)
- Test: `crates/core/src/config.rs` (inline test module)

**Dependencies:** Task 1.3 (from_map error propagation)

**Constraints (D16):**
- ConfigSettings 缺失字段: `log_level`, `log_file_path`, `log_rotation_size_mb`, `log_rotation_count`, `webhook_url`, `webhook_payload_template`
- config_to_settings() 中 16 个字段硬编码为 `None`: `custom_primary`, `custom_secondary`, `dock_bar_position`, `dock_bar_size`, `dock_orientation`, `dock_sorting`, `dock_theme`, `auto_start`, `minimize_to_tray`, `start_minimized`, `webhook_url`, `webhook_events`, `webhook_payload_template`, `webhook_retry_count`, `webhook_timeout`, `enable_notifications`
- SHALL NOT 硬编码 `None` — 必须从 ConfigSettings 正确映射
- export_config() 必须包含所有新增字段
- do_import() 需支持增量导入（与 Task 1.9 联动）

**Verification:** `cargo build` 无编译错误

- [ ] RED: Write failing test — `config_to_settings_maps_all_fields` — verify no field is hardcoded None
- [ ] RED: Write failing test — `export_config_includes_new_fields` — verify exported JSON contains log_level, webhook_url etc.
- [ ] Run tests to verify they fail
- [ ] GREEN: Add 6 missing fields to `ConfigSettings` struct with serde rename attributes
- [ ] GREEN: Fix `config_to_settings()` — map all 16 fields from ConfigSettings instead of `None`
- [ ] GREEN: Update `export_config()` to include new fields in ConfigSettings serialization
- [ ] GREEN: Update `do_import()` to read new fields from ConfigSettings
- [ ] Run `cargo build` to verify compilation
- [ ] Run tests to verify they pass
- [ ] Commit: `fix(core): complete ConfigSettings fields and config_to_settings mapping`

---

### Task 1.5: 新增 ALLOWED_LOG_LEVELS 常量，在 from_map() 和 PUT /api/settings 中验证 log_level 值
<!-- comet-task-ref:390a61d0-0385-4615-82af-65600c0a103f -->

**Files:**
- Modify: `crates/core/src/models.rs` (add constant, add validation in from_map)
- Modify: `crates/server/src/routes/settings.rs` (add validation in PUT handler)
- Test: `crates/core/src/models.rs` (inline test module)

**Dependencies:** Task 1.3 (from_map error propagation)

**Constraints (D22):**
- `ALLOWED_LOG_LEVELS = ["trace", "debug", "info", "warn", "error"]` (5 levels)
- `trace` 最详细, `error` 最简略
- 在 `from_map()` 中验证: 无效值返回 `Err(SyncException::SettingsParse)`
- 在 `PUT /api/settings` 中验证: 无效值返回 HTTP 400

**Verification:** `cargo test log_level_validation`

- [ ] RED: Write failing test — `from_map_rejects_invalid_log_level` — pass `log_level=invalid`, expect Err
- [ ] RED: Write failing test — `from_map_accepts_valid_log_levels` — pass each of 5 levels, expect Ok
- [ ] RED: Write failing test — `put_settings_invalid_log_level_returns_400` — API returns 400 for invalid level
- [ ] Run tests to verify they fail
- [ ] GREEN: Add `const ALLOWED_LOG_LEVELS: &[&str] = &["trace", "debug", "info", "warn", "error"];`
- [ ] GREEN: Add validation in `from_map()` — check `log_level` against `ALLOWED_LOG_LEVELS`
- [ ] GREEN: Add validation in PUT handler — return 400 with field name and error reason
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(core): add log_level validation with ALLOWED_LOG_LEVELS constant`

---

### Task 1.6: auto_start 读取逻辑与写入顺序修正
<!-- comet-task-ref:4e486080-0047-42b2-983d-50427c8a5edf -->

**Files:**
- Modify: `crates/core/src/platform/mod.rs` (auto_start read/write logic)
- Modify: `crates/core/src/settings/` or related settings module
- Modify: `crates/server/src/routes/settings.rs` (auto_start API handler)
- Test: `crates/core/src/platform/mod.rs` (inline test module)

**Dependencies:** None

**Constraints (D5):**
- 查询状态时读取 OS 注册表而非数据库，数据库仅作缓存
- Write registry/plist FIRST, then DB
- If DB write fails, rollback registry change (compensating action: delete registry entry)
- If registry write fails, return error without touching DB
- UI 加载时使用数据库缓存值作为初始显示，异步从注册表刷新

**Verification:** `cargo test auto_start`

- [ ] RED: Write failing test — `auto_start_reads_from_registry_not_db` — mock registry, verify read source
- [ ] RED: Write failing test — `auto_start_write_order_registry_first` — verify registry written before DB
- [ ] RED: Write failing test — `auto_start_db_failure_rolls_back_registry` — inject DB failure, verify registry entry deleted
- [ ] RED: Write failing test — `auto_start_registry_failure_no_db_write` — inject registry failure, verify DB untouched
- [ ] Run tests to verify they fail
- [ ] GREEN: Implement registry-first write order with compensating rollback
- [ ] GREEN: Update read path to query OS registry, use DB as cache only
- [ ] Run tests to verify they pass
- [ ] Commit: `fix(core): correct auto_start read/write order with registry as source of truth`

---

### Task 1.7: 修改 db_path 设置行为：标记为 Tier 3 需重启生效
<!-- comet-task-ref:2e9d217f-7c11-483d-96f1-e031e2f4262a -->

**Files:**
- Modify: `crates/server/src/routes/settings.rs` (db_path handler — add restart hint)
- Modify: `crates/core/src/models.rs` (add Tier 3 marker/documentation)
- Test: `crates/server/src/routes/settings.rs` (inline test module)

**Dependencies:** None

**Constraints (D6):**
- 保存时仅写入设置表并提示用户重启
- SHALL NOT 在运行时执行迁移
- 避免循环依赖（迁移需要关闭数据库，但关闭数据库需要停止正在运行的服务）

**Verification:** `cargo test db_path`

- [ ] RED: Write failing test — `set_db_path_returns_restart_hint` — verify response includes restart message
- [ ] RED: Write failing test — `set_db_path_does_not_migrate` — verify no migration occurs
- [ ] Run tests to verify they fail
- [ ] GREEN: Add `requires_restart: true` flag in API response when `db_path` is modified
- [ ] GREEN: Add restart hint message in response body
- [ ] Run tests to verify they pass
- [ ] Commit: `fix(server): mark db_path as Tier 3 requiring restart`

---

### Task 1.8: 在配置导入完成后检查并清理孤立同步项
<!-- comet-task-ref:b3430152-eef4-4f58-9c58-67e3626a19e9 -->

**Files:**
- Modify: `crates/core/src/db/repository/config.rs` (do_import — add orphan cleanup)
- Test: `crates/core/src/db/repository/config.rs` (inline test module)

**Dependencies:** Task 1.4 (ConfigSettings fields)

**Constraints (D13):**
- 适用: `repository_id` 在 `repositories` 表中不再存在的同步任务记录
- 适用: `dock_id` 在 `docks` 表中不再存在的同步任务记录
- 不适用: 用户设置（Settings 表）
- 不适用: 仓库配置（repositories 表）
- 不适用: 渡口配置（docks 表）
- 清理在增量导入中执行，在字段写入成功之后运行

**Verification:** `cargo test orphan_cleanup`

- [ ] RED: Write failing test — `orphan_cleanup_removes_dangling_sync_items` — create orphan records, run import, verify removed
- [ ] RED: Write failing test — `orphan_cleanup_preserves_valid_records` — valid records remain
- [ ] Run tests to verify they fail
- [ ] GREEN: Add orphan cleanup query after successful import
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(core): add orphan sync item cleanup after config import`

---

### Task 1.9: 导入 API 新增 merge_mode 参数（full/incremental），重构 do_import() 从全量 wipe-and-replace 改为按组选择性写入
<!-- comet-task-ref:d02f296c-cdef-4b40-ab93-4b0afa496256 -->

**Files:**
- Modify: `crates/core/src/db/repository/config.rs` (do_import — add merge_mode)
- Modify: `crates/server/src/routes/config.rs` (import handler — accept merge_mode param)
- Test: `crates/core/src/db/repository/config.rs` (inline test module)

**Dependencies:** Task 1.4, Task 1.8

**Constraints (D13):**
- `merge_mode` 查询参数: `full` (默认) 或 `incremental`
- `incremental` 模式下仅更新导入文件中包含的配置组，保留其他组的现有数据
- 增量模式保留未导入组的现有数据

**Verification:** `cargo test incremental_import`

- [ ] RED: Write failing test — `incremental_import_preserves_other_groups` — import only general group, verify sync group untouched
- [ ] RED: Write failing test — `full_import_wipes_and_replaces` — full mode wipes all existing data
- [ ] RED: Write failing test — `import_default_merge_mode_is_full` — no param = full mode
- [ ] Run tests to verify they fail
- [ ] GREEN: Add `merge_mode` parameter to `do_import()` and `import_config()`
- [ ] GREEN: Implement group-selective write logic for incremental mode
- [ ] GREEN: Update import API handler to accept `merge_mode` query param
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(core): add incremental import mode with merge_mode parameter`

---

### Task 1.10: 修改设置更新 API，遇到无效值时返回 HTTP 400 错误（包含字段名和错误原因），而非静默回退
<!-- comet-task-ref:74478aae-1116-474e-8dd1-39004743652a -->

**Files:**
- Modify: `crates/server/src/routes/settings.rs` (PUT handler — error propagation)
- Test: `crates/server/src/routes/settings.rs` (inline test module)

**Dependencies:** Task 1.3, Task 1.5

**Constraints (D7):**
- 无效值返回 HTTP 400，body 包含 `field` 和 `reason`
- SHALL NOT 静默回退到默认值
- 内部错误返回 HTTP 500

**Verification:** `cargo test settings_error_propagation`

- [ ] RED: Write failing test — `put_settings_invalid_value_returns_400_with_field` — send invalid value, verify 400 + field name in response
- [ ] RED: Write failing test — `put_settings_valid_value_returns_200` — valid values succeed
- [ ] Run tests to verify they fail
- [ ] GREEN: Map `SyncException::SettingsParse` to `ApiError::BadRequest` with field name and message
- [ ] GREEN: Remove any `unwrap_or_default()` fallback in PUT handler
- [ ] Run tests to verify they pass
- [ ] Commit: `fix(server): return 400 for invalid settings values instead of silent fallback`

---

### Task 1.11: 在端口检查与绑定之间加锁，防止 TOCTOU 竞态
<!-- comet-task-ref:aa69576a-1c8f-4913-9719-1012aafa8a96 -->

**Files:**
- Modify: `crates/server/src/main.rs` (port binding logic)
- Test: `crates/server/src/main.rs` (inline test module)

**Dependencies:** None

**Constraints (D17):**
- 当前代码库的 Settings 中不存在 check-then-write 模式
- `set()` 方法直接写入，不做预检查
- TOCTOU 防护不适用于当前代码 — 在设计文档中记录
- 如果未来引入 check-then-write 模式，必须在同一事务内使用 `SELECT ... FOR UPDATE`

**Verification:** `cargo test toctou`

- [ ] GREEN: Document in code comment that TOCTOU is not applicable to current Settings code
- [ ] GREEN: If port check-then-bind pattern exists, add `Mutex` lock between check and bind
- [ ] Run `cargo test toctou` — test verifies no TOCTOU vulnerability exists
- [ ] Commit: `docs(server): document TOCTOU non-applicability for settings module`

---

### Task 1.12: 清理配置模块死代码（unreachable code、unused functions、dead imports）
<!-- comet-task-ref:e9ecddac-a862-47ff-bc4c-73e6d214b3e5 -->

**Files:**
- Modify: `crates/core/src/config.rs` (remove dead code)
- Modify: `crates/core/src/db/repository/config.rs` (remove dead code)
- Modify: `crates/core/src/models.rs` (remove dead code)
- Modify: `crates/server/src/routes/config.rs` (remove dead code)
- Modify: `crates/server/src/routes/settings.rs` (remove dead code)

**Dependencies:** Tasks 1.1-1.10 (after all refactoring)

**Constraints:** `cargo clippy -- -D warnings` 无 dead_code 警告

**Verification:** `cargo clippy -- -D warnings`

- [ ] GREEN: Run `cargo clippy -- -D warnings` and fix all dead_code warnings
- [ ] GREEN: Remove unreachable code paths
- [ ] GREEN: Remove unused function definitions
- [ ] GREEN: Remove dead imports
- [ ] Run `cargo clippy -- -D warnings` to verify no warnings
- [ ] Commit: `chore(core): remove dead code from config and settings modules`

---

### Task 1.16: PERSIST-001: 导入配置后刷新内存缓存
<!-- comet-task-ref:2828277f-3c3a-45a3-8b58-e3f672889379 -->

**Files:**
- Modify: `crates/core/src/db/repository/config.rs` (import_config — add cache refresh)
- Modify: `crates/server/src/routes/config.rs` (import handler — refresh after commit)
- Test: `crates/server/src/routes/config.rs` (integration test)

**Dependencies:** Task 1.4, Task 1.20

**Constraints (D14):**
- After `import_config()` succeeds, call `settings_store.write().await` to update `Arc<RwLock<Settings>>`
- Add integration test: import config → GET /api/settings returns new values

**Verification:** `cargo test persist_001_cache_refresh`

- [ ] RED: Write failing test — `import_config_refreshes_memory_cache` — import config, verify GET /api/settings returns new values immediately
- [ ] Run test to verify it fails
- [ ] GREEN: After successful `import_config()`, call `settings_store.write().await.update_from(new_settings)`
- [ ] Run test to verify it passes
- [ ] Commit: `fix(server): refresh in-memory cache after config import (PERSIST-001)`

---

### Task 1.17: PERSIST-010/ERR-014: 数据库迁移失败降级处理
<!-- comet-task-ref:99cff0be-a6db-40b8-8fa0-ec157ee2a751 -->

**Files:**
- Modify: `crates/core/src/db/repository/config.rs` (migration error handling)
- Modify: `crates/server/src/main.rs` (startup migration fallback)
- Test: `crates/server/src/main.rs` (inline test module)

**Dependencies:** None

**Constraints (D27):**
- On migration failure, fall back to `Settings::default()` instead of panic/restart loop
- Log error with `tracing::error!` and continue with defaults
- Add test: simulate migration failure → app starts with defaults
- 保持原配置不变，不部分应用迁移结果

**Verification:** `cargo test migration_fallback`

- [ ] RED: Write failing test — `migration_failure_falls_back_to_defaults` — simulate migration error, verify app starts with `Settings::default()`
- [ ] Run test to verify it fails
- [ ] GREEN: Wrap migration in `match`/`Result` — on `Err`, log with `tracing::error!` and use `Settings::default()`
- [ ] GREEN: Ensure no panic/restart loop
- [ ] Run test to verify it passes
- [ ] Commit: `fix(server): degrade gracefully on migration failure (PERSIST-010)`

---

### Task 1.18: ERR-007: 导入错误消息用户友好化
<!-- comet-task-ref:492aab0a-428b-441a-b3fa-92c61949be9c -->

**Files:**
- Modify: `crates/server/src/routes/config.rs` (import error mapping)
- Modify: `crates/core/src/config.rs` (ConfigError — add user-friendly messages)
- Test: `crates/server/src/routes/config.rs` (inline test module)

**Dependencies:** None

**Constraints:**
- Map database errors to user-friendly messages
- Map format errors to "配置文件格式不正确"
- Map permission errors to "没有写入权限"
- Keep detailed errors in server logs only

**Verification:** `cargo test import_error_messages`

- [ ] RED: Write failing test — `import_format_error_returns_friendly_message` — send malformed JSON, verify response contains "配置文件格式不正确"
- [ ] RED: Write failing test — `import_db_error_returns_friendly_message` — simulate DB error, verify response contains friendly message
- [ ] Run tests to verify they fail
- [ ] GREEN: Add error mapping function: `DbError → "数据库错误"`, `ConfigError::Validation → "配置文件格式不正确"`, `IoError → "没有写入权限"`
- [ ] GREEN: Log detailed error with `tracing::error!`, return only friendly message to user
- [ ] Run tests to verify they pass
- [ ] Commit: `fix(server): map import errors to user-friendly messages (ERR-007)`

---

### Task 1.19: CFG-011: gitlab_instances 移至环境变量
<!-- comet-task-ref:bac2abaf-ea50-4b77-988e-6245a595e4ff -->

**Files:**
- Modify: `crates/core/src/models.rs` (remove gitlab_instances from Settings if present)
- Modify: `crates/server/src/main.rs` (read env var at startup)
- Modify: `crates/core/src/config.rs` (remove from ConfigSettings if present)
- Test: `crates/server/src/main.rs` (inline test module)

**Dependencies:** None

**Constraints (D24):**
- Move `gitlab_instances` from Settings DB to env var `REPOHARBOR_GITLAB_INSTANCES` (JSON array)
- Read at startup, default to empty array if not set
- Remove from Settings UI

**Verification:** `cargo test gitlab_instances_env`

- [ ] RED: Write failing test — `gitlab_instances_read_from_env` — set env var, verify parsed correctly
- [ ] RED: Write failing test — `gitlab_instances_default_empty` — no env var, verify empty array
- [ ] Run tests to verify they fail
- [ ] GREEN: Read `REPOHARBOR_GITLAB_INSTANCES` env var at startup, parse as `Vec<String>`
- [ ] GREEN: Default to empty `Vec::new()` if env var not set
- [ ] GREEN: Remove `gitlab_instances` from Settings UI and ConfigSettings
- [ ] Run tests to verify they pass
- [ ] Commit: `refactor(core): move gitlab_instances to env var (CFG-011)`

---

### Task 1.20: import_config() 事务保护
<!-- comet-task-ref:bde14fbf-a5f9-4e61-9ea9-895f1bef7162 -->

**Files:**
- Modify: `crates/core/src/db/repository/config.rs` (import_config — wrap in transaction)
- Test: `crates/core/src/db/repository/config.rs` (inline test module)

**Dependencies:** Task 1.4, Task 1.9

**Constraints (D14):**
- Wrap import in `db.transaction::<_, _, _>(|txn| { ... }).await`
- All field writes within transaction
- Auto-rollback on failure
- Refresh in-memory cache after successful commit (PERSIST-001 — linked with Task 1.16)
- 失败时返回详细错误（哪些字段失败、原因）

**Verification:** `cargo test import_transaction`

- [ ] RED: Write failing test — `import_config_atomic_rollback_on_failure` — inject failure mid-import, verify NO partial data persisted
- [ ] RED: Write failing test — `import_config_atomic_success_persists_all` — successful import persists all fields
- [ ] Run tests to verify they fail
- [ ] GREEN: Wrap `do_import()` body in `db.transaction()` — all writes within transaction context
- [ ] GREEN: Return detailed error on failure (which fields failed, reason)
- [ ] Run tests to verify they pass
- [ ] Commit: `fix(core): wrap import_config in database transaction (D14)`

---

## Batch 2: Import/Export (Tasks 2.1-2.7) — 7 tasks

> **Risk profile:** Medium risk: all tasks
>
> **Design decisions:** D8 (TOML), D12 (SSRF), D13 (selective export), D25 (version compat)

---

### Task 2.1: 在 Cargo.toml 中添加 toml = "0.8" 依赖
<!-- comet-task-ref:08945d5c-7b13-4e36-9471-e9863b7cb3fe -->

**Files:**
- Modify: `Cargo.toml` (workspace dependencies)
- Modify: `crates/core/Cargo.toml` (add toml dependency)

**Dependencies:** None

**Constraints (D8):** `toml` crate 已包含 serde 支持

**Verification:** `cargo build`

- [ ] GREEN: Add `toml = "0.8"` to workspace `[workspace.dependencies]`
- [ ] GREEN: Add `toml = { workspace = true }` to `crates/core/Cargo.toml`
- [ ] Run `cargo build` to verify compilation
- [ ] Commit: `build(core): add toml 0.8 dependency`

---

### Task 2.2: 导出 API 新增 format 参数（json/toml），TOML 格式使用嵌套表结构
<!-- comet-task-ref:28917c86-5e57-420b-92ae-074ad37dc6f7 -->

**Files:**
- Modify: `crates/server/src/routes/config.rs` (export handler — add format param)
- Modify: `crates/core/src/config.rs` (add TOML serialization)
- Test: `crates/server/src/routes/config.rs` (inline test module)

**Dependencies:** Task 2.1

**Constraints (D8):** TOML 使用嵌套表结构, 与 `serde_json` 使用方式对称

**Verification:** `cargo test toml_export`

- [ ] RED: Write failing test — `export_toml_returns_valid_toml` — request `format=toml`, verify response is valid TOML
- [ ] RED: Write failing test — `export_json_returns_valid_json` — request `format=json`, verify response is valid JSON (backward compat)
- [ ] RED: Write failing test — `export_default_format_is_json` — no format param, verify JSON
- [ ] Run tests to verify they fail
- [ ] GREEN: Add `format` query param to export handler
- [ ] GREEN: Implement TOML serialization using `toml::to_string()`
- [ ] GREEN: Set `Content-Type` based on format
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(server): add TOML export format support`

---

### Task 2.3: 导出 API 新增 include_groups 参数，支持选择性导出
<!-- comet-task-ref:b01d8ab9-b409-45ff-9917-00565d41677d -->

**Files:**
- Modify: `crates/server/src/routes/config.rs` (export handler — add include_groups)
- Modify: `crates/core/src/db/repository/config.rs` (export_config — group filtering)
- Test: `crates/server/src/routes/config.rs` (inline test module)

**Dependencies:** Task 2.2

**Constraints (D13):** Groups: `general`, `sync`, `advanced`, `log`, `webhook`

**Verification:** `cargo test selective_export`

- [ ] RED: Write failing test — `export_with_include_groups_filters_output` — request `include_groups=general`, verify only general settings in output
- [ ] RED: Write failing test — `export_without_include_groups_includes_all` — no param, verify all groups present
- [ ] Run tests to verify they fail
- [ ] GREEN: Add `include_groups` query param (comma-separated group names)
- [ ] GREEN: Implement group filtering in `export_config()`
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(server): add selective export with include_groups parameter`

---

### Task 2.4: 补全导出字段，确保导出包含所有 ConfigSettings 字段
<!-- comet-task-ref:0fc2c3af-c791-406b-b761-b5de2b1b50d1 -->

**Files:**
- Modify: `crates/core/src/db/repository/config.rs` (export_config — add all fields)
- Test: `crates/core/src/db/repository/config.rs` (inline test module)

**Dependencies:** Task 1.4 (ConfigSettings fields), Task 2.2

**Constraints:** 与 Task 1.4 联动 — 所有新增字段必须出现在导出中

**Verification:** `cargo test export_field_completeness`

- [ ] RED: Write failing test — `export_includes_all_config_settings_fields` — verify exported data contains every field defined in ConfigSettings struct
- [ ] Run test to verify it fails
- [ ] GREEN: Ensure `export_config()` reads and serializes all ConfigSettings fields
- [ ] Run test to verify it passes
- [ ] Commit: `fix(core): ensure export includes all ConfigSettings fields`

---

### Task 2.5: 新增 validate_webhook_url() 函数，拒绝内网私有 IP 的 Webhook URL
<!-- comet-task-ref:958dbfce-a61f-4cab-a9e6-49cd03ab5ef3 -->

**Files:**
- Modify: `crates/core/src/config.rs` (add validate_webhook_url function)
- Modify: `crates/server/src/routes/settings.rs` (call validation on webhook_url set)
- Test: `crates/core/src/config.rs` (inline test module)

**Dependencies:** None

**Constraints (D12):**
- IPv4 黑名单: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8, 169.254.0.0/16, 0.0.0.0/8
- IPv6 黑名单: ::1/128, fc00::/7, fe80::/10, ::/128
- localhost 检查
- DNS rebinding 防护: 使用 `tokio::net::lookup_host` 异步解析, 解析后检查 IP
- IPv4-mapped IPv6: 使用 `std::net::IpAddr::to_canonical()` 规范化
- 空 webhook_url: 跳过 SSRF 检查（视为"未配置 webhook"）

**Verification:** `cargo test webhook_validation`

- [ ] RED: Write failing test — `validate_webhook_url_rejects_private_ipv4` — test 10.x, 172.16-31.x, 192.168.x, 127.x, 0.0.0.0
- [ ] RED: Write failing test — `validate_webhook_url_rejects_private_ipv6` — test fc00::/7, fe80::/10, ::1, ::
- [ ] RED: Write failing test — `validate_webhook_url_rejects_localhost` — test localhost
- [ ] RED: Write failing test — `validate_webhook_url_rejects_dns_rebinding` — test domain resolving to private IP
- [ ] RED: Write failing test — `validate_webhook_url_allows_public_url` — test https://example.com/webhook
- [ ] RED: Write failing test — `validate_webhook_url_skips_empty` — empty string returns Ok
- [ ] Run tests to verify they fail
- [ ] GREEN: Implement `validate_webhook_url(url: &str) -> Result<(), ConfigError>` with full IP blacklist + DNS rebinding check
- [ ] GREEN: Call validation in PUT /api/settings when webhook_url is modified
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(core): add SSRF protection for webhook URL validation`

---

### Task 2.6: 导出响应设置 Content-Disposition 头和默认文件名
<!-- comet-task-ref:37022daf-471a-4782-bf04-59395d2f10b6 -->

**Files:**
- Modify: `crates/server/src/routes/config.rs` (export handler — add headers)
- Test: `crates/server/src/routes/config.rs` (inline test module)

**Dependencies:** Task 2.2

**Constraints:** 默认文件名 `repoharbor-config-{date}.{ext}`

**Verification:** `cargo test export_headers`

- [ ] RED: Write failing test — `export_response_has_content_disposition` — verify `Content-Disposition: attachment` header
- [ ] RED: Write failing test — `export_filename_includes_date` — verify filename pattern `repoharbor-config-YYYYMMDD.json`
- [ ] Run tests to verify they fail
- [ ] GREEN: Add `Content-Disposition: attachment; filename="repoharbor-config-{date}.{ext}"` header
- [ ] GREEN: Set extension based on format (json/toml)
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(server): add Content-Disposition header to export response`

---

### Task 2.7: 导入时自动检测文件格式（JSON/TOML）
<!-- comet-task-ref:a5d60d4c-06ae-4418-80fc-e3ec7cabacb1 -->

**Files:**
- Modify: `crates/server/src/routes/config.rs` (import handler — format detection)
- Modify: `crates/core/src/config.rs` (add format detection function)
- Test: `crates/core/src/config.rs` (inline test module)

**Dependencies:** Task 2.1, Task 2.2

**Constraints (D25):** 导入时检查 schemaVersion, 低版本尝试迁移, 高版本拒绝

**Verification:** `cargo test import_format_detection`

- [ ] RED: Write failing test — `import_detects_json_format` — send JSON body, verify parsed as JSON
- [ ] RED: Write failing test — `import_detects_toml_format` — send TOML body, verify parsed as TOML
- [ ] RED: Write failing test — `import_rejects_unknown_format` — send invalid format, verify error
- [ ] Run tests to verify they fail
- [ ] GREEN: Add format detection: try JSON first, fallback to TOML, error if both fail
- [ ] GREEN: Parse accordingly and feed to existing import logic
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(server): auto-detect import file format JSON/TOML`

---

## Batch 3: Frontend Visual (Tasks 3.1-3.17) — 17 tasks

> **Risk profile:** High risk: 3.9, 3.15 | Medium: 3.1, 3.2, 3.8, 3.12 | Low: 3.3-3.7, 3.10-3.11, 3.13-3.14, 3.16-3.17
>
> **Design decisions:** D1 (spacing), D2 (Card), D3 (CSS variables), D18 (color picker), D19 (responsive), D20 (Alert), D21 (i18n)

---

### Task 3.1: 统一设置界面间距为 8px 网格，将硬编码像素值替换为 theme.spacing()
<!-- comet-task-ref:86b8df16-ca15-47d0-8b9e-f013cb75ac3f -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Modify: `frontend/src/context/ConfigContext.tsx` (theme spacing)
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** None

**Constraints (D1):**
- 全局 `spacing: 8`，允许 4px 微调使用 `theme.spacing(0.5)`
- 评估对现有组件影响 — 受影响组件应用局部覆盖 `theme.spacing(0.5)`
- Settings 页面使用新的 `spacing: 8`

**Verification:** `cd frontend && npm run build`

- [ ] RED: Write failing test — `settings_view_uses_theme_spacing` — verify no hardcoded pixel values in spacing
- [ ] Run test to verify it fails
- [ ] GREEN: Change theme `spacing` from 4 to 8
- [ ] GREEN: Replace all hardcoded `padding`/`margin`/`gap` pixel values with `theme.spacing()` calls
- [ ] GREEN: Add scoped `theme.spacing(0.5)` overrides for components broken by spacing change
- [ ] Run `npm run build` to verify
- [ ] Run test to verify it passes
- [ ] Commit: `style(ui): unify settings spacing to 8px grid`

---

### Task 3.2: 为每个设置 Tab 页面添加 Card 包裹，Tab 内子区域使用 Box+Divider 分隔
<!-- comet-task-ref:a5e7d696-6b46-4a74-b432-ff9a48b7a4e8 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** Task 3.1

**Constraints (D2):**
- 每个 Tab (general/sync/advanced/log) 用 `<Card>` + `<CardContent>` 包裹
- Card 内 `padding` 使用 `theme.spacing(3)` (24px)
- 子区域用 `<Box>` + `<Divider>` 分隔
- SHALL NOT 嵌套 Card

**Verification:** `cd frontend && npm test`

- [ ] RED: Write failing test — `settings_tabs_have_card_container` — verify each Tab content wrapped in Card
- [ ] Run test to verify it fails
- [ ] GREEN: Wrap each Tab panel in `<Card><CardContent>`
- [ ] GREEN: Replace nested Card (if any) with `<Box>` + `<Divider>`
- [ ] Run test to verify it passes
- [ ] Commit: `style(ui): wrap settings tabs in Card with Box+Divider sub-sections`

---

### Task 3.3: 统一标题级别：分区标题用 h5，子区域用 subtitle2
<!-- comet-task-ref:13058fb4-4393-4584-9663-3d5b4750a6b1 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.2

**Constraints:** 分区标题 `h5`, 子区域 `subtitle2`

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Replace all section titles with `<Typography variant="h5">`
- [ ] GREEN: Replace all sub-section titles with `<Typography variant="subtitle2">`
- [ ] Run `npm run build` to verify
- [ ] Commit: `style(ui): unify settings heading levels to h5 and subtitle2`

---

### Task 3.4: 为 Tab 栏每个 Tab 添加 Outlined 风格图标（20px 尺寸）
<!-- comet-task-ref:c91bd33c-b209-47fb-9a86-029b9fe4f6ba -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.2

**Constraints:** Outlined 风格, 20px

**Verification:** `cd frontend && npm test`

- [ ] GREEN: Import appropriate `@mui/icons-material` Outlined icons for each Tab
- [ ] GREEN: Add `icon` prop to each `<Tab>` with 20px size
- [ ] Run `npm test` to verify
- [ ] Commit: `style(ui): add outlined icons to settings tabs`

---

### Task 3.5: 危险区使用 Alert severity="error" 作为视觉容器
<!-- comet-task-ref:8ae08d3e-7d1f-47c4-9998-fe9c23e8294e -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.2

**Constraints (D20):** 使用 `<Alert severity="warning">` 作为容器, 操作按钮作为子元素, 垂直布局

**Verification:** `cd frontend && npm test`

- [ ] GREEN: Replace danger zone container with `<Alert severity="warning">`
- [ ] GREEN: Place action buttons as children (not `action` prop)
- [ ] GREEN: Add `sx={{ '& .MuiAlert-message': { width: '100%' } }}`
- [ ] Run `npm test` to verify
- [ ] Commit: `style(ui): use Alert container for danger zone`

---

### Task 3.6: 统一 Switch 组件尺寸
<!-- comet-task-ref:445f1316-c72f-402f-b9d3-2c389581fbb5 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.2

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Ensure all `<Switch>` components use consistent size prop
- [ ] Run `npm run build` to verify
- [ ] Commit: `style(ui): unify switch component size`

---

### Task 3.7: 命名策略预览使用显式 monospace 字体族
<!-- comet-task-ref:0b9e45f9-fe9d-40fe-8515-64b9ec0d8038 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.2

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Add `sx={{ fontFamily: 'monospace' }}` to naming strategy preview text
- [ ] Run `npm run build` to verify
- [ ] Commit: `style(ui): use monospace font for naming strategy preview`

---

### Task 3.8: 添加响应式断点（xs/sm/md），小屏幕单列布局
<!-- comet-task-ref:0273891b-70a7-4598-82f4-fbd542608892 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.1

**Constraints (D19):**
- 窄屏 (<600px): Tabs 水平滚动, Card 全宽, 字段单列
- 宽屏 (≥960px): 字段双列 `display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2`
- 中屏 (600-959px): 字段单列, Card 全宽

**Verification:** `cd frontend && npm run build`

- [ ] RED: Write failing test — `settings_responsive_narrow_screen_single_column` — verify single column on xs
- [ ] Run test to verify it fails
- [ ] GREEN: Use `useMediaQuery` + `useTheme` for breakpoint detection
- [ ] GREEN: Apply grid layout for wide screens, single column for narrow
- [ ] GREEN: Add `overflowX: 'auto'` to Tabs on narrow screens
- [ ] Run `npm run build` to verify
- [ ] Run test to verify it passes
- [ ] Commit: `feat(ui): add responsive breakpoints to settings page`

---

### Task 3.9: 移除 ConfigContext.tsx 中所有 !important 声明，通过 CSS 变量 + createTheme() 覆盖
<!-- comet-task-ref:4a2c82bf-b2d6-47ff-9053-58e89e9f9023 -->

**Files:**
- Modify: `frontend/src/context/ConfigContext.tsx` (remove ~13 `!important` declarations)
- Modify: `frontend/src/components/SettingsView.tsx` (use CSS variables)
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** Task 3.1

**Constraints (D3):**
- 在 `document.documentElement.style` 上定义 CSS 变量: `--custom-primary`, `--custom-secondary`
- 用户更改颜色时更新 CSS 变量: `document.documentElement.style.setProperty('--custom-primary', newColor)`
- 在 `createTheme()` 中引用 CSS 变量并设置 fallback
- 移除所有 `!important` 声明
- MUI v6 支持 `CssVarsProvider` — 未来可考虑迁移

**Verification:** `cd frontend && npm run build` (no `!important` in ConfigContext.tsx)

- [ ] RED: Write failing test — `config_context_has_no_important_declarations` — grep for `!important` in ConfigContext.tsx, expect 0 matches
- [ ] Run test to verify it fails
- [ ] GREEN: Define CSS variables in `document.documentElement.style` with fallback values
- [ ] GREEN: In `createTheme()` components overrides, reference CSS variables:
  ```typescript
  components: {
    MuiButton: {
      styleOverrides: {
        root: {
          '&.custom-primary': { backgroundColor: 'var(--custom-primary, #1976d2)' }
        }
      }
    }
  }
  ```
- [ ] GREEN: Update color change handler to set CSS variables instead of using `!important`
- [ ] GREEN: Remove all 13 `!important` declarations
- [ ] Run `npm run build` to verify
- [ ] Run test to verify it passes
- [ ] Commit: `refactor(ui): replace !important with CSS variables and createTheme overrides`

---

### Task 3.10: 统一表单控件宽度（文本输入 100%，数字输入 120px，搜索框 400px）
<!-- comet-task-ref:5413ae86-cfd0-4e93-963b-b91ff8b84cc6 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.2

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Set text inputs `fullWidth` or `sx={{ width: '100%' }}`
- [ ] GREEN: Set number inputs `sx={{ width: '120px' }}`
- [ ] GREEN: Set search inputs `sx={{ width: '400px' }}`
- [ ] Run `npm run build` to verify
- [ ] Commit: `style(ui): unify form control widths`

---

### Task 3.11: 平台配额卡片添加视觉边框
<!-- comet-task-ref:ea289e68-ee39-4b2e-b6cf-003ad3938174 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.2

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Add `variant="outlined"` or `sx={{ border: 1, borderColor: 'divider' }}` to platform quota cards
- [ ] Run `npm run build` to verify
- [ ] Commit: `style(ui): add visual border to platform quota cards`

---

### Task 3.12: 移除设置界面所有硬编码英文字符串，替换为 i18n 翻译键
<!-- comet-task-ref:d4b3bb78-5da7-4c64-99b3-b7e61574a8e8 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Modify: `frontend/src/i18n.ts` (add translation keys)
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** None (can parallel with 3.3-3.11)

**Constraints (D21):**
- 帮助文本: `settingsHelp<FieldName>` (如 `settingsHelpWebhookUrl`)
- 占位符: `settingsPlaceholder<FieldName>`
- `en` 和 `zh-CN` 翻译均需提供

**Verification:** `cd frontend && npm run build`

- [ ] RED: Write failing test — `settings_view_has_no_hardcoded_strings` — scan for hardcoded English strings, expect 0
- [ ] Run test to verify it fails
- [ ] GREEN: Add all translation keys to `i18n.ts` for both `en` and `zh-CN`
- [ ] GREEN: Replace all hardcoded strings in SettingsView with `t('settings...')` calls
- [ ] Run `npm run build` to verify
- [ ] Run test to verify it passes
- [ ] Commit: `feat(ui): replace hardcoded strings with i18n translation keys`

---

### Task 3.13: 空状态统一使用 EmptyState 组件
<!-- comet-task-ref:280e99a6-572c-43da-90dd-6badbb66e26b -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Reference: `frontend/src/components/shared/EmptyState.tsx`

**Dependencies:** Task 3.2

**Verification:** `cd frontend && npm test`

- [ ] GREEN: Import and use `EmptyState` component for all empty list states in settings
- [ ] Run `npm test` to verify
- [ ] Commit: `style(ui): unify empty states with EmptyState component`

---

### Task 3.14: 统一 maxWidth 值为 600px（表单）或 800px（面板），搜索框 400px
<!-- comet-task-ref:15975cf0-9a4a-44a6-9ed3-3a3d77d2dd47 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.10

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Set form containers `maxWidth: 600px`
- [ ] GREEN: Set panel containers `maxWidth: 800px`
- [ ] GREEN: Set search inputs `maxWidth: 400px`
- [ ] Run `npm run build` to verify
- [ ] Commit: `style(ui): unify maxWidth values for forms and panels`

---

### Task 3.15: 将主题颜色选择器从原生 input type="color" 升级为 MUI 组件，支持手动输入十六进制值
<!-- comet-task-ref:77f6a27e-dd8f-4716-9af5-4afe5566e136 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** Task 3.9 (CSS variables)

**Constraints (D18):**
- 使用 HTML5 `<input type="color">` + `<TextField>` 作为 hex 输入
- 不使用 MUI X ColorPicker (需要 Pro 许可证)
- 无效 hex: 显示错误文本, 禁用 Save 按钮

**Verification:** `cd frontend && npm run build`

- [ ] RED: Write failing test — `color_picker_validates_hex_format` — enter invalid hex, verify error message and Save disabled
- [ ] RED: Write failing test — `color_picker_accepts_valid_hex` — enter valid hex, verify no error
- [ ] Run tests to verify they fail
- [ ] GREEN: Create color picker component with `<input type="color">` + `<TextField>` for hex input
- [ ] GREEN: Add `#RRGGBB` format validation
- [ ] GREEN: Disable Save button on invalid hex
- [ ] GREEN: Update CSS variable on color change (linked with Task 3.9)
- [ ] Run `npm run build` to verify
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(ui): upgrade color picker with hex input and validation`

---

### Task 3.16: 统一浏览按钮标签和图标（Browse/浏览 + Folder Outlined 图标）
<!-- comet-task-ref:cf77f449-1be5-437b-aad8-82cca6b50d54 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.12

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Import `FolderOutlined` icon
- [ ] GREEN: Standardize all browse buttons with consistent label and icon
- [ ] Run `npm run build` to verify
- [ ] Commit: `style(ui): unify browse button labels and icons`

---

### Task 3.17: 令牌验证按钮统一定位在令牌输入框右侧，验证后显示结果反馈
<!-- comet-task-ref:7014a1a7-1a45-4c83-934e-7666dffd4398 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 3.10

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Position token verify button to right of token input field using `<Box sx={{ display: 'flex' }}>`
- [ ] GREEN: Show verification result feedback (success/error) after validation
- [ ] Run `npm run build` to verify
- [ ] Commit: `style(ui): unify token verify button position and feedback`

---

## Batch 4: Frontend Interaction (Tasks 4.1-4.9, 4.11-4.14) — 13 tasks

> **Risk profile:** High risk: 4.1, 4.3, 4.6/4.7 | Medium: 4.2, 4.5, 4.11-4.14 | Low: 4.4, 4.8, 4.9
>
> **Design decisions:** D9 (keyboard shortcuts), D10 (skeleton), D11 (drag-drop), D23 (PERSIST-008), D26 (Error Boundary)

---

### Task 4.1: 添加键盘快捷键：Enter 仅在单行文本框触发保存，Esc 恢复当前焦点字段，Ctrl+S 拦截并保存
<!-- comet-task-ref:588d4b9a-a4a3-4c26-bc0e-dfd6c60823da -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** None

**Constraints (D9):**
- 单行输入框 (`multiline` false/undefined): Enter 提交表单
- 多行输入框 (`multiline` true): Enter 插入换行, Ctrl+Enter 提交表单
- Esc: 恢复当前焦点字段到原始值
- Ctrl+S: `event.preventDefault()` 拦截, 触发保存
- Modal 对话框打开时: 使用 React Context (`DialogContext`) 跟踪, 抑制全局快捷键
- 受影响对话框: RepositoryDialog, EditPreviewDialog, ConfirmDialog, TokenVerifyDialog, ColorPickerDialog, HelpDialog

**Verification:** `cd frontend && npm test keyboard_shortcuts`

- [ ] RED: Write failing test — `keyboard_enter_single_line_submits_form` — focus single-line input, press Enter, verify save called
- [ ] RED: Write failing test — `keyboard_enter_multi_line_inserts_newline` — focus multi-line input, press Enter, verify no save, newline inserted
- [ ] RED: Write failing test — `keyboard_ctrl_enter_multi_line_submits` — focus multi-line, press Ctrl+Enter, verify save called
- [ ] RED: Write failing test — `keyboard_esc_restores_field` — modify field, press Esc, verify value restored
- [ ] RED: Write failing test — `keyboard_ctrl_s_prevents_default_and_saves` — press Ctrl+S, verify preventDefault called and save triggered
- [ ] RED: Write failing test — `keyboard_shortcuts_suppressed_when_dialog_open` — open dialog, press Enter, verify no save
- [ ] Run tests to verify they fail
- [ ] GREEN: Add `useEffect` with `keydown` event listener in SettingsView
- [ ] GREEN: Implement single-line vs multi-line detection via `multiline` prop
- [ ] GREEN: Implement Esc restore — store original value on focus, restore on Esc
- [ ] GREEN: Implement Ctrl+S interception with `event.preventDefault()`
- [ ] GREEN: Create `DialogContext` to track open dialogs, suppress shortcuts when dialog open
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(ui): add keyboard shortcuts for settings (Enter/Esc/Ctrl+S)`

---

### Task 4.2: 为所有缺失字段补全 helpText 帮助文本
<!-- comet-task-ref:ba0dfec2-1e31-4b62-be4d-7c470f1eca68 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Modify: `frontend/src/i18n.ts`

**Dependencies:** Task 3.12

**Constraints (D21):** 帮助文本翻译键 `settingsHelp<FieldName>`, `en` 和 `zh-CN` 均需提供

**Fields:** cache_ttl_days, pause_timeout_hours, listen_port, db_path, log_level, log_file_path, log_rotation_*, webhook_url, webhook_payload_template

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Add `settingsHelp*` translation keys to `i18n.ts` for all listed fields
- [ ] GREEN: Add `<FormHelperText>` to each field in SettingsView
- [ ] Run `npm run build` to verify
- [ ] Commit: `feat(ui): add help text for all settings fields`

---

### Task 4.3: 设置加载状态使用 MUI Skeleton 组件替代 CircularProgress，最小显示时间 300ms
<!-- comet-task-ref:15661724-6d2c-4477-9f40-0a7ae1b75db7 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** None

**Constraints (D10):**
- 数据加载开始时记录 `loadStartTime`
- 加载完成时: 如果 `Date.now() - loadStartTime < 300`, 使用 `setTimeout(remaining)` 延迟隐藏骨架屏
- 加载失败时: 骨架屏以 `transition: opacity 200ms ease-out` 淡出, 然后显示错误信息
- 使用 `useState` 管理 `showSkeleton` 和 `showError` 状态
- `<Skeleton variant="rectangular" />` 模拟输入框, `<Skeleton variant="text" />` 模拟文本

**Verification:** `cd frontend && npm test skeleton_loading`

- [ ] RED: Write failing test — `skeleton_shows_during_loading` — verify Skeleton renders when loading
- [ ] RED: Write failing test — `skeleton_min_display_300ms` — verify Skeleton stays visible for ≥300ms
- [ ] RED: Write failing test — `skeleton_fades_out_on_error` — verify opacity transition on error
- [ ] RED: Write failing test — `no_circularprogress_in_settings` — verify CircularProgress not used
- [ ] Run tests to verify they fail
- [ ] GREEN: Replace `CircularProgress` with `<Skeleton variant="rectangular" />` and `<Skeleton variant="text" />`
- [ ] GREEN: Add `loadStartTime` ref and 300ms minimum display logic
- [ ] GREEN: Add fade-out transition on error with `opacity 200ms ease-out`
- [ ] GREEN: Use `useState` for `showSkeleton` and `showError`
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(ui): replace CircularProgress with Skeleton loading (300ms min)`

---

### Task 4.4: 设置页渡口列表添加复制按钮
<!-- comet-task-ref:763c0cc2-4668-4138-b082-411c6066df6c -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** None

**Verification:** `cd frontend && npm test`

- [ ] RED: Write failing test — `dock_list_has_copy_button` — verify copy button exists per dock item
- [ ] Run test to verify it fails
- [ ] GREEN: Add `CopyOutlined` icon button to each dock list item
- [ ] GREEN: Copy dock configuration to clipboard
- [ ] Run test to verify it passes
- [ ] Commit: `feat(ui): add copy button to dock list items`

---

### Task 4.5: 在 sync/advanced/log 分区添加"恢复默认值"按钮，需用户确认后执行
<!-- comet-task-ref:bb0afc06-ff30-4106-929a-ab7eea2c0b92 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** None

**Verification:** `cd frontend && npm test reset_defaults`

- [ ] RED: Write failing test — `reset_defaults_button_exists_in_sync_tab` — verify button in sync tab
- [ ] RED: Write failing test — `reset_defaults_requires_confirmation` — verify confirm dialog before reset
- [ ] Run tests to verify they fail
- [ ] GREEN: Add "恢复默认值" button to sync, advanced, log tabs
- [ ] GREEN: Show `<ConfirmDialog>` before executing reset
- [ ] GREEN: Call API to reset specific group to defaults
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(ui): add reset defaults button to sync/advanced/log tabs`

---

### Task 4.6: 拖拽排序实现 — 安装 @dnd-kit/sortable AND @dnd-kit/core，添加 DragHandle，乐观更新+失败回滚
<!-- comet-task-ref:47bac2e9-99d3-40da-9cfb-ca3c5d254280 -->

**Files:**
- Modify: `frontend/package.json` (add dependencies)
- Modify: `frontend/src/components/SettingsView.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** None

**Constraints (D11):**
- Install `@dnd-kit/sortable` AND `@dnd-kit/core` (peer dependency)
- Add DragHandle, sortable list, optimistic update + failure rollback
- Single-item list (≤1) hides drag handle
- Component unmount during drag: cancel API via AbortController

**Verification:** `cd frontend && npm test`

- [ ] RED: Write failing test — `drag_handle_hidden_for_single_item` — list with 1 item, verify no drag handle
- [ ] RED: Write failing test — `drag_optimistic_update_rolls_back_on_failure` — drag fails, verify UI restored
- [ ] Run tests to verify they fail
- [ ] GREEN: Install `@dnd-kit/sortable` and `@dnd-kit/core`
- [ ] GREEN: Implement `DndContext` + `SortableContext` + `useSortable` hook
- [ ] GREEN: Add `DragHandle` component
- [ ] GREEN: Hide drag handle when list has ≤1 item
- [ ] GREEN: Implement optimistic update with rollback on API failure
- [ ] GREEN: Add `AbortController` for component unmount during drag
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(ui): implement drag-drop sorting with @dnd-kit`

---

### Task 4.7: 使用 @dnd-kit/sortable 实现渡口列表拖拽排序（带可见拖拽手柄），排序持久化到数据库
<!-- comet-task-ref:7be1eaa3-4002-4f46-a86f-768a9b3a6a49 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** Task 4.6

**Constraints (D11):** 排序持久化到数据库, 拖拽失败时 UI 恢复并显示 SnackBar 错误

**Verification:** `cd frontend && npm test drag_sort`

- [ ] RED: Write failing test — `drag_sort_persists_to_database` — drag to reorder, verify API called with new order
- [ ] RED: Write failing test — `drag_sort_failure_shows_snackbar` — API fails, verify SnackBar error "排序保存失败"
- [ ] Run tests to verify they fail
- [ ] GREEN: Wire drag end event to API call for persisting new order
- [ ] GREEN: Show SnackBar error on failure with "排序保存失败"
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(ui): persist dock list drag sort to database`

---

### Task 4.8: 平台开关批量管理功能
<!-- comet-task-ref:156da873-77bb-4396-aeb4-729608a8a7a1 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** None

**Verification:** `cd frontend && npm test`

- [ ] RED: Write failing test — `batch_toggle_platforms` — select multiple platforms, toggle all, verify API called
- [ ] Run test to verify it fails
- [ ] GREEN: Add batch selection checkboxes to platform list
- [ ] GREEN: Add "批量启用/禁用" button
- [ ] GREEN: Call batch API endpoint
- [ ] Run test to verify it passes
- [ ] Commit: `feat(ui): add batch platform toggle management`

---

### Task 4.9: 重启倒计时添加进度指示器（LinearProgress 或 CircularProgress，显示剩余秒数）
<!-- comet-task-ref:ca51e48a-a253-4266-8c97-5a90cd1a1fc9 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** None

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Add `<LinearProgress>` to restart countdown
- [ ] GREEN: Display remaining seconds countdown text
- [ ] Run `npm run build` to verify
- [ ] Commit: `feat(ui): add progress indicator to restart countdown`

---

### Task 4.11: FBR-006: 导入/导出加载状态
<!-- comet-task-ref:3a2479f7-b290-4e3d-809c-0d7f5fe20472 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** None

**Constraints:**
- Show spinner on import/export buttons during operation
- Disable all Settings page interactions during import/export
- Use `useState` for `isImporting` / `isExporting`

**Verification:** `cd frontend && npm test`

- [ ] RED: Write failing test — `import_button_shows_spinner_during_operation` — click import, verify spinner
- [ ] RED: Write failing test — `export_button_shows_spinner_during_operation` — click export, verify spinner
- [ ] RED: Write failing test — `settings_disabled_during_import_export` — verify all interactions disabled
- [ ] Run tests to verify they fail
- [ ] GREEN: Add `isImporting` and `isExporting` state
- [ ] GREEN: Show `<CircularProgress size="small">` on buttons during operation
- [ ] GREEN: Disable all form controls during import/export
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(ui): add loading state to import/export (FBR-006)`

---

### Task 4.12: PERSIST-008: 批量保存后刷新前端状态
<!-- comet-task-ref:8eeb482e-97c6-47af-b416-ad094edc8466 -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`

**Dependencies:** Task 1.1 (batch_set), Task 1.2 (PUT route)

**Constraints (D23):**
- After `batch_set()` succeeds, call `GET /api/settings` to fetch latest server state
- Update frontend state with server response, not just submitted form data
- Use `useEffect` after successful save to trigger fetch

**Verification:** `cd frontend && npm test`

- [ ] RED: Write failing test — `save_refreshes_from_server` — save settings, verify GET /api/settings called after save
- [ ] RED: Write failing test — `frontend_state_matches_server_after_save` — verify frontend state updated from server response
- [ ] Run tests to verify they fail
- [ ] GREEN: After successful `batch_set`, trigger `GET /api/settings` in `useEffect`
- [ ] GREEN: Update frontend state with server response
- [ ] Run tests to verify they pass
- [ ] Commit: `fix(ui): refresh frontend state from server after batch save (PERSIST-008)`

---

### Task 4.13: 非保存类前端异常处理 — Error Boundary
<!-- comet-task-ref:28ebfa9f-1fcd-487c-bac0-88e2a788c84a -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Modify: `frontend/src/components/ErrorBoundary.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** None

**Constraints (D26):**
- Add React Error Boundary around Settings page
- Catch render errors from color picker, drag-drop, skeleton, etc.
- Display fallback UI with error message and "重试" button
- Log errors to console for debugging

**Verification:** `cd frontend && npm test`

- [ ] RED: Write failing test — `error_boundary_catches_render_error` — inject render error, verify fallback UI
- [ ] RED: Write failing test — `error_boundary_has_retry_button` — verify "重试" button in fallback UI
- [ ] Run tests to verify they fail
- [ ] GREEN: Wrap Settings page in `<ErrorBoundary>`
- [ ] GREEN: Add fallback UI with error message and "重试" button
- [ ] GREEN: Log errors to `console.error` (or `logger` utility)
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(ui): add Error Boundary around Settings page`

---

### Task 4.14: ERR-009: 网络错误可重试提示
<!-- comet-task-ref:567922d0-39d0-4c7e-9bc4-f8cb4202d41b -->

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx`
- Test: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** Task 4.13

**Constraints:** On API network error, show SnackBar with "重试" button, retry the failed operation

**Verification:** `cd frontend && npm test`

- [ ] RED: Write failing test — `network_error_shows_retry_snackbar` — simulate network error, verify SnackBar with "重试"
- [ ] RED: Write failing test — `retry_button_retries_operation` — click "重试", verify operation retried
- [ ] Run tests to verify they fail
- [ ] GREEN: Add network error detection in API call wrapper
- [ ] GREEN: Show `<Snackbar>` with "重试" button on network error
- [ ] GREEN: Retry the failed operation on "重试" click
- [ ] Run tests to verify they pass
- [ ] Commit: `feat(ui): add network error retry prompt (ERR-009)`

---

## Batch 5: Testing & Validation (Tasks 5.1-5.12) — 12 tasks

> **Risk profile:** All low-medium risk: validation and verification tasks
>
> **Design decisions:** D15 (test coverage strategy)

---

### Task 5.1: 运行 cargo fmt --check && cargo clippy -- -D warnings
<!-- comet-task-ref:80201c60-489d-4e23-89a0-013860e5c90d -->

**Files:** None (verification only)

**Dependencies:** All Batch 1-2 tasks

**Verification:** `cargo fmt --check && cargo clippy -- -D warnings`

- [ ] GREEN: Run `cargo fmt` to fix formatting
- [ ] GREEN: Run `cargo clippy -- -D warnings` and fix all warnings
- [ ] Verify: no format or lint errors
- [ ] Commit: (if fixes needed) `style(core): fix fmt and clippy warnings`

---

### Task 5.2: 运行 cargo test，验证全部 Rust 测试通过
<!-- comet-task-ref:776b6a01-14dd-4d9d-a263-d9cfedf87a03 -->

**Files:** None (verification only)

**Dependencies:** All Batch 1-2 tasks

**Verification:** `cargo test`

- [ ] GREEN: Run `cargo test`
- [ ] Verify: all tests pass (597+ existing + new tests)
- [ ] Fix any failing tests

---

### Task 5.3: 运行 cd frontend && npm run build，验证前端构建成功
<!-- comet-task-ref:810452a3-f8fb-400d-9eb1-6a7f79eadc70 -->

**Files:** None (verification only)

**Dependencies:** All Batch 3-4 tasks

**Verification:** `cd frontend && npm run build`

- [ ] GREEN: Run `cd frontend && npm run build`
- [ ] Verify: build succeeds with no errors
- [ ] Fix any build errors

---

### Task 5.4: 运行 cd frontend && npm test，验证全部前端测试通过
<!-- comet-task-ref:567633bb-72c0-409d-98f7-d648bbd09cb1 -->

**Files:** None (verification only)

**Dependencies:** All Batch 3-4 tasks

**Verification:** `cd frontend && npm test`

- [ ] GREEN: Run `cd frontend && npm test`
- [ ] Verify: all frontend tests pass
- [ ] Fix any failing tests

---

### Task 5.5: 验证导出导入往返一致性：导出 JSON → 导入 → 比较设置值
<!-- comet-task-ref:7cf1cb00-529c-4e0f-a455-f15f22f93fd5 -->

**Files:**
- Test: `crates/core/src/db/repository/config.rs` (integration test)

**Dependencies:** Tasks 1.4, 1.20, 2.4

**Constraints:** 值一致

**Verification:** `cargo test export_import_roundtrip`

- [ ] RED: Write integration test — `export_import_json_roundtrip` — export → import → verify all settings values match
- [ ] Run test to verify it passes
- [ ] Commit: `test(core): verify JSON export-import roundtrip consistency`

---

### Task 5.6: 前端单元测试补充
<!-- comet-task-ref:fc3094ce-d4be-4fb8-b7e7-98f508c6d614 -->

**Files:**
- Modify: `frontend/src/__tests__/SettingsView.test.tsx`

**Dependencies:** Tasks 4.1, 4.3, 4.6, 4.7, 3.15, 3.8

**Constraints (D15):**
- Keyboard shortcut: single-line Enter submit, multi-line Ctrl+Enter, Esc cancel
- Drag-drop: optimistic update, failure rollback, single-item hide
- Color picker: hex validation, invalid value error
- Skeleton: 300ms min display, error transition
- Responsive: narrow/wide screen layout

**Verification:** `cd frontend && npm test`

- [ ] GREEN: Verify keyboard shortcut tests pass (from Task 4.1)
- [ ] GREEN: Verify drag-drop tests pass (from Tasks 4.6, 4.7)
- [ ] GREEN: Verify color picker tests pass (from Task 3.15)
- [ ] GREEN: Verify skeleton tests pass (from Task 4.3)
- [ ] GREEN: Verify responsive tests pass (from Task 3.8)
- [ ] Run `npm test` to verify all pass
- [ ] Commit: `test(ui): comprehensive frontend unit tests for settings`

---

### Task 5.7: 后端单元测试补充
<!-- comet-task-ref:4f59e791-29b2-4613-a257-73b5e4f423ae -->

**Files:**
- Test: `crates/core/src/settings/` or `crates/core/src/models.rs`
- Test: `crates/server/src/routes/`

**Dependencies:** Tasks 1.1, 1.3, 1.20, 2.5, 1.6

**Constraints (D15):**
- `from_map()` signature change: error propagation for all 11 call sites
- `batch_set()` transaction: rollback on per-item failure
- `import_config()` transaction: atomicity verification
- SSRF: 0.0.0.0, IPv6, DNS rebinding, empty webhook_url
- `auto_start` write order: registry-first, DB-rollback

**Verification:** `cargo test`

- [ ] GREEN: Verify from_map error propagation tests pass (from Task 1.3)
- [ ] GREEN: Verify batch_set transaction tests pass (from Task 1.1)
- [ ] GREEN: Verify import_config transaction tests pass (from Task 1.20)
- [ ] GREEN: Verify SSRF tests pass (from Task 2.5)
- [ ] GREEN: Verify auto_start write order tests pass (from Task 1.6)
- [ ] Run `cargo test` to verify all pass
- [ ] Commit: `test(core): comprehensive backend unit tests for settings`

---

### Task 5.8: Round 2 P1 验证
<!-- comet-task-ref:67302851-2b96-4a8e-a626-9d192250978e -->

**Files:** None (verification only)

**Dependencies:** All previous tasks

**Constraints:** Verify all Round 2 P1 findings are addressed

**Verification:** Manual verification + test run

- [ ] GREEN: Verify FBR-003 — skeleton shows on first load (Task 4.3)
- [ ] GREEN: Verify FBR-004 — SnackBar shows on save success
- [ ] GREEN: Verify FBR-005 — SnackBar shows on save failure
- [ ] GREEN: Verify FBR-006 — import/export loading state (Task 4.11)
- [ ] GREEN: Verify ERR-007 — import error messages (Task 1.18)
- [ ] GREEN: Verify ERR-009 — network error retry prompt (Task 4.14)
- [ ] GREEN: Verify PERSIST-001 — cache refresh after import (Task 1.16)
- [ ] GREEN: Verify PERSIST-008 — frontend refresh after save (Task 4.12)
- [ ] GREEN: Verify PERSIST-010 — migration failure degradation (Task 1.17)
- [ ] GREEN: Verify CFG-011 — gitlab_instances to env (Task 1.19)
- [ ] GREEN: Verify TOCTOU — not applicable, documented in design (Task 1.11)
- [ ] Commit: `test: verify all Round 2 P1 findings addressed`

---

### Task 5.9: 验证 TOML 导出导入往返：导出 TOML → 导入 → 比较设置值
<!-- comet-task-ref:af40f141-f5b7-45d0-9a92-7b4162ce4494 -->

**Files:**
- Test: `crates/server/src/routes/config.rs` (integration test)

**Dependencies:** Tasks 2.2, 2.7

**Verification:** `cargo test toml_roundtrip`

- [ ] RED: Write integration test — `export_import_toml_roundtrip` — export TOML → import → verify all settings values match
- [ ] Run test to verify it passes
- [ ] Commit: `test(server): verify TOML export-import roundtrip consistency`

---

### Task 5.10: 验证选择性导出：指定 include_groups=general 导出，验证仅包含 general 组设置
<!-- comet-task-ref:0febe44d-a750-4dbb-8b55-35b2608d6ebe -->

**Files:**
- Test: `crates/server/src/routes/config.rs` (integration test)

**Dependencies:** Task 2.3

**Verification:** `cargo test selective_export_validation`

- [ ] RED: Write integration test — `selective_export_general_only` — request `include_groups=general`, verify only general settings in output
- [ ] Run test to verify it passes
- [ ] Commit: `test(server): verify selective export with include_groups`

---

### Task 5.11: 验证批量设置事务：提交多个设置项其中一个无效，验证全部回滚无部分写入
<!-- comet-task-ref:938b780a-2240-4b8b-a8ef-d6f2755d1499 -->

**Files:**
- Test: `crates/core/src/db/repository/settings.rs` (integration test)

**Dependencies:** Task 1.1, Task 1.10

**Verification:** `cargo test batch_set_rollback_validation`

- [ ] RED: Write integration test — `batch_set_invalid_item_rolls_back_all` — submit 5 items with 3rd invalid, verify NO items persisted
- [ ] Run test to verify it passes
- [ ] Commit: `test(core): verify batch_set transaction rollback on invalid item`

---

### Task 5.12: 验证 SSRF 防护：测试 0.0.0.0、IPv6 私有地址、DNS rebinding 场景
<!-- comet-task-ref:0782c6f8-6245-4a02-9b90-c697fb51f324 -->

**Files:**
- Test: `crates/core/src/config.rs` (integration test)

**Dependencies:** Task 2.5

**Verification:** `cargo test ssrf_validation`

- [ ] RED: Write integration test — `ssrf_rejects_all_private_addresses` — test 0.0.0.0, 10.x, 172.16-31.x, 192.168.x, 127.x, ::1, fc00::/7, fe80::/10
- [ ] RED: Write integration test — `ssrf_rejects_dns_rebinding` — domain resolving to private IP
- [ ] Run tests to verify they pass
- [ ] Commit: `test(core): verify SSRF protection for all private address ranges`

---

## Task Dependency Graph

```
Batch 1 (Backend Core):
  1.1 (batch_set) ──────┬──> 1.2 (PUT route) ──────────────────────────────────┐
                        ├──> 4.12 (PERSIST-008)                              │
  1.3 (from_map) ───────┼──> 1.4 (ConfigSettings) ──> 1.8 (orphan) ──> 1.9   │
    │                   │                    │                   │             │
    │                   │                    ├──> 1.20 (txn) ────┤             │
    │                   │                    │                   │             │
    │                   └──> 1.5 (log_level) │                   │             │
    │                                        │                   │             │
    │                                        ├──> 2.4 (export)   │             │
    │                                        │                   │             │
    │                                        └──> 1.16 (cache) ──┘             │
    │                                                                        │
    └──> 1.10 (error prop) <── depends on 1.3, 1.5                          │
                                                                             │
  1.6 (auto_start) ── independent                                            │
  1.7 (db_path) ──── independent                                            │
  1.11 (TOCTOU) ──── independent (document only)                             │
  1.12 (dead code) ── after 1.1-1.10                                        │
  1.17 (PERSIST-010) ── independent                                         │
  1.18 (ERR-007) ──── independent                                           │
  1.19 (CFG-011) ──── independent                                            │
                                                                             │
Batch 2 (Import/Export):                                                    │
  2.1 (toml dep) ──┬──> 2.2 (TOML export) ──┬──> 2.3 (selective)            │
                   │                        ├──> 2.4 (fields)                │
                   │                        ├──> 2.6 (headers)              │
                   │                        └──> 2.7 (detect)                │
  2.5 (SSRF) ──────── independent                                           │
                                                                             │
Batch 3 (Frontend Visual):                                                  │
  3.1 (spacing) ──┬──> 3.2 (Card) ──┬──> 3.3, 3.4, 3.5, 3.6, 3.7           │
                  ├──> 3.8 (resp)    ├──> 3.10, 3.11, 3.13, 3.14            │
                  └──> 3.9 (CSS var) ──> 3.15 (color picker)                │
  3.12 (i18n) ──── independent ────> 3.16                                   │
  3.17 (token btn) ── independent                                          │
                                                                             │
Batch 4 (Frontend Interaction):                                             │
  4.1 (keyboard) ──── independent                                          │
  4.2 (help text) ──── depends on 3.12                                     │
  4.3 (skeleton) ──── independent                                          │
  4.4 (copy btn) ──── independent                                          │
  4.5 (reset) ──────── independent                                         │
  4.6 (dnd-kit) ──┬──> 4.7 (persist)                                       │
  4.8 (batch) ──────── independent                                          │
  4.9 (restart) ────── independent                                         │
  4.11 (FBR-006) ────── independent                                         │
  4.12 (PERSIST-008) ── depends on 1.1, 1.2                                │
  4.13 (Error Boundary) ── independent                                     │
  4.14 (ERR-009) ──── depends on 4.13                                      │
                                                                             │
Batch 5 (Testing):                                                          │
  5.1-5.4 ──── after all batches                                            │
  5.5 ──────── after 1.4, 1.20, 2.4                                        │
  5.6 ──────── after 4.1, 4.3, 4.6, 4.7, 3.15, 3.8                        │
  5.7 ──────── after 1.1, 1.3, 1.20, 2.5, 1.6                             │
  5.8 ──────── after all                                                    │
  5.9 ──────── after 2.2, 2.7                                              │
  5.10 ─────── after 2.3                                                    │
  5.11 ─────── after 1.1, 1.10                                             │
  5.12 ─────── after 2.5                                                    │
```

---

## Parallel Execution Strategy

### Wave 1 (Backend foundation — parallel):
- 1.1 (batch_set) + 1.3 (from_map) + 1.6 (auto_start) + 1.7 (db_path) + 1.11 (TOCTOU) + 1.17 (PERSIST-010) + 1.18 (ERR-007) + 1.19 (CFG-011) + 2.1 (toml dep) + 2.5 (SSRF)

### Wave 2 (Backend dependent — sequential within chain):
- 1.2 (depends on 1.1) + 1.4 (depends on 1.3) + 1.5 (depends on 1.3) + 1.20 (depends on 1.4) + 1.8 (depends on 1.4) + 1.9 (depends on 1.4, 1.8) + 1.10 (depends on 1.3, 1.5) + 1.16 (depends on 1.4, 1.20) + 2.2 (depends on 2.1) + 2.6 (depends on 2.2)

### Wave 3 (Backend cleanup + export):
- 1.12 (dead code — after all Wave 1-2) + 2.3 (depends on 2.2) + 2.4 (depends on 1.4, 2.2) + 2.7 (depends on 2.1, 2.2)

### Wave 4 (Frontend visual — parallel):
- 3.1 (spacing) + 3.12 (i18n) + 3.17 (token btn) — all independent

### Wave 5 (Frontend visual dependent):
- 3.2 (depends on 3.1) → 3.3-3.7, 3.10-3.11, 3.13-3.14
- 3.8 (depends on 3.1)
- 3.9 (depends on 3.1) → 3.15 (depends on 3.9)
- 3.16 (depends on 3.12)

### Wave 6 (Frontend interaction — parallel):
- 4.1 (keyboard) + 4.3 (skeleton) + 4.4 (copy btn) + 4.5 (reset) + 4.6 (dnd-kit) + 4.8 (batch) + 4.9 (restart) + 4.11 (FBR-006) + 4.13 (Error Boundary)

### Wave 7 (Frontend interaction dependent):
- 4.2 (depends on 3.12) + 4.7 (depends on 4.6) + 4.12 (depends on 1.1, 1.2) + 4.14 (depends on 4.13)

### Wave 8 (Testing & validation):
- 5.1-5.12 (after all waves)
