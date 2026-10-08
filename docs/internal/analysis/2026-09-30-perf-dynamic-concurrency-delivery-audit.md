# 交付审计报告：高性能低资源 Git Client（`feature/perf-dynamic-concurrency`）

> **审计日期**: 2026-09-30
> **审计分支**: `feature/perf-dynamic-concurrency`（5 commits, 40 files, +1733/-1280 lines）
> **审计方法**: 4 个独立 subagent 交叉审核（P0 范围 / P1 范围 / P2+回归 / 编译+质量）
> **VOC 来源**: `docs/internal/analysis/2026-09-30-git-performance-voc-analysis.md`
> **状态**: 需修复后重新评审

---

## 1. 审计结论摘要

| 维度 | 结论 |
|------|------|
| **P0 完成率** | 3/3 核心逻辑已实现，但存在配置链路断裂和优化失效问题 |
| **P1 完成率** | 5/5 核心逻辑已实现，但存在并发叠加过激和优先级遗漏问题 |
| **P2 完成率** | 2.5/3，GitBackend trait 优秀，进度流式输出前端断裂，路径去重测试无效 |
| **编译** | Rust 编译通过、Clippy 零警告、fmt 零偏差、683+ 测试全部通过 |
| **新缺陷** | 发现 13 个问题（1 个高危 / 4 个中危 / 8 个低危） |
| **总体评级** | **B+（良好，需修复后方可合入）** |

**核心判断**: 开发团队声称"全部处理完 P0-P2"不完全准确。虽然所有功能项均有实质性代码实现（非空壳），但存在 1 个高危缺陷（前端进度流不可用）、4 个中危缺陷（并发叠加过激、配置无法持久化、mtime 优化失效、无关文档删除）需要修复后方可合入。

---

## 2. 范围审计详情

### 2.1 P0 — 立即实施项

#### P0-1: 分离源码/Release 信号量 — ✅ 已实现（核心逻辑正确，配置链路断裂）

**实现正确点**:
- `task_manager.rs:267-271` — `WorkerKind::semaphore_kind()` 正确映射 Sync/Preview → Git，Release/ReleasePreview → Release
- 4 个 `with_backoff_retry` 调用点均传入正确信号量
- backoff 等待期间 `drop(_permit)` 释放信号量 — 正确
- `scheduler_loop.rs:81-94` — 调度器正确分离 git/release 槽位，使用 `continue` 跳过满载类型

**问题 P1-A: `max_concurrent_release_syncs` 无法通过配置文件设置**
- `crates/core/src/config.rs:78` — `ConfigSettings` 结构体缺少 `max_concurrent_release_syncs` 字段
- `crates/core/src/config.rs:814` — `config_to_settings()` 硬编码 `max_concurrent_release_syncs: None`，永远使用默认值 2
- **影响**: 用户无法通过 config.json 配置此参数，只能直接操作数据库
- **严重度**: P1

**问题 P1-B: `ConfigRepo::save_settings` 未持久化该字段**
- `crates/core/src/db/repository/config.rs:287-288` — 只保存 `max_concurrent_syncs`，未保存 `max_concurrent_release_syncs`
- **影响**: 即使通过 API 修改了该值，重启后丢失
- **严重度**: P1

#### P0-2: 文件比较 mtime 快速路径 — ✅ 已实现（逻辑正确，但优化实际失效）

**实现正确点**:
- `sync.rs:129` — 先比较 size，不同则直接返回 false
- `sync.rs:132-135` — 再比较 mtime，相同则跳过全量读取
- 最后 fallback 到逐字节比较 — 顺序正确

**问题 P1-C: `std::fs::copy` 不保留 mtime，导致后续同步快速路径无法命中**
- `sync.rs:283` — `apply_sync` 使用 `std::fs::copy(&src_file, &dest_file)`，此函数不保留源文件 mtime
- **影响**: 同步后目标文件 mtime 为当前时间，下次同步时源/目标 mtime 不同，快速路径失效，仍需全量读取
- **严重度**: P1

**问题 P2-A: 缺少 mtime 快速路径正向命中测试**
- 测试中 `set_old_mtime()` 只用于确保 mtime 不同（走内容比较路径）
- 缺少"mtime 相同 + size 相同 → 跳过读取"的正向场景测试
- 缺少"mtime 相同 + size 相同 + 内容不同"的误报场景测试
- **严重度**: P2

#### P0-3: `available_permits` 准确化 — ✅ 已实现（正确）

**实现正确点**:
- `task_manager.rs:648-659` — 返回 `effective_max - git_running`，符合需求
- `task_manager.rs:662-673` — `available_release_permits()` 返回 `max_release - release_running`
- `scheduler_loop.rs:84-93` — 调度器正确使用新 API 并为手动操作保留槽位
- `try_lock` 失败时回退到 `semaphore.available_permits()` — 合理的降级策略

**说明（非缺陷）**: 任务在获取信号量前已计入 `running` map，导致 `available_permits` 偏保守。这是安全方向（少提交一个任务，下一 tick 修正），可接受。

---

### 2.2 P1 — 短期实施项

#### P1-1: 动态并发调节（系统负载） — ✅ 已实现

**实现正确点**:
- `load_monitor.rs` — `LoadMonitor` trait + `SysinfoLoadMonitor` 实现，滞回控制阈值正确（CPU 80%/60%、内存 85%/70%）
- `task_manager.rs:676-696` — `effective_max_concurrency()` 统一整合负载和活动感知
- `load_monitor.rs:65` — 后台线程每 5 秒采样一次

**问题 P2-B: 采样线程 spawn 失败被静默忽略**
- `load_monitor.rs:130` — `.ok()` 丢弃 `spawn()` 结果
- **影响**: 线程启动失败时 `is_load_high()` 永远返回 `false`，负载监控被静默禁用
- **严重度**: P2

**问题 P2-C: 数据过期时回退到全并发而非保守降级**
- `load_monitor.rs:144-149` — 采样数据超过 60 秒未更新时返回 `false`（全并发）
- **影响**: 监控线程死亡时系统无保护运行
- **严重度**: P2

#### P1-2: 预留槽位（手动 > 调度） — ✅ 已实现（边界缺陷）

**问题 P1-D: `effective_max=1` 时预留槽位归零**
- `scheduler_loop.rs:84` — `git_reserved = RESERVED_SLOTS_FOR_MANUAL.min(git_effective_max.saturating_sub(1))`
- 当高负载+前台活动导致 `effective_max_concurrency()` 返回 1 时，`git_reserved = 1.min(0) = 0`
- **影响**: 调度器可占用唯一槽位，手动操作被阻塞——恰恰是最需要保护的场景
- **严重度**: P1

#### P1-3: Release 资产并行下载 — ✅ 已实现

**实现正确点**:
- `releases.rs:526-527` — `JoinSet` + `Semaphore` 结构化并发，`MAX_CONCURRENT_ASSET_DOWNLOADS=3` 合理
- 错误聚合完整（`download_errors` 收集所有失败）
- 下载前有磁盘空间检查

**问题 P2-D: 阻塞 I/O 在 async 上下文中**
- `releases.rs:631-676` — `std::fs::rename`、`std::fs::remove_file`、`std::fs::copy` 在 async task 中直接调用
- `releases.rs:602` — `compute_sha256` 使用同步 `std::fs::File` 读取整个文件
- **影响**: 大文件时阻塞 tokio worker 线程
- **严重度**: P2

**问题 P2-E: 并行下载无取消支持**
- 不检查 `CancellationToken`，用户取消任务后下载继续到完成
- **严重度**: P2

#### P1-4: 进程优先级降低 — ⚠️ 部分实现

**实现正确点**:
- Windows: `BELOW_NORMAL_PRIORITY_CLASS` (0x00004000) + `CREATE_NO_WINDOW` (0x08000000) — 正确
- `base_command()` 被所有 git 子命令复用 — 一致性良好

**问题 P1-E: Linux 缺少 `ionice`**
- `git.rs:68-71` — 只使用 `nice -n 10`，未设置 I/O 调度优先级
- VOC 明确要求 "nice/ionice"，git clone 是 I/O 密集型操作
- **严重度**: P1

**问题 P2-F: `nice` 不可用时无 fallback**
- 某些最小化容器环境可能没有 `nice` 命令，导致整个 git 操作失败
- **严重度**: P2

#### P1-5: 前台活动感知 — ✅ 已实现（叠加逻辑有问题）

**实现正确点**:
- `activity_tracker.rs` — 中间件全局注册正确
- SSE 流和健康检查正确排除，30 秒窗口和 0.5 降级因子符合 VOC 要求

**问题 P1-F: 负载高 + 前台活跃时双重乘积降并发过于激进**
- `task_manager.rs:680-693` — 先 `× 0.5`（负载），再 `× 0.5`（前台），结果 `max × 0.25`
- 例如 `max=4` 时，两个条件同时满足，并发从 4 降到 1
- 规格要求 `min(load_reduced, activity_reduced)` = `min(2, 2) = 2`，实现给出 `1`
- **影响**: 结合 P1-D（`effective_max=1` 时 reserved=0），调度器将完全无法提交任务
- **严重度**: P1

---

### 2.3 P2 — 中期考虑项

#### P2-1: Git 进度流式输出 — ⚠️ 后端完成，前端断裂

**后端实现质量高**:
- `git.rs` — `cmd.spawn()` + piped stderr 逐行读取，`parse_progress_line()` 正则解析，1 秒节流
- 单元测试覆盖 receiving/counting/resolving/非进度行/空行 5 种场景
- 事件链路 `TaskEvent::CloneProgress` → `event_bridge` → SSE 完整

**问题 P0-A（高危）: 前端 SSE 回调未处理 `clone_progress` 事件**
- `frontend/src/components/DockCenterView.tsx:470-480` — `subscribeToTask` 回调仅处理 `phase_change` 和 `task_completed`
- `clone_progress` 事件被忽略，`taskProgress` Map 永远不会收到 clone 进度数据
- 虽然 `SyncItemRow.tsx:95` 和 `SyncItemTableRow.tsx:58` 添加了渲染逻辑，但数据源为空
- **影响**: 用户无法看到 clone 进度，整个 P2-1 功能对用户不可用
- **严重度**: 高危

#### P2-2: GitBackend trait 抽象 — ✅ 优秀

- `GitBackend` trait 定义清晰，`CliGitBackend` 正确实现
- `sync.rs` 依赖注入干净（`git_backend: &Arc<dyn GitBackend>`）
- 所有测试已更新适配
- **无问题**

#### P2-3: 按仓库路径去重并行 — ⚠️ 功能可用，测试无效

**问题 P2-G: 测试是同义反复**
- `test_path_dedup_different_items_same_repo_not_blocked` 仅验证 HashMap 不包含另一个 key
- 没有创建两个任务、没有验证并行执行、没有涉及同一仓库不同路径
- **严重度**: 低

---

## 3. 新缺陷与回归问题汇总

### 3.1 交叉审核确认的缺陷清单

| # | 严重度 | 缺陷描述 | 文件:行号 | 发现者 |
|---|--------|---------|-----------|--------|
| **D1** | **高危** | 前端 `clone_progress` SSE 事件未处理，进度流功能不可用 | `DockCenterView.tsx:470-480` | P2 审计 + P2 范围 |
| **D2** | **中危** | `effective_max_concurrency()` 多因素叠加用顺序乘法而非 `min()`，过度降并发 | `task_manager.rs:680-693` | P1 审计 + P2 审计 |
| **D3** | **中危** | `max_concurrent_release_syncs` 无法通过配置文件设置且不持久化 | `config.rs:78` + `config.rs:814` + `config.rs:287` | P0 审计 |
| **D4** | **中危** | `std::fs::copy` 不保留 mtime，导致后续同步快速路径失效 | `sync.rs:283` | P0 审计 |
| **D5** | **中危** | 无关文档删除混入性能优化分支（Feature Flag 文档、architecture DI 章节、VOC 分析报告） | `docs/` 多个文件 | P2 审计 + 质量审计 |
| **D6** | **P1** | `effective_max=1` 时预留槽位归零，手动操作被阻塞 | `scheduler_loop.rs:84` | P1 审计 |
| **D7** | **P1** | Linux 缺少 `ionice` I/O 优先级设置 | `git.rs:68-71` | P1 审计 |
| **D8** | **P2** | 采样线程 spawn 失败被静默忽略 | `load_monitor.rs:130` | P1 审计 |
| **D9** | **P2** | 数据过期时回退到全并发而非保守降级 | `load_monitor.rs:144-149` | P1 审计 |
| **D10** | **P2** | Release 下载中阻塞 I/O 在 async 上下文 + `compute_sha256` 同步阻塞 | `releases.rs:602,631-676` | P1 审计 + P2 审计 |
| **D11** | **P2** | `releases.rs` 并行下载中 `sem.acquire()` 错误未处理 | `releases.rs:573` | P2 审计 |
| **D12** | **P2** | `nice` 不可用时无 fallback + `log_commit_date` 硬编码 magic number | `git.rs:68,330` | P1 审计 + 质量审计 |
| **D13** | **低** | P2-3 路径去重测试是同义反复，无实际验证价值 | `sync_test.rs` | P2 审计 |

### 3.2 编译与测试状态

| 检查项 | 结果 | 说明 |
|--------|------|------|
| `cargo build --release` | ✅ 通过 | 2m16s，无错误 |
| `cargo clippy -- -D warnings` | ✅ 通过 | 零警告 |
| `cargo fmt --check` | ✅ 通过 | 零偏差 |
| `cargo test` | ✅ 全部通过 | 683+ 测试 |
| 前端 `npm run build` | ⚠️ 预存问题 | TypeScript 4.2.2 不支持 `allowImportingTsExtensions`（非本分支引入） |

### 3.3 测试覆盖缺口

| 缺失测试场景 | 严重度 |
|-------------|--------|
| `effective_max_concurrency()` 动态调整逻辑（高负载减半、前端活跃减半、叠加场景） | P1 |
| `available_release_permits()` | P2 |
| `activity_tracker` 中间件 + `is_frontend_active()` | P2 |
| 并行资产下载（`JoinSet` + `Semaphore`）集成测试 | P2 |
| mtime 快速路径正向命中 + 误报场景 | P2 |
| Clone 进度回调端到端测试 | P2 |

---

## 4. 最优修复方案建议

### 4.1 必须修复（阻断合入）

#### 修复方案 R1: 前端 `clone_progress` 事件处理（对应 D1）

**文件**: `frontend/src/components/DockCenterView.tsx`

在 `subscribeToTask` 回调中添加 `clone_progress` 事件处理：

```tsx
// 在现有 phase_change / task_completed 分支后添加：
else if (event.type === 'clone_progress' && event.data) {
  const { phase, current, total } = event.data;
  setTaskProgress(prev => new Map(prev).set(event.task_id, { phase, current, total }));
}
```

同时确保 SSE 事件类型定义中包含 `clone_progress`（`frontend/src/domain.ts`）。

#### 修复方案 R2: `effective_max_concurrency()` 叠加逻辑（对应 D2）

**文件**: `crates/core/src/task_manager.rs:680-693`

将顺序乘法改为分别计算后取最小值：

```rust
fn effective_max_concurrency(&self) -> usize {
    let base = self.config.max_concurrent_syncs;
    
    // 负载因子：高负载时减半
    let load_factor = if self.load_monitor.is_load_high() { 0.5 } else { 1.0 };
    // 活动因子：前台活跃时减半
    let activity_factor = if self.is_frontend_active() { 0.5 } else { 1.0 };
    
    // 取两个因子的较小值（更保守的那个），而非乘积
    let effective_factor = load_factor.min(activity_factor);
    
    (base as f64 * effective_factor).round() as usize
}
```

#### 修复方案 R3: `max_concurrent_release_syncs` 配置链路（对应 D3）

**文件**: `crates/core/src/config.rs` + `crates/core/src/db/repository/config.rs`

1. `ConfigSettings` 结构体添加 `max_concurrent_release_syncs: Option<u32>` 字段
2. `config_to_settings()` 从配置文件读取该字段（移除硬编码 `None`）
3. `ConfigRepo::save_settings()` 添加持久化逻辑
4. 确保 API `/api/settings` 的 GET/PUT 均包含该字段

#### 修复方案 R4: `apply_sync` 保留 mtime（对应 D4）

**文件**: `crates/core/src/sync.rs:283`

在 `std::fs::copy` 后保留源文件 mtime：

```rust
std::fs::copy(&src_file, &dest_file)?;
// 保留源文件 mtime，确保下次同步 mtime 快速路径可命中
if let Ok(metadata) = std::fs::metadata(&src_file) {
    if let Ok(mtime) = metadata.modified() {
        let _ = filetime::set_file_mtime(&dest_file, filetime::FileTime::from(mtime));
    }
}
```

需在 `crates/core/Cargo.toml` 添加 `filetime` 依赖。

#### 修复方案 R5: 无关文档删除拆分（对应 D5）

将以下文档删除移到独立 PR：
- `docs/explanation/architecture.md` — DI 架构章节（应恢复，因本分支新增了 `GitBackend`、`LoadMonitor` 等 trait，DI 架构表需更新而非删除）
- `docs/explanation/design-philosophy.md` — Feature Classification 章节
- `docs/contributing/contributing.md` — Feature Flag 开发指南
- `docs/internal/analysis/2026-09-30-modular-features-voc-analysis.md` — VOC 分析报告

### 4.2 建议修复（不阻断但强烈推荐）

#### 修复方案 R6: 预留槽位边界保护（对应 D6）

**文件**: `crates/server/src/scheduler_loop.rs:84`

```rust
// 确保至少为手动操作保留 1 个槽位（当 effective_max >= 2 时）
let git_reserved = if git_effective_max >= 2 {
    RESERVED_SLOTS_FOR_MANUAL.min(git_effective_max.saturating_sub(1))
} else {
    // effective_max == 1 时，调度器不提交，全部留给手动操作
    1
};
```

#### 修复方案 R7: Linux 添加 `ionice`（对应 D7）

**文件**: `crates/core/src/git.rs:68-71`

```rust
fn base_command(&self, args: &[&str]) -> Command {
    #[cfg(target_os = "linux")]
    {
        // nice + ionice 组合设置 CPU 和 I/O 优先级
        let mut cmd = Command::new("ionice");
        cmd.args(["-c", "2", "-n", "7", "nice", "-n", "10", "git"]);
        cmd.args(args);
        cmd
    }
    // ... 其他平台不变
}
```

同时添加 `nice`/`ionice` 不可用时的 fallback：

```rust
// 如果 ionice/nice 不存在，直接执行 git
// 可通过 which/Command::new("ionice").output() 预检
```

#### 修复方案 R8: 采样线程健壮性（对应 D8 + D9）

**文件**: `crates/core/src/load_monitor.rs`

1. `spawn()` 失败时记录 `error!` 日志而非静默忽略
2. 数据过期时保守降并发（返回 `true`）而非全并发：

```rust
fn is_load_high(&self) -> bool {
    let sample = self.last_sample.read();
    match &*sample {
        Some(s) if s.is_fresh() => s.cpu_high || s.mem_high,
        Some(_) => {
            warn!("load_monitor: sample stale, conservatively assuming high load");
            true  // 保守降并发
        }
        None => false,  // 启动初期无数据，不限制
    }
}
```

### 4.3 后续优化（可独立处理）

| # | 修复项 | 文件 | 严重度 |
|---|--------|------|--------|
| R9 | Release 下载中阻塞 I/O 改用 `tokio::fs` 或 `spawn_blocking` | `releases.rs:602,631-676` | P2 |
| R10 | `sem.acquire()` 添加错误处理 | `releases.rs:573` | P2 |
| R11 | `log_commit_date` 复用 `set_low_priority()` | `git.rs:330` | P2 |
| R12 | P2-3 测试改为实际验证并行执行 | `sync_test.rs` | 低 |
| R13 | 补充 `effective_max_concurrency()` 单元测试 | `task_manager_test.rs` | P2 |
| R14 | 补充 `activity_tracker` 中间件测试 | 新增测试文件 | P2 |
| R15 | `SyncItemTableRow.tsx` phase 显示使用 `getPhaseLabel()` i18n | `SyncItemTableRow.tsx:62` | 低 |

---

## 5. 审计矩阵

| VOC 需求项 | 优先级 | 实现状态 | 核心质量 | 阻断缺陷 | 建议修复 |
|-----------|--------|---------|---------|---------|---------|
| 分离源码/Release 信号量 | P0 | ✅ 已实现 | 正确 | D3（配置断裂） | R3 |
| 文件比较 mtime 快速路径 | P0 | ✅ 已实现 | 逻辑正确 | D4（优化失效） | R4 |
| `available_permits` 准确化 | P0 | ✅ 已实现 | 正确 | 无 | — |
| 动态并发调节 | P1 | ✅ 已实现 | 基本正确 | D2（叠加过激） | R2 |
| 预留槽位 | P1 | ✅ 已实现 | 边界缺陷 | D6（归零问题） | R6 |
| Release 并行下载 | P1 | ✅ 已实现 | 正确 | 无 | R9/R10 |
| 进程优先级降低 | P1 | ⚠️ 部分实现 | 缺 ionice | D7 | R7 |
| 前台活动感知 | P1 | ✅ 已实现 | 叠加问题 | D2（与动态调节共用） | R2 |
| Git 进度流式输出 | P2 | ⚠️ 后端完成 | 前端断裂 | D1（高危） | R1 |
| GitBackend trait | P2 | ✅ 已实现 | 优秀 | 无 | — |
| 路径去重并行 | P2 | ⚠️ 功能可用 | 测试无效 | 无 | R12 |

---

## 6. 审计结论

### 6.1 范围完整性

开发团队声称"全部处理完 P0-P2"**基本属实但需修正**：
- 11 个需求项中，8 个完全实现，2 个部分实现（进程优先级缺 ionice、进度流前端断裂），1 个测试无效
- 所有功能项均有实质性代码实现，无空壳代码
- 但存在配置链路断裂（D3）、优化实际失效（D4）、前端功能不可用（D1）等问题

### 6.2 新缺陷评估

- **1 个高危缺陷**（D1: 前端进度流不可用）必须修复后方可合入
- **4 个中危缺陷**（D2-D5）影响核心功能正确性，建议修复后合入
- **8 个低危缺陷**可在后续迭代中处理

### 6.3 编译与测试

- Rust 编译/Clippy/fmt/测试全部通过 — 代码质量良好
- 但测试覆盖存在缺口，核心动态逻辑（`effective_max_concurrency`）无单元测试

### 6.4 文档管理

- 无关文档删除混入性能优化分支，建议拆分

### 6.5 建议

**判定: 需修复后重新评审**

开发团队需优先修复 R1-R5（阻断项），建议同时修复 R6-R8（强烈推荐项），完成后提交重新审计。
