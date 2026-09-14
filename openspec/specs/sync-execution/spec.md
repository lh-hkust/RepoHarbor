# sync-execution Specification

## Purpose
TBD - created by archiving change async-task-manager. Update Purpose after archive.

## Requirements

### Requirement: Preview-Execute flow
The system SHALL execute sync in two steps: preview (clone + compare) and execute (apply), both returning asynchronously with HTTP 202 + task_id.

#### Scenario: Async preview
- **WHEN** client sends `POST /api/sync/preview` with item_ids
- **THEN** system returns `202 { task_id, status: "pending" }`
- **AND** system executes preview asynchronously, pushing progress via SSE
- **AND** on completion, SSE sends `task_completed` with `preview_id` and preview data

#### Scenario: Async execute
- **WHEN** client sends `POST /api/sync/execute` with preview_id
- **THEN** system returns `202 { task_id, status: "pending" }`
- **AND** system reuses the preview's cache directory (no re-clone)
- **AND** system pushes apply progress via SSE

#### Scenario: Preview cache lifetime
- **WHEN** a preview is generated
- **THEN** the preview cache entry expires after 30 minutes (extended from 5 minutes)
- **AND** execute consumes and deletes the cache entry

#### Scenario: Execute reuses preview cache
- **WHEN** execute is called after preview
- **THEN** system reuses the cache directory from preview instead of re-cloning
- **AND** the cache path is passed through the TaskHandle

### Requirement: Release sync flow
The system SHALL execute release sync asynchronously, returning HTTP 202 + task_id. When `checksum_protection` is enabled, the preview step SHALL detect checksum mismatches between stored manifest entries and newly downloaded files, and the execute step SHALL accept a `checksum_action` parameter to handle mismatches.

#### Scenario: Async release sync with mismatch detection
- **WHEN** client sends `POST /api/releases/sync` with item_id
- **THEN** system returns `202 { task_id, status: "pending" }`
- **AND** system executes release sync asynchronously with SSE progress
- **AND** if `checksum_protection` is enabled, system detects checksum mismatches during preview

#### Scenario: Execute with checksum action
- **WHEN** client sends `POST /api/sync/execute` with preview_id and `checksum_action`
- **THEN** system applies the specified action for mismatched files
- **AND** `overwrite` replaces local files and updates manifest
- **AND** `keep_existing` preserves local files, updates only non-mismatched manifest entries
- **AND** `skip_mismatched` skips mismatched files entirely, retains old manifest entries

### Requirement: Blocking I/O elimination
The system SHALL use `tokio::task::spawn_blocking()` for all git subprocess and file I/O operations.

#### Scenario: Git clone does not block runtime
- **WHEN** a worker executes `prepare_source()` which runs `git clone`
- **THEN** the git clone runs on a blocking thread pool, not the Tokio async runtime
- **AND** other async tasks (HTTP handlers, DB queries) continue to execute

### Requirement: Streaming file comparison
The system SHALL compare files using chunked streaming reads instead of loading entire files into memory.

#### Scenario: Large file comparison
- **WHEN** comparing two files larger than 64KB
- **THEN** system reads and compares 64KB chunks sequentially
- **AND** peak memory per comparison is 128KB (two chunks)

### Requirement: Streaming asset download
The system SHALL download release assets by streaming to file instead of loading entire asset into memory.

#### Scenario: Large asset download
- **WHEN** downloading a release asset larger than 64KB
- **THEN** system streams the response body to a file in 64KB chunks
- **AND** peak memory per download is 64KB

### Requirement: SQLite WAL mode
The system SHALL enable SQLite WAL journal mode for concurrent read access during writes.

#### Scenario: Concurrent read during write
- **WHEN** a sync task writes to the database while the scheduler reads items
- **THEN** the read operation does not block on the write lock
- **AND** both operations complete successfully

### Requirement: DB connection pool limit
The system SHALL configure the SQLite connection pool with `max_connections=4`.

#### Scenario: Pool size enforcement
- **WHEN** the server starts
- **THEN** the SqlitePool is configured with max_connections=4
- **AND** no more than 4 concurrent DB connections are opened

### Requirement: 运行时配置快照记录

系统 SHALL 在创建同步任务时记录完整的运行时配置快照。运行时配置快照 SHALL 包含以下配置项的当时值：渡口根路径（root_path）、命名策略（naming_strategy）、同步类型（item_type）、源码分支（branch）、匹配源码根路径（source_path）、镜像模式（mirror）、生效代理（proxy）、排除规则（exclude_patterns）、本地路径覆盖（local_path_override）、生效同步频率（sync_frequency）。运行时配置快照 SHALL 以 JSON 格式存储在任务记录中。旧格式快照（仅含 root_path 和 naming_strategy）SHALL 通过 serde 默认值兼容反序列化。

#### Scenario: 记录完整运行时配置
- **WHEN** 系统创建同步任务时
- **THEN** 系统 SHALL 采集并存储当前 SyncItem 和关联 Dock 的完整运行时配置快照
- **AND** 快照 SHALL 包含 root_path、naming_strategy、item_type、branch、source_path、mirror、proxy、exclude_patterns、local_path_override 和 sync_frequency

#### Scenario: 配置快照不随源配置变更而变化
- **WHEN** 任务完成后用户修改了 SyncItem 或 Dock 的配置
- **THEN** 已记录的运行时配置快照 SHALL 保持创建时的值不变
- **AND** 用户可在任务历史中追溯任务执行时的实际配置

#### Scenario: 旧格式快照兼容
- **WHEN** 读取迁移前的旧任务记录（快照仅含 root_path 和 naming_strategy）
- **THEN** 系统 SHALL 通过 serde 默认值成功反序列化
- **AND** 缺失字段 SHALL 取类型默认值

### Requirement: 错误分类语义化

系统 SHALL 对同步执行过程中的错误进行语义化分类，区分网络错误、认证错误、仓库不存在、Git 操作错误等类别。对通过 git 客户端输出的错误，系统 SHALL 分析错误根因而非简单归为 Git 错误。

#### Scenario: 网络错误归类
- **WHEN** git 命令输出包含 "could not resolve host"、"connection refused"、"connection timeout"、"CONNECT tunnel failed"、"Failed to connect"、"SSL certificate" 等网络相关关键词
- **THEN** 系统 SHALL 将错误归类为 network 而非 git_error

#### Scenario: 认证错误归类
- **WHEN** git 命令输出包含 "401"、"authentication failed"、"not authorized"、"Invalid username or token" 等认证相关关键词
- **THEN** 系统 SHALL 将错误归类为 auth 而非 git_error

#### Scenario: 403 速率限制与认证区分
- **WHEN** git 命令输出包含 "403" 且同时包含 "rate limit" 关键词
- **THEN** 系统 SHALL 将错误归类为 api_rate_limit 而非 auth

#### Scenario: 403 认证失败
- **WHEN** git 命令输出包含 "403" 但不包含 "rate limit" 关键词
- **THEN** 系统 SHALL 将错误归类为 auth

#### Scenario: 仓库不存在归类
- **WHEN** git 命令输出包含 "repository not found"、"repository unavailable" 等仓库不存在相关关键词
- **THEN** 系统 SHALL 将错误归类为 not_found 而非 git_error

#### Scenario: 程序内部错误归类
- **WHEN** 错误由程序内部逻辑引起（如磁盘空间不足、文件系统错误等）
- **THEN** 系统 SHALL 将错误归类为对应的专项类别（如 disk_space）而非 git_error

#### Scenario: 真正的 Git 操作错误归类
- **WHEN** git 命令因 Git 本身的操作问题失败（如合并冲突、引用不存在等）
- **THEN** 系统 SHALL 将错误归类为 git_error

#### Scenario: 未匹配错误归类
- **WHEN** 错误输出不匹配任何已知关键词模式
- **THEN** 系统 SHALL 将错误归类为 unknown

### Requirement: 错误分类优先级

系统 SHALL 按固定优先级顺序匹配错误分类关键词。当错误输出匹配多个类别关键词时，系统 SHALL 按以下优先级从高到低返回第一个匹配的类别：network → auth → not_found → git_error → unknown。系统级错误（disk_space、api_rate_limit）SHALL 在调用 git stderr 关键词匹配之前由应用直接判断。

#### Scenario: 多关键词匹配优先级
- **WHEN** 错误输出同时匹配 network 和 auth 关键词
- **THEN** 系统 SHALL 按优先级返回 network 类别

#### Scenario: 系统级错误优先于 stderr 匹配
- **WHEN** 磁盘空间不足导致 git 命令失败
- **THEN** 系统 SHALL 在 stderr 关键词匹配之前判断为 disk_space 类别
