# config-management Specification

## Purpose
TBD - created by archiving change core-sync-engine. Update Purpose after archive.

## Requirements

### Requirement: Config schema version 4

系统 SHALL 使用 schemaVersion 4 的 JSON 格式作为配置的可移植表示，包含 settings、rootDirectories、folderGroups、items（含 destinations、schedule、proxy、excludePatterns、releaseFilter）和 llm 部分。

#### Scenario: Valid v4 config import

- **WHEN** 用户导入一个 schemaVersion 为 4 的 JSON 配置
- **AND** 配置通过所有验证规则
- **THEN** 系统将配置写入 SQLite 数据库
- **AND** 返回成功状态

#### Scenario: Export full config

- **WHEN** 用户请求导出配置
- **THEN** 系统从 SQLite 读取所有配置数据
- **AND** 生成 schemaVersion 4 的 JSON 文件
- **AND** llm_api_key 不包含在导出中

### Requirement: Config validation

系统 SHALL 在导入或更新配置时执行全面验证，包括路径存在性、URL 格式、分支/路径一致性、目标名称合法性和目标路径唯一性。URL 格式校验 SHALL 接受所有已启用平台的 URL，不再仅限 `https://github.com/`。

#### Scenario: Invalid source URL

- **WHEN** 配置中某同步项的 sourceUrl 属于未启用的平台
- **THEN** 系统拒绝该配置并返回验证错误"平台 {platform} 未启用"
- **WHEN** 配置中某同步项的 sourceUrl 不匹配任何已启用平台的域名
- **THEN** 系统拒绝该配置并返回验证错误"无法识别的 Git 平台"

#### Scenario: GitHub URL accepted

- **WHEN** 配置中某同步项的 sourceUrl 为 `https://github.com/owner/repo`
- **AND** GitHub 平台已启用
- **THEN** 系统接受该配置

#### Scenario: GitLab URL accepted

- **WHEN** 配置中某同步项的 sourceUrl 为 `https://gitlab.com/owner/repo`
- **AND** GitLab 平台已启用
- **THEN** 系统接受该配置

#### Scenario: Branch and sourcePath consistency

- **WHEN** 同步项的 sourceUrl 是仓库 URL（无 /tree/ 路径）
- **AND** branch 或 sourcePath 不为空
- **THEN** 系统返回验证错误，要求 branch 和 sourcePath 与 sourceUrl 一致

#### Scenario: Duplicate destination path

- **WHEN** 两个目标解析到相同的本地路径
- **THEN** 系统返回验证错误

#### Scenario: Multiple direct destinations

- **WHEN** 一个同步项有多个 mode 为 direct 的目标
- **THEN** 系统返回验证错误，要求仅一个 direct 目标

### Requirement: v3 config migration

系统 SHALL 自动将 schemaVersion 3 的配置迁移到 schemaVersion 4 格式。

#### Scenario: v3 config with single destination

- **WHEN** 导入的配置 schemaVersion 为 3
- **AND** 同步项有 rootId、folderGroup、destinationName 字段
- **THEN** 系统将其迁移为 destinations 数组，包含一个 mode 为 direct 的目标
- **AND** 自动推断 type 字段（有 sourcePath 为 directory，否则为 repo）
- **AND** 补充默认 schedule、proxy、excludePatterns、releaseFilter、settings、llm

#### Scenario: v2 config rejected

- **WHEN** 导入的配置 schemaVersion 为 2
- **THEN** 系统拒绝导入并返回错误，提示仅支持 v3 和 v4

### Requirement: SQLite persistence

系统 SHALL 使用 SQLite 数据库持久化所有工作状态，包含 7 张表：root_directories、folder_groups、sync_items、destinations、schedules、run_logs、settings。

#### Scenario: First run database creation

- **WHEN** 系统首次启动且数据库文件不存在
- **THEN** 系统自动创建数据库文件
- **AND** 执行 schema 迁移创建所有表
- **AND** 写入默认 settings

#### Scenario: Settings key-value storage

- **WHEN** 用户更新某个设置项
- **THEN** 系统在 settings 表中 upsert 该键值对
- **AND** llm_api_key 仅存储在本地数据库，不包含在 JSON 导出中

### Requirement: Root directory and folder group management

系统 SHALL 支持多个根目录和路径分组，根目录路径必须存在且为目录，文件夹组路径必须为相对路径。

#### Scenario: Add root directory

- **WHEN** 用户添加一个根目录路径
- **AND** 该路径存在且为目录
- **THEN** 系统创建 root_directories 记录并返回生成的 ID

#### Scenario: Delete root directory cascade

- **WHEN** 用户删除一个根目录
- **THEN** 系统级联删除关联的 folder_groups、该根下的 sync_items 和 destinations

#### Scenario: Folder group path validation

- **WHEN** 用户创建一个文件夹组，路径包含 . 或 .. 组件
- **THEN** 系统返回验证错误

### Requirement: Extended settings

系统 SHALL 支持以下扩展设置项：`theme`（界面主题，默认 system）、`language`（界面语言，默认 zh-CN）、`font_size`（字体大小，默认 medium）、`cache_ttl_days`（缓存保留天数，默认 7）、`db_path`（数据库路径，默认平台数据目录）、`pause_timeout_hours`（异常暂停超时小时数，默认 24）、`listen_port`（监听端口，默认 8427）、`auto_start`（开机自启，默认 false）、`default_proxy`（默认代理地址）、`git_path`（Git 可执行文件路径）、`llm_api_url`（LLM API 地址）、`llm_api_key`（LLM API 密钥）、`llm_model`（LLM 模型名称）、`log_retention_days`（日志保留天数）、`scheduled_checksum_action`（定时校验动作）、`default_landing_page`（默认入口页面，默认 dashboard）。系统 SHALL 按生效层级将设置项分为三层：Tier 1 即时生效（`theme`、`language`、`font_size`、`auto_start`）、Tier 2 保存后生效（`default_proxy`、`cache_ttl_days`、`pause_timeout_hours`、`git_path`、`llm_api_url`、`llm_api_key`、`llm_model`、`log_retention_days`、`scheduled_checksum_action`、`default_landing_page`）、Tier 3 需重启生效（`listen_port`、`db_path`）。修改 `db_path` 时系统 SHALL 自动复制现有数据到新路径。修改 `listen_port` 时系统 SHALL 触发优雅重启。修改 `auto_start` 时系统 SHALL 动态修改注册表自启项。Tier 1 设置项修改后系统 SHALL 立即通过 `PUT /api/settings` 持久化，无需用户点击保存按钮。Tier 2 设置项修改后系统 SHALL 在用户点击保存按钮后批量持久化。

#### Scenario: Default data directory

- **WHEN** 系统首次启动且 db_path 未设置
- **THEN** 系统使用平台数据目录作为数据存储路径
- **AND** Windows 上为 %APPDATA%/repomirror/
- **AND** macOS 上为 ~/Library/Application Support/repomirror/
- **AND** Linux 上为 ~/.local/share/repomirror/

#### Scenario: Custom database path with data migration

- **WHEN** 用户在设置中修改 db_path 为自定义路径
- **THEN** 系统将数据库文件和缓存目录复制到新路径
- **AND** 更新 db_path 设置
- **AND** 在新路径重新打开数据库
- **AND** 提示用户需要重启服务

#### Scenario: Listen port configuration

- **WHEN** 用户修改 listen_port 设置
- **THEN** 系统触发优雅重启流程，在新端口上重新启动

#### Scenario: Auto-start toggle

- **WHEN** 用户修改 auto_start 设置
- **THEN** 系统动态添加或删除注册表自启项

#### Scenario: Cache TTL configuration

- **WHEN** 用户修改 cache_ttl_days 设置
- **THEN** 系统在下次缓存清理周期使用新的 TTL 值
- **AND** 已存在的缓存条目按新 TTL 重新计算过期时间

#### Scenario: Pause timeout configuration

- **WHEN** 用户修改 pause_timeout_hours 设置
- **THEN** 系统在下次暂停超时检查周期使用新的超时值
- **AND** 已存在的暂停状态按新超时重新计算

#### Scenario: Tier 1 instant save

- **WHEN** 用户修改 theme、language、font_size 或 auto_start 设置项
- **THEN** 前端立即调用 `PUT /api/settings` 持久化该设置项
- **AND** 前端即时应用变更（切换 CSS 类、切换 i18n 实例、调整 CSS 变量）
- **AND** 无需用户点击保存按钮
- **AND** 前端显示保存成功或失败的反馈

#### Scenario: Tier 1 save failure rollback

- **WHEN** Tier 1 设置项即时保存失败（如 API 返回错误）
- **THEN** 前端回滚 UI 状态到修改前的值
- **AND** 显示错误提示告知用户保存失败

#### Scenario: Tier 2 batch save

- **WHEN** 用户修改 Tier 2 设置项后点击保存按钮
- **THEN** 前端批量提交所有已修改的 Tier 2 设置项到 `PUT /api/settings`
- **AND** 保存成功后显示成功反馈
- **AND** 保存失败时保留用户修改并显示错误提示

#### Scenario: Default landing page configuration

- **WHEN** 用户在设置页的"程序"tab 中修改 `default_landing_page` 从 dashboard 改为 repositories
- **AND** 点击保存
- **THEN** 系统将 `default_landing_page` 更新为 repositories
- **AND** 下次访问根路径时重定向到 `/#/repositories`

### Requirement: Settings effect tier UI model

系统 SHALL 在设置界面中按生效层级（Tier 1 即时生效、Tier 2 保存后生效、Tier 3 需重启生效）分组展示设置项。每个层级 SHALL 用视觉分隔（分隔线）区分。Tier 1 区域 SHALL 不显示保存按钮。Tier 2 区域 SHALL 显示一个共享的保存按钮。Tier 3 区域的每个设置项 SHALL 各自显示"保存并重启"或"保存并迁移"按钮。

#### Scenario: Tier 1 area display

- **WHEN** 用户打开设置界面
- **THEN** Tier 1 设置项（theme、language、font_size、auto_start）显示在即时生效区域
- **AND** 该区域不显示保存按钮
- **AND** 该区域与其他层级用分隔线分开

#### Scenario: Tier 2 area display

- **WHEN** 用户打开设置界面
- **THEN** Tier 2 设置项（default_proxy、cache_ttl_days、pause_timeout_hours、git_path、llm_*、log_retention_days、scheduled_checksum_action、default_landing_page）显示在保存后生效区域
- **AND** 该区域显示一个共享的保存按钮
- **AND** 该区域与其他层级用分隔线分开

#### Scenario: Tier 3 area display

- **WHEN** 用户打开设置界面
- **THEN** Tier 3 设置项（listen_port、db_path）显示在需重启生效区域
- **AND** 每个设置项各自有"保存并重启"或"保存并迁移"按钮
- **AND** 该区域与其他层级用分隔线分开
