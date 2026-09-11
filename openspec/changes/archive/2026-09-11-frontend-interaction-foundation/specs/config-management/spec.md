## MODIFIED Requirements

### Requirement: Extended settings

系统 SHALL 支持以下扩展设置项：`theme`（界面主题，默认 system）、`language`（界面语言，默认 zh-CN）、`font_size`（字体大小，默认 medium）、`cache_ttl_days`（缓存保留天数，默认 7）、`db_path`（数据库路径，默认平台数据目录）、`pause_timeout_hours`（异常暂停超时小时数，默认 24）、`listen_port`（监听端口，默认 8080）、`auto_start`（开机自启，默认 false）、`default_proxy`（默认代理地址）、`git_path`（Git 可执行文件路径）、`llm_api_url`（LLM API 地址）、`llm_api_key`（LLM API 密钥）、`llm_model`（LLM 模型名称）、`log_retention_days`（日志保留天数）、`scheduled_checksum_action`（定时校验动作）、`default_landing_page`（默认入口页面，默认 dashboard）。系统 SHALL 按生效层级将设置项分为三层：Tier 1 即时生效（`theme`、`language`、`font_size`、`auto_start`）、Tier 2 保存后生效（`default_proxy`、`cache_ttl_days`、`pause_timeout_hours`、`git_path`、`llm_api_url`、`llm_api_key`、`llm_model`、`log_retention_days`、`scheduled_checksum_action`、`default_landing_page`）、Tier 3 需重启生效（`listen_port`、`db_path`）。修改 `db_path` 时系统 SHALL 自动复制现有数据到新路径。修改 `listen_port` 时系统 SHALL 触发优雅重启。修改 `auto_start` 时系统 SHALL 动态修改注册表自启项。Tier 1 设置项修改后系统 SHALL 立即通过 `PUT /api/settings` 持久化，无需用户点击保存按钮。Tier 2 设置项修改后系统 SHALL 在用户点击保存按钮后批量持久化。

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
