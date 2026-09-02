## 1. 后端清理逻辑修改

- [x] 1.1 在 `crates/core/src/repository.rs` 的 `TaskRepository` trait 中新增 `cleanup_tasks_with_filter` 方法签名
- [x] 1.2 在 `crates/core/src/db/sqlite.rs` 中实现 `cleanup_tasks_with_filter`：支持 dock_id、start_date、end_date、status、source 筛选
- [x] 1.3 实现 `cleanup_tasks_preview` 方法：返回将删除的记录数量但不实际删除（dry_run）
- [x] 1.4 修改现有 `cleanup_old_tasks` 保持不变（作为自动清理的兜底策略）

## 2. 自动清理集成

- [x] 2.1 在 `Settings` 结构体中新增 `log_auto_cleanup_interval: u32` 字段（默认 300 秒）
- [x] 2.2 在 `crates/server/src/scheduler_loop.rs` 的 `scheduler_tick` 中新增自动清理调用
- [x] 2.3 实现累计间隔判断：使用 `AtomicU64` 或 `Instant` 记录上次清理时间，达到间隔时执行
- [x] 2.4 自动清理通过 tracing 记录清理的日志数量

## 3. API 修改

- [x] 3.1 修改 `POST /api/logs/cleanup`：解析可选的筛选参数 `{ dock_id, start_date, end_date, status, source, dry_run }`
- [x] 3.2 无筛选参数时执行默认天数+数量策略清理
- [x] 3.3 有筛选参数时调用 `cleanup_tasks_with_filter`
- [x] 3.4 `dry_run: true` 时调用 `cleanup_tasks_preview` 返回 `{ would_delete: N }`
- [x] 3.5 正常清理返回 `{ deleted: N }`

## 4. 前端 UI——独立日志管理标签页

- [x] 4.1 在 `frontend/src/api.ts` 中修改 `cleanupLogs()` 方法支持筛选参数
- [x] 4.2 在 `frontend/src/domain.ts` 中新增 `LogCleanupFilter` 接口
- [x] 4.3 在 `SettingsView.tsx` 中新增"日志管理"标签页，与其他标签页风格统一
- [x] 4.4 实现渡口下拉选择器（从现有渡口列表加载）
- [x] 4.5 实现时间范围日期选择器（开始日期 + 结束日期）
- [x] 4.6 实现状态多选（success/failed/cancelled/interrupted）
- [x] 4.7 实现来源下拉选择（manual/scheduler）
- [x] 4.8 实现"预览清理"按钮：调用 dry_run API 显示将删除的数量
- [x] 4.9 实现"确认清理"按钮：用户确认后执行实际清理
- [x] 4.10 在标签页中新增自动清理间隔设置输入框
- [x] 4.11 在标签页中保留现有的日志保留天数/数量设置（从"程序"标签页迁移）

## 5. 测试与验证

- [x] 5.1 编写单元测试：`cleanup_tasks_with_filter` 各筛选参数组合
- [x] 5.2 编写单元测试：`cleanup_tasks_preview` 返回正确数量
- [x] 5.3 编写单元测试：自动清理间隔判断逻辑
- [x] 5.4 手动测试：按渡口筛选清理
- [x] 5.5 手动测试：按时间范围筛选清理
- [x] 5.6 手动测试：按状态筛选清理
- [x] 5.7 手动测试：预览模式不实际删除
- [x] 5.8 手动测试：自动清理按间隔执行
- [x] 5.9 运行 `cargo build --release -p repoharbor-server` 确认编译通过
- [x] 5.10 运行 `cargo test` 确认所有测试通过

## 6. Verify-fail 修复（集成代码审查问题）

- [x] 6.1 修复 C1：空数组 `status: []` 导致删除全部任务（数据丢失风险）
- [x] 6.2 修复 C2：`end_date` 过滤排除同日记录（日期格式不匹配）
- [x] 6.3 修复 I1：单位不匹配——后端秒 vs 前端标签"小时"
- [x] 6.4 修复 I2：无筛选 dry_run 返回全部计数（误导性预览）
- [x] 6.5 修复 I3：数据库错误被静默吞没（`.unwrap_or(0)`）
- [x] 6.6 修复 I4：SQL 构造逻辑重复 60+ 行（DRY 违反）
- [x] 6.7 运行 `cargo build && cargo test` 确认编译和测试通过
- [x] 6.8 运行 `npm run build` 确认前端编译通过

## 7. Minor 代码审查修复

- [x] 7.1 修复 M1：Scheduler 静默吞没 DB 错误并仍更新 last_log_cleanup
- [x] 7.2 修复 M2：build_cleanup_filter_where 对空数组缺少防御深度
- [x] 7.3 修复 M3：handleConfirmCleanup 删除后不刷新日志列表
- [x] 7.4 运行 `cargo build && cargo test` 确认编译和测试通过
- [x] 7.5 运行 `npm run build` 确认前端编译通过

## 8. 第三轮 Minor 修复

- [x] 8.1 修复 N1：预览返回 0 时禁用确认按钮
- [x] 8.2 修复 N2：添加 scheduler 错误路径测试
- [x] 8.3 修复 N3：添加 log_auto_cleanup_interval 最小值验证
- [x] 8.4 运行 `cargo build && cargo test` 确认编译和测试通过
- [x] 8.5 运行 `npm run build` 确认前端编译通过
