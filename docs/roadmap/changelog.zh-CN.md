# 已完成优化项清单

| 优先级 | ID | 项目 | 评分 | 说明 |
|--------|----|----|------|------|
| **P1** | C1 | 渡口编辑与文件迁移 | 3.65 | 预览后确认渡口编辑；路径重叠检测；"移动文件"/"不移动"选项；迁移锁；`dock_snapshot` |
| **P2** | C3 | 渡口级调度开关 | 2.85 | 渡口级 `scheduler_enabled` 布尔标志；LEFT JOIN 过滤；任务取消 |
| **P0** | B3 | Release 清理确认 | 3.80 | 两阶段 Release 同步；文件级 diff；二次确认；manifest 排除 |
| **P0** | B2 | 同步项修改/删除引导 | 3.55 | `move_files` 参数执行文件迁移；跨文件系统 fallback；删除确认模态框 |
| **P1** | A3 | 命名策略校验 | 2.85 | 路径分隔符规范化；长度限制；未知变量警告+实时预览 |
| **P1** | #5 | 设置页 `scheduled_checksum_action` | 2.90 | 设置 > 程序标签页下拉选择器 |
| **P2** | C2a | Release 资产命名模式匹配 — 规则引擎 | 2.55 | 规则引擎（扩展名+关键词+架构别名表）；`POST /api/releases/classify` |
| **P1** | repo-list-ux | 仓库列表 UX 重设计 | — | 五列聚合表格（平台徽标、名称、所有者、同步项数、渡口名称、聚合状态、大小）；悬停操作按钮（同步/停止、暂停/恢复、删除）；点击热区（仓库名→抽屉、状态→弹窗、大小→弹窗）；删除确认弹窗含级联影响预览；`GET /api/repositories/:id/delete-preview`；`DELETE /api/repositories/:id` 级联删除（sync_items、sync_tasks、dock_repository、本地文件 `?delete_files=true`）；`GET /api/repositories` 聚合字段（`sync_item_count`、`dock_names`、`aggregated_status`、`has_dirty_items`）；SyncItem `paused` 字段与调度器跳过逻辑 |
