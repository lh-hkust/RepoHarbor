# 验证报告：存储仪表盘性能优化与布局修复

**Change:** storage-dashboard-perf-layout-fix
**Date:** 2026-09-11
**Verify Mode:** light
**Verify Failures:** 1（已修复：测试编译错误，AppState 缺少缓存字段）

## 验证检查结果

| # | 检查项 | 结果 | 证据 |
|---|--------|------|------|
| 1 | tasks.md 全部任务已完成 | PASS | 0 个未勾选任务 |
| 2 | 改动文件与 tasks.md 一致 | PASS | 22 文件变更，全部可归因到 5 个任务 |
| 3 | 编译通过 | PASS | `cargo build` exit 0（仅 3 个预存 warning） |
| 4 | 相关测试通过 | PASS | `cargo test --lib`：175 core + 66 server = 241 passed, 0 failed |
| 5 | 无明显安全问题 | PASS | 无新增 unsafe、无硬编码密钥、无新增 secret/token |
| 6 | 集成代码审查 | SKIP | `review_mode: off`（hotfix 预设跳过自动代码审查） |

## 修复摘要

### 后端性能优化
- **API 缓存**：为 `get_storage_stats` 和 `get_storage_overview` 添加 30s TTL 缓存
  - 首次请求 ~5.48s（冷扫描），缓存后 ~0.21s（<1s 要求达成）
- **并行处理**：渡口处理从顺序 for 循环改为 `tokio::task::JoinSet` 并行
- **WalkDir 优化**：恢复 stash 中 `count_files_and_size_unbounded` 的 WalkDir 实现
- **磁盘扫描并行**：恢复 stash 中 `disk_usage.rs` 的并行 JoinSet

### 前端布局修复
- **Scope 选择器**：启用"按仓库"选项（移除 `disabled: true`）
- **每日明细表**：从 5 列扩展到 7 列（添加增长率、状态列）
- **CSS 修复**：scope 选择器添加 `flex-shrink: 0; min-width: 180px` 防止宽度变化
- **i18n 补全**：添加 `storageTrendStatus`、`storageTrendNormal` 键

### 测试修复
- 修复 `platform_fixup.rs` 测试中 `AppState` 缺少 `storage_stats_cache` 和 `storage_overview_cache` 字段
- 修复 `items.rs` 测试中 `Dock` 缺少 `path_files_count` 和 `path_size` 字段（预存问题）
- 修复 `platform_fixup.rs` 测试中 `Settings` 缺少 `default_landing_page` 字段（预存问题）

## 根因消除确认

| 根因 | 状态 | 验证方式 |
|------|------|----------|
| 1. stash 丢失后端优化代码 | 已恢复 | `WalkDir` 在 paths.rs:278 |
| 2. stats.rs 缺少缓存逻辑 | 已修复 | 4 处 cache 引用在 stats.rs |
| 3. 顺序处理渡口 | 已修复 | 2 处 `JoinSet` 在 stats.rs:153,306 |
| 4. scope 选择器禁用 | 已修复 | `disabled: true` 不存在 |
| 5. 每日明细表缺列 | 已修复 | `storageTrendGrowthRate`、`storageTrendStatus` 存在 |
| 6. scope 选择器宽度变化 | 已修复 | `flex-shrink: 0; min-width: 180px` 存在 |

## 结论

全部 6 项轻量验证检查通过（5 PASS + 1 SKIP），无 CRITICAL 或 IMPORTANT 问题。修复消除了全部 6 个根因。
