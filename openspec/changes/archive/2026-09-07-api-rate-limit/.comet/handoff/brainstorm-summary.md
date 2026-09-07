# Brainstorm Summary

- Change: api-rate-limit
- Date: 2026-09-05

## 确认的技术方案

1. **QuotaTracker** (`Arc<RwLock<QuotaState>>`) 全局共享配额状态，通过 AppState 传递
2. **TaskPhase::Backoff** + `tokio::spawn` 定时器实现退避期间释放 Semaphore permit
3. 调度器层面配额门控（不影响手动同步）
4. `SyncError::ApiRateLimit { reset_at: Option<DateTime<Utc>> }` 扩展携带恢复时间
5. `GET /api/github/quota` 端点 + 前端设置页配额展示
6. SSE PhaseChange 扩展区分 executing/backoff 状态

## 关键取舍与风险

- 匿名配额 60 req/h 可能不够用 → 后续通过 Token 认证（独立 change）解决
- 退避期间任务状态 running 可能误导 → 通过 SSE phase 字段区分
- 配额状态内存态重启丢失 → 可接受，首次 API 调用重新获取
- git 认证与 REST API 认证独立 → 本 change 不感知 git credential

## 测试策略

- 单元测试：QuotaTracker header 解析、阈值判断、过期检测
- 单元测试：退避重试计数器、permit 释放/重获取
- 集成测试：403 → 退避 → 重试成功/失败
- 集成测试：调度器配额门控
- API 测试：GET /api/github/quota
- 回归测试：cargo test 全量

## Spec Patch

无