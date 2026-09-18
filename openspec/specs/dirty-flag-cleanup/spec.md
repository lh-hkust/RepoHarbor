# dirty-flag-cleanup Specification

## Purpose
在同步项配置变更后标记其需要清理，下次同步时自动处理孤儿文件并在同步报告中告知用户清理结果。

## Requirements

### Requirement: Dirty flag on config change

系统 SHALL 在同步项的危险配置字段被修改后，将该同步项标记为"需要清理"（dirty）。

#### Scenario: Mark dirty on branch change

- **WHEN** 同步项的 branch 字段被修改
- **THEN** 系统将该同步项标记为 dirty

#### Scenario: Mark dirty on local_path_override change

- **WHEN** 同步项的 local_path_override 字段被修改
- **THEN** 系统将该同步项标记为 dirty

#### Scenario: Mark dirty on mirror toggle

- **WHEN** 同步项的 mirror 字段被切换
- **THEN** 系统将该同步项标记为 dirty

#### Scenario: No dirty on safe field change

- **WHEN** 同步项仅修改非危险字段（sync_frequency、proxy）
- **THEN** 系统不标记 dirty

### Requirement: Auto-cleanup on next sync

系统 SHALL 在 dirty 同步项的下一次同步执行时，在同步前自动清理因上次配置变更产生的孤儿文件，无论该同步项是否为 mirror 模式。因为旧分支/路径的缓存对新同步不再有用，保留旧缓存无比较价值。

#### Scenario: Dirty item cleanup before sync

- **WHEN** 一个 dirty 同步项开始执行同步
- **THEN** 系统在同步写入前清理因上次配置变更产生的孤儿文件
- **AND** 同步完成后清除 dirty 标记

#### Scenario: Non-mirror dirty item auto cleanup

- **WHEN** 一个 dirty 同步项（非 mirror 模式）开始执行同步
- **THEN** 系统自动清理旧缓存目录
- **AND** 不再仅警告而不执行清理
- **AND** 同步完成后清除 dirty 标记

#### Scenario: Cleanup result in sync report

- **WHEN** dirty 同步项的自动清理完成
- **THEN** 同步报告包含清理结果（清理的文件数、释放的空间大小）

#### Scenario: Cleanup failure does not block sync

- **WHEN** dirty 同步项的自动清理部分失败（如文件被占用）
- **THEN** 系统记录清理失败信息但不阻塞同步继续执行
- **AND** 保持 dirty 标记，下次同步时重试

### Requirement: Dirty status visibility

系统 SHALL 在前端展示同步项的 dirty 状态，让用户了解哪些同步项有待清理的孤儿文件。

#### Scenario: Dirty indicator in item list

- **WHEN** 同步项被标记为 dirty
- **THEN** 前端在同步项列表中显示"待清理"标识

#### Scenario: Dirty cleared after sync

- **WHEN** dirty 同步项完成同步且清理成功
- **THEN** 前端更新状态，移除"待清理"标识
