## 1. 后端数据模型与迁移

- [x] 1.1 将 `DockSnapshot` 结构扩展为 `RuntimeConfigSnapshot`，包含字段：root_path、naming_strategy、item_type、branch、source_path、mirror、proxy、exclude_patterns、local_path_override、sync_frequency。新增字段使用 `#[serde(default)]` 确保旧 JSON 兼容。验证：结构体编译通过，旧格式 JSON 可反序列化
- [x] 1.2 通过 SQLite migration 将 `sync_tasks` 表的 `dock_snapshot` 列重命名为 `runtime_config_snapshot`（使用 `ALTER TABLE ... RENAME COLUMN`）。验证：migration 执行成功，列名正确
- [x] 1.3 在 Settings 中新增 `runtime_config_retention_days` 设置项（默认 14 天）。验证：设置项有默认值，可读取和修改
- [x] 1.4 更新 `SyncTask` domain model 和 entity 以使用 `runtime_config_snapshot` 字段名。验证：模型编译通过，字段可序列化/反序列化

## 2. 运行时配置快照采集

- [x] 2.1 在 `task_manager.rs` 中扩展任务创建逻辑，采集 SyncItem 和关联 Dock 的完整运行时配置快照（item_type、branch、source_path、mirror、proxy、exclude_patterns、local_path_override、sync_frequency）。proxy 取 SyncItem.proxy 优先回退 Dock.default_proxy；sync_frequency 取 SyncItem.sync_frequency 优先回退 Dock.default_sync_frequency。验证：创建任务时 `runtime_config_snapshot` 列被正确填充完整 JSON
- [x] 2.2 确保旧任务记录（仅有 root_path 和 naming_strategy 的快照）通过 serde 默认值兼容。验证：读取旧任务记录不报错，缺失字段取默认值

## 3. 错误分类重设计

- [x] 3.1 重构 `error.rs` 中 `from_git_stderr()` 方法，实现两层分类：第一层系统级预检（disk_space、api_rate_limit 由应用直接判断），第二层 git stderr 关键词匹配（network → auth → not_found → git_error → unknown）。关键词匹配使用具体模式而非裸词（如 "repository not found" 而非 "not found"，"connection timeout" 而非 "timeout"）。验证：单元测试覆盖各类别场景和优先级
- [x] 3.2 实现 403 歧义处理：先检查 "rate limit" 关键词归为 api_rate_limit，再检查 "403" 归为 auth。验证：单元测试覆盖 403 速率限制和 403 认证失败两种场景
- [x] 3.3 更新前端 `ERROR_CATEGORIES` 数组，补充 `disk_space` 类别，并添加对应的 i18n 标签。验证：过滤器下拉框显示所有后端支持的错误类别

## 4. API 响应扩展

- [x] 4.1 更新 `GET /api/sync-tasks` 响应，增加 `source`、`repo_name`、`runtime_config_snapshot` 字段。验证：API 响应包含新字段，`source` 值为 "manual" 或 "scheduler"
- [x] 4.2 更新前端 `SyncTask` 接口（`domain.ts`），增加 `source`、`repo_name`、`runtime_config_snapshot` 字段。验证：TypeScript 类型检查通过
- [x] 4.3 更新前端 API client（`api.ts`），确保新字段正确解析。验证：前端能读取新字段值

## 5. 前端表格列优化

- [x] 5.1 按设计列顺序重构表格：状态 | 仓库 | 触发类型 | 开始时间 | 完成时间 | 时长 | 文件变更 | 错误类别 | 错误信息 | 渡口配置。新增"仓库"列显示 `repo_name`，"触发类型"列显示 `source`（手动触发/自动调度）。验证：表格显示新列，列顺序正确
- [x] 5.2 合并文件变更三列为单一"文件变更"列，紧凑格式 `+5 ~3 -1`，零值省略，颜色区分（绿/琥珀/红）。验证：合并列正确显示，颜色正确
- [x] 5.3 状态列改为内联 SVG 图标 + 简短文本：success→绿色 check-circle SVG"成功"，failed→红色 x-circle SVG"失败"，running→琥珀色 loader SVG（带旋转动画）"运行中"，cancelled/interrupted→灰色 minus-circle SVG"已取消"。所有图标使用内联 SVG（沿用项目现有 Feather/Lucide 风格），禁止 emoji。添加 `aria-label`。验证：图标和文本正确渲染，屏幕阅读器可读取
- [x] 5.4 错误信息列实现两级展示：悬浮 tooltip 显示完整错误（短错误），点击展开行内详情或模态框（超 500 字符），支持复制到剪贴板。添加视觉提示（内联 SVG info 图标）。验证：tooltip 和展开功能正常工作
- [x] 5.5 调整列宽分配，确保错误信息列获得足够宽度。验证：错误信息不再被过度截断

## 6. 前端排序与分页控件优化

- [x] 6.1 排序列头改为内联 SVG 方向箭头图标（升序/降序/中性），点击切换排序方向。所有图标使用内联 SVG，禁止 emoji 或 Unicode 符号。验证：图标正确显示和切换
- [x] 6.2 分页控件文本改为"上一页 | 下一页"并显示页码信息（如"第 2 页 / 共 5 页"）。验证：文本清晰无歧义，页码正确

## 7. 路径显示一致性

- [x] 7.1 在前端渲染渡口配置路径时统一为相对路径格式。验证：所有路径显示格式一致

## 8. 分层清理机制

- [x] 8.1 在 `sync_task.rs` repository 中实现 `cleanup_runtime_config_snapshots(retention_days)` 方法，将过期配置快照列置空（`UPDATE ... SET runtime_config_snapshot = NULL WHERE started_at < ?`），保留任务记录行。验证：过期配置快照被置空，任务记录行保留
- [x] 8.2 在 scheduler tick 中调用配置快照清理逻辑（先于任务记录清理），使用 `runtime_config_retention_days` 设置。当 `runtime_config_retention_days` >= `log_retention_days` 时跳过。验证：scheduler tick 中配置快照按独立周期清理，顺序正确
- [x] 8.3 确保配置快照清理不影响任务记录本身的清理逻辑（`log_retention_days`）。验证：两层清理独立运行，互不干扰

## 9. 集成验证

- [x] 9.1 端到端验证：创建同步任务后，任务历史表格显示仓库、触发类型、完整运行时配置。验证：所有新增字段在 UI 中正确显示
- [x] 9.2 端到端验证：触发网络类 git 错误后，错误类别正确归类为 network 而非 git_error。验证：错误分类语义正确
- [x] 9.3 端到端验证：等待配置快照过期后，任务记录保留但配置快照被置空。验证：分层清理行为正确
- [x] 9.4 编译验证：`cargo build` 和前端 `npm run build` 均通过无错误。验证：无编译错误
