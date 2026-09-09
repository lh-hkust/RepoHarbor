## MODIFIED Requirements

### Requirement: Auto-sync repository

系统 SHALL 在用户触发同步操作时自动执行仓库同步，无需用户逐次确认文件变更。同步完成后系统 SHALL 更新 sync_items 表的 last_status、last_synced_at、last_commit，并 SHALL 遍历同步项目标路径计算存储大小并更新 `storage_size` 字段。

#### Scenario: Normal auto-sync

- **WHEN** 用户对一个 repo 类型的同步项触发同步
- **AND** 源仓库可正常访问
- **AND** 变更中不存在异常情况（大规模删除、许可证变更）
- **THEN** 系统自动执行 shallow clone、文件对比、写入目标目录
- **AND** 同步完成后更新 sync_items 表的 last_status、last_synced_at、last_commit
- **AND** 同步完成后遍历目标路径计算总大小并更新 storage_size 字段

#### Scenario: Subdirectory auto-sync

- **WHEN** 用户对一个 directory 类型的同步项触发同步（sourcePath 不为空）
- **THEN** 系统执行 `git clone --depth 1 --filter=blob:none --sparse --branch <branch>` 后执行 `git sparse-checkout set --no-cone <source_path>`
- **AND** 仅同步指定子目录的文件到目标位置
- **AND** 同步完成后遍历目标路径计算总大小并更新 storage_size 字段

#### Scenario: Storage size update after failed sync

- **WHEN** 同步任务以失败状态结束
- **AND** 目标路径中已有部分文件写入
- **THEN** 系统 SHALL 仍然遍历目标路径并更新 storage_size 字段
- **AND** storage_size 反映当前目标路径的实际占用大小
