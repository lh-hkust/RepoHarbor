# 验证报告：git-platform-abstraction（第三轮）

## 摘要

| 维度 | 状态 |
|------|------|
| 完整性 | 49/49 任务完成 |
| 正确性 | 2 个 IMPORTANT 问题 |
| 一致性 | 设计文档一致，无矛盾 |

## 验证证据

- `cargo test --workspace`：467 passed, 0 failed, 3 ignored（2026-09-09T15:25Z）
- `npm run build`：built in 604ms, exit 0（2026-09-09T15:25Z）
- 代码审查：87 文件, +7385/-360

## 7 项检查结果

| # | 检查项 | 结果 |
|---|--------|------|
| 1 | tasks.md 全部任务已完成 [x] | PASS |
| 2 | 实现符合 design.md 高层设计决策 | PASS |
| 3 | 实现符合 Design Doc | PASS |
| 4 | 能力规格场景全部通过 | PASS（with caveats） |
| 5 | proposal.md 目标已满足 | PASS |
| 6 | delta spec 与 design doc 无矛盾 | PASS |
| 7 | 设计文档可定位 | PASS |

## 代码审查发现

### IMPORTANT（必须修复）

#### I1: releases API 端点未传递 token

**文件**: `crates/server/src/routes/releases.rs:38, 176`

`list_releases` 和 `classify` 处理器调用 `platform.fetch_releases()` 时 token 参数为 `None`，即使 `state.platform_token_repo` 可用。私有仓库的 releases API 请求将失败。

**修复**: 在两个处理器中从 `state.platform_token_repo.get_token(platform_name)` 获取 token 并传递。

#### I2: GitLab release assets size 为 0，破坏下载验证

**文件**: `crates/core/src/platform/gitlab.rs:155`

GitLab release link assets 创建时 `size: 0`。`releases.rs` 中下载验证检查 `metadata.len() == asset.size`，size 为 0 时验证失败，导致 GitLab release 同步不工作。

**修复**: 在 `releases.rs` 的下载验证中，当 `asset.size == 0` 时跳过 size 检查（仅验证文件存在）。

### WARNING（建议修复，修复安全且局部）

#### W1: extract_base_url 强制 HTTPS

**文件**: `crates/core/src/platform/detection.rs:32`

`extract_base_url` 对自建 GitLab 实例始终返回 `https://` scheme，即使原始 URL 使用 `http://`。内部 HTTP-only GitLab 实例的 API 请求将失败。

**修复**: 保留原始 scheme。

#### W2: GitLab fetch_releases 未处理 429/403 限流响应

**文件**: `crates/core/src/platform/gitlab.rs:52-58`

与 GitHub 实现不同，GitLab `fetch_releases` 未处理 429/403 限流响应。限流时返回通用错误而非 `SyncError::ApiRateLimit`，调度器无法感知限流状态。

**修复**: 添加 429/403 处理，返回 `SyncError::ApiRateLimit`。

#### W3: get_quota 端点缺少平台验证

**文件**: `crates/server/src/routes/platforms.rs:120`

`get_quota` 处理器未验证 platform 参数。未知平台返回 200 和空 QuotaStatus，应返回 404。

**修复**: 添加平台验证，返回 `ApiError::NotFound`。

### SUGGESTION（记录但不阻塞）

- S1: PlatformRegistry 无法区分多个自建 GitLab 实例（设计限制，sync 路径通过 create_platform 工厂函数正确处理）
- S2: GitLab rate limit headers 大写问题（reqwest header map 大小写不敏感，非问题）
- S3: PlatformQuotaTracker 使用 std::sync::RwLock（当前代码未跨 await 持锁，理论问题）
- S4: Token 在 clone URL 中可见（设计文档已记录的权衡）
- S5: detect_platform 不支持 SSH URL（既有限制）
- S6: build_client 函数在 github.rs 和 gitlab.rs 中重复
- S7: PlatformRegistry::list() 返回未排序结果
- S8: Token 明文存储（设计文档已记录的权衡）
- S9: GitLab parse_url 不支持 subgroup URL
- S10: redact_credentials 正则表达式边界情况

## 结论

2 个 IMPORTANT + 3 个 WARNING 问题需要修复。所有问题修复安全且局部，可在一次 build 修复轮次中完成。

verify_failures: 2 → 3（最后一次自动修复机会）