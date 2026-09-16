# 存储仪表盘重构 — 第一轮集成测试缺陷修复报告

## 概述

本文档记录了第一轮集成测试中发现的 7 个 API 缺陷（#9–#15）的修复情况。

修复时间：2026-09-09
修复范围：`crates/server/src/routes/stats.rs`、`frontend/src/domain.ts`

---

## 缺陷修复清单

### Issue #12（轻微）— storage-trend?days=0 未返回 400

**文件**: `crates/server/src/routes/stats.rs` — `get_storage_trend` 函数

**问题**: `days` 参数类型为 `Option<u32>`，`days=0` 被解析为 `Some(0)`，经过 `unwrap_or(30)` 后值为 `0`，SQL 查询返回 1 天数据而非拒绝请求。

**修复**: 将 `StorageTrendQuery.days` 字段类型从 `Option<u32>` 改为 `Option<String>`，在 handler 中手动解析，对非数字输入返回 `400 BadRequest`，对 `0` 值返回 `400 BadRequest`。

**状态**: ✅ 已修复

---

### Issue #13（轻微）— storage-top-repos?limit=0 返回全部数据

**文件**: `crates/server/src/routes/stats.rs` — `get_storage_top_repos` 函数

**问题**: `limit=0` 在 match 中落入 `_ => 10` 分支，返回 10 条记录，而非返回空数组。

**修复**: 将 `StorageTopReposQuery.limit` 字段类型从 `Option<u32>` 改为 `Option<String>`，在 handler 中手动解析。match 中显式添加 `0 => 0` 分支，使 `limit=0` 返回空数组。同时对非数字输入返回 `400 BadRequest`。

**状态**: ✅ 已修复

---

### Issue #14（轻微）— storage-snapshot 202 响应体为空

**文件**: `crates/server/src/routes/stats.rs` — `trigger_snapshot` 函数

**问题**: 返回 `Ok(axum::http::StatusCode::ACCEPTED)`，仅返回状态码，无响应体。

**修复**: 将返回类型从 `Result<axum::http::StatusCode, ApiError>` 改为 `Result<(axum::http::StatusCode, Json<serde_json::Value>), ApiError>`，返回 JSON 响应体 `{"status": "started"}`。

**状态**: ✅ 已修复

---

### Issue #15（轻微）— 错误响应体为空（非数字查询参数）

**文件**: `crates/server/src/routes/stats.rs`

**问题**: axum 内置的 Query 提取器在解析失败（如 `days=abc`）时返回空响应体的 400 错误，而非带有 JSON 错误信息的响应。

**修复**: 将 `StorageTrendQuery.days` 和 `StorageTopReposQuery.limit` 字段类型从 `Option<u32>` 改为 `Option<String>`，在 handler 中手动解析。解析失败时返回 `ApiError::BadRequest`，确保错误响应包含 JSON 格式的 `{"error":"...","category":"validation"}` 响应体。

**说明**: `StorageByPlatformQuery.dock_id` 本身已是 `Option<String>`，无需修改。`dock_id` 是 UUID 字符串，任何字符串都是潜在有效的，返回空数组是正确行为。

**状态**: ✅ 已修复

---

### Issues #9, #10（主要）— storage-overview 缺少 total_docks 和 total_sync_items 字段

**文件**: `crates/server/src/routes/stats.rs` — `StorageOverviewResponse` 结构体和 `get_storage_overview` handler；`frontend/src/domain.ts` — `StorageOverview` 接口

**问题**: `StorageOverviewResponse` 缺少 `total_docks` 和 `total_sync_items` 字段，影响 API 完整性。

**修复**: 
- 在 `StorageOverviewResponse` 中添加 `total_docks: usize` 和 `total_sync_items: i64` 字段
- 在 `get_storage_overview` handler 中查询 docks 列表并计算总数和同步项总数
- 在前端 `StorageOverview` 接口中添加对应的 `total_docks` 和 `total_sync_items` 字段

**说明**: 未添加 `docks` 数组字段，因为该数据可从 `/api/stats/storage` 端点获取，在 overview 端点中包含会使响应过重。

**状态**: ✅ 已修复（增强）

---

### Issue #11（轻微）— storage-by-platform 非数字 dock_id

**问题**: `dock_id` 传入非数字字符串时返回空数组。

**分析**: **非真实缺陷**。`dock_id` 是 UUID 字符串，不是数字。任何字符串都是潜在有效的 UUID，对于不存在的 UUID 返回空数组是正确行为。

**状态**: ⏭️ 无需修复（设计如此）

---

## 验证结果

### 编译验证
- `cargo build --workspace` ✅ 编译成功（仅有预先存在的警告）

### 测试验证
- `cargo test --workspace` ✅ 全部 367 个测试通过，0 失败

### 前端类型检查
- `npx tsc --noEmit` ✅ 无新增错误（仅有预先存在的 `recharts` 模块缺失警告，与本次修复无关）

---

## 修改文件清单

| 文件 | 修改内容 |
|------|----------|
| `crates/server/src/routes/stats.rs` | Issue #12: `StorageTrendQuery.days` 改为 `Option<String>`，手动解析+验证 |
| `crates/server/src/routes/stats.rs` | Issue #13: `StorageTopReposQuery.limit` 改为 `Option<String>`，手动解析+添加 `0 => 0` 分支 |
| `crates/server/src/routes/stats.rs` | Issue #14: `trigger_snapshot` 返回类型改为包含 JSON 响应体 |
| `crates/server/src/routes/stats.rs` | Issue #15: 上述两项的 `Option<String>` 改动同时解决了空错误响应体问题 |
| `crates/server/src/routes/stats.rs` | Issues #9/#10: `StorageOverviewResponse` 添加 `total_docks` 和 `total_sync_items` 字段 |
| `frontend/src/domain.ts` | Issues #9/#10: `StorageOverview` 接口添加 `total_docks` 和 `total_sync_items` 字段 |
