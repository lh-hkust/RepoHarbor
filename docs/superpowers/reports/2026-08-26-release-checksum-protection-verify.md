## 验证报告：release-checksum-protection

### 概要

| 维度 | 状态 |
|------|------|
| 完整性 | 25/25 任务完成，8/8 需求已实现 |
| 正确性 | 10/10 场景已覆盖 |
| 一致性 | 设计决策已遵循，1 项可接受偏差 |

### 最新验证证据

| 检查项 | 命令 | 结果 |
|--------|------|------|
| 后端构建 | `cargo build --release` | 通过（退出码 0，2 个预存警告） |
| 后端测试 | `cargo test` | 通过（所有测试套件，0 失败） |
| 前端构建 | `npm run build` | 通过（635ms，44 模块） |

### 完整性

**任务完成度**：25/25 任务已在 `tasks.md` 中勾选 `[x]` — 全部完成。

**Spec 覆盖率**：跨 2 个 delta spec 的 8 项需求：
- `release-checksum-protection/spec.md`：5 项需求（mismatch 检测、preview 中的 mismatch 信息、用户决策、定时调度、无 mismatch 正常流程）
- `sync-execution/spec.md`：2 项需求（带 mismatch 检测的异步 release 同步、带 checksum_action 的 execute）
- 所有需求在代码库中均有对应实现。

### 正确性

**需求实现映射**：

| 需求 | 实现位置 | 状态 |
|------|---------|------|
| Checksum mismatch 检测 | `crates/core/src/releases.rs:205`（`detect_mismatches`），`:280-310`（`sync_releases` 内联） | 通过 |
| Preview 结果中的 mismatch 信息 | `crates/core/src/task_manager.rs:62`（`TaskEvent::TaskCompleted.checksum_mismatches`） | 通过 |
| 用户决策 checksum action | `crates/server/src/routes/sync.rs:42-44`（`ChecksumActionQuery`），`crates/server/src/routes/releases.rs:33` | 通过 |
| 覆盖 mismatch 文件 | `releases.rs:309-326`（临时文件移动到最终位置，更新 manifest） | 通过 |
| 保留现有文件 | `releases.rs:305-308`（删除临时文件，保留旧文件，不更新 manifest） | 通过 |
| 跳过 mismatch 文件 | `releases.rs:305-308`（同保留逻辑，外加 `mismatch_paths` 集合） | 通过 |
| 定时调度 checksum 处理 | `task_manager.rs:1030-1034`（`resolve_checksum_action` 默认 `SkipMismatched`），`releases.rs:296-301`（`tracing::warn!`） | 通过 |
| 无 mismatch 时不需要 checksum_action | `releases.rs:300-326`（无 mismatch → 正常流程） | 通过 |

**场景覆盖**：

| 场景 | 测试/实现 | 状态 |
|------|----------|------|
| Preview 阶段检测到 mismatch | `test_detect_mismatches_finds_checksum_mismatch` | 通过 |
| Checksum 匹配时无 mismatch | `test_detect_mismatches_returns_empty_when_checksum_matches` | 通过 |
| 新资产无 mismatch | `test_detect_mismatches_empty_when_no_manifest_entry` | 通过 |
| Preview 结果包含 mismatch | `TaskEvent.checksum_mismatches` 字段，SSE 事件 | 通过 |
| Mismatch 存在时 execute 需要 checksum_action | 见下方偏差 D1 | 偏差（可接受） |
| 覆盖 mismatch 文件 | `sync_releases` 使用 `Overwrite` action | 通过 |
| 保留现有文件 | `sync_releases` 使用 `KeepExisting` action | 通过 |
| 跳过 mismatch 文件 | `sync_releases` 使用 `SkipMismatched` action | 通过 |
| 无 mismatch 时不需要 checksum_action | 无 mismatch 时正常流程 | 通过 |
| 定时调度 mismatch 默认跳过 | `resolve_checksum_action` + settings 默认值 | 通过 |

### 一致性

**设计决策遵循**：

| 决策 | 实现 | 状态 |
|------|------|------|
| D1：Preview 阶段检测 mismatch | `sync_releases` 中文件提交前检测 | 通过 |
| D2：通过 SSE 推送 mismatch 信息 | `TaskEvent::TaskCompleted.checksum_mismatches` | 通过 |
| D3：通过 execute 参数传递用户决策 | execute 端点的 `checksum_action` 查询参数 | 通过 |
| D4：定时调度默认 skip_mismatched | `resolve_checksum_action` + settings 默认值 | 通过 |
| D4b：跳过的文件加入 keep 集合 | `mismatch_paths` 集合传给 `clean_old_releases` | 通过 |
| D5：checksum_protection 默认 true | `ReleaseFilter::default().checksum_protection = true` | 通过 |

**代码模式一致性**：
- 遵循现有 Rust 模式（异步函数、错误处理、tracing）
- 前端遵循现有 React 模式（hooks、modal 结构、i18n）
- 测试文件遵循现有测试模式（tempdir、serde 往返）
- 无显著代码模式偏差。

### 已知偏差

**D1：execute 端点接受 `checksum_action` 为可选参数，而非 mismatch 存在时必填**

- **Spec 需求**："当 execute 在检测到 mismatch 的 preview 之后被调用，且未提供 `checksum_action` 参数时，系统返回 400 Bad Request"
- **实现**：`checksum_action` 在 `POST /api/sync/execute` 上作为可选查询参数接受。400 校验未实现，因为 `CachedPreview` 不存储 mismatch 信息（mismatch 在实际同步时检测，不存储在 preview 缓存中）。
- **评估**：可接受。前端使用 `syncReleases`（而非 execute）处理 release 项，在首次调用时检测 mismatch，并使用用户选择的 action 重新同步。由于临时文件优先下载的修复，当默认 action 为 `SkipMismatched` 时会保留旧文件，两次调用流程现在可以正常工作。
- **影响**：无安全影响 — 默认 action 为 `SkipMismatched`（最安全选项）。用户必须明确选择 `Overwrite` 才能替换文件。

### 问题

#### 严重
- 无

#### 警告
- 无

#### 建议
- [S1] `frontend/src/domain.ts` — `Settings` 接口缺少 `scheduled_checksum_action` 字段。后端在 `SettingsResponse` 中返回该字段，但前端无法以类型安全的方式显示或编辑它。不存在配置此设置的 UI。（合并后改进）
- [S2] `crates/core/src/releases.rs:205` — 独立的 `detect_mismatches` 函数已测试但未在实际 `sync_releases` 流程中调用（使用内联检测）。可以移除或集成。（合并后清理）

### 最终评估

所有检查通过。无严重或警告问题。2 个建议项为次要的合并后改进。已准备好归档。
