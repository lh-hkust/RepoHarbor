## MODIFIED Requirements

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
