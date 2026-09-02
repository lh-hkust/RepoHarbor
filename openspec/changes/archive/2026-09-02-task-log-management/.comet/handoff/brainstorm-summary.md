# Brainstorm Summary

- Change: task-log-management
- Date: 2026-09-02

## 确认的技术方案

### 后端数据层
- 新增 `TaskCleanupFilter` 结构体（dock_id, start_date, end_date, status: Vec<String>, source）
- 新增 trait 方法 `cleanup_tasks_with_filter` 和 `cleanup_tasks_preview`
- 使用 sqlx 动态 SQL 拼接 + `.bind()` 参数绑定（WHERE 1=1 + 条件追加）
- preview 用 SELECT COUNT(*) 替代 DELETE，不实际删除

### 自动清理
- AppState 新增 `last_log_cleanup: Mutex<Option<Instant>>`
- scheduler_tick 中检查间隔，重启后首 tick 立即执行（幂等安全）
- Settings 新增 `log_auto_cleanup_interval: u32`（默认 300 秒）

### API
- POST /api/logs/cleanup 改为接受 LogCleanupRequest body
- dry_run=true → preview 返回 { would_delete: N }
- 有筛选 → cleanup_tasks_with_filter 返回 { deleted: N }
- 无筛选 → cleanup_old_tasks 兜底返回 { deleted: N }

### 前端
- 新增 "日志管理" 标签页（Tab type 增加 'logs'）
- 筛选区域 + 预览/确认清理按钮 + 自动清理间隔设置
- 日志保留天数/数量从"程序"页完全迁移到新标签页

### status 参数格式
- 统一使用数组格式 `["failed"]` 或 `["failed", "interrupted"]`
- 不支持单值字符串，前端始终传数组

## 关键取舍与风险

- **取舍**: 不引入 ORM 框架，继续用 sqlx 手写 SQL。记录为技术债，后续独立 change 优化
- **风险**: 动态 SQL 拼接的 SQL 注入风险 → 通过 `.bind()` 参数绑定完全防护
- **风险**: 自动清理重启后立即执行 → 清理操作幂等，无副作用
- **取舍**: status 统一数组格式，不支持单值 → 简化后端反序列化，前端需包装单值

## 测试策略

- cleanup_tasks_with_filter: 各筛选参数组合单元测试
- cleanup_tasks_preview: 返回正确数量不删除
- 自动清理间隔逻辑: None 立即执行、未到跳过、到间隔执行
- API 集成测试: dry_run 不删除、筛选删除、无筛选兜底

## Spec Patch

- task-log-management/spec.md "按状态筛选" requirement: "支持单个值或数组" → "统一使用数组格式"
- 删除单值示例 scenario，保留多状态 scenario（已是数组）
