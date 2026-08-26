# Task 3 Report: 后端 — TaskEvent checksum_mismatches 字段与 Settings 扩展

## What I Implemented

### Step 1: TaskEvent::TaskCompleted 新增 checksum_mismatches 字段
- 在 `crates/core/src/task_manager.rs` 的 `TaskEvent::TaskCompleted` 变体中新增 `checksum_mismatches: Option<Vec<ChecksumMismatch>>` 字段
- `ChecksumMismatch` 类型已通过 `use crate::models::*;` 全局导入，无需额外 import

### Step 2: 更新所有 TaskEvent::TaskCompleted 构造点（共 8 处）
- **Release success**（run_release_worker Ok 分支）：`checksum_mismatches: if sync_result.checksum_mismatches.is_empty() { None } else { Some(sync_result.checksum_mismatches.clone()) }`
- **Sync success / Preview success / 所有 cancel / 所有 error 分支**（7 处）：`checksum_mismatches: None`

### Step 3: Settings 新增 scheduled_checksum_action 字段
- `crates/core/src/models.rs`：`Settings` 结构体新增 `scheduled_checksum_action: Option<String>`
- `Settings::default()` 中默认值为 `Some("skip_mismatched".to_string())`

### Step 4: Settings API 路由扩展
- `crates/server/src/routes/settings.rs`：
  - `SettingsResponse` 新增 `scheduled_checksum_action: Option<String>`
  - `get_settings`：读取 DB 值，缺省回退 `Some("skip_mismatched")`
  - `UpdateSettingsBody` 新增 `scheduled_checksum_action: Option<String>`
  - `update_settings`：持久化到 DB + 重新加载到内存 Settings
- `crates/server/src/state.rs`：`AppState::new` 初始化 Settings 时读取 DB 值，缺省回退 `Some("skip_mismatched")`
- `crates/core/src/config.rs`：`config_to_settings` 补充新字段（默认 `Some("skip_mismatched")`）

### Step 5: execute_release_phases 读取 scheduled_checksum_action 并传递给 sync_releases
- `crates/core/src/task_manager.rs` 的 `execute_release_phases` 方法：
  - 从 `self.settings` 读取 `scheduled_checksum_action`
  - 通过 match 将字符串映射为 `ChecksumAction` 枚举（overwrite/keep_existing/skip_mismatched）
  - 将 `scheduled_action` 传递给 `crate::releases::sync_releases`（替换原先的 `None`）

## TDD Evidence

### RED（测试先写，确认失败）
1. **core/task_manager_test.rs**：新增 3 个测试
   - `test_task_completed_has_checksum_mismatches_field` → 编译错误 E0559: `TaskEvent::TaskCompleted` has no field named `checksum_mismatches`
   - `test_task_completed_checksum_mismatches_none_serializes_null` → 同上 E0559
   - `test_settings_default_scheduled_checksum_action_is_skip_mismatched` → 编译错误 E0609: no field `scheduled_checksum_action` on type `Settings`
2. **server/settings_test.rs**（新文件）：新增 2 个测试
   - `test_get_settings_returns_scheduled_checksum_action_default` → 编译错误 E0609（Settings 无此字段）
   - `test_update_settings_persists_scheduled_checksum_action` → 同上

### GREEN（最小实现，确认通过）
- 实现 5 个步骤的全部代码后：
  - `cargo test --test task_manager_test` → 15 passed; 0 failed
  - `cargo test --test settings_test` → 2 passed; 0 failed
  - `cargo test`（全量）→ 全部 test result: ok，0 failed，无 error[

## Files Changed
- `crates/core/src/task_manager.rs`（TaskEvent 字段 + 8 处构造点 + execute_release_phases 接线）
- `crates/core/src/models.rs`（Settings 字段 + 默认值）
- `crates/core/src/config.rs`（config_to_settings 补字段）
- `crates/server/src/routes/settings.rs`（SettingsResponse / get / UpdateSettingsBody / update）
- `crates/server/src/state.rs`（AppState::new 初始化补字段）
- `crates/core/tests/task_manager_test.rs`（3 个新测试 + 1 个既有测试补字段）
- `crates/server/tests/settings_test.rs`（新建，2 个 API 测试）

## Self-Review Findings
- 所有变更均为最小化改动，遵循既有代码风格（紧凑格式、.cloned() 模式、or_else 回退）
- 未引入新 warning（仅有既有的 max_concurrent / unused import 警告）
- `scheduled_checksum_action` 默认值 "skip_mismatched" 在 Settings::default()、config_to_settings、state.rs、get_settings 四处保持一致
- brief 提到的 `use crate::models::ChecksumMismatch/ChecksumAction` 显式 import 未添加，因为 `use crate::models::*;` 已全局导入，添加会触发 unused import 警告
- brief 文件列表提到 scheduler_loop.rs，但 Step 5 实际改的是 task_manager.rs 的 execute_release_phases；scheduler_loop 仅提交任务到 task_manager，无需改动

## Risk Signal Self-Report
- **低风险**：execute_release_phases 的 settings→ChecksumAction→sync_releases 接线由编译保证正确（字段已存在、签名已匹配 Task 2），但未单独编写端到端单元测试（需要真实 release sync + 实际文件 checksum 不匹配场景）。字符串映射逻辑为简单 match 表达式，brief 指定内联实现，风险极低。
- **无风险**：新增字段均有默认值，向后兼容；既有 TaskEvent 序列化新增 nullable 字段，不影响前端消费。
