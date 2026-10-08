# 第二轮交付审计报告：高性能低资源 Git Client（`feature/perf-dynamic-concurrency`）

> **审计日期**: 2026-10-08
> **审计分支**: `feature/perf-dynamic-concurrency`（含修复提交 `68e49772` + `a4203246` + 合并 `fix/ux-0.7.0`）
> **审计方法**: 4 个独立 subagent 交叉验证（D1-D5 阻断项 / D6-D9 推荐项+新缺陷 / D10-D13 低优项+合并检查 / 编译+测试复验）
> **基线**: [第一轮审计报告](2026-09-30-perf-dynamic-concurrency-delivery-audit.md)
> **VOC 来源**: `docs/internal/analysis/2026-09-30-git-performance-voc-analysis.md`
> **状态**: 基本通过，需修复 2 个测试失败后可合入

---

## 1. 审计结论摘要

| 维度 | 第一轮结论 | 第二轮结论 |
|------|-----------|-----------|
| **D1-D5 阻断缺陷** | 1 高危 + 4 中危，需修复后合入 | 4 完全修复 + 1 基本修复（低风险残留） |
| **D6-D9 推荐修复** | 4 项需修复 | 4 项全部修复 |
| **D10-D13 低优先级** | 4 项需修复 | 3 项修复 + 1 项未处理（D13） |
| **编译** | 全部通过 | Rust 编译/Clippy/fmt 全部通过 |
| **测试** | 683+ 全部通过 | 675 通过 / 2 失败（webhook keyring 测试） |
| **前端** | 预存 tsconfig 问题 | ✅ 编译通过 + 246 测试全通过 |
| **新缺陷** | 13 个 | 7 个新发现（1 阻断 / 2 低危 / 4 信息级） |
| **总体评级** | B+（需修复后重新评审） | **A-（修复 2 个测试后可合入）** |

**核心判断**: 开发团队声称"全部处理完上次审查问题"**基本属实**。13 个原始缺陷中 12 个已修复（含 3 个大部分修复），仅 D13（路径去重测试）被明确跳过未处理。修复质量整体良好，未引入高危新缺陷。但发现 2 个测试失败（webhook keyring 集成问题）需修复后方可合入。

---

## 2. 原始缺陷修复验证

### 2.1 D1-D5 阻断缺陷验证

| # | 原缺陷 | 修复状态 | 验证证据 | 残留风险 |
|---|--------|---------|---------|---------|
| **D1** | 前端 `clone_progress` SSE 未处理 | ✅ 已修复（低风险残留） | `DockCenterView.tsx` 新增 `clone_progress` 分支调用 `setTaskProgress`；`domain.ts` 新增 `clone_progress` 类型和 `percent` 字段；`SyncItemRow.tsx` / `SyncItemTableRow.tsx` 渲染 Chip 显示百分比 | `handleAction('sync')` 中 repo 级同步的内联 SSE 回调仍未处理 `clone_progress`，仅影响 repo 级批量同步进度展示 |
| **D2** | `effective_max_concurrency()` 顺序乘法 | ✅ 完全修复 | `task_manager.rs` 改为 `load_factor.min(activity_factor)`，最坏情况降至 50% 而非 25%；新增测试 `test_effective_max_concurrency_both_high_load_and_frontend_active` | 无 |
| **D3** | `max_concurrent_release_syncs` 配置断裂 | ✅ 完全修复 | `config.rs` 新增字段 + `config_to_settings()` 映射 + `save_settings()` 持久化 + `settings.rs` API 暴露含范围校验 `1..=100` | 无 |
| **D4** | `std::fs::copy` 不保留 mtime | ✅ 完全修复 | `sync.rs` 的 `apply_sync()` 和 `copy_dir_recursive()` 均添加 `filetime::set_file_mtime`；`Cargo.toml` 添加 `filetime` 依赖 | 无 |
| **D5** | 无关文档删除混入 | ✅ 完全修复 | `architecture.md`(+46)、`design-philosophy.md`(+33)、`contributing.md`(+74)、`modular-features-voc-analysis.md`(+705) 全部恢复，中英文版本同步 | 无 |

### 2.2 D6-D9 推荐修复验证

| # | 原缺陷 | 修复状态 | 验证证据 |
|---|--------|---------|---------|
| **D6** | `effective_max=1` 时预留槽位归零 | ✅ 修复 | `scheduler_loop.rs:84-93` — 当 `effective_max >= 2` 时正常计算，`effective_max < 2` 时 `reserved=1`，git 和 release 路径均覆盖 |
| **D7** | Linux 缺少 `ionice` | ✅ 修复 | `git.rs` 新增 `CommandMode` 枚举（`IoniceNice`/`NiceOnly`/`Direct`），`OnceLock` 缓存检测结果，`command_available()` 探测命令可用性，`base_command()` 和 `base_command_sync()` 均覆盖 |
| **D8** | 采样线程 spawn 失败静默忽略 | ✅ 修复 | `load_monitor.rs:129-131` — 移除 `.ok()`，改为 `if let Err(e) = spawn_result { tracing::error!(...) }` |
| **D9** | 数据过期回退全并发 | ✅ 修复 | `load_monitor.rs:146-153` — stale 数据时返回 `true`（保守降并发）并记录 `warn!` 日志 |

### 2.3 D10-D13 低优先级验证

| # | 原缺陷 | 修复状态 | 验证证据 | 残留 |
|---|--------|---------|---------|------|
| **D10** | 阻塞 I/O 在 async 上下文 | ⚠️ 大部分修复 | `compute_sha256` 改用 `spawn_blocking`；主下载路径 `rename/remove_file/copy` 改用 `tokio::fs::`；`disk_space::get_disk_usage` 通过 `spawn_blocking` 调用 | 5 处轻量 `std::fs::` 残留（`create_dir_all`/`metadata`/`remove_file`/`write`），影响较小 |
| **D11** | `sem.acquire()` 错误未处理 | ✅ 修复 | `releases.rs:537-548` — 改用 `match` 正确处理 `Err` 分支，返回 `SyncError::Other` | 无 |
| **D12** | `nice` 无 fallback + 硬编码 | ✅ 修复 | 三级 fallback（`IoniceNice`→`NiceOnly`→`Direct`）；`set_low_priority()` 使用命名常量；`log_commit_date` 通过 `base_command_sync()` 自动复用 | 无 |
| **D13** | 路径去重测试同义反复 | ❌ 未修复 | 提交 `2da32a9c` 的 commit message 明确跳过 P2-3；`sync_test.rs` 无 diff；`task_manager_test.rs` 仅涉及 temp dir 修复 | 测试仍无实际验证价值 |

---

## 3. 新发现缺陷

### 3.1 阻断级（需修复后合入）

| # | 严重度 | 缺陷 | 文件:位置 | 详情 |
|---|--------|------|-----------|------|
| **N1** | **阻断** | 2 个测试失败：webhook keyring 集成 | `crates/server/tests/settings_test.rs:972,1002` | `delete_webhook_url_sends_null` — 清除 webhook URL 时只推送 `webhook_url_set=false` 到 batch，未清除 DB 中的 `webhook_url` 键；`webhook_url_accepts_valid_https` — URL 存储在 keyring 中而非 DB，测试直接检查 DB 读取到 `None` |

**根因分析**: webhook URL 存储路径从 DB 迁移到 keyring 后，测试未同步更新。实现中 keyring 成功时不写 DB（仅写 `webhook_url_set=true`），但测试仍从 DB 读取 `webhook_url`。

**修复方案**:
- **方案 A（推荐）**: 修改测试，使其从 keyring 读取 webhook URL 而非 DB
- **方案 B**: 修改实现，keyring 成功时同时写 DB（双写），确保 `export_config` 等场景兼容

### 3.2 低危级

| # | 严重度 | 缺陷 | 文件:位置 | 详情 |
|---|--------|------|-----------|------|
| **N2** | 低 | `compute_effective_max_concurrency` 移除了 `.max(1)` 防御 | `task_manager.rs:695-715` | 当前常量（`LOAD_REDUCTION_FACTOR=0.5`）下安全，但若常量改为 <0.5 或 `base=0`（误配置），结果可能为 0，导致调度器无法提交任务 |
| **N3** | 低 | `base_command` 与 `base_command_sync` 代码重复 | `git.rs:64-96` 和 `git.rs:100-131` | ionice/nice/direct 命令构造逻辑在两个方法间重复，修改时需同步更新 |
| **N4** | 低 | 5 处 `std::fs::` 残留在 async 上下文 | `releases.rs:308,479,800,812,893,396` | `create_dir_all`/`metadata`/`remove_file`/`write` 等轻量操作，影响较小但严格来说仍阻塞 tokio 线程 |

### 3.3 信息级

| # | 严重度 | 缺陷 | 文件:位置 | 详情 |
|---|--------|------|-----------|------|
| **N5** | 信息 | `is_test_binary()` 名称匹配脆弱 | `settings.rs:9-15` | 通过检查可执行文件名是否包含 "test" 来跳过 restart 逻辑；任何名称含 "test" 的生产二进制会意外跳过 |
| **N6** | 信息 | `MAX_CONCURRENT_ASSET_DOWNLOADS` 硬编码 | `releases.rs` | 硬编码为 3，未与 `max_concurrent_release_syncs` 设置关联；建议文档明确区分两者控制层级 |
| **N7** | 信息 | `git_check` 端点同步执行外部命令 | `routes/mod.rs:74` | 使用 `std::process::Command` 同步执行 `git --version`，在 axum handler 中阻塞线程 |
| **N8** | 信息 | 错误消息 i18n 变更需确认前端兼容 | 多处路由文件 | 中文错误消息改为英文代码（如 `"sync_in_progress"`），前端通过 i18n 键显示；需确认前端错误处理能匹配新字符串 |

---

## 4. 编译与测试状态

### 4.1 编译

| 检查项 | 第一轮 | 第二轮 | 变化 |
|--------|--------|--------|------|
| `cargo build --release` | ✅ 通过 (2m16s) | ✅ 通过 (1.63s cached) | 持续通过 |
| `cargo clippy -- -D warnings` | ✅ 零警告 | ✅ 零警告 | 持续通过 |
| `cargo fmt --check` | ✅ 通过 | ✅ 通过 | 持续通过 |
| 前端 `npm run build` | ⚠️ 预存 tsconfig 问题 | ✅ 通过 (20.88s) | **已修复** |
| 前端 `npm test` | 未验证 | ✅ 246/246 通过 | **新增验证** |

### 4.2 测试

| 检查项 | 第一轮 | 第二轮 | 变化 |
|--------|--------|--------|------|
| `cargo test` | ✅ 683+ 全通过 | ❌ 675 通过 / 2 失败 | **回归** |
| 失败测试 | 无 | `settings_test::delete_webhook_url_sends_null` + `settings_test::webhook_url_accepts_valid_https` | 新引入（keyring 集成） |

### 4.3 测试覆盖增量

| 维度 | 数据 |
|------|------|
| Rust 新增/修改测试 | +1889 行（含 `repositories_api_test.rs` +435 行新文件） |
| 前端新增测试 | `AddSyncItemModal.test.tsx`(+238)、`BatchAddReposModal.test.tsx`(+484)、`RepositoryModal.test.tsx`(+83)、`SettingsView.test.tsx`(+311) |
| 新增 `effective_max_concurrency` 单元测试 | ✅ `test_effective_max_concurrency_both_high_load_and_frontend_active` |
| 仍缺失的测试 | `activity_tracker` 中间件、`available_release_permits()`、路径去重并行验证（D13） |

### 4.4 代码质量

| 检查项 | 结果 |
|--------|------|
| 调试语句残留（`println!`/`dbg!`/`eprintln!`） | ✅ 无 |
| `console.log` 前端调试语句 | ✅ 无 |
| 日志规范（structured fields, lowercase past-tense） | ✅ 合规（21 处 `tracing::` 调用） |
| 生产代码 `unwrap()` | ✅ 无新增 |
| 前端 chunk 大小 | ⚠️ 666KB（超 500KB 阈值，非阻断） |

---

## 5. 修复方案建议

### 5.1 必须修复（阻断合入）

#### 修复方案 R1: 修复 2 个 webhook 测试失败（对应 N1）

**文件**: `crates/server/tests/settings_test.rs:972,1002`

**方案 A（推荐 — 修改测试）**:
```rust
// delete_webhook_url_sends_null — 改为检查 keyring 而非 DB
let stored = keyring::get_credential("webhook_url").unwrap_or(None);
assert!(stored.is_none(), "webhook_url should be cleared from keyring");
let set_flag = settings_repo.get("webhook_url_set").unwrap_or(None);
assert_eq!(set_flag.as_deref(), Some("false"));

// webhook_url_accepts_valid_https — 改为检查 keyring
let stored = keyring::get_credential("webhook_url").unwrap_or(None);
assert_eq!(stored.as_deref(), Some("https://8.8.8.8/webhook"));
```

**方案 B（修改实现 — DB 双写）**:
```rust
// settings.rs — keyring 成功时同时写 DB
Some(Some(v)) => {
    if let Err(e) = keyring::store_credential("webhook_url", &v) {
        batch.push(("webhook_url".to_string(), v.clone()));
    } else {
        batch.push(("webhook_url".to_string(), v)); // 双写 DB
        batch.push(("webhook_url_set".to_string(), "true".to_string()));
    }
}
// Some(None) 分支也需清除 DB 中的 webhook_url 键
Some(None) => {
    let _ = keyring::delete_credential("webhook_url");
    batch.push(("webhook_url".to_string(), "".to_string())); // 清除 DB
    batch.push(("webhook_url_set".to_string(), "false".to_string()));
}
```

### 5.2 建议修复（不阻断但推荐）

#### 修复方案 R2: 恢复 `.max(1)` 防御（对应 N2）

**文件**: `crates/core/src/task_manager.rs:695-715`

```rust
((base as f64) * effective_factor).round() as usize
// 改为：
((base as f64) * effective_factor).round().max(1.0) as usize
```

#### 修复方案 R3: D13 路径去重测试改为实际并行验证（对应 D13）

**文件**: `crates/core/tests/task_manager_test.rs`

编写真正的并行验证测试：创建两个指向同一仓库不同路径的同步项，提交后验证两者可同时进入 `running` 状态。

#### 修复方案 R4: 残留 `std::fs::` 改用 `tokio::fs`（对应 N4）

**文件**: `crates/core/src/releases.rs:308,479,800,812,893,396`

将 `std::fs::create_dir_all`/`metadata`/`remove_file`/`write` 改为 `tokio::fs::` 等价函数。

### 5.3 后续优化（可独立处理）

| # | 修复项 | 文件 | 严重度 |
|---|--------|------|--------|
| R5 | `base_command` 与 `base_command_sync` 提取共享参数构造逻辑 | `git.rs` | 低 |
| R6 | `is_test_binary()` 改用 `cfg!(test)` 或环境变量 | `settings.rs:9-15` | 信息 |
| R7 | `MAX_CONCURRENT_ASSET_DOWNLOADS` 文档说明或改为可配置 | `releases.rs` | 信息 |
| R8 | `git_check` 端点改用 `tokio::process::Command` 或 `spawn_blocking` | `routes/mod.rs:74` | 信息 |
| R9 | 确认前端错误处理匹配新的英文错误代码 | 前端多处 | 信息 |
| R10 | 前端 chunk 代码分割 | `frontend/` | 信息 |

---

## 6. 审计矩阵

### 6.1 原始缺陷修复追踪

| # | 原缺陷 | 严重度 | 第一轮状态 | 第二轮状态 | 修复质量 |
|---|--------|--------|-----------|-----------|---------|
| D1 | 前端 clone_progress SSE | 高危 | 未修复 | ✅ 已修复（低残留） | 良好 |
| D2 | 并发叠加顺序乘法 | 中危 | 未修复 | ✅ 完全修复 | 优秀 |
| D3 | 配置链路断裂 | 中危 | 未修复 | ✅ 完全修复 | 优秀 |
| D4 | mtime 不保留 | 中危 | 未修复 | ✅ 完全修复 | 优秀 |
| D5 | 无关文档删除 | 中危 | 未修复 | ✅ 完全修复 | 优秀 |
| D6 | 预留槽位归零 | P1 | 未修复 | ✅ 完全修复 | 优秀 |
| D7 | 缺少 ionice | P1 | 未修复 | ✅ 完全修复 | 优秀 |
| D8 | spawn 失败静默 | P2 | 未修复 | ✅ 完全修复 | 良好 |
| D9 | 数据过期全并发 | P2 | 未修复 | ✅ 完全修复 | 优秀 |
| D10 | 阻塞 I/O async | P2 | 未修复 | ⚠️ 大部分修复 | 良好 |
| D11 | sem.acquire 未处理 | P2 | 未修复 | ✅ 完全修复 | 优秀 |
| D12 | nice fallback + 硬编码 | P2 | 未修复 | ✅ 完全修复 | 优秀 |
| D13 | 测试同义反复 | 低 | 未修复 | ❌ 未处理 | — |

### 6.2 新缺陷汇总

| # | 严重度 | 缺陷 | 阻断合入 | 建议修复方案 |
|---|--------|------|---------|------------|
| N1 | **阻断** | 2 个 webhook 测试失败 | 是 | R1 |
| N2 | 低 | `.max(1)` 防御移除 | 否 | R2 |
| N3 | 低 | base_command 代码重复 | 否 | R5 |
| N4 | 低 | 5 处 std::fs 残留 | 否 | R4 |
| N5 | 信息 | is_test_binary 脆弱 | 否 | R6 |
| N6 | 信息 | MAX_CONCURRENT 硬编码 | 否 | R7 |
| N7 | 信息 | git_check 同步执行 | 否 | R8 |
| N8 | 信息 | 错误消息 i18n 兼容 | 否 | R9 |

---

## 7. 审计结论

### 7.1 修复完整性评估

开发团队声称"全部处理完上次审查问题"**基本属实**：
- 13 个原始缺陷中，**10 个完全修复**，**2 个大部分修复**（D1 低残留、D10 轻量残留），**1 个未处理**（D13 被明确跳过）
- 修复质量整体优秀，多数修复方案与审计建议一致或更优
- 未引入高危新缺陷，修复提交干净（无调试残留、无新 unwrap、无竞态条件）

### 7.2 阻断项

仅剩 **1 个阻断项**：
- N1: 2 个 webhook 测试失败（keyring 集成问题）— 需修复测试或实现后可合入

### 7.3 编译与测试

- Rust 编译/Clippy/fmt 全部通过 — 代码质量优秀
- 前端编译和测试首次全部通过 — **显著改善**
- 2 个测试失败为 keyring 集成问题，非生产代码 bug
- 测试覆盖大幅增加（+1889 行），核心动态逻辑已有单元测试

### 7.4 判定

**判定: 修复 1 个阻断项（N1）后可合入**

开发团队需修复 N1（2 个 webhook 测试失败），建议同时处理 D13（路径去重测试）和 N2（`.max(1)` 防御），完成后可直接合入，无需再次审计。

---

## 8. 附录：与第一轮审计对比

| 维度 | 第一轮 | 第二轮 | 改善 |
|------|--------|--------|------|
| 阻断缺陷数 | 5 (1 高危 + 4 中危) | 1 (测试失败) | -80% |
| 总缺陷数 | 13 | 8 (1 阻断 + 3 低 + 4 信息) | -38% |
| 编译通过 | ✅ | ✅ | 持续 |
| 测试通过 | ✅ 683+ | ❌ 675/677 | 回归（keyring） |
| 前端编译 | ⚠️ 预存问题 | ✅ 通过 | **修复** |
| 前端测试 | 未验证 | ✅ 246/246 | **新增** |
| 测试覆盖 | 缺口多 | +1889 行 | **显著改善** |
| 总体评级 | B+（需修复后重新评审） | A-（修复 1 项后可合入） | **提升** |
