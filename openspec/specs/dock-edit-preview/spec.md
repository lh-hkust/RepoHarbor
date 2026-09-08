# dock-edit-preview Specification

## Purpose
TBD - created by archiving change storage-stats. Update Purpose after archive.

## Requirements

### Requirement: 渡口编辑预览使用文件系统遍历统计

渡口编辑预览 SHALL 继续使用 `count_files_and_size()` 进行文件系统遍历统计（小目录场景，含 10K 截断），而全局存储统计 SHALL 使用无截断的 `count_files_and_size_unbounded()` 遍历获取。

#### Scenario: 编辑预览仍使用截断遍历

- **WHEN** 用户发起渡口编辑预览请求
- **THEN** 系统使用 `count_files_and_size()` 遍历目录获取文件数和大小（含 10K 截断行为）

#### Scenario: 全局统计使用无截断遍历

- **WHEN** 用户请求全局存储统计
- **THEN** 系统使用 `count_files_and_size_unbounded()` 遍历目录获取文件数和大小，不截断
