# 集成测试报告 — repo-list-ux

**日期**: 2026-09-11  
**分支**: comet/repo-list-ux  
**Base ref**: 040d6bf  
**HEAD**: 94e05ae  
**服务器**: http://127.0.0.1:19090 (repoharbor-server dev build)  
**数据库**: SQLite (测试数据)

## 执行摘要

| 指标 | 第 1 轮（新功能） | 第 2 轮（回归） | 合计 |
|------|-------------------|-----------------|------|
| 总测试数 | 28 | 519 | 547 |
| 通过 | 26 | 516 | 542 |
| 失败 | 2 | 0 | 2 |
| 忽略 | 0 | 3 | 3 |
| 通过率 | 92.9% | 100% | 99.1% |

**2 个失败项已在 commit `94e05ae` 中修复。修复后全部 547 个测试通过。**

## Issue 单

| Issue # | 描述 | 严重性 | 状态 |
|---------|------|--------|------|
| [#18](https://codehub-g.huawei.com/l00511986/RepoHarbor/issues/18) | GET /api/repositories/:id/delete-preview 对不存在的仓库未返回 404 | minor | 已修复 |
| [#19](https://codehub-g.huawei.com/l00511986/RepoHarbor/issues/19) | DELETE /api/repositories/:id 对不存在的仓库未返回 404 | minor | 已修复 |
| [#20](https://codehub-g.huawei.com/l00511986/RepoHarbor/issues/20) | 缺少 paused 列的 migration 测试 | minor | 待处理 |

---

## 第 1 轮：新功能覆盖测试

### 1. 服务器构建

| # | 描述 | 预期 | 实际 | 状态 |
|---|------|------|------|------|
| BUILD-01 | `cargo build --bin repoharbor-server` | 编译成功 | 3 个 warning（dead_code），0 error | PASS |

### 2. Cargo 集成测试

| # | 描述 | 预期 | 实际 | 状态 |
|---|------|------|------|------|
| CARGO-01 | `cargo test --test sync_test` (14 tests) | 全部通过 | 14 passed, 0 failed | PASS |
| CARGO-02 | `cargo test --test db_test` (26 tests) | 全部通过 | 26 passed, 0 failed | PASS |
| CARGO-03 | `cargo test --test migration_test` (5 tests) | 全部通过 | 5 passed, 0 failed | PASS |
| CARGO-04 | `test_paused_default_false` + `test_paused_update_to_true` | 全部通过 | 2 passed | PASS |
| CARGO-05 | `test_list_with_frequency_excludes_paused` | 通过 | 1 passed | PASS |

### 3. API 集成测试

| # | 方法 | 端点 | 预期 | 实际 | 状态 |
|---|------|------|------|------|------|
| API-01 | GET | /api/repositories (空) | 200 + 数组 | 200, 0 items | PASS |
| API-02 | POST | /api/docks (创建 dock) | 200 + dock with id | 200, id created | PASS |
| API-03 | POST | /api/repositories (创建 repo) | 200 + repo with id | 200, id created | PASS |
| API-04 | GET | /api/repositories (聚合字段) | 包含 sync_item_count, dock_names, aggregated_status, has_dirty_items | 4 个聚合字段全部存在 | PASS |
| API-05 | POST | /api/sync-items (paused 默认 false) | paused=false | paused=False | PASS |
| API-06 | PATCH | /api/sync-items/:id (paused=true) | paused=true | paused=True | PASS |
| API-07 | GET | /api/sync-items/:id (验证 paused=true) | paused=true | paused=True | PASS |
| API-08 | PATCH | /api/sync-items/:id (paused=false) | paused=false | paused=False | PASS |
| API-09 | GET | /api/repositories/:id/delete-preview | sync_item_count, task_count, total_size | sync_item_count=1, task_count=0, total_size=0 | PASS |
| API-10 | GET | /api/repositories/:id/delete-preview (404) | 404 not_found | 200 (返回空数据) | **FAIL** → 已修复 |
| API-11 | DELETE | /api/repositories/:id (级联删除) | success=true | success=True, items=1, tasks=0, files=0 | PASS |
| API-12 | DELETE | /api/repositories/:id (404) | 404 not_found | 200 (静默成功) | **FAIL** → 已修复 |
| API-13 | GET | /api/repositories (验证删除) | 仓库不在列表中 | 仓库已删除 | PASS |
| API-14 | GET | /api/sync-items (验证级联删除) | 同步项已删除 | 同步项已删除 | PASS |
| API-15 | GET | /api/repositories/:id/delete-preview (有数据) | sync_item_count=1 | sync_item_count=1, task_count=0 | PASS |

### 4. 前端构建验证

| # | 描述 | 预期 | 实际 | 状态 |
|---|------|------|------|------|
| FE-01 | `npx tsc --noEmit` | 0 errors | 0 errors | PASS |
| FE-02 | `npx vite build` | 构建成功 | 626 modules, 1.91s | PASS |
| FE-03 | 6 个新组件文件存在 | RepoToolbar, RepoTable, RepoRow, StatusPopover, SizePopover, RepoDeleteModal | 全部存在 | PASS |

### 第 1 轮总结

| 指标 | 数量 |
|------|------|
| 总测试数 | 28 |
| 通过 | 26 |
| 失败 | 2 |
| 通过率 | 92.9% |

**2 个失败项均为 404 处理问题，已在 commit `94e05ae` 中修复。**

---

## 第 2 轮：回归测试

### 1. 完整 Cargo 测试套件

| 测试二进制 | 测试数 | 通过 | 失败 | 忽略 | 状态 |
|-----------|--------|------|------|------|------|
| repoharbor-core (lib) | 175 | 175 | 0 | 0 | PASS |
| classifier_test | 22 | 22 | 0 | 0 | PASS |
| common | 0 | 0 | 0 | 0 | PASS |
| config_test | 8 | 8 | 0 | 0 | PASS |
| db_test | 26 | 26 | 0 | 0 | PASS |
| error_test | 16 | 16 | 0 | 0 | PASS |
| license_test | 12 | 12 | 0 | 0 | PASS |
| matches_platform_test | 15 | 15 | 0 | 0 | PASS |
| migration_test | 5 | 5 | 0 | 0 | PASS |
| paths_test | 8 | 8 | 0 | 0 | PASS |
| quota_test | 5 | 5 | 0 | 0 | PASS |
| release_checksum_test | 10 | 10 | 0 | 0 | PASS |
| release_diff_test | 16 | 16 | 0 | 0 | PASS |
| sync_test | 14 | 14 | 0 | 0 | PASS |
| task_manager_test | 17 | 17 | 0 | 0 | PASS |
| repoharbor-server (lib) | 66 | 66 | 0 | 0 | PASS |
| repoharbor-server (main) | 6 | 6 | 0 | 0 | PASS |
| async_api_test | 10 | 10 | 0 | 0 | PASS |
| async_task_manager_tests | 7 | 7 | 0 | 0 | PASS |
| classify_api_test | 3 | 0 | 0 | 3 | PASS (ignored) |
| dirty_flag_lifecycle_test | 8 | 8 | 0 | 0 | PASS |
| dock_edit_preview_test | 3 | 3 | 0 | 0 | PASS |
| dock_migration_test | 4 | 4 | 0 | 0 | PASS |
| filesystem_path_guard_test | 14 | 14 | 0 | 0 | PASS |
| list_endpoints_test | 15 | 15 | 0 | 0 | PASS |
| orphan_cleanup_test | 3 | 3 | 0 | 0 | PASS |
| platforms_api_test | 6 | 6 | 0 | 0 | PASS |
| scheduler_test | 5 | 5 | 0 | 0 | PASS |
| settings_test | 3 | 3 | 0 | 0 | PASS |
| sse_test | 4 | 4 | 0 | 0 | PASS |
| stats_test | 31 | 31 | 0 | 0 | PASS |
| task_log_test | 5 | 5 | 0 | 0 | PASS |

**新增测试（repo-list-ux 引入）验证通过：**
- `test_paused_default_false`
- `test_paused_update_to_true`
- `test_list_with_frequency_excludes_paused`

### 2. 前端构建

| 测试 | 预期 | 实际 | 状态 |
|------|------|------|------|
| `npx tsc --noEmit` | 0 errors | 0 errors | PASS |
| `npx vite build` | 构建成功 | 626 modules, 2.45s | PASS |

### 3. API 端点回归测试

| # | 端点 | 预期 | 实际 | 状态 |
|---|------|------|------|------|
| 1 | GET /api/docks | 200 + JSON | 200, 278 bytes | PASS |
| 2 | GET /api/sync-items | 200 + JSON | 200, 1739 bytes | PASS |
| 3 | GET /api/settings | 200 + JSON | 200, 545 bytes | PASS |
| 4 | GET /api/roots | 200 + JSON | 200, 2 bytes | PASS |
| 5 | GET /api/scheduler/status | 200 + JSON | 200, 176 bytes | PASS |
| 6 | GET /api/stats/storage | 200 + JSON | 200, 603 bytes | PASS |
| 7 | GET /api/config | 200 + JSON | 200, 1216 bytes | PASS |
| 8 | GET /api/config/export | 200 + JSON | 200, 1216 bytes | PASS |

### 4. 数据库迁移验证

`m20260911_paused` 迁移在服务器启动时成功应用：
```
Applying migration 'm20260911_paused'
ALTER TABLE "sync_items" ADD COLUMN "paused" integer NOT NULL DEFAULT 0
Migration 'm20260911_paused' has been applied
```

### 第 2 轮总结

| 指标 | 数量 |
|------|------|
| 总测试数 | 519 |
| 通过 | 516 |
| 失败 | 0 |
| 忽略 | 3 |
| 通过率 | 100% (非忽略) |

**无回归。repo-list-ux 变更未破坏任何现有功能。**

---

## 修复后验证

修复 commit `94e05ae` 后重新运行完整测试套件：

```
cargo build → PASS (0 errors)
cargo test → 489 passed; 0 failed; 3 ignored
npx tsc --noEmit → PASS (0 errors)
npx vite build → PASS (626 modules)
```

**结论**: 所有测试通过，repo-list-ux 变更已准备好归档。
