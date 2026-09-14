# storage-overview Specification

## Purpose
提供存储概览 API，返回仓库数、RepoHarbor 程序数据大小（DB + 配置 + 日志 + 缓存）、磁盘使用量（总量/已用/可用），作为存储统计仪表盘的概览数据源。

## Requirements

### Requirement: AppState 暴露 data_dir

系统 SHALL 在 `AppState` 结构体中新增 `data_dir: PathBuf` 字段，与已有的 `cache_dir` 并列。`data_dir` 是程序数据根目录（包含 DB 文件、配置、日志、cache 子目录），`cache_dir` 是 `data_dir.join("cache")`。`AppState::new()` 的所有初始化路径（环境变量分支和默认路径分支）SHALL 填充 `data_dir` 字段。

#### Scenario: AppState 包含 data_dir

- **WHEN** 系统初始化 `AppState`
- **THEN** `AppState` 包含 `data_dir` 字段，值为程序数据根目录路径
- **AND** `cache_dir` 等于 `data_dir.join("cache")`

#### Scenario: 存储概览端点访问 data_dir

- **WHEN** `GET /api/stats/storage-overview` handler 需要计算 `program_data_size`
- **THEN** 从 `AppState.data_dir` 获取程序数据根目录路径
- **AND** 遍历 `data_dir` 下除 `cache` 外的所有内容计算 `program_data_size`

### Requirement: 存储概览 API

系统 SHALL 提供 `GET /api/stats/storage-overview` 端点，返回全局存储概览汇总，包含：仓库数、RepoHarbor 程序数据大小、磁盘使用量。

#### Scenario: 获取存储概览

- **WHEN** 客户端请求 `GET /api/stats/storage-overview`
- **THEN** 系统返回 JSON 包含 `total_repos`（仓库总数）、`program_data_size`（程序数据大小，字节）、`cache_size`（Git Cache 目录大小，字节）、`disk_total_bytes`（磁盘总量）、`disk_used_bytes`（磁盘已用）、`disk_available_bytes`（磁盘剩余空间）

#### Scenario: 程序数据大小计算

- **WHEN** 系统计算 `program_data_size`
- **THEN** 遍历 `data_dir` 下除 `cache` 子目录外的所有文件和子目录，累加文件大小
- **AND** 包含数据库文件大小（`repoharbor.db`）、配置文件大小、日志目录大小
- **AND** 不包含 cache 目录大小（`cache_size` 单独返回）
- **AND** 遍历在 `spawn_blocking` 中执行以避免阻塞异步运行时

#### Scenario: 磁盘使用量语义

- **WHEN** 系统获取磁盘使用量
- **THEN** `disk_total_bytes` 为 `data_dir` 所在磁盘的总量
- **AND** `disk_used_bytes` 为操作系统报告的磁盘已用空间（包含所有程序和用户数据，非仅 RepoHarbor 数据）
- **AND** `disk_available_bytes` 为磁盘剩余可用空间
- **AND** `disk_used_bytes` 不等于 `program_data_size + cache_size`（前者是整个磁盘已用，后者仅 RepoHarbor 占用）

#### Scenario: 无任何数据时

- **WHEN** 数据库中无 dock 和同步项
- **THEN** `total_repos` 为 0，`program_data_size` 和 `cache_size` 反映实际目录大小，`disk_*` 字段反映实际磁盘状态
