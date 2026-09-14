## Why

任务历史页面是用户追溯同步执行结果的核心入口，但当前存在信息不足、显示不当、分类不合理和文本歧义等多方面体验问题。用户无法快速识别任务来源（哪个仓库、手动/自动触发），错误信息被截断且无法查看完整内容，运行时配置未充分记录导致无法追溯，错误分类机制将网络问题误归为"Git错误"，排序和分页控件文本含义模糊。这些问题严重影响了任务历史的可读性和可追溯性。

## What Changes

### 信息补充
- 新增"仓库"列和"触发类型"列（手动/自动调度），将后端已有但未暴露的 `source` 字段传递到前端
- 错误信息列增加鼠标悬浮 tooltip 显示完整错误内容，调整列宽分配
- 扩展任务运行时配置快照（`dock_snapshot` → `runtime_config_snapshot`），记录：渡口路径、命名策略、源码分支、同步频率、匹配源码根路径、白黑名单过滤规则等
- 新增分层自动清理机制：任务记录保留较长（现有策略），运行时配置快照保留较短（独立短周期清理）

### 表格列优化
- 重新评估列价值，精简或合并低价值列
- 状态列：去除冗余文本，仅用颜色标识 + 图标（保留 accessible label）
- 文件变更列（+/-/~）：使用更直观的表头（如"新增/修改/删除"）或合并为单一"文件变更"列
- 路径列统一为规范显示格式（统一绝对路径或相对路径）

### 错误分类重设计
- 重新设计错误分类机制：区分网络错误、认证错误、Git配置错误、程序内部错误等
- 优化 `from_git_stderr()` 分类逻辑：对 git 命令输出进行更深层的语义分析，而非简单归为 `git_error`
- 前端错误类别过滤器同步更新（修复 `disk_space` 类别缺失问题）

### UI 文本与控件优化
- 排序控件：用图标（升序/降序箭头）替代文字描述
- 分页控件：将"上一步/下一步"改为"上一页/下一页"，或使用页码导航
- 列头含义清晰化：去除不直观的符号表头

## Capabilities

### New Capabilities
- `task-history-ux`: 任务历史页面的用户体验规范，涵盖表格列设计、状态显示、错误信息展示、排序分页控件、文件变更列展示等前端行为要求

### Modified Capabilities
- `task-log-management`: 新增分层清理需求——运行时配置快照独立于任务记录使用更短保留周期；扩展清理 API 以支持按配置快照过期清理
- `sync-execution`: 扩展任务创建时的运行时配置快照范围，从仅记录 dock 路径和命名策略扩展到记录完整运行时配置（源码分支、同步频率、过滤规则等）；更新错误分类逻辑

## Impact

- **前端**: `frontend/src/components/TaskHistoryView.tsx` — 表格列重构、状态显示优化、错误 tooltip、排序/分页控件改造；`frontend/src/domain.ts` — 扩展 SyncTask 接口；`frontend/src/api.ts` — 适配新字段
- **后端**: `crates/core/src/error.rs` — 错误分类逻辑重设计；`crates/core/src/models.rs` — DockSnapshot 结构扩展、新增分层清理设置；`crates/core/src/db/entity/sync_task.rs` — 实体字段扩展；`crates/core/src/db/repository/sync_task.rs` — 清理逻辑分层；`crates/core/src/task_manager.rs` — 运行时配置快照采集
- **数据库**: 新增 migration 扩展 `sync_tasks` 表字段（runtime_config_snapshot），新增分层清理相关设置
- **API**: `GET /api/sync-tasks` 响应增加 `source`、`repo_name`、扩展的 `runtime_config_snapshot` 字段
